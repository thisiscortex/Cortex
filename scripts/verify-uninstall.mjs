#!/usr/bin/env node
// Hermetic proof for the macOS install footprint and uninstall.sh.
//
// Everything runs under a temporary HOME with a fake app bundle in a temporary
// Applications dir, so no real app, data dir, CLI or settings file is touched:
//   1. install.sh's footprint writer records identity + merges records across runs
//   2. uninstall.sh --dry-run changes nothing
//   3. uninstall.sh --keep-data removes the app and integrations, keeps data
//   4. uninstall.sh removes data; user-owned links/skills/hooks survive
//   5. a tampered footprint pointing outside the allowed shapes is refused
// Windows (uninstall.ps1) is syntax-checked when pwsh is available; its live
// proof needs a Windows host.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installSh = fs.readFileSync(path.join(root, 'install.sh'), 'utf8');
const uninstallSh = path.join(root, 'uninstall.sh');
const hookModule = path.join(root, 'electron', 'claude-desktop-hook-installer.js');

// The POSIX ladder below proves the macOS shell implementation. On Windows,
// run an equivalent disposable lifecycle against the real PowerShell
// uninstaller instead of assuming WSL or Git Bash is installed.
if (process.platform === 'win32') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-uninstall-win-'));
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  try {
    for (const product of ['Cortex', 'W3I']) {
      const home = path.join(base, product.toLowerCase(), 'home');
      const localAppData = path.join(home, 'AppData', 'Local');
      const roaming = path.join(home, 'AppData', 'Roaming');
      const temp = path.join(localAppData, 'Temp');
      const stateName = product === 'Cortex' ? '.cortex-ai-sessions' : '.cortex-ai-sessions-w3i';
      const data = path.join(home, stateName);
      const app = path.join(localAppData, 'Programs', product);
      const userData = path.join(roaming, product);
      const config = `${data}.env`;
      const env = {
        SystemRoot: process.env.SystemRoot,
        OS: 'Windows_NT',
        PATH: process.env.PATH,
        USERPROFILE: home,
        LOCALAPPDATA: localAppData,
        APPDATA: roaming,
        TEMP: temp,
        TMP: temp,
        CORTEX_DATA_DIR: data,
      };
      const seed = () => {
        for (const directory of [home, temp, data, app, userData]) fs.mkdirSync(directory, { recursive: true });
        fs.writeFileSync(path.join(app, `${product}.exe`), 'fixture');
        fs.writeFileSync(path.join(data, 'settings.json'), '{}');
        fs.writeFileSync(config, 'FIXTURE=1\n');
        fs.writeFileSync(path.join(userData, 'Preferences'), '{}');
        fs.writeFileSync(path.join(data, 'install-footprint.tsv'), [
          '# cortex-install-footprint v1',
          `product\t${product}`,
          `app\t${app}`,
          `data\t${data}`,
          `config\t${config}`,
          `userdata\t${userData}`,
          '',
        ].join('\n'));
      };
      const run = (...args) => spawnSync(powershell, [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'uninstall.ps1'),
        '-Yes', '-Product', product, ...args,
      ], { env, encoding: 'utf8' });

      seed();
      const before = fs.readdirSync(app).join(',');
      const dry = run('-DryRun');
      assert.equal(dry.status, 0, dry.stderr + dry.stdout);
      assert.match(dry.stdout, /dry run/i);
      assert.equal(fs.readdirSync(app).join(','), before, `${product} dry run changed the app directory`);
      assert.ok(fs.existsSync(path.join(data, 'settings.json')) && fs.existsSync(config), `${product} dry run changed data`);

      const keep = run('-KeepData');
      assert.equal(keep.status, 0, keep.stderr + keep.stdout);
      assert.equal(fs.existsSync(app), false, `${product} keep-data uninstall left the app`);
      assert.ok(fs.existsSync(path.join(data, 'settings.json')) && fs.existsSync(config) && fs.existsSync(userData), `${product} keep-data uninstall removed user state`);
      assert.equal(fs.existsSync(path.join(data, 'install-footprint.tsv')), false, `${product} keep-data uninstall left its footprint`);

      seed();
      const remove = run();
      assert.equal(remove.status, 0, remove.stderr + remove.stdout);
      assert.equal(fs.existsSync(app), false, `${product} full uninstall left the app`);
      assert.equal(fs.existsSync(data) || fs.existsSync(config) || fs.existsSync(userData), false, `${product} full uninstall left product state`);

      seed();
      const outside = path.join(base, 'outside', product);
      fs.mkdirSync(outside, { recursive: true });
      const footprint = path.join(data, 'install-footprint.tsv');
      fs.writeFileSync(footprint, fs.readFileSync(footprint, 'utf8').replace(`app\t${app}`, `app\t${outside}`));
      const tampered = run('-DryRun');
      assert.notEqual(tampered.status, 0, `${product} uninstaller accepted an app path outside LOCALAPPDATA\\Programs`);
      assert.ok(fs.existsSync(outside), `${product} tampered-footprint refusal removed an external path`);
      console.log(`✓ Windows ${product}: dry run, KeepData, Remove and external-footprint refusal`);
    }

    for (const file of ['uninstall.ps1', 'install.ps1']) {
      const escaped = path.join(root, file).replace(/'/g, "''");
      const parse = spawnSync(powershell, ['-NoProfile', '-Command',
        `$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${escaped}',[ref]$null,[ref]$e);if($e){$e|%{$_.ToString()};exit 1}`], { encoding: 'utf8' });
      assert.equal(parse.status, 0, `${file}: ${parse.stdout}${parse.stderr}`);
    }
    console.log('✓ uninstall.ps1 / install.ps1 parse');
    console.log('verify:uninstall passed');
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
  process.exit(0);
}

