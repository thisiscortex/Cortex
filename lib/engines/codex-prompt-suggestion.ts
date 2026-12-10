import type { CodexHarnessProvider } from '@/lib/codex-harness-provider';
import {
  beginPromptSuggestion,
  cleanPromptSuggestion,
  setPromptSuggestionCancel,
  settlePromptSuggestion,
} from '@/lib/prompt-suggestions';

/**
 * Codex has no native next-message prediction yet (`thread/prediction/request`
 * answers "not implemented" through 0.171). `thread/sample` (experimental,
 * since 0.169) returns one model response on an ephemeral fork of the thread:
 * it reuses the thread's context and prompt cache and writes nothing to it.
 * Live test on 0.169: ~2.8 s, ~70% cached input, ~11 output tokens.
 */

export const CODEX_SUGGESTION_PROMPT = [
  'Predict the next message the user is most likely to send in this chat.',
  'Reply with only that message, written as the user, in the language the user writes in, at most 15 words, no quotes.',
  'If no next message is likely, reply with NONE.',
].join(' ');

/** Codex rejects a sample while the source turn is still settling. */
const NOT_IDLE_RETRIES = 3;
const NOT_IDLE_RETRY_MS = 400;

export interface CodexSampleClient {
  requestWithId(method: string, params: any): { id: number | null; result: Promise<any> };
  request(method: string, params: any): Promise<any>;
  isAlive(): boolean;
}

function isNotIdleError(error: unknown): boolean {
  const message = error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : '';
  return /must be idle/i.test(message);
}

const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.(); });

/**
 * Fire-and-forget: opens the session's suggestion slot and fills it from a
 * `thread/sample`. Never throws and never delays the turn result.
 */
export function startCodexPromptSuggestion(
  client: CodexSampleClient,
  provider: CodexHarnessProvider,
  threadId: string,
  turnId: string,
  lastUserMessage: string,
): void {
  // Only Codex is in scope; Meta and Local share the harness but are not verified.
  if (provider !== 'codex') return;
  let cancelled = false;
  const token = beginPromptSuggestion('codex', threadId, () => { cancelled = true; });
  void (async () => {
    let text: string | null = null;
    try {
      for (let attempt = 0; attempt <= NOT_IDLE_RETRIES && !cancelled; attempt += 1) {
        if (!client.isAlive()) break;
        const { id, result } = client.requestWithId('thread/sample', {
          threadId,
          expectedTurnId: turnId,
          prompt: CODEX_SUGGESTION_PROMPT,
          effort: 'low',
          disableMcp: true,
        });
        if (id !== null) {
          setPromptSuggestionCancel('codex', threadId, token, () => {
            cancelled = true;
            if (client.isAlive()) client.request('thread/sample/cancel', { requestId: id }).catch(() => {});
          });
        }
        try {
          const response = await result;
          text = cleanPromptSuggestion(response?.text, lastUserMessage);
          break;
        } catch (error) {
          if (!isNotIdleError(error) || attempt === NOT_IDLE_RETRIES) throw error;
          await wait(NOT_IDLE_RETRY_MS);
        }
      }
    } catch {
      // Older Codex (-32601), a non-root or ephemeral thread, a timeout or a
      // closed process: no suggestion, and nothing else is affected.
      text = null;
    }
    settlePromptSuggestion('codex', threadId, token, cancelled ? null : text);
  })();
}
