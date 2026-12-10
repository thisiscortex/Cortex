import fs from 'fs';
import { appendInstallLog } from './install-log';
import { POSTIZ_PRODUCT_ID } from './appstore';
import {
  postizInstalled,
  postizOpenUrl,
  restartPostizStack,
} from './postiz-config';
import { checkPostizDocker } from './postiz-installer';
import { postizResponds, waitForPostiz } from './postiz-ready';
import { ensurePostizAdminSeeded } from './postiz-seed';
import { ensurePostizBrowserSignedIn } from './postiz-session';
import { POSTIZ_COMPOSE_FILE, POSTIZ_ENV_FILE } from './paths';

// The stack answers HTTP within a second or two of a successful readiness
// probe, so the seed only needs a short confirmation window here.
const SEED_WAIT_MS = 5_000;

export interface PostizRuntimeResult {
  ok: boolean;
  openUrl?: string;
  error?: string;
}

declare global {
  // Deduplicate Open clicks and callers across Next.js hot-module reloads.
  // eslint-disable-next-line no-var
  var __postizEnsureRunning: Promise<PostizRuntimeResult> | undefined;
}

/**
 * Make sure the account exists and that the embedded browser holds its session,
 * so Open lands on the dashboard instead of Postiz's sign-up screen.
 *
 * Never blocks Open: both steps are best-effort and log their own failures, and
 * the worst case is the user seeing the sign-in page they would have seen
 * anyway.
 */
async function signInSeededAdmin(): Promise<void> {
  const seed = await ensurePostizAdminSeeded(SEED_WAIT_MS);
  if (seed.outcome !== 'created' && seed.outcome !== 'existing') return;
  await ensurePostizBrowserSignedIn(seed.jwt);
}

async function startAndWaitForPostiz(): Promise<PostizRuntimeResult> {
  const openUrl = postizOpenUrl();
  if (await postizResponds(openUrl)) {
    await signInSeededAdmin();
    return { ok: true, openUrl };
  }

  if (!postizInstalled()) {
    return { ok: false, error: 'Postiz is not fully installed. Use Repair, then try Open again.' };
  }
  if (!fs.existsSync(POSTIZ_COMPOSE_FILE) || !fs.existsSync(POSTIZ_ENV_FILE)) {
    return { ok: false, error: 'Postiz startup files are missing. Use Repair to restore them, then try Open again.' };
  }

  const dockerError = checkPostizDocker();
  if (dockerError) {
    appendInstallLog(POSTIZ_PRODUCT_ID, 'open', `Docker preflight failed: ${dockerError}`);
    return { ok: false, error: dockerError };
  }

  appendInstallLog(POSTIZ_PRODUCT_ID, 'open', 'Postiz was stopped; starting Docker Compose stack');
  const started = await restartPostizStack();
  if (!started.ok) {
    const detail = started.error ? ` ${started.error}` : '';
    return { ok: false, error: `Docker Compose could not start Postiz.${detail}`.trim() };
  }

  if (!(await waitForPostiz(openUrl))) {
    const error = 'Docker Compose started, but Postiz did not become ready within 90 seconds. Wait a moment and try Open again; if it still fails, use Repair.';
    appendInstallLog(POSTIZ_PRODUCT_ID, 'open', error);
    return { ok: false, error };
  }

  appendInstallLog(POSTIZ_PRODUCT_ID, 'open', 'Postiz is ready');
  await signInSeededAdmin();
  return { ok: true, openUrl };
}

/** Ensure the installed Compose stack is serving HTTP before the renderer opens it. */
export function ensurePostizRunning(): Promise<PostizRuntimeResult> {
  if (global.__postizEnsureRunning) return global.__postizEnsureRunning;
  const attempt = startAndWaitForPostiz().catch((cause) => {
    const error = cause instanceof Error ? cause.message : 'Unexpected Postiz startup failure';
    appendInstallLog(POSTIZ_PRODUCT_ID, 'open', `failed: ${error}`);
    return { ok: false, error };
  });
  global.__postizEnsureRunning = attempt;
  void attempt.then(() => {
    if (global.__postizEnsureRunning === attempt) global.__postizEnsureRunning = undefined;
  });
  return attempt;
}
