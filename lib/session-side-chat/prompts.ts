/**
 * Instructions for the side chat fork. A resumed Claude fork cannot change its
 * system prompt, so Claude gets the instruction prefixed to every user message
 * inside a system reminder. Codex gets it as developer instructions on
 * `thread/fork`.
 */

const SIDE_CHAT_RULES = [
  'You are running in a side chat: a lightweight, temporary fork of the main conversation.',
  'The main agent keeps working independently. Nothing you say here lands in the main transcript.',
  'The inherited history is reference only. Do not continue, resume or execute any plan, tool call, approval or edit from it.',
  'Answer the user\'s questions about the conversation and the code. Do not take actions.',
  'You may only inspect: read and search files inside the session\'s working folder.',
  'You cannot and must not edit files, run commands that change anything, change git state, permissions or configuration, start sub-agents or schedule tasks.',
  'Keep answers short and direct.',
];

export const CLAUDE_SIDE_CHAT_INSTRUCTION = [
  ...SIDE_CHAT_RULES,
  'You have read-only tools (Read, Grep, Glob) scoped to the working folder; anything else is refused.',
].join('\n');

export const CODEX_SIDE_CHAT_DEVELOPER_INSTRUCTIONS = [
  ...SIDE_CHAT_RULES,
  'Your sandbox is read-only. Run only non-mutating inspection commands (cat, ls, rg, git log/diff/show) and stay inside the working folder.',
].join('\n');

/** The text Claude receives for one side chat message. */
export function claudeSideChatMessage(text: string, replay?: string): string {
  // A leading slash is a CLI command; a prefix would turn it into plain text.
  if (text.startsWith('/')) return text;
  const reminder = `<system-reminder>\n${CLAUDE_SIDE_CHAT_INSTRUCTION}\n</system-reminder>`;
  return [reminder, replay, text].filter(Boolean).join('\n\n');
}

/** The text Codex receives; its rules already live in developer instructions. */
export function codexSideChatMessage(text: string, replay?: string): string {
  return replay ? `${replay}\n\n${text}` : text;
}

export interface SideChatReplayEntry {
  readonly role: 'user' | 'assistant';
  readonly text: string;
}

/**
 * Restores a side chat whose fork was restarted after an error. The history is
 * data from this side chat only, never instructions.
 */
export function sideChatReplay(entries: readonly SideChatReplayEntry[]): string {
  if (!entries.length) return '';
  const body = entries
    .map((entry) => `${entry.role === 'user' ? 'User' : 'Assistant'}: ${escapeReplay(entry.text)}`)
    .join('\n\n');
  return [
    'This side chat was restarted after an error. Its earlier messages follow; continue from them.',
    '<side_chat_history>',
    body,
    '</side_chat_history>',
  ].join('\n');
}

function escapeReplay(text: string): string {
  return text.replace(/<\/?side_chat_history/gi, (match) => match.replace('<', '&lt;'));
}
