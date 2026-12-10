import fs from 'fs';
import path from 'path';
import os from 'os';
import type { EngineKind } from './engines/types';
import { metaAccessMode } from './meta-model-api/access-mode';
import { COMMAND_SKILLS_REGISTRY_FILE, listCommandSkillDefinitions } from './command-skills';
import {
  CLAUDE_INSTALLED_PLUGINS_FILE,
  CLAUDE_SKILLS_DIR,
  CODEX_PLUGINS_CACHE_DIR,
  CODEX_SKILLS_DIR,
  META_CODEX_PLUGINS_CACHE_DIR,
  META_CODEX_SKILLS_DIR,
  SCRIPTS_DIR,
} from './paths';

/**
 * Discovers the native skills each provider's CLI ships on disk, so Cortex's
 * composer can offer the same `/skill` picker the native tools do. It also
 * includes Cortex's project registry stubs; those are installed lazily into the
 * active provider's native skill dir when the user first sends `/<name>`.
 */
export type SkillSource = 'system' | 'personal' | 'user' | 'project';

export interface Skill {
  name: string;
  description: string;
  // Codex's `metadata.short-description`, used as the compact menu subtitle when
  // present. Claude skills don't set it, so it falls back to `description`.
  shortDescription?: string;
  source: SkillSource;
  provider: EngineKind;
  path: string;
}

// A skill dir + how to tag it, resolved per provider below.
interface SkillRoot {
  dir: string;
  source: SkillSource;
  // When true, only direct-child `<dir>/<name>/SKILL.md` entries are read (used
  // for Codex's flat system/user skill folders). Otherwise the dir is walked
  // recursively (plugin caches nest skills several levels deep).
  flat?: boolean;
  // Child dir names to skip for a flat root (e.g. Codex's `.system`, which is a
  // separate root of its own).
  exclude?: string[];
}

const CACHE_TTL_MS = 5000;
const cache = new Map<string, { at: number; skills: Skill[] }>();

/** Native installers may add/remove skills during an App Store operation. */
export function invalidateNativeSkillsCache(): void {
  cache.clear();
}

export function listSkills(provider: EngineKind): Skill[] {
  const cacheKey = provider === 'meta' ? `${provider}:${metaAccessMode()}` : provider;
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.skills;
  const skills = dedupe([...rootsFor(provider).flatMap((root) => readRoot(provider, root)), ...commandSkillStubs(provider)]);
  cache.set(cacheKey, { at: Date.now(), skills });
  return skills;
}

function rootsFor(provider: EngineKind): SkillRoot[] {
  if (provider === 'antigravity') return [
    { dir: path.join(SCRIPTS_DIR, 'mcp-creator', 'skills'), source: 'system', flat: true },
    { dir: path.join(os.homedir(), '.gemini', 'config', 'skills'), source: 'user', flat: true },
  ];
  if (provider === 'meta' && metaAccessMode() === 'subscription') return [{
    dir: path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'muse', 'skills'), source: 'user', flat: true,
  }];
  if (provider === 'grok' || provider === 'kimi') return [];
  if (provider === 'codex' || provider === 'meta' || provider === 'local') {
    const skillDir = provider === 'meta' ? META_CODEX_SKILLS_DIR : CODEX_SKILLS_DIR;
    const pluginsDir = provider === 'meta' ? META_CODEX_PLUGINS_CACHE_DIR : CODEX_PLUGINS_CACHE_DIR;
    return [
      // Meta resolves these from its isolated CODEX_HOME; it never scans or
      // writes the user's normal Codex roots.
      { dir: path.join(skillDir, '.system'), source: 'system', flat: true },
      { dir: skillDir, source: 'user', flat: true, exclude: ['.system'] },
      // Codex's shared native package root. Isolated Meta/Local harnesses must
      // not acquire user-wide packages merely because they share this reader.
      ...(provider === 'codex' ? [{ dir: path.join(os.homedir(), '.agents', 'skills'), source: 'user' as const, flat: true }] : []),
      // Plugin-provided ("Personal") skills, nested under cache/<mp>/<plugin>/<ver>/skills.
      { dir: pluginsDir, source: 'personal' },
    ];
  }
  // Claude: only skills that are actually available in a session — the user's
  // own skills plus the skills of *installed* plugins. Never the marketplace
  // catalog (which lists downloadable-but-not-installed plugins like /playground).
  return [{ dir: CLAUDE_SKILLS_DIR, source: 'user', flat: true }, ...installedClaudePluginRoots()];
}

// Reads ~/.claude/plugins/installed_plugins.json and returns a skills root per
// installed plugin version, using each entry's authoritative installPath.
function installedClaudePluginRoots(): SkillRoot[] {
  let data: { plugins?: Record<string, unknown> };
  try {
    data = JSON.parse(fs.readFileSync(CLAUDE_INSTALLED_PLUGINS_FILE, 'utf8'));
  } catch {
    return [];
  }
  const roots: SkillRoot[] = [];
  for (const entries of Object.values(data.plugins ?? {})) {
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const installPath = entry && typeof entry === 'object' ? (entry as { installPath?: unknown }).installPath : null;
      if (typeof installPath === 'string') {
        roots.push({ dir: path.join(installPath, 'skills'), source: 'personal', flat: true });
      }
    }
  }
  return roots;
}

function readRoot(provider: EngineKind, root: SkillRoot): Skill[] {
  const files = root.flat ? flatSkillFiles(root) : walkSkillFiles(root.dir);
  const skills: Skill[] = [];
  for (const file of files) {
    const skill = parseSkillFile(provider, file, root.source);
    if (skill) skills.push(skill);
  }
  return skills;
}

