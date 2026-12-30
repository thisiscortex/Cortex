import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import './verify-windows-app-release';
import { isNewerReleaseTag, latestReleaseTagFromRedirect } from '../lib/version-tag';
import { normalizeLf } from './lib/verification-platform.mjs';

const root = process.cwd();
const readSource = (relativePath: string): string => normalizeLf(
  fs.readFileSync(path.join(root, relativePath), 'utf8'),
);
const installer = readSource('install.sh');
const windowsInstaller = readSource('install.ps1');
const updater = readSource('lib/app-updater.ts');
const windowsLauncher = readSource('lib/windows-update-launcher.ts');
const aboutPage = readSource('components/AboutPage.tsx');
const autoUpdater = readSource('components/updater/AutoUpdater.tsx');
const updateSurfaces = `${aboutPage}\n${autoUpdater}`;
const electronMain = readSource('electron/main.js');
const readme = readSource('README.md');
const builderConfig = readSource('electron-builder.config.cjs');

function packagedAppManagementCopy(product: 'cortex' | 'w3i'): string | undefined {
  const script = "const c=require('./electron-builder.config.cjs');process.stdout.write(String(c.mac?.extendInfo?.NSAppBundlesUsageDescription||''))";
  return execFileSync(process.execPath, ['-e', script], {
    cwd: root,
    env: { ...process.env, APP_PRODUCT_ID: product },
    encoding: 'utf8',
  });
}

function requireText(source: string, text: string): void {
  assert.ok(source.includes(text), `missing updater invariant: ${text}`);
}

function ordered(source: string, ...tokens: string[]): void {
  let cursor = -1;
  for (const token of tokens) {
    const next = source.indexOf(token, cursor + 1);
    assert.ok(next > cursor, `expected updater token after previous phase: ${token}`);
    cursor = next;
  }
}

requireText(
  updater,
  'env CORTEX_IN_APP_UPDATE=1 CORTEX_INSTALL_LOCAL_VOICE=${repairLocalVoice ? 1 : 0} CORTEX_PUBLIC_REPO=${PUBLIC_REPO} CORTEX_DATA_DIR=${shq(DATA_DIR)} bash',
);
requireText(windowsLauncher, "  $env:CORTEX_INSTALL_LOCAL_VOICE = '${config.repairLocalVoice ? 1 : 0}'");
requireText(readSource('app/api/update/route.ts'), "startUpdate({ repairLocalVoice: action === 'repair-local-voice' })");
requireText(installer, 'if [ "${CORTEX_INSTALL_LOCAL_VOICE:-0}" = "1" ]; then');
requireText(windowsInstaller, "if ($env:CORTEX_INSTALL_LOCAL_VOICE -eq '1') {");
// A renamed build owns its own data dir, so the update it runs must write there.
requireText(updater, 'const DATA_DIR = CORTEX_DATA_DIR;');
requireText(installer, 'refresh_launchservices register\n');
requireText(installer, 'mdimport "$APP_PATH" >/dev/null 2>&1 || true');
requireText(installer, 'DATA_DIR="${CORTEX_DATA_DIR:-$(app_data_dir "$APP_NAME")}"');
requireText(installer, 'DATA_DIR="$(app_data_dir "$APP_NAME")"');
requireText(
  readSource('setup.command'),
  'CONFIG="${CORTEX_DATA_DIR:-$HOME/.cortex-ai-sessions-w3i}.env"',
);
// A build tracks the channel it was published to, so two separately published
// Cortex apps never offer each other their releases.
requireText(updater, 'buildVersion.publishRepo');
requireText(updater, 'REPO_PATTERN.test(candidate)');
requireText(updater, 'latestReleaseTagFromRedirect(location, PUBLIC_REPO)');
requireText(installer, 'PUBLIC_REPO="${CORTEX_PUBLIC_REPO:-');
assert.ok(
  JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8')).publishRepo === '',
  'version.json must carry an empty publishRepo until a release writes the real one',
);
requireText(
  readSource('release-macos-local.sh'),
  'publishRepo:process.argv[5]',
);
requireText(updater, "'set -o pipefail'");
requireText(updater, "process.platform === 'win32' ? 'install.ps1' : 'install.sh'");
requireText(updater, 'releases/latest/download/${installAsset}?download=1');
requireText(updater, 'releases/download/${encodeURIComponent(tag)}/${installAsset}?download=1');
requireText(windowsLauncher, '  $env:CORTEX_VERSION = ${psQuote(config.releaseTag)}');
requireText(readSource('app/api/update/route.ts'), 'await startUpdate({ repairLocalVoice:');
requireText(updater, "return spawn('/bin/bash', ['-lc', launcher]");
requireText(windowsLauncher, "return spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', bootstrap]");
requireText(windowsLauncher, 'Invoke-WebRequest -Uri ${psQuote(config.installUrl)} -OutFile ${psQuote(installerFile)}');
requireText(windowsLauncher, "Start-Process -FilePath 'powershell.exe'");
requireText(windowsLauncher, "  $env:CORTEX_IN_APP_UPDATE = '1'");
requireText(windowsLauncher, '  $env:CORTEX_PUBLIC_REPO = ${psQuote(config.publicRepo)}');
requireText(windowsLauncher, '  $env:CORTEX_DATA_DIR = ${psQuote(config.dataDir)}');
requireText(windowsLauncher, '-RedirectStandardOutput');
requireText(windowsLauncher, '-RedirectStandardError');
requireText(windowsLauncher, "'RemoteSigned'");
requireText(updater, "if (process.platform === 'win32') await observeUpdaterLaunch(child, runMarker)");
requireText(windowsInstaller, '$DATA_DIR    = if ($env:CORTEX_DATA_DIR)');
requireText(windowsInstaller, "if (-not $IsWindows -and $env:OS -ne 'Windows_NT')");
requireText(windowsInstaller, 'Start-Process $APP_EXE');
requireText(builderConfig, '...(base.mac?.extendInfo || {}),');
assert.equal(packagedAppManagementCopy('cortex'),
  'Cortex updates its own application only when you choose Check for Updates or enable automatic updates.');
