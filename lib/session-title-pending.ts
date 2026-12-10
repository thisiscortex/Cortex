/**
 * Sessions whose generated title is still being written, so the renderer can
 * show a title skeleton instead of the raw first message.
 *
 * A first turn's `turn` event says a title is coming (`titlePending`); once
 * the turn ends, the route hands the naming job here and the renderer polls
 * `/api/session/title-pending` until the job settles. A settled job's title is
 * kept briefly so the poll can show it at once, without waiting for the
 * session catalog to pick the new name up. Process memory only: a restart
 * drops every entry, and the renderer falls back to the catalog's title.
 */

/** Longest a job can hold a session's skeleton, even if it never settles. */
const PENDING_TTL_MS = 90_000;
/** How long a settled job's title stays readable by the renderer's poll. */
const RESULT_TTL_MS = 60_000;

interface TitleJobEntry {
  readonly expiresAt: number;
  settled: boolean;
  title: string | null;
}

const jobs = new Map<string, TitleJobEntry>();

function key(provider: string, sessionId: string): string {
  return `${provider}:${sessionId}`;
}

/** Mark a session's title pending until `job` settles with the title it applied (or null). */
export function trackSessionTitleJob(provider: string, sessionId: string, job: Promise<string | null>): void {
  const id = key(provider, sessionId);
  const entry: TitleJobEntry = { expiresAt: Date.now() + PENDING_TTL_MS, settled: false, title: null };
  jobs.set(id, entry);
  void job.catch(() => null).then((title) => {
    if (jobs.get(id) !== entry) return;
    entry.settled = true;
    entry.title = title;
    setTimeout(() => { if (jobs.get(id) === entry) jobs.delete(id); }, RESULT_TTL_MS).unref?.();
  });
}

export interface SessionTitleStatus {
  /** Sessions whose job is still running. */
  readonly pending: string[];
  /** Titles applied by settled jobs; a settled session absent here keeps its catalog title. */
  readonly titles: Record<string, string>;
}

/** Title-job status for `sessionIds`; an unknown session is neither pending nor titled. */
export function sessionTitleStatus(provider: string, sessionIds: readonly string[]): SessionTitleStatus {
  const now = Date.now();
  const pending: string[] = [];
  const titles: Record<string, string> = {};
  for (const sessionId of sessionIds) {
    const entry = jobs.get(key(provider, sessionId));
    if (!entry) continue;
    if (entry.settled) {
      if (entry.title) titles[sessionId] = entry.title;
    } else if (entry.expiresAt > now) {
      pending.push(sessionId);
    } else {
      jobs.delete(key(provider, sessionId));
    }
  }
  return { pending, titles };
}
