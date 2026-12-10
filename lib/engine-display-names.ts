import type { EngineKind } from '@/lib/engines/types';

export const ENGINE_DISPLAY_NAMES: Record<EngineKind, string> = {
  claude: 'Claude',
  codex: 'Codex',
  meta: 'Meta',
  local: 'Local',
  antigravity: 'Antigravity',
  grok: 'Grok',
  kimi: 'Kimi',
};
