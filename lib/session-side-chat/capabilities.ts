import type { EngineKind } from '@/lib/engines/types';

/**
 * How each provider forks a session for a side chat, or null when it cannot.
 * The renderer hides the side chat for null providers.
 *
 * Claude: one long-lived `claude -p --resume --fork-session
 * --no-session-persistence` process with stream-json input. Codex and Meta
 * (the Codex harness): `thread/fork` with `ephemeral: true` on a dedicated
 * app-server connection kept for the side chat's lifetime.
 */
export type SessionSideChatMechanism = 'claude-fork' | 'codex-fork';

export const SESSION_SIDE_CHAT: Record<EngineKind, SessionSideChatMechanism | null> = {
  claude: 'claude-fork',
  codex: 'codex-fork',
  meta: 'codex-fork',
  local: null,
  antigravity: null,
  grok: null,
  kimi: null,
};
