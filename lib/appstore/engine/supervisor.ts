import net from 'net';
import type { ManagedService } from '../manifest';
import { EngineError } from './types';

/**
 * Choosing ports and waiting for the stack to answer.
 *
 * Both halves are injectable for the same reason the rest of the engine is:
 * the LOGIC worth testing is "scan the range in order, fail with a message
 * naming the range" and "poll until healthy, then give up saying which service
 * never answered" — neither of which should require binding real sockets or
 * standing up a real server on every test run.
 */

export type PortProbe = (port: number) => Promise<boolean>;
/** Resolves to an HTTP status, or 0 when nothing answered. */
export type HttpProbe = (url: string) => Promise<number>;

export interface HealthOptions {
  timeoutMs?: number;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Real port check: bind it and let go. Nothing else proves a port is free. */
export const bindPortProbe: PortProbe = (port) => new Promise((resolve) => {
  const server = net.createServer();
  server.once('error', () => resolve(false));
  server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
    server.close(() => resolve(true));
  });
});

export const fetchHttpProbe: HttpProbe = async (url) => {
  try {
    const response = await fetch(url, { redirect: 'manual' });
    return response.status;
  } catch {
    return 0;
  }
};

/**
 * First free port in each service's range.
 *
 * Scanned in order so a machine that had the app before tends to get the same
 * ports back, which keeps a user's bookmarks and any hand-written config
 * working across a reinstall.
 */
export async function selectPorts(
  services: readonly ManagedService[],
  isFree: PortProbe = bindPortProbe,
  hostRange?: readonly [number, number],
): Promise<Record<string, number>> {
  const chosen: Record<string, number> = {};
  const taken = new Set<number>();

  for (const service of services) {
    if (service.portAllocation === 'host' && !hostRange) {
      throw new EngineError('This app requires a product-owned port block, but none was allocated.', 'app_port_block_missing');
    }
    const [low, high] = service.portAllocation === 'host' ? hostRange! : service.portRange;
    let found: number | null = null;
    for (let port = low; port <= high; port += 1) {
      // Two services in one manifest must not be handed the same port just
      // because neither is bound yet.
      if (taken.has(port)) continue;
      if (await isFree(port)) {
        found = port;
        break;
      }
    }
    if (found === null) {
      throw new EngineError(
        `Every port from ${low} to ${high} is in use, so "${service.id}" has nowhere to listen. Free one of them, or change the port in this app's settings, then try again.`,
        'no_free_port',
      );
    }
    taken.add(found);
    chosen[service.id] = found;
  }

  return chosen;
}

/** Port assignments as the environment the stack reads them from. */
export function portEnvironment(
  services: readonly ManagedService[],
  ports: Record<string, number>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const service of services) {
    const port = ports[service.id];
    if (port !== undefined) env[service.portEnv] = String(port);
  }
  return env;
}

const sleepFor = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/**
 * Wait until every service answers its health endpoint.
 *
 * A 2xx or 3xx counts: some products answer a health path with a redirect, and
 * "it responded at all" is what is being established here. A timeout names the
 * service that never answered — "the install failed" would leave the user
 * nothing to look at.
 */
export async function waitForHealth(
  services: readonly ManagedService[],
  ports: Record<string, number>,
  probe: HttpProbe = fetchHttpProbe,
  options: HealthOptions = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 120_000;
  const intervalMs = options.intervalMs ?? 1_000;
  const sleep = options.sleep ?? sleepFor;

  for (const service of services) {
    const port = ports[service.id];
    if (port === undefined) continue;
    const url = `http://127.0.0.1:${port}${service.healthPath}`;
    const deadline = Date.now() + timeoutMs;
    let last = 0;

    for (;;) {
      last = await probe(url);
      if (last >= 200 && last < 400) break;
      if (Date.now() >= deadline) {
        throw new EngineError(
          `"${service.id}" started but never answered ${url}${last ? ` (last status ${last})` : ''}. Check the app's logs, then try again.`,
          'health_timeout',
        );
      }
      await sleep(intervalMs);
    }
  }
}
