import { getDeskDiveBridge, type DeskDiveIdentity } from './deskDiveBridge';

/** Longest the send waits for DeskDive: resuming must never hold a message back. */
const RESUME_BUDGET_MS = 1500;

/**
 * DeskDive pauses itself whenever the user touches the mouse, even between two
 * turns, and a paused session rejects every call until the user resumes it.
 * Sending a message is that user intent, so the renderer resumes a *paused*
 * session just before the turn starts. A session the user stopped is left
 * alone (stop is an explicit choice), and the agent can never reach this path:
 * it only runs from the trusted renderer, through the same IPC as the Resume
 * button. Best effort: any failure just means the turn starts as before.
 */
export async function resumePausedDeskDive(identity: DeskDiveIdentity): Promise<boolean> {
  const bridge = getDeskDiveBridge();
  if (!bridge) return false;
  const attempt = (async () => {
    const session = await bridge.status(identity);
    if (!session?.running || session.state !== 'paused') return false;
    await bridge.resume(identity);
    return true;
  })().catch(() => false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), RESUME_BUDGET_MS); });
  try {
    return await Promise.race([attempt, budget]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
