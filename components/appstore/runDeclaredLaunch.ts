import { normalizeAppLaunchStatus, type AppLaunchStatus } from '@/lib/appstore/launch-status';

/**
 * Open for a launch window surface (API 1.7): start the app's own native
 * window and report progress on the store card instead of opening one.
 *
 * POST starts (or focuses) the app; GET polls until the app reports `ready`.
 * The bar eases toward 95% over the app's own cold-start estimate — Voicebox
 * needs ~45s the first time — and jumps to 100% on ready.
 */

const POLL_MS = 1_000;
const DEADLINE_MS = 5 * 60_000;
const DEFAULT_EXPECTED_SECONDS = 30;

export interface LaunchProgress {
  progress: number;
  phase: string;
  log: string[];
}

async function request(appId: string, method: 'GET' | 'POST'): Promise<AppLaunchStatus> {
  const response = await fetch(`/api/appstore/apps/${encodeURIComponent(appId)}/launch`, { method, cache: 'no-store' });
  const payload = await response.json().catch(() => null);
  const status = normalizeAppLaunchStatus(payload);
  if (status) return status;
  throw new Error(typeof payload?.error === 'string' ? payload.error : 'The app could not start.');
}

export async function runDeclaredLaunch(
  appId: string,
  onProgress: (progress: Partial<LaunchProgress>) => void,
  isAlive: () => boolean,
): Promise<void> {
  const started = Date.now();
  let status = await request(appId, 'POST');
  for (;;) {
    const elapsedSeconds = (Date.now() - started) / 1000;
    const expected = status.expectedSeconds ?? DEFAULT_EXPECTED_SECONDS;
    onProgress({
      phase: status.message,
      log: status.log,
      progress: status.state === 'ready' ? 100 : Math.min(95, (elapsedSeconds / expected) * 95),
    });
    if (status.state === 'ready') return;
    if (status.state === 'failed') throw new Error(status.message || 'The app could not start.');
    if (Date.now() - started > DEADLINE_MS) throw new Error('The app took too long to start.');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    // Drawer closed: the app keeps starting on its own; nobody is watching.
    if (!isAlive()) return;
    status = await request(appId, 'GET');
  }
}
