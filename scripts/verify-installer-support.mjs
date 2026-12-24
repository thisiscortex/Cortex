import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

// These blocks belong to the macOS Bash installer. Windows CI still runs the
// shared archive verifier; its PowerShell installer needs its own live proof.
if (process.platform === 'win32') {
  console.log('macOS installer extracted-block checks: SKIP on Windows');
  process.exit(0);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const installer = fs.readFileSync(path.join(root, 'install.sh'), 'utf8');
const windowsInstaller = fs.readFileSync(path.join(root, 'install.ps1'), 'utf8');
const setup = fs.readFileSync(path.join(root, 'setup.command'), 'utf8');
const zipLine = installer.match(/^APP_ZIP=.*$/m)?.[0];
const zipPrefix = installer.match(/^APP_ZIP="([^"]+)-\$\{ARCH\}\.zip"/m)?.[1];
assert.ok(zipLine && zipPrefix, 'Installer must declare a target-dependent product zip');
const cleanupRuntime = 'scripts/migrate-legacy-voice-runtime.mjs';
assert.ok(installer.includes(cleanupRuntime)
  && installer.includes('--data-dir "$DATA_DIR" --ledger-path "$LEGACY_MODELS_LEDGER"'),
  'macOS installer must run the generated cleanup against its resolved product data root');
assert.ok(installer.indexOf(cleanupRuntime) < installer.indexOf('if [ "$IN_APP_UPDATE" = "1" ]; then\n  if canonicalize_runtime_project_config; then'),
  'macOS cleanup must run before the updated app relaunches');
assert.ok(windowsInstaller.includes('scripts\\migrate-legacy-voice-runtime.mjs')
  && windowsInstaller.includes('--data-dir $DATA_DIR --ledger-path $legacyLedger'),
  'Windows installer must run the generated cleanup against its resolved product data root');
assert.ok(windowsInstaller.indexOf('scripts\\migrate-legacy-voice-runtime.mjs')
  < windowsInstaller.indexOf('# -- Pocket release model'),
  'Windows cleanup must run immediately after support extraction');
