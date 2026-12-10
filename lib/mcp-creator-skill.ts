import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { CLAUDE_SKILLS_DIR, CODEX_SKILLS_DIR, META_CODEX_SKILLS_DIR, SCRIPTS_DIR, USER_MCPS_DIR } from './paths';

/**
 * The mcp-creator skill ships as a folder with sibling files (server template,
 * scripts/mcp-tool.mjs), so it is installed into the provider skill roots
 * rather than served as a Cortex capability guide, which never hands the model
 * a path. Mirrors lib/obsidian-skills.ts: a marker file records ownership and
 * bundle version, and a same-named skill the user owns is never overwritten.
 */
export const MCP_CREATOR_SKILL_NAME = 'mcp-creator';
export const MCP_CREATOR_MARKER = '.cortex-mcp-creator';
const CONFIG_FILE = 'config.json';

function bundleDir(): string {
  return path.join(SCRIPTS_DIR, 'mcp-creator', 'skills', MCP_CREATOR_SKILL_NAME);
}

function listFiles(dir: string, base = dir): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full)];
  }).sort();
}

// Content hash of the bundle. The products sharing the skill roots (Cortex,
// W3I) write different config.json paths, so the path is deliberately not part
// of the version: otherwise each product would reinstall the copy on every run.
function bundleVersion(source: string): string {
  const hash = crypto.createHash('sha256');
  for (const file of listFiles(source)) {
    hash.update(file);
    hash.update(fs.readFileSync(path.join(source, file)));
  }
  return hash.digest('hex').slice(0, 16);
}

export function installMcpCreatorSkill(skillsRoot: string): 'installed' | 'current' | 'user-owned' | 'missing-bundle' {
  const source = bundleDir();
  if (!fs.existsSync(path.join(source, 'SKILL.md'))) return 'missing-bundle';
  const target = path.join(skillsRoot, MCP_CREATOR_SKILL_NAME);
  const markerFile = path.join(target, MCP_CREATOR_MARKER);
  const version = bundleVersion(source);
  if (fs.existsSync(target)) {
    if (!fs.existsSync(markerFile)) return 'user-owned';
    if (fs.readFileSync(markerFile, 'utf8').trim() === version) {
      writeConfig(target);
      return 'current';
    }
    fs.rmSync(target, { recursive: true, force: true });
  }
  fs.mkdirSync(skillsRoot, { recursive: true });
  fs.cpSync(source, target, { recursive: true });
  writeConfig(target);
  fs.writeFileSync(markerFile, `${version}\n`, 'utf8');
  return 'installed';
}

// Fallback root for mcp-tool.mjs run outside an app session; inside a session
// the script prefers the CORTEX_DATA_DIR the host passes down.
function writeConfig(target: string): void {
  fs.writeFileSync(path.join(target, CONFIG_FILE), `${JSON.stringify({ userMcpsDir: USER_MCPS_DIR }, null, 2)}\n`, 'utf8');
}

let ensured = false;

/** Idempotent; failures are logged and never block the caller. */
export function ensureMcpCreatorSkill(): void {
  if (ensured) return;
  ensured = true;
  for (const root of [CLAUDE_SKILLS_DIR, CODEX_SKILLS_DIR, META_CODEX_SKILLS_DIR]) {
    try {
      installMcpCreatorSkill(root);
    } catch (error) {
      console.warn('[mcp-creator] could not install skill', { root, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