// Direct-child `<dir>/<name>/SKILL.md` files only.
function flatSkillFiles(root: SkillRoot): string[] {
  const out: string[] = [];
  for (const entry of readDir(root.dir)) {
    if (!entry.isDirectory() || root.exclude?.includes(entry.name)) continue;
    const file = path.join(root.dir, entry.name, 'SKILL.md');
    if (fs.existsSync(file)) out.push(file);
  }
  return out;
}

// Every SKILL.md anywhere under `dir`, with a depth cap so a stray deep tree
// can't stall the scan.
function walkSkillFiles(dir: string, depth = 0): string[] {
  if (depth > 8) return [];
  const out: string[] = [];
  for (const entry of readDir(dir)) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkSkillFiles(full, depth + 1));
    } else if (entry.name === 'SKILL.md') {
      out.push(full);
    }
  }
  return out;
}

function readDir(dir: string): fs.Dirent[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function parseSkillFile(provider: EngineKind, file: string, source: SkillSource): Skill | null {
  let content: string;
  try {
    content = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const fm = parseFrontmatter(content);
  // Fall back to the containing folder name so a skill without a `name:` still
  // shows up rather than silently vanishing.
  const name = fm.name || path.basename(path.dirname(file));
  if (!name) return null;
  return {
    name,
    description: fm.description || '',
    shortDescription: fm.shortDescription,
    source,
    provider,
    path: file,
  };
}

function commandSkillStubs(provider: EngineKind): Skill[] {
  if (provider !== 'claude' && provider !== 'codex' && provider !== 'meta' && provider !== 'local') return [];
  return listCommandSkillDefinitions().map((command) => ({
    name: command.name,
    description: `Use when the user invokes /${command.name} to ${command.description.toLowerCase()}.`,
    shortDescription: command.description,
    source: 'project',
    provider,
    path: `${COMMAND_SKILLS_REGISTRY_FILE}#${command.name}`,
  }));
}

/**
 * Minimal YAML-frontmatter reader for the flat `name` / `description` /
 * `requires` / `metadata.short-description` shape these SKILL.md files use.
 * Deliberately not a full YAML parser (no dependency — `bun install` is known
 * to hang here) and only understands single-line scalar values, quoted or bare.
 * Exported so `lib/cortex-skills/registry.ts` can reuse it for Cortex's own
 * capability SKILL.md files rather than duplicating the parser.
 */
export function parseFrontmatter(content: string): {
  name?: string;
  description?: string;
  shortDescription?: string;
  requires?: string;
} {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match) return {};
  const result: { name?: string; description?: string; shortDescription?: string; requires?: string } = {};
  let inMetadata = false;
  // A folded (`>`) or literal (`|`) block scalar whose value is the indented
  // lines that follow. Widely used for descriptions, and taking the rest of the
  // key's own line verbatim would make the description the single character
  // `>` — which is what a model gets told the skill is for.
  let block: { key: string; lines: string[] } | null = null;

  const closeBlock = (): void => {
    if (!block) return;
    // Folded joins with spaces, literal keeps the newlines. Either way the
    // common indent is the block's, not content, so each line is trimmed.
    const value = block.key.endsWith('|')
      ? block.lines.join('\n').trim()
      : block.lines.join(' ').replace(/\s+/g, ' ').trim();
    const key = block.key.slice(0, -1);
    if (value) {
      if (key === 'name') result.name = value;
      else if (key === 'description') result.description = value;
      else if (key === 'requires') result.requires = value;
    }
    block = null;
  };

  const lines = match[1].split(/\r?\n/);
  for (const line of lines) {
    const indented = /^\s/.test(line);
    if (block) {
      // A blank line inside a block scalar is content, not a terminator.
      if (indented || !line.trim()) {
        block.lines.push(line.trim());
        continue;
      }
      closeBlock();
    }
    if (!line.trim()) continue;
    if (inMetadata && indented) {
      const child = /^\s+([\w-]+):\s*(.*)$/.exec(line);
      if (child && child[1] === 'short-description') result.shortDescription = unquote(child[2]);
      continue;
    }
    inMetadata = false;
    const top = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (!top) continue;
    const [, key, rawValue] = top;
    const value = unquote(rawValue);
    // `>`/`|` optionally carry a chomping or indentation indicator (`>-`, `|2`).
    if (/^[>|][+-]?\d*$/.test(value)) {
      block = { key: `${key}${value[0]}`, lines: [] };
      continue;
    }
    if (key === 'name') result.name = value;
    else if (key === 'description') result.description = value;
    else if (key === 'requires') result.requires = value;
    else if (key === 'metadata' && !value) inMetadata = true;
  }
  closeBlock();
  return result;
}

export function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'") && trimmed[trimmed.length - 1] === trimmed[0]) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

// One entry per skill name; on collision keep the higher-priority source.
// Project entries are registry stubs for lazy install, so any real installed
// skill beats them.
const SOURCE_PRIORITY: Record<SkillSource, number> = { system: 0, personal: 1, user: 2, project: 3 };

function dedupe(skills: Skill[]): Skill[] {
  const byName = new Map<string, Skill>();
  for (const skill of skills) {
    const existing = byName.get(skill.name);
    if (!existing || SOURCE_PRIORITY[skill.source] < SOURCE_PRIORITY[existing.source]) {
      byName.set(skill.name, skill);
    }
  }
  return [...byName.values()].sort(
    (a, b) => SOURCE_PRIORITY[a.source] - SOURCE_PRIORITY[b.source] || a.name.localeCompare(b.name),
  );
}
