import path from 'node:path';
import os from 'node:os';
import { singleFlight } from './runtime-singleflight';

/**
 * Server-side "Docker is installed but stopped": open Docker Desktop and wait
 * for its engine, once, no matter how many apps (or processes) ask. The Store
 * UI used to be the only thing that did this, so the direct API, CLI and
 * harness paths failed with "installed but not running". Now the install
 * engine does it itself and simply continues with the install.
 *
 * Set CORTEX_APPSTORE_DOCKER_AUTOSTART=0 to turn it off (tests, CI).
 */

export const DOCKER_START_WAIT_MS = 120_000;
const POLL_MS = 2_000;

export const DOCKER_START_TIMEOUT_MESSAGE =
  'Docker Desktop is taking longer than expected to start. Wait for it to finish starting, then try again.';

export interface DockerStartDeps {
  /** True once `docker info` answers. */
  probe: () => Promise<boolean>;
  /** Open Docker Desktop. */
  launch: () => Promise<{ ok: boolean; error?: string }>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface DockerStartOptions {
  waitMs?: number;
  onStatus?: (message: string) => void;
  lockDir?: string;
}

export function dockerAutostartEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CORTEX_APPSTORE_DOCKER_AUTOSTART !== '0';
}

/** Resolves when the engine answers; rejects with a user-facing message. */
export function ensureDockerRunning(deps: DockerStartDeps, options: DockerStartOptions = {}): Promise<void> {
  const dataDir = process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions');
  return singleFlight('docker-start', async () => {
    if (await deps.probe()) return;
    options.onStatus?.('Starting Docker Desktop…');
    const launched = await deps.launch();
    if (!launched.ok) throw new Error(launched.error || 'Could not start Docker Desktop. Open it yourself, then try again.');
    const deadline = deps.now() + (options.waitMs ?? DOCKER_START_WAIT_MS);
    while (deps.now() < deadline) {
      await deps.sleep(POLL_MS);
      if (await deps.probe()) { options.onStatus?.('Docker Desktop is ready.'); return; }
    }
    throw new Error(DOCKER_START_TIMEOUT_MESSAGE);
  }, {
    lockDir: options.lockDir ?? path.join(dataDir, 'runtimes', '.locks'),
    isReady: () => deps.probe(),
    pollMs: POLL_MS,
    staleMs: (options.waitMs ?? DOCKER_START_WAIT_MS) + 60_000,
    onShared: () => options.onStatus?.('Docker Desktop is already starting for another app; waiting for it…'),
  });
}
