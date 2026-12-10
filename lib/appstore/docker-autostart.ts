/**
 * Start a stopped Docker Desktop without asking, then wait for its engine.
 *
 * A stopped Docker has one remedy and it costs the user nothing, so the Store
 * applies it itself and resumes what they asked for. The limits below keep
 * that from becoming a loop: if the retried action reports Docker stopped
 * again, the card falls back to the manual Start Docker button instead of
 * launching and retrying forever.
 */

const ENGINE_WAIT_MS = 120_000;
const ENGINE_POLL_MS = 2_000;
/** How long after an app's automatic attempt the next failure stays manual. */
export const DOCKER_AUTOSTART_COOLDOWN_MS = 5 * 60_000;

export const DOCKER_ENGINE_TIMEOUT_MESSAGE =
  'Docker Desktop is taking longer than expected to start. Try again once it finishes starting.';

export interface DockerAutostartDeps {
  /** Ask the host to open Docker Desktop. Rejects with a user-facing message. */
  launch: () => Promise<void>;
  /** True once the engine answers. A failed probe counts as not ready yet. */
  probe: () => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

const httpDeps: DockerAutostartDeps = {
  launch: async () => {
    const response = await fetch('/api/appstore/postiz-docker', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'launch' }),
    });
    if (response.ok) return;
    const payload = await response.json().catch(() => ({}));
    throw new Error(payload.error || 'Could not start Docker Desktop');
  },
  probe: async () => {
    const response = await fetch('/api/appstore/postiz-docker?probe=1').catch(() => null);
    const status = await response?.json().catch(() => null);
    return status?.dockerReady === true;
  },
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => Date.now(),
};

async function launchAndWait(deps: DockerAutostartDeps): Promise<void> {
  await deps.launch();
  const deadline = deps.now() + ENGINE_WAIT_MS;
  while (deps.now() < deadline) {
    await deps.sleep(ENGINE_POLL_MS);
    if (await deps.probe()) return;
  }
  throw new Error(DOCKER_ENGINE_TIMEOUT_MESSAGE);
}

/** Build the single-flight starter. Exported separately so a verifier can drive it. */
export function createDockerAutostart(deps: DockerAutostartDeps) {
  // One Docker Desktop, so one launch: a second app, or React remounting the
  // card, joins the wait already running rather than launching again.
  let inFlight: Promise<void> | null = null;
  const lastAttemptAt = new Map<string, number>();
  const retriedAttempt = new Map<string, Promise<void>>();

  return {
    /** Resolves when the engine is up, rejects with a message, or returns null when this app must go manual. */
    start(appId: string): Promise<void> | null {
      if (!inFlight) {
        const last = lastAttemptAt.get(appId);
        if (last !== undefined && deps.now() - last < DOCKER_AUTOSTART_COOLDOWN_MS) return null;
      }
      lastAttemptAt.set(appId, deps.now());
      // Cleared before any caller's continuation runs, so a retry that fails
      // straight away meets the cooldown instead of joining a finished attempt.
      inFlight ??= launchAndWait(deps).finally(() => { inFlight = null; });
      return inFlight;
    },
    /**
     * True for the first caller per app per attempt. The Store mounts one error
     * block on the card and another in its popup, and both are waiting on the
     * same attempt: only one of them may rerun the user's action.
     */
    claimRetry(appId: string, attempt: Promise<void>): boolean {
      if (retriedAttempt.get(appId) === attempt) return false;
      retriedAttempt.set(appId, attempt);
      return true;
    },
  };
}

export const dockerAutostart = createDockerAutostart(httpDeps);