function extractFunctions(names) {
  return names.map((name) => {
    const start = installSh.indexOf(`${name}() {`);
    assert.ok(start >= 0, `install.sh lost ${name}()`);
    const end = installSh.indexOf('\n}\n', start);
    return installSh.slice(start, end + 3);
  }).join('\n');
}

// A bundle ID no real app uses: `defaults delete` on it touches only the fixture's plist path.
const BUNDLE_ID = 'com.example.cortex-uninstall-verify';

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-uninstall-'));
  const home = path.join(base, 'home');
  const apps = path.join(base, 'Applications');
  const data = path.join(home, '.cortex-ai-sessions');
  const app = path.join(apps, 'Cortex.app');
  const exe = path.join(app, 'Contents', 'MacOS', 'Cortex');
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  // Stand-in for Electron's Node mode: run the real hook module with node.
  fs.writeFileSync(exe, `#!/bin/sh\n[ "$ELECTRON_RUN_AS_NODE" = 1 ] || exit 3\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  const asarElectron = path.join(app, 'Contents', 'Resources', 'app.asar', 'electron');
  fs.mkdirSync(asarElectron, { recursive: true });
  fs.copyFileSync(hookModule, path.join(asarElectron, 'claude-desktop-hook-installer.js'));
  fs.writeFileSync(path.join(app, 'Contents', 'Resources', 'product-profile.json'), '{\n  "electronUserDataName": "Cortex"\n}\n');
  fs.writeFileSync(path.join(app, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string></dict></plist>
`);
  // Per-bundle-ID state macOS keeps outside userData.
  const prefs = path.join(home, 'Library', 'Preferences');
  fs.mkdirSync(prefs, { recursive: true });
  fs.writeFileSync(path.join(prefs, `${BUNDLE_ID}.plist`), '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict/></plist>\n');
  fs.writeFileSync(path.join(prefs, 'com.someone.else.plist'), 'x');
  fs.mkdirSync(path.join(home, 'Library', 'Caches', BUNDLE_ID), { recursive: true });
  fs.mkdirSync(path.join(data, 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(data, 'settings.json'), '{}');
  fs.copyFileSync(uninstallSh, path.join(data, 'uninstall.sh'));
  fs.writeFileSync(`${data}.env`, 'X=1\n');
  const userData = path.join(home, 'Library', 'Application Support', 'Cortex');
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(path.join(userData, 'Preferences'), '{}');
  // CLI links: one the installer made, one the user owns.
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.symlinkSync('/opt/fake/claude', path.join(bin, 'claude'));
  fs.symlinkSync('/opt/user/codex', path.join(bin, 'codex'));
  // Codex skills: one Cortex-owned (marker), one user-owned.
  const skills = path.join(home, '.codex', 'skills');
  fs.mkdirSync(path.join(skills, 'obsidian-cli'), { recursive: true });
  fs.writeFileSync(path.join(skills, 'obsidian-cli', '.cortex-obsidian-skills'), 'abc\n');
  fs.mkdirSync(path.join(skills, 'my-skill'), { recursive: true });
  // The app's MCP Creator skill lands in Claude's skill root with its own marker.
  const claudeSkills = path.join(home, '.claude', 'skills');
  fs.mkdirSync(path.join(claudeSkills, 'mcp-creator'), { recursive: true });
  fs.writeFileSync(path.join(claudeSkills, 'mcp-creator', '.cortex-mcp-creator'), 'v1\n');
  fs.mkdirSync(path.join(claudeSkills, 'their-skill'), { recursive: true });
  // Bun the installer downloaded.
  fs.mkdirSync(path.join(home, '.bun', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(home, '.bun', 'bin', 'bun'), '#!/bin/sh\n', { mode: 0o755 });
  fs.symlinkSync('bun', path.join(home, '.bun', 'bin', 'bunx'));
  // Claude settings with Cortex's hook and a user hook.
  const hookScript = path.join(data, 'hooks', 'claude-desktop-permission-hook.sh');
  fs.mkdirSync(path.dirname(hookScript), { recursive: true });
  fs.writeFileSync(hookScript, '#!/bin/sh\n', { mode: 0o700 });
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({
    model: 'x',
    hooks: {
      PermissionRequest: [{ hooks: [{ type: 'command', command: hookScript, timeout: 600 }] }],
      PostToolUse: [{ hooks: [{ type: 'command', command: hookScript, timeout: 5 }] }, { hooks: [{ type: 'command', command: '/usr/local/bin/mine' }] }],
    },
  }, null, 2));
  return { base, home, apps, data, app, userData, bin, skills };
}

