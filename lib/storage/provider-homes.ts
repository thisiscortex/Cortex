import path from 'node:path';
import {
  ANTIGRAVITY_BRAIN_DIR, ANTIGRAVITY_CLI_BRAIN_DIR, ANTIGRAVITY_CLI_CONVERSATIONS_DIR, ANTIGRAVITY_CLI_DIR,
  ANTIGRAVITY_IDE_BRAIN_DIR, ANTIGRAVITY_IDE_SESSIONS_DIR, ANTIGRAVITY_SESSIONS_DIR,
  GROK_CLI_HOME, GROK_CLI_SESSIONS_DIR, KIMI_CLI_HOME, KIMI_CLI_SESSIONS_DIR,
  LOCAL_CODEX_HOME, LOCAL_CODEX_SESSIONS_DIR, LOCAL_LLM_DIR,
  META_CODEX_HOME, META_CODEX_SESSIONS_DIR, META_MODEL_API_DIR,
} from '@/lib/paths';
import type { ProviderHome } from './plan';

/**
 * Where each provider other than Claude and Codex keeps its own data. Meta and
 * Local run on an isolated Codex home inside Cortex's state folder, so their
 * whole folder is counted here and not again under Runtime.
 */
export function providerHomes(): ProviderHome[] {
  const antigravityRoots = [path.dirname(ANTIGRAVITY_SESSIONS_DIR), path.dirname(ANTIGRAVITY_IDE_SESSIONS_DIR), ANTIGRAVITY_CLI_DIR];
  return [
    {
      provider: 'meta',
      sessionDirs: [META_CODEX_SESSIONS_DIR],
      otherParents: [{ dir: META_CODEX_HOME, skip: ['sessions'] }, { dir: META_MODEL_API_DIR, skip: ['codex-home'] }],
    },
    {
      provider: 'local',
      sessionDirs: [LOCAL_CODEX_SESSIONS_DIR],
      otherParents: [{ dir: LOCAL_CODEX_HOME, skip: ['sessions'] }, { dir: LOCAL_LLM_DIR, skip: ['codex-home'] }],
    },
    {
      provider: 'antigravity',
      sessionDirs: [
        ANTIGRAVITY_SESSIONS_DIR, ANTIGRAVITY_BRAIN_DIR, ANTIGRAVITY_IDE_SESSIONS_DIR, ANTIGRAVITY_IDE_BRAIN_DIR,
        ANTIGRAVITY_CLI_CONVERSATIONS_DIR, ANTIGRAVITY_CLI_BRAIN_DIR,
      ],
      otherParents: antigravityRoots.map((dir) => ({ dir, skip: ['conversations', 'brain'] })),
    },
    {
      provider: 'grok',
      sessionDirs: [GROK_CLI_SESSIONS_DIR],
      otherParents: [{ dir: GROK_CLI_HOME, skip: ['sessions'] }],
    },
    {
      provider: 'kimi',
      sessionDirs: [KIMI_CLI_SESSIONS_DIR],
      otherParents: [{ dir: KIMI_CLI_HOME, skip: ['sessions'] }],
    },
  ];
}
