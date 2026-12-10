import type { EngineKind } from '@/lib/engines/types';

export const SESSION_RENAME_USES_DISPLAY_STORE: Record<EngineKind, boolean> = {
  claude: false,
  codex: false,
  meta: false,
  local: true,
  antigravity: true,
  grok: true,
  kimi: true,
};

export const SESSION_RENAME_CAN_RESET: Record<EngineKind, boolean> = {
  claude: true,
  codex: false,
  meta: false,
  local: true,
  antigravity: true,
  grok: true,
  kimi: true,
};