function runFootprint(f) {
  const script = `${extractFunctions(['footprint_add', 'write_install_footprint'])}
warn() { printf 'WARN %s\\n' "$1"; }
DATA_DIR="$1"; APP_PATH="$2"; APP_NAME=Cortex; CONFIG="$DATA_DIR.env"
FOOTPRINT_FILE_NAME=install-footprint.tsv; FOOTPRINT_RECORDS=""
footprint_add link "$HOME/.local/bin/claude" /opt/fake/claude
footprint_add runtime bun "$HOME/.bun/bin/bun"
write_install_footprint
FOOTPRINT_RECORDS=""
footprint_add brew-cask google-chrome
write_install_footprint`;
  const r = spawnSync('bash', ['-c', script, 'verify', f.data, f.app], { env: { PATH: process.env.PATH, HOME: f.home }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!/WARN/.test(r.stdout), r.stdout);
  const lines = fs.readFileSync(path.join(f.data, 'install-footprint.tsv'), 'utf8').trim().split('\n');
  assert.equal(lines[0], '# cortex-install-footprint v1');
  assert.deepEqual(lines.slice(1, 7), [
    'product\tCortex', `app\t${f.app}`, `data\t${f.data}`, `config\t${f.data}.env`,
    `userdata\t${path.join(f.home, 'Library', 'Application Support', 'Cortex')}`, `bundleid\t${BUNDLE_ID}`,
  ]);
  assert.deepEqual(lines.slice(7).sort(), [
    'brew-cask\tgoogle-chrome', `link\t${path.join(f.home, '.local', 'bin', 'claude')}\t/opt/fake/claude`, `runtime\tbun\t${path.join(f.home, '.bun', 'bin', 'bun')}`,
  ].sort());
  assert.equal(fs.statSync(path.join(f.data, 'install-footprint.tsv')).mode & 0o777, 0o600);
  if (!runFootprint.logged) console.log('✓ footprint: identity rewritten, records merged across runs, mode 0600');
  runFootprint.logged = true;
}

function uninstall(f, args, { script = path.join(f.data, 'uninstall.sh') } = {}) {
  return spawnSync('bash', [script, ...args], {
    env: { PATH: process.env.PATH, HOME: f.home, CORTEX_UNINSTALL_APPS_DIR: f.apps }, encoding: 'utf8',
  });
}

const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };

function snapshot(dir) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); out.push(p); if (e.isDirectory() && !e.isSymbolicLink()) walk(p); } };
  walk(dir);
  return out.sort();
}