assert.equal(packagedAppManagementCopy('w3i'),
  'Web3Intelligence updates its own application only when you choose Check for Updates or enable automatic updates.');

const releaseRepo = 'thisiscortex/cortex-ai-sessions-dist';
assert.equal(
  latestReleaseTagFromRedirect(
    'https://github.com/thisiscortex/cortex-ai-sessions-dist/releases/tag/cortex-v0.0.2',
    releaseRepo,
  ),
  'cortex-v0.0.2',
  'a stable latest-release redirect must yield its tag',
);
assert.equal(
  latestReleaseTagFromRedirect(
    'https://github.com/thisiscortex/cortex-ai-sessions-dist/releases',
    releaseRepo,
  ),
  null,
  'a prerelease-only repository redirects to /releases and must not produce the fake tag "releases"',
);
assert.equal(
  latestReleaseTagFromRedirect(
    'https://github.com/another-owner/cortex-ai-sessions-dist/releases/tag/cortex-v9.9.9',
    releaseRepo,
  ),
  null,
  'latest-release redirects must stay on the build channel repository',
);
assert.equal(isNewerReleaseTag('v0.0.1', 'cortex-v0.0.2'), true);
assert.equal(isNewerReleaseTag('v0.0.1', 'w3i-v0.0.2'), true);
assert.equal(isNewerReleaseTag('v0.0.1', 'cortex-v0.0.1'), false);
assert.equal(isNewerReleaseTag('v0.0.2', 'cortex-v0.0.1'), false);
assert.equal(isNewerReleaseTag('v0.0.1', 'releases'), false, 'malformed remote tags must fail closed');
assert.ok(
  !updater.includes('raw.githubusercontent.com/${PUBLIC_REPO}/main/install.sh'),
  'the in-app updater must use the installer published with the latest release',
);
const dist = JSON.parse(readSource('products/w3i/profile.json')).release.distributionRepository;
for (const asset of ['install.sh', 'install.ps1']) {
  requireText(readme, 'https://github.com/' + dist + '/releases/latest/download/' + asset);
}
assert.doesNotMatch(installer + windowsInstaller, /gh(?:\.exe)? (?:auth|api|release download)/);
requireText(updater, "{ match: 'Preparing update assets', progress: 18, label: 'Downloading update' }");
requireText(updater, "{ match: 'Installing W3I.app', progress: 28, label: 'Restarting into the new app' }");
requireText(updater, "{ match: 'Installing Cortex.app', progress: 28, label: 'Restarting into the new app' }");
requireText(updater, "{ match: 'Checking local Jarvis voice', progress: 74, label: 'Checking local Jarvis voice' }");
requireText(updater, "{ match: 'Installing local Jarvis voice', progress: 76, label: 'Installing local Jarvis voice' }");
requireText(installer, 'trap cleanup EXIT');
requireText(installer, 'relaunch_installed_app()');
requireText(installer, 'APP_RELAUNCH_REQUIRED=1');
requireText(installer, 'finishing setup in the background');
requireText(installer, '.${APP_NAME}.app.cortex-update-backup-$$');
requireText(installer, 'restored the previous app when possible');
requireText(installer, 'update it from About when it is idle');
requireText(installer, 'mv "$APP_PATH" "$APP_BACKUP"');
requireText(installer, 'mv "$SRC_APP" "$APP_PATH"');
ordered(windowsInstaller,
  'Move-Item -LiteralPath $resolvedInstallDir -Destination $previousInstallBackup',
  "$appReplacementStarted = $true",
  "Copy-Item -Path (Join-Path $srcDir '*') -Destination $INSTALL_DIR -Recurse -Force",
);
requireText(windowsInstaller, 'if ($appReplacementStarted -and -not $installQualified) {');
requireText(windowsInstaller, '$rollbackResult = Restore-FailedApplicationInstall');
requireText(installer, 'run_guarded_cli_update claude update_claude_cli claude "Claude CLI"');
requireText(installer, 'the update finished, but ${APP_NAME} could not be relaunched automatically');
requireText(installer, "$(date '+%Y-%m-%d %H:%M:%S %z')");
requireText(installer, 'restore_preserved_config_lines "$PRESERVED_CONFIG_BACKUP"');
requireText(installer, 'canonicalize_runtime_project_config()');
requireText(installer, 'prepared runtime config → $DATA_DIR');
requireText(installer, 'chmod 600 "$staged"');
assert.ok(
  !installer.includes('CLI_OVERRIDE_BACKUP'),
  'the installer must not reference the removed CLI-only backup path',
);
requireText(updateSurfaces, 'const UPDATE_PROGRESS_TICK_MS = 1000;');
requireText(updateSurfaces, 'const UPDATE_PROGRESS_FAKE_LEAD = 10;');
requireText(updateSurfaces, 'const cap = Math.min(97, actual + UPDATE_PROGRESS_FAKE_LEAD);');
requireText(updateSurfaces, "progress || 0) >= 45");
assert.equal(
  updateSurfaces.match(/import \{ ACTIVE_PRODUCT_PROFILE \} from '@\/lib\/product\/profile';/g)?.length,
  2,
  'both update surfaces must resolve display copy from the active product profile',
);
requireText(aboutPage, "t('restartNoteFinished', { product: ACTIVE_PRODUCT_PROFILE.marketingName })");
requireText(autoUpdater, '`${ACTIVE_PRODUCT_PROFILE.marketingName} has restarted. Finishing setup in the background.`');
assert.equal(
  updateSurfaces.match(/`~\/\$\{ACTIVE_PRODUCT_PROFILE\.stateDirectoryName\}\/update\.log`/g)?.length,
  2,
  'both update surfaces must display the active product update-log path',
);
requireText(
  electronMain,
  "appLocale.t('dlgUpToDateVer', { app: ACTIVE_PRODUCT_PROFILE.marketingName, v: check.current })",
);
requireText(electronMain, "appLocale.t('dlgUpToDatePlain', { app: ACTIVE_PRODUCT_PROFILE.marketingName })");
assert.equal(
  updateSurfaces.match(/updateRestartNote\(status\?\.progress\)/g)?.length,
  1,
  'the auto updater must describe restart state from persisted progress',
);
requireText(aboutPage, 'updateRestartNote(status?.progress, t)');
requireText(autoUpdater, 'updateRestartNote(status?.progress)');
for (const surface of [aboutPage, autoUpdater]) {
  ordered(
    surface,
    'const startUpdate = useCallback(async () => {',
    'setStarting(true);',
    'setUpdate((prev) => (prev ? {',
    "phase: 'starting'",
    "fetch('/api/update', { method: 'POST' })",
  );
}
requireText(autoUpdater, "progress: 0");
assert.equal(
  updateSurfaces.match(/useDisplayedUpdateProgress\(running, status\?\.progress\)/g)?.length,
  2,
  'both update progress surfaces must use the smoothed percentage',
);
requireText(aboutPage, '<UpdateLogLink t={t} logPath={status?.logPath} />');
requireText(autoUpdater, '<UpdateLogLink logPath={status?.logPath} />');
requireText(updateSurfaces, 'showItemInFolder?.(logPath)');
requireText(autoUpdater, 'showItemInFolder?.(logPath)');
requireText(electronMain.slice(electronMain.indexOf('function showAboutWindow()')), "preload: path.join(__dirname, 'about-preload.js')");
requireText(
  readSource('setup.command'),
  'step "Checking local Jarvis voice"',
);
requireText(
  readSource('setup.command'),
  'step "Installing local Jarvis voice"',
);
requireText(
  readSource('setup.command'),
  '[ "${CORTEX_BUILDER_RELEASE:-}" = "1" ]',
);

ordered(
  installer,
  'step "Preparing update assets"',
  'download_update_assets || exit 1',
  'step "Installing ${APP_NAME}.app"',
  'quit_running_app',
  'step "Provisioning $DATA_DIR"',
  'ditto "$WORK/support" "$DATA_DIR"',
  'The packaged app is self-contained.',
  'canonicalize_runtime_project_config',
  'relaunch_installed_app',
  'step "Bun"',
  'step "Dependencies (delegating to setup.command)"',
);

ordered(
  installer,
  'step "Provider CLI updates"',
  'run_guarded_cli_update claude update_claude_cli',
  'run_guarded_cli_update codex update_codex_cli',
  'run_guarded_cli_update antigravity update_agy_cli',
  'run_guarded_cli_update grok update_grok_cli',
  'release_cli_update_locks',
);

console.log('App updater verification passed.');
