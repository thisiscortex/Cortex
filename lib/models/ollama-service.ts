import crypto from 'crypto';
import { discoverLocalRuntime, startLocalRuntime } from '../local-llm-runtime';
import { ModelDownloadError } from './download';
import type { ModelConsumer } from './types';

/**
 * The one Ollama every Cortex feature and App Store app shares.
 *
 * It is the machine's standard Ollama — loopback :11434, models in the
 * default store — which the Local provider already installs and starts. So
 * this service owns no second server: it starts that one on demand through
 * the Local provider's existing start path, hands out leases, and while any
 * lease is held keeps it running (restarting it if it dies). It never
 * installs Ollama and never stops it: the user, the Local provider or
 * another tool may be using the same server.
 */

const WATCHDOG_INTERVAL_MS = 60_000;

export interface OllamaLease {
  leaseId: string;
  /** Native API root, e.g. `http://127.0.0.1:11434`. */
  baseUrl: string;
  /** OpenAI-compatible root, e.g. `http://127.0.0.1:11434/v1`. */
  openaiBaseUrl: string;
}

export interface OllamaServiceStatus {
  installed: boolean;
  reachable: boolean;
  baseUrl: string | null;
  leases: Array<ModelConsumer & { since: number }>;
}

const leases = new Map<string, { consumer: ModelConsumer; since: number }>();
let starting: Promise<string> | null = null;
let watchdog: NodeJS.Timeout | null = null;

function fail(message: string, code: string): never {
  throw new ModelDownloadError(message, code);
}

function nativeBaseUrl(openaiBaseUrl: string): string {
  return openaiBaseUrl.replace(/\/v1\/?$/, '');
}

async function startOrReuse(): Promise<string> {
  const runtime = await discoverLocalRuntime('ollama', 3_000);
  if (runtime?.reachable) return nativeBaseUrl(runtime.baseUrl);
  if (!runtime?.installed) fail('Ollama is not installed. Install it from Local LLM setup first.', 'ollama_not_installed');
  const started = await startLocalRuntime('ollama');
  if (!started.runtime.reachable) fail(started.message || 'Ollama could not be started.', 'ollama_unavailable');
  console.info('[models] started the shared Ollama', { baseUrl: started.runtime.baseUrl, leases: leases.size });
  return nativeBaseUrl(started.runtime.baseUrl);
}

/** Ollama's native API root, starting the installed Ollama if needed. Concurrent callers share one start. */
export function ensureOllamaRunning(): Promise<string> {
  if (!starting) {
    starting = startOrReuse().finally(() => { starting = null; });
  }
  return starting;
}

function syncWatchdog(): void {
  if (leases.size > 0 && !watchdog) {
    watchdog = setInterval(() => {
      ensureOllamaRunning().catch((error) => {
        console.warn('[models] shared Ollama watchdog could not restart it', {
          leases: leases.size,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    }, WATCHDOG_INTERVAL_MS);
    watchdog.unref?.();
  } else if (leases.size === 0 && watchdog) {
    clearInterval(watchdog);
    watchdog = null;
  }
}

/** Ask for the shared Ollama. Keep the lease while you use it; release when done. */
export async function leaseOllama(consumer: ModelConsumer): Promise<OllamaLease> {
  const baseUrl = await ensureOllamaRunning();
  const leaseId = crypto.randomUUID();
  leases.set(leaseId, { consumer: { kind: consumer.kind, id: consumer.id }, since: Date.now() });
  syncWatchdog();
  return { leaseId, baseUrl, openaiBaseUrl: `${baseUrl}/v1` };
}

export function releaseOllamaLease(leaseId: string): boolean {
  const released = leases.delete(leaseId);
  syncWatchdog();
  return released;
}

/** Release one lease only when it belongs to the authenticated consumer. */
export function releaseOllamaLeaseFor(leaseId: string, consumer: ModelConsumer): boolean {
  const lease = leases.get(leaseId);
  if (!lease || lease.consumer.kind !== consumer.kind || lease.consumer.id !== consumer.id) return false;
  return releaseOllamaLease(leaseId);
}

/** Drop every lease one consumer holds — an app stopping or uninstalling. */
export function releaseOllamaLeasesFor(consumer: ModelConsumer): number {
  let released = 0;
  for (const [leaseId, lease] of leases) {
    if (lease.consumer.kind === consumer.kind && lease.consumer.id === consumer.id) {
      leases.delete(leaseId);
      released += 1;
    }
  }
  syncWatchdog();
  return released;
}

export async function ollamaServiceStatus(): Promise<OllamaServiceStatus> {
  const runtime = await discoverLocalRuntime('ollama', 1_500);
  return {
    installed: Boolean(runtime?.installed),
    reachable: Boolean(runtime?.reachable),
    baseUrl: runtime?.reachable ? nativeBaseUrl(runtime.baseUrl) : null,
    leases: [...leases.values()].map(({ consumer, since }) => ({ ...consumer, since })),
  };
}
