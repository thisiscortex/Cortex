import { createHash } from 'node:crypto';

export const DOPAMINE_PROVIDER_FOLDERS = { codex: 'plugins', claude: 'plugins-claude' } as const;
export const DOPAMINE_PLUGIN_TEMPLATE_FILES = ['mcp/launcher.mjs', 'skills/dopamine-trading/SKILL.md', '.mcp.json'] as const;

export function dopamineTemplateDigest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