// 1 + 2: footprint, dry run.
{
  const f = fixture();
  runFootprint(f);
  const before = snapshot(f.base);
  const r = uninstall(f, ['--dry-run']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.deepEqual(snapshot(f.base), before, 'dry run changed the filesystem');
  assert.match(r.stdout, /would run: rm -rf .*Cortex\.app/);
  console.log('✓ dry run: plan printed, nothing changed');

  // Non-interactive without --yes must refuse rather than guess.
  const refused = spawnSync('bash', [path.join(f.data, 'uninstall.sh')], {
    env: { PATH: process.env.PATH, HOME: f.home, CORTEX_UNINSTALL_APPS_DIR: f.apps }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], detached: true,
  });
  assert.notEqual(refused.status, 0);
  assert.ok(exists(f.app), 'app removed without confirmation');
  console.log('✓ no terminal and no --yes: refused, nothing removed');
  fs.rmSync(f.base, { recursive: true, force: true });
}

// 3: keep data.
{
  const f = fixture();
  runFootprint(f);
  const r = uninstall(f, ['--yes', '--keep-data']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!exists(f.app), 'app still present');
  assert.ok(exists(path.join(f.data, 'settings.json')) && exists(`${f.data}.env`) && exists(f.userData), 'data not kept');
  assert.ok(!exists(path.join(f.data, 'install-footprint.tsv')), 'footprint should go with the app');
  assert.ok(!exists(path.join(f.data, 'claude-desktop-hook.disabled')), 'keep-data left the hook disabled marker');
  const settings = JSON.parse(fs.readFileSync(path.join(f.home, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(settings, { model: 'x', hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: '/usr/local/bin/mine' }] }] } });
  assert.ok(!exists(path.join(f.bin, 'claude')) && exists(path.join(f.bin, 'codex')), 'link ownership wrong');
  assert.ok(!exists(path.join(f.skills, 'obsidian-cli')) && exists(path.join(f.skills, 'my-skill')), 'skill ownership wrong');
  assert.ok(!exists(path.join(f.home, '.claude', 'skills', 'mcp-creator')) && exists(path.join(f.home, '.claude', 'skills', 'their-skill')), 'Claude skill ownership wrong');
  assert.ok(exists(path.join(f.home, '.bun', 'bin', 'bun')), 'bun removed without --remove-runtimes');
  assert.ok(exists(path.join(f.home, 'Library', 'Preferences', `${BUNDLE_ID}.plist`)), '--keep-data removed preferences');
  console.log('✓ --keep-data: app, hook, owned link and skill removed; data, user hook/link/skill kept');
  fs.rmSync(f.base, { recursive: true, force: true });
}

// 4: full removal, run from the data-dir copy (the script deletes its own dir).
{
  const f = fixture();
  runFootprint(f);
  fs.mkdirSync(path.join(f.home, '.cortex-ai-sessions-w3i'));
  const r = uninstall(f, ['--yes', '--remove-runtimes']);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  for (const p of [f.app, f.data, `${f.data}.env`, f.userData, path.join(f.home, '.bun', 'bin', 'bun'), path.join(f.home, '.bun', 'bin', 'bunx')]) {
    assert.ok(!exists(p), `still present: ${p}`);
  }
  assert.ok(exists(path.join(f.skills, 'obsidian-cli')), 'shared skills removed while W3I is still installed');
  assert.ok(!exists(path.join(f.home, 'Library', 'Preferences', `${BUNDLE_ID}.plist`)) && !exists(path.join(f.home, 'Library', 'Caches', BUNDLE_ID)), 'per-bundle state left behind');
  assert.ok(exists(path.join(f.home, 'Library', 'Preferences', 'com.someone.else.plist')), 'another app\'s preferences removed');
  assert.ok(exists(path.join(f.home, '.cortex-ai-sessions-w3i')), 'other product touched');
  assert.match(r.stdout, /brew uninstall --cask google-chrome/);
  console.log('✓ full: app/data/config/userData/bundle prefs+caches/bun removed; W3I, its shared skills and other apps\' prefs kept');
  fs.rmSync(f.base, { recursive: true, force: true });
}

