import { getAccountantConfigSnapshot } from '../accountant-config';
import path from 'node:path';
import type { EngineKind } from '../engines/types';
import { listWhatsAppAccounts } from '../messengers/whatsapp-accounts';
import {
  SCRIPTS_DIR, PROJECTS_DIR, CODEX_SESSIONS_DIR, LOCAL_CODEX_SESSIONS_DIR,
  META_CODEX_SESSIONS_DIR, GROK_CLI_SESSIONS_DIR, KIMI_CLI_SESSIONS_DIR,
  ANTIGRAVITY_CLI_CONVERSATIONS_DIR, ANTIGRAVITY_CLI_BRAIN_DIR,
  ANTIGRAVITY_SESSIONS_DIR, ANTIGRAVITY_IDE_SESSIONS_DIR,
} from '../paths';

/**
 * Static SKILL.md files can't carry live state. Each entry here fills a
 * `{{dynamic}}` placeholder in that skill's body at render time, so live data
 * (e.g. the accountant snapshot) only ships to the model when it actually
 * fetches that skill, not on every turn.
 */
export const DYNAMIC_SECTIONS: Record<string, (origin: string) => string> = {
  'session-tools': () => Object.entries({
    claude: [PROJECTS_DIR], codex: [CODEX_SESSIONS_DIR],
    local: [LOCAL_CODEX_SESSIONS_DIR], meta: [META_CODEX_SESSIONS_DIR],
    grok: [GROK_CLI_SESSIONS_DIR], kimi: [KIMI_CLI_SESSIONS_DIR],
    antigravity: [ANTIGRAVITY_CLI_CONVERSATIONS_DIR, ANTIGRAVITY_CLI_BRAIN_DIR,
      ANTIGRAVITY_SESSIONS_DIR, ANTIGRAVITY_IDE_SESSIONS_DIR],
  } satisfies Record<EngineKind, readonly string[]>).map(([provider, roots]) => `- ${provider}: ${roots.map((root) => JSON.stringify(root)).join(', ')}`).join('\n'),
  'sites-hosting': () => `Bundled helpers (absolute paths, use literal argv):\n- Static files: ${JSON.stringify(path.join(SCRIPTS_DIR, 'sites', 'static-site.mjs'))}\n- Source push + package: ${JSON.stringify(path.join(SCRIPTS_DIR, 'sites', 'publish-source.mjs'))}`,
  accountant: () => {
    const current = JSON.stringify(
      { accounts: listWhatsAppAccounts().map((account) => {
        const snapshot = getAccountantConfigSnapshot(account.id);
        return {
          accountId: account.id,
          accountLabel: account.label,
          configExists: snapshot.configExists,
          companies: snapshot.companies,
          groups: snapshot.groups,
          errors: snapshot.errors,
        };
      }) },
      null,
      2,
    );
    return `<accountant_snapshot>${current}</accountant_snapshot>`;
  },
};
