/**
 * Turn-level routing for messages that mention the AI Council.
 *
 * Under Codex's exec harness a tool description is only seen when the model
 * searches ALL_TOOLS for it, and the always-on index names guides, not tools.
 * A live Codex turn never reached `council_run` on its own, so when the user's
 * own words name the council, Cortex points at the tool up front.
 */
// Users name the feature by its English word whatever language they write in,
// so the whole word "council" is the trigger ("councilMembers" is not).
const COUNCIL_WORD = /\bcouncil\b/i;

export function mentionsCouncil(message: string): boolean {
  const text = message.replace(/```[\s\S]*?```|~~~[\s\S]*?~~~/g, '');
  return COUNCIL_WORD.test(text);
}

export const COUNCIL_INTENT_HINT = [
  'The user mentioned the AI Council: the local AI providers (Claude, Codex, Antigravity/Gemini, Grok, Kimi, Local)',
  'answer one question, rank each other blind, and a chairman synthesizes. When they want a question put to it,',
  'call mcp__cortex__council_run with the user\'s full task as query (omit members and chairman unless the user',
  'names them; this chat\'s provider chairs), keep calling council_operation_status with waitMs 25000 until it is',
  'terminal, then reply with the chairman\'s answer.',
].join(' ');