// 5: tampered footprints are refused before anything is deleted.
for (const [field, value] of [['app', '/'], ['userdata', '/tmp'], ['config', '/etc/hosts']]) {
  const f = fixture();
  runFootprint(f);
  const file = path.join(f.data, 'install-footprint.tsv');
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(new RegExp(`^${field}\\t.*$`, 'm'), `${field}\t${value}`));
  const r = uninstall(f, ['--yes']);
  assert.notEqual(r.status, 0, `${field}=${value} accepted`);
  assert.ok(exists(f.app) && exists(f.data), 'refused run removed files');
  fs.rmSync(f.base, { recursive: true, force: true });
}
console.log('✓ tampered footprint (app=/, userdata=/tmp, config=/etc/hosts): refused, nothing removed');

// 6. No footprint and a pinned data dir that is not the product's default (a
// development instance): never guess /Applications/<product>.app.
{
  const f = fixture();
  const devData = path.join(f.home, '.cortex-ai-sessions-development');
  fs.mkdirSync(devData);
  // --dry-run: without a footprint the default app is the REAL /Applications
  // bundle, so a regressed guard must not be able to touch it from a test.
  const r = spawnSync('bash', [uninstallSh, '--dry-run'], {
    env: { PATH: process.env.PATH, HOME: f.home, CORTEX_DATA_DIR: devData, CORTEX_UNINSTALL_APPS_DIR: f.apps }, encoding: 'utf8',
  });
  assert.notEqual(r.status, 0, 'guessed an app for a foreign data dir');
  assert.match(r.stderr + r.stdout, /refusing to guess/);
  assert.ok(exists(devData) && exists(f.data), 'refused run removed files');
  fs.rmSync(f.base, { recursive: true, force: true });
}
console.log('✓ no footprint + non-default pinned data dir: refused, nothing removed');

// 7. No footprint and a default data dir that holds no settings.json (a scratch
// HOME): /Applications is shared by every HOME, so never guess the app.
{
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-uninstall-scratch-home-'));
  fs.mkdirSync(path.join(home, '.cortex-ai-sessions'));
  const r = spawnSync('bash', [uninstallSh, '--dry-run'], { env: { PATH: process.env.PATH, HOME: home }, encoding: 'utf8' });
  assert.notEqual(r.status, 0, 'guessed the installed app for a scratch HOME');
  assert.match(r.stderr + r.stdout, /no settings\.json/);
  assert.doesNotMatch(r.stdout, /would run/, 'planned changes for a scratch HOME');
  fs.rmSync(home, { recursive: true, force: true });
}
console.log('✓ no footprint + data dir without settings.json (scratch HOME): refused before any plan');

// 8. Settings → Uninstall runs a copy staged in <TMPDIR>/cortex-uninstall-*;
// the script removes that stage after a real run and leaves it on --dry-run.
for (const dry of [true, false]) {
  const f = fixture();
  runFootprint(f);
  const stage = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'cortex-uninstall-'));
  fs.copyFileSync(uninstallSh, path.join(stage, 'uninstall.sh'));
  const r = spawnSync('bash', [path.join(stage, 'uninstall.sh'), '--yes', ...(dry ? ['--dry-run'] : [])], {
    env: { PATH: process.env.PATH, HOME: f.home, TMPDIR: os.tmpdir(), CORTEX_UNINSTALL_APPS_DIR: f.apps }, encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(exists(stage), dry, dry ? 'dry run removed its stage' : 'staged copy left behind');
  fs.rmSync(stage, { recursive: true, force: true });
  fs.rmSync(f.base, { recursive: true, force: true });
}
console.log('✓ staged copy in TMPDIR/cortex-uninstall-*: removed after a run, kept on --dry-run');

// Windows: syntax only.
const pwsh = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()'], { encoding: 'utf8' });
if (pwsh.status === 0) {
  for (const file of ['uninstall.ps1', 'install.ps1']) {
    const parse = spawnSync('pwsh', ['-NoProfile', '-Command',
      `$e=$null;[void][System.Management.Automation.Language.Parser]::ParseFile('${path.join(root, file)}',[ref]$null,[ref]$e);if($e){$e|%{$_.ToString()};exit 1}`], { encoding: 'utf8' });
    assert.equal(parse.status, 0, `${file}: ${parse.stdout}${parse.stderr}`);
  }
  console.log('✓ uninstall.ps1 / install.ps1 parse');
} else {
  console.log('! pwsh not found — uninstall.ps1 syntax not checked here (run on Windows: bun run verify:uninstall)');
}
console.log('verify:uninstall passed');
