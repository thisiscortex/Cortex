/**
 * Classifies the two provider limits a chat can recover from by itself, so a
 * failed turn shows a next step under the transcript instead of the full error
 * card. They have different causes: `context_window_exceeded` is about this
 * conversation's size (compact it), `model_overloaded` is the provider's own
 * servers (retry, or pick another model).
 */

export const CONTEXT_WINDOW_EXCEEDED_CODE = 'context_window_exceeded';
export const MODEL_OVERLOADED_CODE = 'model_overloaded';

export type TurnLimitCode = typeof CONTEXT_WINDOW_EXCEEDED_CODE | typeof MODEL_OVERLOADED_CODE;

// Codex rollouts: "Codex ran out of room in the model's context window…".
// Claude Code: "Prompt is too long[ · automatic compaction failed: …]".
const CONTEXT_FAILURE = new RegExp([
  String.raw`ran out of room in the model's context window`,
  String.raw`\bprompt is too long\b`,
  String.raw`^conversation too long\b`,
  String.raw`\bautocompact is thrashing\b`,
  String.raw`\bcontext_(?:length|window)_exceeded\b`,
  String.raw`exceed(?:s|ed)? (?:the |this model's )?context (?:window|limit)`,
].join('|'), 'i');

// Codex: "Selected model is at capacity. Please try a different model.".
// Claude Code: "API Error: 529 Overloaded…", "Repeated 529 Overloaded errors",
// "Opus is experiencing high load, please use /model to switch to Sonnet".
const CAPACITY_FAILURE = new RegExp([
  String.raw`\bselected model is at capacity\b`,
  String.raw`\bAPI Error: 529\b`,
  String.raw`\brepeated 529\b`,
  String.raw`\boverloaded_error\b`,
  String.raw`\bserver_(?:is_)?overloaded\b`,
  String.raw`\bis experiencing high load\b`,
  String.raw`\bserver is temporarily limiting requests\b`,
].join('|'), 'i');

export function turnLimitCodeFromMessage(message: unknown): TurnLimitCode | undefined {
  if (typeof message !== 'string') return undefined;
  const text = message.trim();
  if (CONTEXT_FAILURE.test(text)) return CONTEXT_WINDOW_EXCEEDED_CODE;
  if (CAPACITY_FAILURE.test(text)) return MODEL_OVERLOADED_CODE;
  return undefined;
}

/** `codexErrorInfo` from the app-server's `TurnError` (camelCase enum). */
export function turnLimitCodeFromCodexInfo(info: unknown): TurnLimitCode | undefined {
  if (info === 'contextWindowExceeded') return CONTEXT_WINDOW_EXCEEDED_CODE;
  if (info === 'serverOverloaded') return MODEL_OVERLOADED_CODE;
  return undefined;
}

export function isTurnLimitCode(code: unknown): code is TurnLimitCode {
  return code === CONTEXT_WINDOW_EXCEEDED_CODE || code === MODEL_OVERLOADED_CODE;
}
