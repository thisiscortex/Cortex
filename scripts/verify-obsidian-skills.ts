import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Static and filesystem proof for the Obsidian toggle's skills capability.
// A live turn additionally needs the Obsidian app running; see
// scripts/obsidian-skills/README.md.

const ROOT = process.cwd();
const BUNDLE = path.join(ROOT, 'scripts', 'obsidian-skills');
const SKILLS = ['json-canvas', 'obsidian-bases', 'obsidian-cli', 'obsidian-markdown'];

const {
  OBSIDIAN_SKILLS_MARKER,
  codexObsidianArgs,
  ensureObsidianSkillsInCodexHome,
  obsidianSkillsSpec,
  withObsidianGuidance,
} = await import('../lib/obsidian-skills');

// Bundle shape: a valid Claude plugin root whose skills carry frontmatter names.
const plugin = JSON.parse(fs.readFileSync(path.join(BUNDLE, '.claude-plugin', 'plugin.json'), 'utf8'));
assert.equal(plugin.name, 'obsidian');
assert.match(fs.readFileSync(path.join(BUNDLE, 'UPSTREAM_COMMIT'), 'utf8').trim(), /^[0-9a-f]{40}$/);
assert.deepEqual(fs.readdirSync(path.join(BUNDLE, 'skills')).sort(), SKILLS);
for (const skill of SKILLS) {
  const body = fs.readFileSync(path.join(BUNDLE, 'skills', skill, 'SKILL.md'), 'utf8');
  assert.match(body, new RegExp(`^---\\nname: ${skill}\\ndescription: .+`, 'm'), `${skill} frontmatter`);
}

const spec = obsidianSkillsSpec();
assert.ok(spec, 'obsidianSkillsSpec resolves the bundled plugin');
assert.equal(spec.pluginDir, BUNDLE);
assert.match(spec.guidance, /obsidian-cli skill/);
assert.match(spec.guidance, /Knowledge Graph\/Entities\/<Type>\//);
assert.equal(withObsidianGuidance(undefined, null), undefined);
assert.equal(withObsidianGuidance('host', null), 'host');
assert.equal(withObsidianGuidance(undefined, spec), spec.guidance);
assert.equal(withObsidianGuidance('host', spec), `host\n\n${spec.guidance}`);
assert.deepEqual(codexObsidianArgs(), ['-c', 'sandbox_workspace_write.network_access=true']);

// Engines: no MCP server remains, and each provider receives its skill wiring.
const claudeSource = fs.readFileSync(path.join(ROOT, 'lib', 'engines', 'claude.ts'), 'utf8');
assert.match(claudeSource, /\['--plugin-dir', obsidianSpec\.pluginDir\]/);
assert.match(claudeSource, /withObsidianGuidance\(systemPrompt, obsidianSpec\)/);
assert.doesNotMatch(claudeSource, /obsidian: \{ command:/);
const appServerSource = fs.readFileSync(path.join(ROOT, 'lib', 'engines', 'codex-app-server.ts'), 'utf8');
assert.match(appServerSource, /if \(options\.obsidian\) args\.push\(\.\.\.codexObsidianArgs\(\)\)/);
assert.match(appServerSource, /withObsidianGuidance\(hostSystemPrompt, obsidian\)/);
assert.equal(fs.existsSync(path.join(ROOT, 'scripts', 'obsidian-mcp')), false);

// Runtime copy into an isolated CODEX_HOME: installs, is idempotent, refreshes
// stale Cortex copies, and never touches a user-owned skill of the same name.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-obsidian-skills-'));
try {
  const userSkill = path.join(home, 'skills', 'json-canvas');
  fs.mkdirSync(userSkill, { recursive: true });
  fs.writeFileSync(path.join(userSkill, 'SKILL.md'), 'user-owned');

  ensureObsidianSkillsInCodexHome(home, spec);
  assert.equal(fs.readFileSync(path.join(userSkill, 'SKILL.md'), 'utf8'), 'user-owned');
  assert.equal(fs.existsSync(path.join(userSkill, OBSIDIAN_SKILLS_MARKER)), false);
  const cli = path.join(home, 'skills', 'obsidian-cli');
  assert.ok(fs.existsSync(path.join(cli, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(home, 'skills', 'obsidian-markdown', 'references', 'PROPERTIES.md')));

  fs.writeFileSync(path.join(cli, OBSIDIAN_SKILLS_MARKER), 'old-commit\n');
  fs.writeFileSync(path.join(cli, 'SKILL.md'), 'stale');
  ensureObsidianSkillsInCodexHome(home, spec);
  assert.notEqual(fs.readFileSync(path.join(cli, 'SKILL.md'), 'utf8'), 'stale');

  // The installer script shares the marker contract.
  const installerRoot = path.join(home, 'installer-skills');
  const install = spawnSync(process.execPath, [path.join(BUNDLE, 'install.mjs'), installerRoot], { encoding: 'utf8' });
  assert.equal(install.status, 0, install.stderr);
  const check = spawnSync(process.execPath, [path.join(BUNDLE, 'install.mjs'), '--check', installerRoot], { encoding: 'utf8' });
  assert.equal(check.status, 0, check.stdout);
  assert.deepEqual(fs.readdirSync(installerRoot).sort(), SKILLS);
} finally {
  fs.rmSync(home, { recursive: true, force: true });
}

console.log('Obsidian skills verification passed.');
