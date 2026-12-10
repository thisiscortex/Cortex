import type { AppServerThreadTurn } from '@/lib/engines/codex-app-server';
import { materializeCodexAttachments, materializeCodexUserText } from '@/lib/session-transcripts/codex-host-policy';
import type { ChatMessage } from '@/lib/types';

export type CodexRewindTurnResult =
  | { readonly ok: true; readonly turnId: string }
  | { readonly ok: false; readonly reason: 'not_found' | 'ambiguous' | 'not_turn_start' | 'first_message' };

/** Whitespace-free visible text, so join and newline differences between the two views do not matter. */
function comparable(text: string): string {
  return text.replace(/\s+/g, '');
}

function visibleTurnText(text: string): string {
  const visible = materializeCodexUserText(text);
  return visible === null ? '' : comparable(materializeCodexAttachments(visible).text);
}

/**
 * Map the selected transcript user message to the provider turn it opened.
 * Codex turns carry no id the transcript shows, so the match is by visible
 * text, with the occurrence ordinal breaking ties between identical prompts.
 * It fails closed unless both views hold the same number of such prompts and
 * the match opens its turn (a steering message inside a turn cannot be cut).
 */
export function selectCodexRewindTurn(
  messages: readonly ChatMessage[],
  index: number,
  turns: readonly AppServerThreadTurn[],
): CodexRewindTurnResult {
  const key = comparable(messages[index]?.text || '');
  if (!key) return { ok: false, reason: 'not_found' };
  const transcript = messages.flatMap((message, position) => (
    message.role === 'user' && comparable(message.text) === key ? [position] : []
  ));
  const ordinal = transcript.indexOf(index);
  const provider = turns.flatMap((turn, turnIndex) => turn.userMessages.flatMap((text, messageIndex) => (
    visibleTurnText(text) === key ? [{ turnIndex, opensTurn: messageIndex === 0 }] : []
  )));
  if (ordinal < 0 || provider.length === 0) return { ok: false, reason: 'not_found' };
  if (provider.length !== transcript.length) return { ok: false, reason: 'ambiguous' };
  const match = provider[ordinal];
  if (!match.opensTurn) return { ok: false, reason: 'not_turn_start' };
  if (match.turnIndex === 0) return { ok: false, reason: 'first_message' };
  return { ok: true, turnId: turns[match.turnIndex].id };
}
