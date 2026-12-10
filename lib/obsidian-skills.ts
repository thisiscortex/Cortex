import fs from 'fs';
import path from 'path';
import { OBSIDIAN_VAULT_DIR, SCRIPTS_DIR } from './paths';
import { DEFAULT_ENTITY_TYPES, DOC_KINDS } from './knowledge-graph/types';

/**
 * Per-session Obsidian capability, backed by the vendored kepano/obsidian-skills
 * (scripts/obsidian-skills). Agents drive the official `obsidian` CLI from their
 * own shell as the obsidian-cli skill describes; Cortex only makes the skills
 * visible, lets the CLI reach the running app, and describes its managed vault.
 */
export interface ObsidianSkillsSpec {
  /** Claude plugin root (holds .claude-plugin/plugin.json and skills/). */
  pluginDir: string;
  /** Vault guidance appended to the provider's system/developer instructions. */
  guidance: string;
}

// Written into every skill folder Cortex installs, so a same-named skill the
// user owns is never overwritten and a stale Cortex copy can be refreshed.
export const OBSIDIAN_SKILLS_MARKER = '.cortex-obsidian-skills';

// The vault Cortex manages is registered in Obsidian under its folder basename.
const KG_VAULT_NAME = path.basename(OBSIDIAN_VAULT_DIR);

export function obsidianSkillsSpec(): ObsidianSkillsSpec | null {
  const pluginDir = path.join(SCRIPTS_DIR, 'obsidian-skills');
  if (!fs.existsSync(path.join(pluginDir, 'skills', 'obsidian-cli', 'SKILL.md'))) return null;
  return { pluginDir, guidance: knowledgeGraphGuidance() };
}

// Authoritative description of the Cortex Knowledge Graph vault layout, built
// from the same constants the vault writer uses so it can't drift from reality.
function knowledgeGraphGuidance(): string {
  const entityFolders = DEFAULT_ENTITY_TYPES
    .map((type) => type.charAt(0).toUpperCase() + type.slice(1))
    .join(', ');
  return [
    '## Obsidian',
    'Obsidian access is enabled for this session. Use the obsidian-cli skill (the official `obsidian` CLI; the Obsidian app must be running) for vault operations, and the obsidian-markdown, obsidian-bases, and json-canvas skills when writing .md, .base, or .canvas files.',
    `Cortex's Knowledge Graph vault is named "${KG_VAULT_NAME}" (at ${OBSIDIAN_VAULT_DIR}); pass vault="${KG_VAULT_NAME}" unless the user names another vault.`,
    'Every graph note lives under the "Knowledge Graph/" folder, which has two sections:',
    `- "Knowledge Graph/Entities/<Type>/" holds one note per typed entity. Entity type folders: ${entityFolders}.`,
    `- "Knowledge Graph/Sources/<kind>/" holds notes extracted from raw material. Source kinds: ${DOC_KINDS.join(', ')}.`,
    'Notes cross-link with wikilinks; each source note lists the entities it mentions under a "## Entities" heading, and entity/source notes carry frontmatter (kg, id, type). Cortex regenerates these notes on sync, so keep that frontmatter intact.',
    'To describe the vault structure, run `obsidian folders` or `obsidian files` rather than inferring it from recents.',
  ].join('\n');
}

export function withObsidianGuidance(systemPrompt: string | undefined, spec: ObsidianSkillsSpec | null | undefined): string | undefined {
  if (!spec) return systemPrompt;
  return systemPrompt ? `${systemPrompt}\n\n${spec.guidance}` : spec.guidance;
}

/**
 * The `obsidian` CLI talks to the app over a Unix socket (~/.obsidian-cli.sock),
 * which Codex's workspace-write seatbelt blocks unless sandbox network access is
 * on; narrower `network.allow_unix_sockets` rules do not admit it. Read-only
 * (Plan) and full-access sandboxes ignore this setting.
 */
export function codexObsidianArgs(): string[] {
  return ['-c', 'sandbox_workspace_write.network_access=true'];
}

/**
 * Codex has no per-spawn skill root, so the installer puts the skills in
 * ~/.codex/skills. Cortex-owned isolated homes (such as Meta's) are not known to
 * the installer; copy the skills into those on demand instead.
 */
export function ensureObsidianSkillsInCodexHome(codexHome: string, spec: ObsidianSkillsSpec): void {
  const sourceRoot = path.join(spec.pluginDir, 'skills');
  const targetRoot = path.join(codexHome, 'skills');
  const version = readBundleVersion(spec.pluginDir);
  for (const name of fs.readdirSync(sourceRoot)) {
    const target = path.join(targetRoot, name);
    const markerFile = path.join(target, OBSIDIAN_SKILLS_MARKER);
    if (fs.existsSync(target)) {
      if (!fs.existsSync(markerFile)) continue; // user-owned skill with the same name
      if (fs.readFileSync(markerFile, 'utf8').trim() === version) continue;
      fs.rmSync(target, { recursive: true, force: true });
    }
    fs.mkdirSync(targetRoot, { recursive: true });
    fs.cpSync(path.join(sourceRoot, name), target, { recursive: true });
    fs.writeFileSync(markerFile, `${version}\n`, 'utf8');
  }
}

function readBundleVersion(pluginDir: string): string {
  try {
    return fs.readFileSync(path.join(pluginDir, 'UPSTREAM_COMMIT'), 'utf8').trim();
  } catch {
    return 'unknown';
  }
}
