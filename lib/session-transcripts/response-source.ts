import fs from 'node:fs';
import path from 'node:path';
import type { Engine, EngineKind } from '@/lib/engines/types';
import { codexThreadNames, codexThreadNamesVerified } from '@/lib/engines/codex-thread-names';
import { CODEX_SESSIONS_DIR, LOCAL_CODEX_SESSIONS_DIR, META_CODEX_SESSIONS_DIR } from '@/lib/paths';
import { cortexTurnEndedAtForSession } from '@/lib/turn-control-registry';
import { claudeTranscriptRevision } from './claude-observation';

const codexHomes: Record<EngineKind, string | null> = {
  codex: path.dirname(CODEX_SESSIONS_DIR),
  meta: path.dirname(META_CODEX_SESSIONS_DIR),
  local: path.dirname(LOCAL_CODEX_SESSIONS_DIR),
  claude: null,
  antigravity: null,
  grok: null,
  kimi: null,
};

/** Validate retained inactive bytes without requiring a resident parsed object. */
export function sessionResponseSource(provider: EngineKind, engine: Engine, slug: string, sessionId: string) {
  const home = codexHomes[provider];
  // Other engines have no qualified cheap revision authority here.
  if (!home && provider !== 'claude') return null;
  try {
    const filePath = engine.getSessionFilePath?.(slug, sessionId);
    if (!filePath) return null;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const revision = claudeTranscriptRevision(stat);
    const indexedTitle = home ? codexThreadNames(home).get(sessionId) ?? null : null;
    // Last-good display names cannot certify an unchanged HTTP representation.
    if (home && !codexThreadNamesVerified(home)) return null;
    const endedAt = provider === 'claude' ? cortexTurnEndedAtForSession(provider, sessionId) : null;
    return { revision, version: JSON.stringify([filePath, revision, indexedTitle, endedAt]) };
  } catch {
    return null;
  }
}
