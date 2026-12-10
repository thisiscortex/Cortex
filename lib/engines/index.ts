import { loadSettings } from '@/lib/settings';
import { antigravityEngine } from './antigravity';
import { claudeEngine } from './claude';
import { codexEngine } from './codex';
import { grokEngine } from './grok';
import { kimiEngine } from './kimi';
import { localEngine } from './local';
import { metaEngine } from './meta';
import { ENGINE_KINDS, type Engine, type EngineKind } from './types';
import { withInstalledAppServices } from './installed-app-services';
import { withSessionMetadata } from '@/lib/session-metadata/engine';
import { withChatLock } from '@/lib/chat-lock/engine-policy';
import { withCatalogProjectLabels } from '@/lib/session-catalog/engine-labels';
import { withInstalledAppConversations } from './installed-app-conversations';

const ENGINES: Record<EngineKind, Engine> = {
  claude: claudeEngine, codex: codexEngine, meta: metaEngine, local: localEngine,
  antigravity: antigravityEngine, grok: grokEngine, kimi: kimiEngine,
};

export function getEngine(kind?: string | null): Engine {
  const selected = normalizeEngineKind(kind) || loadSettings().defaultProvider;
  return withChatLock(withCatalogProjectLabels(withInstalledAppConversations(withSessionMetadata(withInstalledAppServices(ENGINES[selected] ?? claudeEngine)))));
}

export function normalizeEngineKind(kind?: string | null): EngineKind | null {
  return ENGINE_KINDS.includes(kind as EngineKind) ? kind as EngineKind : null;
}

export { ENGINE_KINDS };
export type { EngineKind } from './types';
