import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineKind } from '@/lib/engines/types';
import {
  ANTIGRAVITY_CLI_CONVERSATIONS_DIR,
  ANTIGRAVITY_BRAIN_DIR,
  ANTIGRAVITY_IDE_BRAIN_DIR,
  ANTIGRAVITY_IDE_SESSIONS_DIR,
  ANTIGRAVITY_SESSIONS_DIR,
  CODEX_SESSIONS_DIR,
  GROK_CLI_SESSIONS_DIR,
  KIMI_CLI_SESSIONS_DIR,
  LOCAL_CODEX_SESSIONS_DIR,
  META_CODEX_SESSIONS_DIR,
  PROJECTS_DIR,
} from '@/lib/paths';

const productionHomes: Record<EngineKind, () => string> = {
  claude: () => PROJECTS_DIR,
  codex: () => CODEX_SESSIONS_DIR,
  meta: () => META_CODEX_SESSIONS_DIR,
  local: () => LOCAL_CODEX_SESSIONS_DIR,
  antigravity: () => ANTIGRAVITY_CLI_CONVERSATIONS_DIR,
  grok: () => GROK_CLI_SESSIONS_DIR,
  kimi: () => KIMI_CLI_SESSIONS_DIR,
};

const testLeaves: Record<EngineKind, readonly string[]> = {
  claude: ['claude', 'projects'],
  codex: ['codex', 'sessions'],
  meta: ['meta', 'sessions'],
  local: ['local', 'sessions'],
  antigravity: ['antigravity', 'conversations'],
  grok: ['grok', 'sessions'],
  kimi: ['kimi', 'sessions'],
};

function isolatedTestRoot(): string | null {
  if (process.env.CORTEX_SESSION_CATALOG_TEST_MODE !== '1') return null;
  const configured = process.env.CORTEX_SESSION_CATALOG_TEST_ROOT;
  if (!configured || !path.isAbsolute(configured)) throw new Error('The session catalog test root must be absolute.');
  const leaf = fs.lstatSync(configured);
  if (!leaf.isDirectory() || leaf.isSymbolicLink()) throw new Error('The session catalog test root must be a regular directory.');
  const root = fs.realpathSync(configured);
  const temp = fs.realpathSync(os.tmpdir());
  const relative = path.relative(temp, root);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('The session catalog test root must be a dedicated child of the OS temporary directory.');
  }
  return root;
}

/** Host-only provider metadata root. Renderer input never selects this path. */
export function sessionCatalogProviderHome(provider: EngineKind): string {
  const testRoot = isolatedTestRoot();
  return path.resolve(testRoot ? path.join(testRoot, ...testLeaves[provider]) : productionHomes[provider]());
}

export function sessionCatalogAntigravityImportedHomes(): {
  readonly agentSessionsDir: string;
  readonly agentBrainDir: string;
  readonly ideSessionsDir: string;
  readonly ideBrainDir: string;
} {
  const testRoot = isolatedTestRoot();
  return testRoot ? {
    agentSessionsDir: path.resolve(testRoot, 'antigravity-agent', 'conversations'),
    agentBrainDir: path.resolve(testRoot, 'antigravity-agent', 'brain'),
    ideSessionsDir: path.resolve(testRoot, 'antigravity-ide', 'conversations'),
    ideBrainDir: path.resolve(testRoot, 'antigravity-ide', 'brain'),
  } : {
    agentSessionsDir: ANTIGRAVITY_SESSIONS_DIR,
    agentBrainDir: ANTIGRAVITY_BRAIN_DIR,
    ideSessionsDir: ANTIGRAVITY_IDE_SESSIONS_DIR,
    ideBrainDir: ANTIGRAVITY_IDE_BRAIN_DIR,
  };
}
