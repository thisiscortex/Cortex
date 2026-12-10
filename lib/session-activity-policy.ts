import type { EngineKind } from '@/lib/engines/types';

export const PERSISTED_ACTIVE_TURN_PROVIDERS: Record<EngineKind, boolean> = {
  claude: false,
  codex: true,
  meta: true,
  local: true,
  antigravity: false,
  grok: false,
  kimi: false,
};
