import type { EngineKind } from '@/lib/engines/types';

/**
 * Providers whose sessions can be rewound in place (later turns removed from
 * the provider-owned history). The renderer hides Rewind for the rest.
 *
 * Claude cuts its CLI transcript. Codex and Meta (the Codex harness) use the
 * provider's own `thread/revert`, whose history segments the Codex rollout
 * reader resolves (lib/engines/codex-history-chain.ts).
 */
export const SESSION_REWIND_IN_PLACE: Record<EngineKind, boolean> = {
  claude: true,
  codex: true,
  meta: true,
  local: false,
  antigravity: false,
  grok: false,
  kimi: false,
};
