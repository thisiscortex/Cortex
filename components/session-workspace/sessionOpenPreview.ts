import type { ChatMessage } from '@/lib/types';
import { forgetWorkerHistory, readWorkerHistoryMessages } from './workerTranscriptHistoryCache';
import { fetchWorkerPage } from './workerPageRequest';

// Renderer-memory only: at most four complete, byte-bounded worker pages.
// A preview is display data, never authority for Send, settings or lifecycle.
const previews = new Map<string, { messages: ChatMessage[]; at: number }>();
const MAX_PREVIEWS = 4;
const MAX_AGE_MS = 60_000;
const OPENING_PREVIEW_ATTEMPTS = 3;
const OPENING_PREVIEW_RETRY_MS = 75;

export function readSessionOpenPreview(url: string): ChatMessage[] | null {
  const history = readWorkerHistoryMessages(url);
  if (history) return history;
  const entry = previews.get(url);
  if (!entry) return null;
  previews.delete(url);
  if (Date.now() - entry.at > MAX_AGE_MS) return null;
  previews.set(url, entry);
  return entry.messages;
}

export function rememberSessionOpenPreview(url: string, messages: ChatMessage[]): void {
  previews.delete(url);
  previews.set(url, { messages, at: Date.now() });
  while (previews.size > MAX_PREVIEWS) previews.delete(previews.keys().next().value!);
}

export function forgetSessionOpenPreview(url: string): void {
  forgetWorkerHistory(url);
  previews.delete(url);
}

/** A writer can invalidate the first display-only tail exactly as the session
 * is opened. Retry only a bodyless 204; canonical paging, lifecycle and Send
 * authority continue independently and are never inferred from this result.
 */
export async function fetchOpeningSessionPreview(
  url: string,
  signal: AbortSignal,
  fetchPage: typeof fetchWorkerPage = fetchWorkerPage,
): Promise<ChatMessage[] | null> {
  for (let attempt = 0; attempt < OPENING_PREVIEW_ATTEMPTS; attempt += 1) {
    const response = await fetchPage(`${url}&preview=1`, signal);
    if (response.ok && response.status !== 204) {
      const value = await response.json().catch(() => null);
      return value?.kind === 'opening-preview' && Array.isArray(value.messages) && value.messages.length
        ? value.messages as ChatMessage[] : null;
    }
    if (response.status !== 204 || attempt === OPENING_PREVIEW_ATTEMPTS - 1) return null;
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        reject(new DOMException('Session navigation cancelled', 'AbortError'));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, OPENING_PREVIEW_RETRY_MS * (attempt + 1));
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
  }
  return null;
}

/** An external writer can append between stat and read. Keep observing instead
 * of turning that expected race into a permanent opening error. Navigation owns
 * the signal and cancels both the fetch and bounded retry delay.
 */
export async function fetchOpeningWorkerPage(url: string, signal: AbortSignal): Promise<Response> {
  while (!signal.aborted) {
    const response = await fetchWorkerPage(url, signal);
    if (response.status !== 409) return response;
    const error = await response.clone().json().catch(() => null);
    if (error?.code !== 'page_source_changed') return response;
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        reject(new DOMException('Session navigation cancelled', 'AbortError'));
      };
      const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, 1000);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
  }
  throw new DOMException('Session navigation cancelled', 'AbortError');
}
