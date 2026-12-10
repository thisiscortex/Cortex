import { LOCKED_CHATS_PIN_HEADER } from './locked-chats-protocol';

/**
 * Renderer-memory session for ChatGPT's Locked chats, shared by every chat list
 * and the chat view. The account PIN lives here only (not in browser storage, a URL
 * or a log) and expires after ~60 s without use, like the ChatGPT app; each
 * request that uses it renews the window, so an open locked chat keeps working
 * while the user is active. Chats the user opened from the locked list are the
 * only ones that get the PIN attached.
 */
const IDLE_MS = 60_000;
const CONVERSATION_PATH = /^\/api\/codex\/conversation\/([^/?#]+)\/?$/;

let pin: string | null = null;
let allowed = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
const clearListeners = new Set<() => void>();

function arm() {
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => lockedChatsSession.clear(), IDLE_MS);
}

export const lockedChatsSession = {
  start(value: string) {
    pin = value;
    arm();
  },
  pin: () => pin,
  /** Chat ids that may carry the PIN: the ones currently shown in Locked chats. */
  allow(ids: string[]) {
    allowed = new Set(ids);
  },
  clear() {
    pin = null;
    allowed = new Set();
    if (timer !== null) clearTimeout(timer);
    timer = null;
    clearListeners.forEach((listener) => listener());
  },
  onClear(listener: () => void) {
    clearListeners.add(listener);
    return () => { clearListeners.delete(listener); };
  },
  /** Header for a same-origin conversation URL of an allowed locked chat. */
  headerFor(url: string): Record<string, string> | null {
    if (!pin) return null;
    const match = CONVERSATION_PATH.exec(url.split(/[?#]/)[0].replace(/^https?:\/\/[^/]+/, ''));
    if (!match || !allowed.has(decodeURIComponent(match[1]))) return null;
    arm();
    return { [LOCKED_CHATS_PIN_HEADER]: pin };
  },
};

/** `fetch` init with the PIN header added when `input` is an open locked chat. */
export function withLockedChatPin(input: RequestInfo | URL, init?: RequestInit): RequestInit | undefined {
  if (typeof input !== 'string' && !(input instanceof URL)) return init;
  const extra = lockedChatsSession.headerFor(String(input));
  if (!extra) return init;
  const headers = new Headers(init?.headers);
  for (const [name, value] of Object.entries(extra)) headers.set(name, value);
  return { ...init, headers };
}
