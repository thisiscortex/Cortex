import type { ChildProcess } from 'node:child_process';
import { yieldHeldCodexThreadIfIdle } from '../engines/codex-held-threads';
import { requestPeerReleaseOfCodexThread } from '../engines/codex-held-thread-peers';

const THREAD_ID = /^[0-9a-z-]{8,80}$/i;

/**
 * A messenger worker resumes a contact or company session with `codex exec`,
 * which fails while Cortex keeps that same session warm because someone opened
 * it. Close the warm copy when it is idle (here or in another Cortex instance)
 * so the reply can go out; a session in active use stays open.
 */
export async function handleMessengerCodexRelease(child: ChildProcess, message: unknown): Promise<void> {
  if (!message || typeof message !== 'object') return;
  const data = message as Record<string, unknown>;
  if (data.type !== 'messenger-codex-release' || typeof data.requestId !== 'string' || data.requestId.length > 80) return;
  let ok = false;
  if (typeof data.threadId === 'string' && THREAD_ID.test(data.threadId)) {
    try {
      ok = await yieldHeldCodexThreadIfIdle(data.threadId, 'messenger_requested');
      // Not held here: another Cortex instance may hold it. requestPeer… is
      // false when nobody else does, which still leaves the writer free.
      if (ok) await requestPeerReleaseOfCodexThread(data.threadId);
    } catch {
      ok = false;
    }
  }
  if (child.connected) child.send({ type: 'messenger-codex-release-result', requestId: data.requestId, ok }, () => {});
}