function extractFunction(name) {
  const match = installer.match(new RegExp(`^${name}\\(\\)[ \\t]+\\{[\\s\\S]*?^\\}`, 'm'));
  assert.ok(match, `Missing installer function: ${name}`);
  return match[0];
}
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-installer-support-'));
try {
  const home = path.join(scratch, 'home');
  fs.mkdirSync(home);
  const dist = JSON.parse(fs.readFileSync(path.join(root, 'products/w3i/profile.json'), 'utf8')).release.distributionRepository;
  const config = installer.slice(installer.indexOf('set -euo pipefail'), installer.indexOf('# Mirror all installer output'));
  assert.doesNotMatch(installer, /Authorization:|gh (?:api|release|auth)\b/i);
  {
    const data = path.join(scratch, 'failed data');
    fs.mkdirSync(data);
    for (let index = 0; index < 6; index += 1) {
      const old = path.join(data, `install-failed-old-${index}.log`);
      fs.writeFileSync(old, 'old');
      fs.utimesSync(old, new Date(2000, 0, index + 1), new Date(2000, 0, index + 1));
    }
    const result = spawnSync('/bin/bash', ['-c', [
      'set -euo pipefail', 'LOG_FILE="$DATA_DIR/install.log"', 'echo "installer output" > "$LOG_FILE"',
      extractFunction('die'), extractFunction('warn'), extractFunction('die_app_swap'), extractFunction('preserve_failed_log'),
      'CURRENT_STEP="Installing Cortex.app"; PREVIOUS_TAG=v1.1.1; APP_NAME=Cortex; IN_APP_UPDATE=1',
      'preserve_failed_log 1',
      'die_app_swap "could not move the app" "mv: rename: Operation not permitted"',
    ].join('\n')], { env: { PATH: '/usr/bin:/bin', DATA_DIR: data }, encoding: 'utf8' });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /could not move the app \(Operation not permitted\)\..*App Management/);
    const kept = fs.readdirSync(data).filter((name) => name.startsWith('install-failed-'));
    assert.equal(kept.length, 5, kept.join(','));
    const newest = kept.find((name) => !name.includes('-old-'));
    assert.match(fs.readFileSync(path.join(data, newest), 'utf8'),
      /installer output[\s\S]*exit code: 1\nstep: Installing Cortex\.app\nprevious build: v1\.1\.1/);
    console.log('Installer failure report: PASS (swap reason, App Management hint, five failure logs kept)');
  }
  const cases = [
    [{}, dist],
    [{ CORTEX_SOURCE_REPO: 'org/source' }, 'org/source'],
    [{ CORTEX_PUBLIC_REPO: 'org/public', CORTEX_SOURCE_REPO: 'org/source' }, 'org/public'],
    [{ CORTEX_PUBLIC_REPO: dist.toUpperCase(), CORTEX_SOURCE_REPO: 'org/source', CORTEX_IN_APP_UPDATE: '1' }, dist],
  ];
  for (const [env, expected] of cases) {
    for (const key of ['', 'CORTEX_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN']) {
      const result = spawnSync('/bin/bash', ['-c', config +
        '\nprintf "%s\\n" "$PUBLIC_REPO"\nif env | grep -Eq "^(CORTEX_TOKEN|GH_TOKEN|GITHUB_TOKEN)="; then exit 1; fi'], {
        env: { HOME: home, PATH: '/usr/bin:/bin', ...env, ...(key ? { [key]: 'expired' } : {}) }, encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout.trim(), expected);
    }
  }
  if (process.platform === 'darwin') {
    const selector = installer.split("<<'JXA'\n")[1].split('\nJXA')[0];
    const script = path.join(scratch, 'select.js');
    const json = path.join(scratch, 'releases.json');
    fs.writeFileSync(script, selector);
    const release = {
      tag_name: 'w3i-v1.1.10', draft: false, prerelease: false, url: 'https://api.github.com/repos/' + dist + '/releases/1',
      assets: ['install.sh', 'support.tar.gz', 'W3I-x64.zip'].map(name => ({
        name, size: 1, state: 'uploaded', digest: 'sha256:' + 'b'.repeat(64),
      })),
    };
    fs.writeFileSync(json, JSON.stringify([
      { ...release, tag_name: 'w3i-v1.1.9' }, release, { ...release, draft: true },
      { ...release, url: 'https://api.github.com/repos/other/repo/releases/1' },
      { ...release, assets: release.assets.slice(1) }, { ...release, assets: release.assets.concat(release.assets) },
      { ...release, assets: release.assets.map(asset => ({ ...asset, digest: '' })) },
    ]));
    const selected = spawnSync('/usr/bin/osascript', ['-l', 'JavaScript', script, json, dist, 'W3I-x64.zip'], { encoding: 'utf8' });
    assert.equal(selected.status, 0, selected.stderr);
    assert.deepEqual(selected.stdout.trim().split('\n').map(row => row.split(' ')[0]), ['w3i-v1.1.10', 'w3i-v1.1.9', '7']);
  }
  console.log('W3I public installer routing and credential isolation: PASS');
  for (const arch of ['arm64', 'x64']) for (const missing of ['', `${zipPrefix}-${arch}.zip`, 'support.tar.gz']) {
    const appZip = `${zipPrefix}-${arch}.zip`;
    const fixture = path.join(scratch, arch, missing || 'success');
    const local = path.join(fixture, 'local');
    const work = path.join(fixture, 'work');
    const data = path.join(fixture, 'data');
    for (const dir of [local, work, data]) fs.mkdirSync(dir, { recursive: true });
    for (const name of [appZip, 'support.tar.gz']) {
      if (name !== missing) fs.writeFileSync(path.join(local, name), `dummy ${name}\n`);
    }
    const script = path.join(fixture, 'download.sh');
    fs.writeFileSync(script, [
      '#!/bin/bash', 'set -euo pipefail',
      'exec > >(tee "$LOG_FILE") 2>&1',
      extractFunction('die'), extractFunction('warn'), extractFunction('detect_installer_arch'),
      extractFunction('missing_release_asset'), extractFunction('dl'), extractFunction('download_update_assets'),
      'detect_installer_arch', zipLine,
      // A serial implementation cannot pass this barrier: each copy must see
      // that the other child started before it is permitted to finish.
      'cp() {',
      '  touch "$WORK/$(basename "$1").started"',
      '  local n=0',
      '  until [ -f "$WORK/$APP_ZIP.started" ] && [ -f "$WORK/$SUPPORT_TAR.started" ]; do',
      '    n=$((n + 1)); [ "$n" -lt 100 ] || return 98; sleep 0.02',
      '  done',
      '  /bin/cp "$@"',
      '}',
      'download_update_assets || exit 1', '',
    ].join('\n'));
    const result = spawnSync('bash', [script], {
      encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, HOME: home, CORTEX_DATA_DIR: data, CORTEX_LOCAL_DIR: local,
        WORK: work, LOG_FILE: path.join(data, 'install.log'), CORTEX_ARCH: arch, SUPPORT_TAR: 'support.tar.gz' },
    });
    assert.ifError(result.error);
    assert.equal(result.status, missing ? 1 : 0, result.stdout + result.stderr);
    for (const name of [appZip, 'support.tar.gz'].filter((name) => name !== missing)) {
      assert.equal(fs.readFileSync(path.join(work, name), 'utf8'), `dummy ${name}\n`, 'The successful child must finish even if the other download fails');
    }
    if (missing) {
      const log = fs.readFileSync(path.join(data, 'install.log'), 'utf8');
      assert.ok(log.includes(`missing local artifact: ${local}/${missing}`));
      assert.ok(log.includes(`Full log: ${data}/install.log`));
    }
    console.log(`Parallel download: PASS (${missing ? `missing ${missing}, status 1, original error + log` : 'both local copies, concurrent-start barrier'})`);
  }

  // Fake runtimes are real executables, so the health probes run them exactly
  // as they would run a user's Bun/Node. `-e` is the probe; anything else is a
  // package-manager call and is logged. Modes: ok, old (probe exits 1, as the
  // version gate does), broken (exits 126, like a wrong-CPU binary).
  function fakeRuntime(dir, name, mode) {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, [
      '#!/bin/bash',
      mode === 'broken' ? 'exit 126' : '',
      // Real npm is `#!/usr/bin/env node`: it runs whichever node is first on
      // PATH, not the one beside it.
      name === 'npm' ? 'node -e "" >/dev/null 2>&1 || exit 127' : '',
      'if [ "${1:-}" = "-e" ]; then exit ' + (mode === 'old' ? 1 : 0) + '; fi',
      'if [ "${1:-}" = "--version" ]; then echo 1.0.0; exit 0; fi',
      `printf '%s\\n' "${name}" "$@" > "$ARGS_LOG"`,
    ].join('\n'), { mode: 0o755 });
    return file;
  }
  const systemPath = '/usr/bin:/bin';

  // Exercise only the extracted Node dependency block. No Python/setup/config/
  // provider action is executed.
  const block = setup.split('step "Node dependencies"')[1].split('# ── Python libraries')[0];
  assert.ok(block.includes('support-runtime.json'));
  for (const mode of ['source', 'support', 'legacy', 'postinstall']) {
    const cwd = path.join(scratch, `setup-${mode}`);
    fs.mkdirSync(cwd);
    if (mode === 'source') {
      fs.mkdirSync(path.join(cwd, 'app'));
      fs.writeFileSync(path.join(cwd, 'next.config.mjs'), '');
      fs.writeFileSync(path.join(cwd, 'support-runtime.json'), '{}'); // stale marker must lose to source detection
    }
    if (mode === 'support') fs.writeFileSync(path.join(cwd, 'support-runtime.json'), '{}');
    for (const manager of ['bun', 'npm']) {
      const log = path.join(cwd, `${manager}.args`);
      const bin = path.join(cwd, `${manager}-bin`);
      // Only the requested manager is available to the tested block.
      if (manager === 'bun') fakeRuntime(bin, 'bun', 'ok');
      else { fakeRuntime(bin, 'node', 'ok'); fakeRuntime(bin, 'npm', 'ok'); }
      const script = path.join(cwd, `${manager}.sh`);
      fs.writeFileSync(script, ['set -u', 'ok() { :; }', 'warn() { :; }', block].join('\n'));
      const result = spawnSync('bash', [script], { cwd, encoding: 'utf8', env: {
        ...process.env, HOME: path.join(cwd, 'empty-home'), PATH: `${bin}:${systemPath}`, ARGS_LOG: log,
        SETUP_SKIP_INSTALL: mode === 'postinstall' ? '1' : '', CORTEX_SETUP_BUN_BIN: '', CORTEX_SETUP_NODE_BIN: '',
      } });
      assert.equal(result.status, 0, result.stdout + result.stderr);
      const expected = mode === 'support'
        ? `${manager === 'bun' ? 'bun' : 'node'}\nscripts/install-support-runtime.mjs\n${manager}\n`
        : `${manager}\ninstall\n`;
      if (mode === 'postinstall') assert.ok(!fs.existsSync(log));
      else assert.equal(fs.readFileSync(log, 'utf8').split('\n').filter((line) => !line.startsWith('--')).join('\n').replace(/\n+$/, '\n'), expected);
    }
    console.log(`Setup dependency selection: PASS (${mode}, Bun + npm)`);
  }

  // A Bun or Node that exists but does not run must never be chosen.
  for (const [name, layout, expected] of [
    ['broken PATH bun falls back to npm', { path: { bun: 'broken', node: 'ok', npm: 'ok' } }, 'node'],
    ['Bun older than 1.2 falls back to npm', { path: { bun: 'old', node: 'ok', npm: 'ok' } }, 'node'],
    ['broken PATH bun loses to ~/.bun/bin/bun', { path: { bun: 'broken' }, home: { bun: 'ok' } }, 'home-bun'],
    ['installer-proven Bun wins over a broken PATH bun', { path: { bun: 'broken' }, handed: { bun: 'ok' } }, 'handed-bun'],
    ['broken PATH node loses to ~/.local/bin/node', { path: { node: 'broken', npm: 'ok' }, local: { node: 'ok', npm: 'ok' } }, 'local-node'],
    ['nothing works: support install fails closed', { path: { bun: 'broken', node: 'old', npm: 'ok' } }, null],
  ]) {
    const cwd = fs.mkdtempSync(path.join(scratch, 'health-'));
    fs.writeFileSync(path.join(cwd, 'support-runtime.json'), '{}');
    const home = path.join(cwd, 'home');
    const dirs = { path: path.join(cwd, 'path-bin'), home: path.join(home, '.bun', 'bin'),
      local: path.join(home, '.local', 'bin'), handed: path.join(cwd, 'handed-bin') };
    const created = {};
    for (const [where, tools] of Object.entries(layout)) {
      for (const [tool, mode] of Object.entries(tools)) created[`${where}-${tool}`] = fakeRuntime(dirs[where], tool, mode);
    }
    const log = path.join(cwd, 'args');
    const script = path.join(cwd, 'setup.sh');
    fs.writeFileSync(script, ['set -u', 'ok() { printf "ok %s\\n" "$1"; }', 'warn() { printf "warn %s\\n" "$1"; }', block].join('\n'));
    const result = spawnSync('bash', [script], { cwd, encoding: 'utf8', env: {
      ...process.env, HOME: home, PATH: `${dirs.path}:${systemPath}`, ARGS_LOG: log, SETUP_SKIP_INSTALL: '',
      CORTEX_SETUP_BUN_BIN: created['handed-bun'] || '', CORTEX_SETUP_NODE_BIN: '',
    } });
    if (expected === null) {
      assert.equal(result.status, 1, `${name}: ${result.stdout}${result.stderr}`);
      assert.ok(!fs.existsSync(log), `${name}: a broken runtime was invoked`);
    } else {
      assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
      const chosen = created[expected === 'node' ? 'path-node' : expected];
      assert.ok(result.stdout.includes(chosen) || result.stdout.includes(path.dirname(chosen)), `${name}: chose wrong runtime\n${result.stdout}`);
      assert.equal(fs.readFileSync(log, 'utf8').split('\n')[0], path.basename(chosen));
    }
    console.log(`Setup runtime health: PASS (${name})`);
  }

  // The installer's own probes and the pinned Bun download, offline: the fake
  // curl serves bytes that cannot match the pinned SHA-256.
  const healthHome = path.join(scratch, 'installer-health-home');
  const fakePath = path.join(scratch, 'installer-health-bin');
  fakeRuntime(fakePath, 'bun', 'broken');
  fakeRuntime(path.join(healthHome, '.bun', 'bin'), 'bun', 'ok');
  fakeRuntime(fakePath, 'node', 'old');
  fakeRuntime(fakePath, 'npm', 'ok');
  fakeRuntime(path.join(healthHome, '.local', 'bin'), 'node', 'ok');
  fakeRuntime(path.join(healthHome, '.local', 'bin'), 'npm', 'ok');
  const constants = installer.match(/^BUN_MIN_MAJOR=[\s\S]*?^NODE_BIN=""$/m);
  assert.ok(constants, 'Missing installer runtime constants');
  const healthScript = path.join(scratch, 'installer-health.sh');
  fs.writeFileSync(healthScript, [
    '#!/bin/bash', 'set -euo pipefail', 'LOCAL_BIN="$HOME/.local/bin"', 'ARCH=arm64',
    extractFunction('warn'), extractFunction('retry'), constants[0],
    extractFunction('bun_works'), extractFunction('node_works'),
    extractFunction('find_working_bun'), extractFunction('find_working_node'), extractFunction('install_verified_bun'),
    'echo "bun=$(find_working_bun)"', 'echo "node=$(find_working_node)"',
    'mv "$HOME/.bun/bin/bun" "$HOME/.bun/bin/bun.ok"',
    'curl() { local out=""; while [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done; printf tampered > "$out"; }',
    'if install_verified_bun; then echo "verified=accepted"; else echo "verified=rejected"; fi',
    '[ -e "$HOME/.bun/bin/bun" ] && echo "bun-replaced=yes" || echo "bun-replaced=no"',
  ].join('\n'));
  const health = spawnSync('bash', [healthScript], { encoding: 'utf8', env: {
    ...process.env, HOME: healthHome, PATH: `${fakePath}:${systemPath}`, ARGS_LOG: path.join(scratch, 'health.args'),
  } });
  assert.equal(health.status, 0, health.stdout + health.stderr);
  assert.ok(health.stdout.includes(`bun=${healthHome}/.bun/bin/bun\n`), health.stdout);
  assert.ok(health.stdout.includes(`node=${healthHome}/.local/bin/node\n`), health.stdout);
  assert.ok(health.stdout.includes('verified=rejected') && health.stdout.includes('bun-replaced=no'), health.stdout);
  console.log('Installer runtime health: PASS (broken PATH Bun/old Node skipped, tampered Bun download rejected)');

  // Claude sign-in diagnostics: secret-free, scoped like the CLI, never fatal.
  const diagHome = path.join(scratch, 'claude-diag-home');
  const diagBin = path.join(scratch, 'claude-diag-bin');
  const diagData = path.join(scratch, 'claude-diag-data');
  for (const dir of [diagHome, diagBin, diagData]) fs.mkdirSync(dir, { recursive: true });
  const access = 'sk-ant-oat01-DIAG-ACCESS-SECRET';
  const refresh = 'sk-ant-ort01-DIAG-REFRESH-SECRET';
  const credential = path.join(scratch, 'claude-diag-credential.json');
  fs.writeFileSync(credential, JSON.stringify({ claudeAiOauth: {
    accessToken: access, refreshToken: refresh, expiresAt: Date.now() + 3_600_000, scopes: ['user:inference'], subscriptionType: 'pro',
  } }));
  fs.writeFileSync(path.join(diagBin, 'security'), `#!/bin/bash
for a in "$@"; do [ "$prev" = "-s" ] && echo "$a" >> "$DIAG_SERVICES"; prev="$a"; done
[ -f "$DIAG_CREDENTIAL" ] || { echo "security: The specified item could not be found in the keychain." >&2; exit 44; }
case " $* " in *" -w "*) cat "$DIAG_CREDENTIAL" ;; *) echo '    "mdat"<timedate>=0x00  "20261009153955Z\\000"' ;; esac
`, { mode: 0o755 });
  fs.writeFileSync(path.join(diagBin, 'claude'), `#!/bin/bash
case "$*" in "--version") echo "9.9.9 (Claude Code)" ;; "auth status --json") echo '{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty","subscriptionType":"pro"}' ;; esac
`, { mode: 0o755 });
  const diagScript = path.join(scratch, 'claude-diag.sh');
  fs.writeFileSync(diagScript, [
    '#!/bin/bash', 'set -euo pipefail', 'APP_PATH=/nonexistent',
    ...['installed_build_tag', 'claude_auth_diag_log', 'claude_auth_keychain_service', 'claude_auth_json_field',
      'claude_auth_app_store', 'claude_auth_shared_service', 'claude_auth_app_claude_bin', 'claude_auth_processes', 'claude_auth_token_shape', 'claude_auth_ms_to_date', 'claude_auth_credential_summary', 'claude_auth_with_timeout',
      'claude_auth_fingerprint', 'claude_auth_snapshot_body', 'claude_auth_snapshot'].map(extractFunction),
    'claude_auth_snapshot "fixture phase"', 'echo "fingerprint=$(claude_auth_fingerprint)"', 'echo done',
  ].join('\n'));
  const runDiag = (extra = {}) => {
    const env = { ...process.env, HOME: diagHome, DATA_DIR: diagData, PATH: `${diagBin}:${systemPath}`,
      DIAG_CREDENTIAL: credential, DIAG_SERVICES: path.join(scratch, 'claude-diag.services'), CLAUDE_CONFIG_DIR: '',
      CLAUDE_BIN: path.join(diagBin, 'claude'), ...extra };
    delete env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
    return spawnSync('bash', [diagScript], { encoding: 'utf8', env });
  };
  const diagLog = path.join(diagData, 'claude-auth-diagnostics.log');
  let diag = runDiag();
  assert.equal(diag.status, 0, diag.stdout + diag.stderr);
  let logged = fs.readFileSync(diagLog, 'utf8');
  const fingerprint = (value) => `${value.length}/${createHash('sha256').update(value).digest('hex').slice(0, 8)}`;
  assert.ok(logged.includes(`access=${fingerprint(access)} refresh=${fingerprint(refresh)}`), logged);
  assert.ok(logged.includes('mdat=20261009153955Z') && logged.includes('loggedIn=true authMethod=claude.ai'), logged);
  assert.ok(logged.includes(`claude: ${path.join(diagBin, 'claude')}`), 'probes use the CLI the app runs (CLAUDE_BIN first)');
  assert.ok(logged.includes('processes (pid ppid pgid elapsed executable flags parent):'), logged);
  assert.equal(logged.includes('Could not extract value'), false, 'missing JSON keys print nothing');
  assert.equal(`${logged}${diag.stdout}`.includes('SECRET'), false, 'diagnostics must never contain a token');
  const scope = path.join(scratch, 'claude-diag-scope');
  fs.rmSync(credential);
  diag = runDiag({ CLAUDE_CONFIG_DIR: scope });
  assert.equal(diag.status, 0, 'a missing Keychain item must not fail the update');
  logged = fs.readFileSync(diagLog, 'utf8');
  assert.ok(logged.includes('rc=44') && logged.includes('no credential JSON'), logged);
  const services = fs.readFileSync(path.join(scratch, 'claude-diag.services'), 'utf8').trim().split('\n');
  assert.ok(services.includes('Claude Code-credentials'), services.join(','));
  const appStore = path.join(diagData, 'claude-login');
  assert.ok(services.includes(`Claude Code-credentials-${createHash('sha256').update(appStore).digest('hex').slice(0, 8)}`),
    `the app's own login store (electron/claude-login-store.js) is probed: ${services.join(',')}`);
  assert.ok(services.includes(`Claude Code-credentials-${createHash('sha256').update(scope).digest('hex').slice(0, 8)}`), services.join(','));
  fs.rmSync(diagLog);
  diag = runDiag({ CORTEX_CLAUDE_AUTH_DIAG: '0' });
  assert.equal(diag.status, 0);
  assert.equal(fs.existsSync(diagLog), false, 'CORTEX_CLAUDE_AUTH_DIAG=0 disables the snapshot log');
  console.log('Claude sign-in diagnostics: PASS (secret-free fingerprints, scoped Keychain service, missing item non-fatal, opt-out)');

  // App process matching: only the app executable itself, never a Claude turn
  // whose hook/MCP arguments mention it (those used to be SIGKILLed mid-refresh).
  const cc = spawnSync('cc', ['--version'], { encoding: 'utf8' });
  if (cc.status !== 0) {
    console.log('Installer app process matching: SKIP (no C compiler to build a fixture app executable)');
  } else {
    const appPath = path.join(scratch, 'pid-fixture', 'Cortex Development.app');
    const executable = path.join(appPath, 'Contents', 'MacOS', 'Cortex Development');
    fs.mkdirSync(path.dirname(executable), { recursive: true });
    const source = path.join(scratch, 'pid-fixture', 'app.c');
    fs.writeFileSync(source, '#include <unistd.h>\nint main(void){sleep(30);return 0;}\n');
    assert.equal(spawnSync('cc', ['-o', executable, source]).status, 0, 'could not build the fixture app executable');
    const pidScript = path.join(scratch, 'pid-fixture', 'pids.sh');
    fs.writeFileSync(pidScript, [
      '#!/bin/bash', 'set -euo pipefail',
      ...['app_executable_pattern', 'app_pids', 'signal_app_pids'].map(extractFunction),
      '"$APP_EXE" & app=$!',
      `perl -e 'sleep 30' -- --settings "{\\"hooks\\":\\"ELECTRON_RUN_AS_NODE=1 '$APP_EXE' hook.mjs\\"}" & turn=$!`,
      'sleep 0.5',
      'echo "app=$app turn=$turn seen=$(app_pids | tr \'\\n\' \' \')"',
      'signal_app_pids TERM; sleep 0.5',
      'kill -0 "$app" 2>/dev/null && echo app-alive || echo app-stopped',
      'kill -0 "$turn" 2>/dev/null && echo turn-alive || echo turn-stopped',
      'kill "$turn" 2>/dev/null || true',
    ].join('\n'));
    const pids = spawnSync('bash', [pidScript], { encoding: 'utf8', timeout: 15_000, env: {
      ...process.env, APP_PATH: appPath, APP_NAME: 'Cortex Development', APP_EXE: executable,
    } });
    assert.equal(pids.status, 0, pids.stdout + pids.stderr);
    const [, appPid, turnPid, seen] = pids.stdout.match(/app=(\d+) turn=(\d+) seen=(.*)/) || [];
    assert.equal(seen.trim(), appPid, `app_pids must report only the app (turn ${turnPid}): ${pids.stdout}`);
    assert.ok(pids.stdout.includes('app-stopped') && pids.stdout.includes('turn-alive'), pids.stdout);
    console.log('Installer app process matching: PASS (exact executable with spaces; a Claude turn naming the app survives)');
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
