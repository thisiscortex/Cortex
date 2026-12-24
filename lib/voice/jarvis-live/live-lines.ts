import type { ChatHudLine } from '@/lib/chat-hud';

/** Fired once a line is stored, so the chat view reads its voice history again. */
export const VOICE_HISTORY_CHANGED = 'cortex:voice-history-changed';
// Speech arrives word by word; a line is stored this often while it grows.
const SETTLE_MS = 400;

type Pending = ChatHudLine & { timestamp: number };

async function store({ returnTo, line, timestamp }: Pending): Promise<void> {
  const response = await fetch('/api/voice/jarvis-transcript', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ provider: returnTo.provider, slug: returnTo.slug, sessionId: returnTo.sessionId, line: { ...line, timestamp } }),
  }).catch(() => null);
  if (!response?.ok) return console.error('[jarvis-live] A line could not be added to the chat.');
  window.dispatchEvent(new CustomEvent(VOICE_HISTORY_CHANGED, { detail: { sessionId: returnTo.sessionId } }));
}

/** Writes the lines of a running Jarvis Live conversation into the chat, in the order they began. */
export function createLiveLineWriter(write: (said: Pending) => Promise<void> = store, settleMs = SETTLE_MS) {
  const started = new Map<string, number>();
  const waiting = new Map<string, Pending>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve();

  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const said of waiting.values()) queue = queue.then(() => write(said)).catch(() => {});
    waiting.clear();
    return queue;
  };

  return {
    add({ returnTo, line }: ChatHudLine) {
      const id = `jarvis-live:${line.id}`;
      // When it was first heard is where it belongs in the chat.
      if (!started.has(id)) started.set(id, Date.now());
      waiting.set(id, { returnTo, line: { ...line, id }, timestamp: started.get(id)! });
      timer ??= setTimeout(() => void flush(), settleMs);
    },
    flush,
  };
}
