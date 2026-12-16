import fs from 'fs';

/**
 * Cortex developer guidance for a Codex thread, and whether a resumed thread
 * already holds it.
 *
 * Codex persists developer messages: the ones rendered from
 * `developerInstructions` and the ones added with `thread/inject_items`.
 * Re-injecting unchanged guidance on every resumed turn therefore adds one
 * more full copy to the model's context per turn.
 */

/** Last line of every guidance text Cortex sends, so it can be told apart from Codex's own developer messages. */
export const CORTEX_GUIDANCE_END = '[end of Cortex host guidance]';

export function cortexDeveloperGuidance(systemPrompt: string): string {
  return `${systemPrompt}\n\n${CORTEX_GUIDANCE_END}`;
}

const CHUNK_BYTES = 1024 * 1024;
const THREAD_READ_TIMEOUT_MS = 3_000;
const RELEVANT = [CORTEX_GUIDANCE_END, '"compacted"', '"thread_rolled_back"'].map((text) => Buffer.from(text));

function lastGuidanceIn(items: unknown[]): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index] as { type?: unknown; role?: unknown; content?: unknown } | null;
    if (item?.type !== 'message' || item.role !== 'developer' || !Array.isArray(item.content)) continue;
    for (let part = item.content.length - 1; part >= 0; part -= 1) {
      const text = (item.content[part] as { text?: unknown } | null)?.text;
      if (typeof text === 'string' && text.endsWith(CORTEX_GUIDANCE_END)) return text;
    }
  }
  return null;
}

/** What one rollout line says about the current guidance; undefined when it says nothing. */
function guidanceAt(line: Buffer): string | null | undefined {
  if (!RELEVANT.some((needle) => line.includes(needle))) return undefined;
  let row: { type?: unknown; payload?: any };
  try {
    row = JSON.parse(line.toString('utf8'));
  } catch {
    return null;
  }
  if (row.type === 'compacted') {
    // Compaction replaces the history: only what it carried over still counts.
    const history = row.payload?.replacement_history;
    return Array.isArray(history) ? lastGuidanceIn(history) : null;
  }
  if (row.type === 'event_msg' && row.payload?.type === 'thread_rolled_back') return null;
  if (row.type === 'response_item') return lastGuidanceIn([row.payload]) ?? undefined;
  return undefined;
}

/**
 * The newest Cortex guidance the model still sees according to this rollout
 * file, or null when that cannot be established. Reads backwards and stops at
 * the first decisive line.
 *
 * `rolloutPath` must be the thread's current file. After `thread/revert` Codex
 * continues in a new segment file and the older file still contains reverted
 * guidance; only the current segment is read, so that case answers null.
 */
export async function latestCortexGuidance(rolloutPath: string): Promise<string | null> {
  const file = await fs.promises.open(rolloutPath, 'r');
  try {
    let position = (await file.stat()).size;
    // Pieces of the line that straddles the chunk boundary, in file order.
    let tail: Buffer[] = [];
    while (position > 0) {
      const length = Math.min(CHUNK_BYTES, position);
      position -= length;
      const chunk = Buffer.alloc(length);
      const { bytesRead } = await file.read(chunk, 0, length, position);
      if (bytesRead !== length) return null;
      let end = length;
      for (let newline = chunk.lastIndexOf(10); newline >= 0; newline = end ? chunk.lastIndexOf(10, end - 1) : -1) {
        const piece = chunk.subarray(newline + 1, end);
        const found = guidanceAt(tail.length ? Buffer.concat([piece, ...tail]) : piece);
        if (found !== undefined) return found;
        tail = [];
        end = newline;
      }
      if (end) tail.unshift(chunk.subarray(0, end));
    }
    return tail.length ? guidanceAt(Buffer.concat(tail)) ?? null : null;
  } finally {
    await file.close();
  }
}

/**
 * Whether `guidance` must be injected before the next turn of this thread.
 * `readThread` is app-server `thread/read`, asked every time because a revert
 * moves the thread to another file. Any failure or timeout answers true: a duplicate
 * costs tokens, a missing injection runs the turn on stale guidance.
 */
export async function needsCortexGuidanceInjection(
  readThread: () => Promise<any>,
  guidance: string,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = await Promise.race([readThread(), new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), THREAD_READ_TIMEOUT_MS);
      timer.unref?.();
    })]);
    const rolloutPath = read?.thread?.path;
    if (typeof rolloutPath !== 'string' || !rolloutPath) return true;
    return (await latestCortexGuidance(rolloutPath)) !== guidance;
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}
