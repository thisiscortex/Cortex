import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { CALLBOT_PRODUCT_ID } from './appstore';
import { appendInstallLog } from './install-log';
import { BUILDER_TARGETS } from './builder/targets';
import { targetRecord } from './builder/store';
import {
  callbotWindowsAudioHelper,
  callbotWindowsExe,
  launchCallbotWindows,
  listDshowDevices,
  quitCallbotWindows,
} from './callbot-windows';

// The official CallBot.app uses this Electron userData directory. A Builder
// build has a different product name and therefore a different userData
// directory; callbotConfigPaths() resolves that selected app at call time.
// Keep these official constants for callers that specifically need the
// production locations, but never use them for the selected-app config path.
export const CALLBOT_DATA_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'CallBot');
export const CALLBOT_ENV_FILE = path.join(CALLBOT_DATA_DIR, '.env');
export const CALLBOT_APP_PATH = '/Applications/CallBot.app';

export interface CallbotAppTarget {
  path: string;
  name: string;
  ownBuild: boolean;
}

const IS_WINDOWS = process.platform === 'win32';

/** Parent of Electron's userData directory: %APPDATA% on Windows,
 *  ~/Library/Application Support on macOS. */
function callbotUserDataRoot(): string {
  if (IS_WINDOWS) return process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(os.homedir(), 'Library', 'Application Support');
}

function builderCallbotApp(): CallbotAppTarget | null {
  // Builder publishes macOS bundles only; Windows always uses the official app.
  if (IS_WINDOWS) return null;
  const target = BUILDER_TARGETS.find((candidate) => candidate.productId === CALLBOT_PRODUCT_ID);
  if (!target || targetRecord(target.id).useOwnBuild !== true) return null;
  const name = target?.identity?.productName?.trim();
  if (!name) return null;
  // Deliberately keyed on the opt-in alone, not on builderPublishChannel():
  // this decides *identity* (which userData directory config belongs to), and
  // an opted-in user's settings must never be written into the official app's
  // .env just because their channel is momentarily unpublishable. Keeping the
  // installed-bundle path in step with the install command is instead handled
  // by startCallbotInstall(), which refuses to install the official build
  // while this opt-in is on.
  return { path: `/Applications/${name}.app`, name, ownBuild: true };
}

/** The exact bundle selected by the explicit App Store install-source setting. */
export function selectedCallbotApp(): CallbotAppTarget {
  return builderCallbotApp()
    || { path: IS_WINDOWS ? callbotWindowsExe() : CALLBOT_APP_PATH, name: 'CallBot', ownBuild: false };
}

/** Runtime data belongs to the selected bundle identity. This keeps a
 * Builder `CallBot Development.app` from reading or overwriting the official
 * app's .env, sessions, logs, and other Electron userData. */
export function callbotConfigPaths(): { dataDir: string; envFile: string } {
  const app = selectedCallbotApp();
  const dataDir = path.join(callbotUserDataRoot(), app.name);
  return { dataDir, envFile: path.join(dataDir, '.env') };
}

/** Resolves only the bundle selected by the explicit install-source setting:
 *  official CallBot by default, or the Builder development bundle after the
 *  user opts into "Install CallBot from my own build". */
export function installedCallbotApp(): CallbotAppTarget | null {
  const expected = selectedCallbotApp();
  return fs.existsSync(expected.path) ? expected : null;
}

export function builderCallbotAppPath(targetId: string): string | null {
  const target = BUILDER_TARGETS.find((candidate) => (
    candidate.id === targetId && candidate.productId === CALLBOT_PRODUCT_ID
  ));
  const name = target?.identity?.productName?.trim();
  return name ? `/Applications/${name}.app` : null;
}

const ENV_LINE_RE = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

// The WA Audio Bridge HAL driver the installer copies here (needs sudo).
const WA_AUDIO_DRIVER = '/Library/Audio/Plug-Ins/HAL/WAAudioBridge.driver';
// Virtual audio devices the driver exposes; the call route depends on both.
const WA_AUDIO_DEVICES = ['WA Agent 2ch', 'WA Bot Mic 2ch'];

export function readCallbotEnv(): { exists: boolean; raw: string; values: Record<string, string> } {
  const { envFile } = callbotConfigPaths();
  let raw = '';
  let exists = false;
  try {
    raw = fs.readFileSync(envFile, 'utf8');
    exists = true;
  } catch {
    /* file doesn't exist yet */
  }

  const values: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(ENV_LINE_RE);
    if (m) values[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return { exists, raw, values };
}

// Rewrites matching `KEY=` lines in place (last occurrence wins, matching the
// parser above), preserving comments/blank lines/unknown keys untouched.
// Missing keys are appended under a managed-by marker. Mirrors the Callbot
// repo's own `scripts/setup-ready.js` upsertEnvValues, minus the process.env
// mutation (Cortex isn't the Callbot process).
export function upsertCallbotEnvValues(values: Record<string, string>): void {
  const { raw } = readCallbotEnv();
  const lines = raw ? raw.split(/\r?\n/) : [];
  const remaining = new Map(Object.entries(values));

  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(ENV_LINE_RE);
    if (m && remaining.has(m[1])) {
      lines[i] = `${m[1]}=${remaining.get(m[1])}`;
      remaining.delete(m[1]);
    }
  }

  while (lines.length && lines[lines.length - 1] === '') lines.pop();

  if (remaining.size > 0) {
    if (lines.length) lines.push('');
    lines.push('# Managed by Cortex');
    for (const [key, value] of remaining) lines.push(`${key}=${value}`);
  }

  writeCallbotEnvRaw(lines.join('\n') + '\n');
}

export function writeCallbotEnvRaw(raw: string): void {
  const { dataDir, envFile } = callbotConfigPaths();
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${envFile}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, raw, { mode: 0o600 });
  fs.renameSync(tmp, envFile);
  fs.chmodSync(envFile, 0o600);
}

export function restartCallbot(): Promise<{ ok: boolean; error?: string }> {
  const installedApp = installedCallbotApp();
  if (!installedApp) {
    return Promise.resolve({ ok: false, error: 'Callbot is not installed. Install it again from the App Store.' });
  }
  if (IS_WINDOWS) return runWindowsLaunch('restart', true);
  return new Promise((resolve) => {
    appendInstallLog(CALLBOT_PRODUCT_ID, 'restart', 'started');
    const script = [
      `osascript -e ${JSON.stringify(`tell application "${installedApp.name}" to quit`)} >/dev/null 2>&1 || true`,
      'sleep 1',
      `pkill -x ${JSON.stringify(installedApp.name)} >/dev/null 2>&1 || true`,
      'sleep 1',
      `open ${JSON.stringify(installedApp.path)}`,
    ].join('\n');

    const child = spawn('bash', ['-lc', script], {
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderr = '';
    child.stderr?.on('data', (d) => { stderr += d.toString(); });

    child.on('error', (err) => {
      appendInstallLog(CALLBOT_PRODUCT_ID, 'restart', `failed to start: ${err.message}`);
      resolve({ ok: false, error: err.message });
    });

    child.on('close', (code) => {
      if (code === 0) {
        appendInstallLog(CALLBOT_PRODUCT_ID, 'restart', 'succeeded');
        resolve({ ok: true });
      } else {
        const error = stderr.trim() || `restart exited with code ${code}`;
        appendInstallLog(CALLBOT_PRODUCT_ID, 'restart', `failed: ${error}`);
        resolve({ ok: false, error });
      }
    });
  });
}

async function runWindowsLaunch(op: 'open' | 'restart', quitFirst: boolean): Promise<{ ok: boolean; error?: string }> {
  appendInstallLog(CALLBOT_PRODUCT_ID, op, 'started');
  try {
    if (quitFirst) {
      quitCallbotWindows();
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    launchCallbotWindows();
    appendInstallLog(CALLBOT_PRODUCT_ID, op, 'succeeded');
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    appendInstallLog(CALLBOT_PRODUCT_ID, op, `failed: ${error}`);
    return { ok: false, error };
  }
}

/** Launch the separately installed CallBot desktop app without restarting it. */
export function openCallbot(): Promise<{ ok: boolean; error?: string }> {
  const installedApp = installedCallbotApp();
  if (!installedApp) {
    return Promise.resolve({ ok: false, error: 'Callbot is not installed. Install it again from the App Store.' });
  }

  if (IS_WINDOWS) return runWindowsLaunch('open', false);
  return new Promise((resolve) => {
    appendInstallLog(CALLBOT_PRODUCT_ID, 'open', 'started');
    const child = spawn('open', [installedApp.path], {
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr?.on('data', (d) => { stderr += d.toString(); });

    child.on('error', (err) => {
      appendInstallLog(CALLBOT_PRODUCT_ID, 'open', `failed to start: ${err.message}`);
      resolve({ ok: false, error: err.message });
    });
    child.on('close', (code) => {
      if (code === 0) {
        appendInstallLog(CALLBOT_PRODUCT_ID, 'open', 'succeeded');
        resolve({ ok: true });
      } else {
        const error = stderr.trim() || `open exited with code ${code}`;
        appendInstallLog(CALLBOT_PRODUCT_ID, 'open', `failed: ${error}`);
        resolve({ ok: false, error });
      }
    });
  });
}

// ── Readiness / health ────────────────────────────────────
// Surfaces the system dependencies Callbot needs, so the user can see what's
// missing from inside Cortex instead of discovering it only when a call fails.
// We only report what a Node route can honestly detect (filesystem, tools,
// audio devices). The five macOS TCC permissions are gated per-app by the OS
// and are managed inside CallBot.app itself, so we surface that as guidance
// rather than pretending to detect them.

export type ReadinessState = 'ok' | 'missing' | 'unknown';

/** A one-click fix the UI renders as a button next to a readiness row.
 *  - external: open a URL / macOS Settings pane (x-apple.systempreferences:…)
 *  - command:  copy a shell command to the clipboard
 *  - section:  scroll to + expand a config section in this same modal */
export interface ReadinessAction {
  label: string;
  kind: 'external' | 'command' | 'section';
  target: string;
}

export interface ReadinessItem {
  id: string;
  label: string;
  state: ReadinessState;
  detail: string;
  required: boolean;
  action?: ReadinessAction;
  /** True for checks Cortex cannot auto-detect (macOS TCC permissions of
   *  another app): the user confirms them manually and the UI remembers it. */
  ackable?: boolean;
}

export interface CallbotReadiness {
  items: ReadinessItem[];
  ok: boolean; // every required item satisfied
}

// macOS System Settings deep-links (same panes CallBot.app opens itself).
function settingsPane(pane: string): string {
  return `x-apple.systempreferences:com.apple.preference.security?${pane}`;
}

// GUI-launched apps inherit launchd's minimal PATH, so `which` alone misses
// Homebrew/npm installs. Probe the common dirs directly first (mirrors the
// resolution strategy in lib/paths.ts), then fall back to PATH.
function resolveBin(name: string): string | null {
  if (IS_WINDOWS) return resolveWindowsBin(name);
  const home = os.homedir();
  const candidates = [
    path.join(home, '.local', 'bin', name),
    path.join(home, '.bun', 'bin', name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  try {
    const found = execFileSync('/bin/sh', ['-lc', `command -v ${name}`], {
      encoding: 'utf8',
      timeout: 1200,
    }).trim();
    if (found) return found;
  } catch {
    /* not on PATH */
  }
  return null;
}

// CallBot's own setup installs ffmpeg to %LOCALAPPDATA%\CallBot\ffmpeg when
// winget is unavailable, and winget puts its shims in WinGet\Links; neither is
// guaranteed to be on the PATH Cortex inherited, so probe them before `where`.
function resolveWindowsBin(name: string): string | null {
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const exe = `${name}.exe`;
  for (const candidate of [
    path.join(local, 'CallBot', name, 'bin', exe),
    path.join(local, 'Microsoft', 'WinGet', 'Links', exe),
  ]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  try {
    const found = execFileSync('where.exe', [exe], { encoding: 'utf8', timeout: 2000, windowsHide: true })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (found) return found;
  } catch {
    /* not on PATH */
  }
  return null;
}

function listAudioDevices(): string[] | null {
  const bin = resolveBin('SwitchAudioSource');
  if (!bin) return null;
  try {
    return execFileSync(bin, ['-a'], { encoding: 'utf8', timeout: 3000 })
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

function listVideoDevices(): string[] | null {
  const bin = resolveBin('ffmpeg');
  if (!bin) return null;
  try {
    execFileSync(bin, ['-f', 'avfoundation', '-list_devices', 'true', '-i', ''], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return null;
  } catch (error) {
    const output = error && typeof error === 'object' && 'stderr' in error
      ? String((error as { stderr?: Buffer | string }).stderr || '')
      : '';
    const videoBlock = output.match(/AVFoundation video devices:\s*([\s\S]*?)AVFoundation audio devices:/i)?.[1];
    if (!videoBlock) return null;
    return videoBlock
      .split(/\r?\n/)
      .map((line) => line.match(/\[\d+\]\s+(.+)$/)?.[1]?.trim() || '')
      .filter(Boolean);
  }
}

export function listCallbotDevices(): { audio: string[]; video: string[] } {
  if (IS_WINDOWS) {
    const ffmpeg = resolveBin('ffmpeg');
    return (ffmpeg && listDshowDevices(ffmpeg)) || { audio: [], video: [] };
  }
  return {
    audio: listAudioDevices() || [],
    video: listVideoDevices() || [],
  };
}

export function checkCallbotReadiness(): CallbotReadiness {
  if (IS_WINDOWS) return checkCallbotReadinessWindows();
  const items: ReadinessItem[] = [];
  const push = (item: ReadinessItem) => items.push(item);
  const installedApp = installedCallbotApp();

  // App + verified prebuilt runtime + config
  push({
    id: 'callbot-app',
    label: 'Callbot app installed',
    state: installedApp ? 'ok' : 'missing',
    detail: installedApp?.path || CALLBOT_APP_PATH,
    required: true,
  });
  const runtimeRoot = installedApp
    ? path.join(installedApp.path, 'Contents', 'Resources', 'app')
    : path.join(CALLBOT_APP_PATH, 'Contents', 'Resources', 'app');
  const processTap = path.join(runtimeRoot, 'native', 'coreaudio-process-tap', 'build', 'coreaudio-process-tap');
  const outputPlayer = path.join(runtimeRoot, 'native', 'coreaudio-output-player', 'build', 'coreaudio-output-player');
  const packagedDriver = path.join(runtimeRoot, 'native', 'botmic-driver', 'build', 'WAAudioBridge.driver');
  const prebuiltRuntimePresent = [processTap, outputPlayer, packagedDriver].every((target) => fs.existsSync(target));
  push({
    id: 'prebuilt-runtime',
    label: 'Prebuilt audio runtime present',
    state: prebuiltRuntimePresent ? 'ok' : 'missing',
    detail: prebuiltRuntimePresent ? runtimeRoot : 'Reinstall CallBot from its verified release',
    required: true,
  });
  const { envFile } = callbotConfigPaths();
  const { exists: envExists, values } = readCallbotEnv();
  push({
    id: 'env',
    label: 'Configuration file present',
    state: envExists ? 'ok' : 'missing',
    detail: envExists ? envFile : `Created at ${envFile} when you save any field below`,
    required: true,
    action: envExists ? undefined : { label: 'Fill in', kind: 'section', target: 'codex' },
  });
  push({
    id: 'elevenlabs-key',
    label: 'ElevenLabs API key set',
    state: values.ELEVENLABS_API_KEY ? 'ok' : 'missing',
    detail: values.ELEVENLABS_API_KEY ? 'configured' : 'ELEVENLABS_API_KEY is empty',
    required: true,
    action: values.ELEVENLABS_API_KEY ? undefined : { label: 'Set key', kind: 'section', target: 'elevenlabs' },
  });

  // Audio driver + virtual devices (the load-bearing call route). The release
  // installer embeds the qualified driver inside the app and copies that exact
  // payload to the HAL directory. Repair repeats only that copy; it never runs
  // Xcode or builds from a source checkout.
  const driverFix: ReadinessAction = {
    label: 'Copy repair',
    kind: 'command',
    target:
      `sudo rm -rf '${WA_AUDIO_DRIVER}' && ` +
      `sudo /usr/bin/ditto '${packagedDriver}' '${WA_AUDIO_DRIVER}' && ` +
      `sudo chown -R root:wheel '${WA_AUDIO_DRIVER}' && ` +
      'sudo killall coreaudiod',
  };
  const driverInstalled = fs.existsSync(WA_AUDIO_DRIVER);
  push({
    id: 'audio-driver',
    label: 'WA Audio Bridge driver installed',
    state: driverInstalled ? 'ok' : 'missing',
    detail: WA_AUDIO_DRIVER,
    required: true,
    action: driverInstalled ? undefined : driverFix,
  });
  const devices = listAudioDevices();
  const missingDevices = devices ? WA_AUDIO_DEVICES.filter((d) => !devices.includes(d)) : null;
  const devicesOk = devices !== null && missingDevices!.length === 0;
  push({
    id: 'audio-devices',
    label: 'Virtual call devices available',
    state: devices === null ? 'unknown' : devicesOk ? 'ok' : 'missing',
    detail:
      devices === null
        ? 'could not list audio devices (SwitchAudioSource missing)'
        : devicesOk
          ? WA_AUDIO_DEVICES.join(', ')
          : `missing: ${missingDevices!.join(', ')}`,
    required: true,
    action: devicesOk ? undefined : driverFix,
  });

  // Required CLI tools
  for (const [name, pkg] of [
    ['ffmpeg', 'ffmpeg'],
    ['SwitchAudioSource', 'switchaudio-osx'],
  ] as const) {
    const resolved = resolveBin(name);
    push({
      id: `tool-${name.toLowerCase()}`,
      label: `${name} installed`,
      state: resolved ? 'ok' : 'missing',
      detail: resolved || `brew install ${pkg}`,
      required: true,
      action: resolved ? undefined : { label: 'Copy install', kind: 'command', target: `brew install ${pkg}` },
    });
  }

  // Optional: video (OBS) and Telegram (php) paths
  const obsInstalled = fs.existsSync('/Applications/OBS.app');
  push({
    id: 'obs-app',
    label: 'OBS installed (video calls)',
    state: obsInstalled ? 'ok' : 'missing',
    detail: obsInstalled ? '/Applications/OBS.app' : 'Required for video calls only',
    required: false,
    action: obsInstalled ? undefined : { label: 'Download', kind: 'external', target: 'https://obsproject.com/download' },
  });
  const php = resolveBin('php');
  push({
    id: 'tool-php',
    label: 'PHP installed (Telegram MTProto)',
    state: php ? 'ok' : 'missing',
    detail: php || 'Required for Telegram calls only',
    required: false,
    action: php ? undefined : { label: 'Copy install', kind: 'command', target: 'brew install php' },
  });

  // macOS TCC permissions are managed by the CallBot app; Cortex cannot read
  // or grant them, so the user confirms them after visiting Settings.
  for (const perm of [
    { id: 'perm-accessibility', label: 'Accessibility permission (CallBot)', pane: 'Privacy_Accessibility', detail: 'Allow CallBot to click call buttons and read call windows' },
    { id: 'perm-automation', label: 'Automation permission', pane: 'Privacy_Automation', detail: 'Control WhatsApp / Telegram / OBS' },
    { id: 'perm-screen', label: 'Screen recording permission', pane: 'Privacy_ScreenCapture', detail: 'Screen & audio capture for video calls' },
  ] as const) {
    push({
      id: perm.id,
      label: perm.label,
      state: 'unknown',
      detail: perm.detail,
      required: false,
      ackable: true,
      action: { label: 'Open Settings', kind: 'external', target: settingsPane(perm.pane) },
    });
  }

  const ok = items.every((i) => !i.required || i.state === 'ok');
  return { items, ok };
}

// VB-CABLE's recording endpoint, as DirectShow lists it. CallBot reads the
// caller from it; its playback twin "CABLE Input" is not a capture device and
// so never appears in this listing.
const VB_CABLE_CAPTURE_DEVICE = 'CABLE Output (VB-Audio Virtual Cable)';

/** Windows readiness: the NSIS install, its prebuilt WASAPI helper, config, and
 *  the VB-CABLE route. There are no TCC-style permissions to confirm. */
function checkCallbotReadinessWindows(): CallbotReadiness {
  const items: ReadinessItem[] = [];
  const installedApp = installedCallbotApp();
  items.push({
    id: 'callbot-app',
    label: 'Callbot app installed',
    state: installedApp ? 'ok' : 'missing',
    detail: installedApp?.path || callbotWindowsExe(),
    required: true,
  });
  const helper = callbotWindowsAudioHelper();
  const helperPresent = fs.existsSync(helper);
  items.push({
    id: 'prebuilt-runtime',
    label: 'Prebuilt audio runtime present',
    state: helperPresent ? 'ok' : 'missing',
    detail: helperPresent ? helper : 'Reinstall CallBot from its verified release',
    required: true,
  });
  const { envFile } = callbotConfigPaths();
  const { exists: envExists, values } = readCallbotEnv();
  items.push({
    id: 'env',
    label: 'Configuration file present',
    state: envExists ? 'ok' : 'missing',
    detail: envExists ? envFile : `Created at ${envFile} when you save any field below`,
    required: true,
    action: envExists ? undefined : { label: 'Fill in', kind: 'section', target: 'codex' },
  });
  items.push({
    id: 'elevenlabs-key',
    label: 'ElevenLabs API key set',
    state: values.ELEVENLABS_API_KEY ? 'ok' : 'missing',
    detail: values.ELEVENLABS_API_KEY ? 'configured' : 'ELEVENLABS_API_KEY is empty',
    required: true,
    action: values.ELEVENLABS_API_KEY ? undefined : { label: 'Set key', kind: 'section', target: 'elevenlabs' },
  });

  const ffmpeg = resolveBin('ffmpeg');
  items.push({
    id: 'tool-ffmpeg',
    label: 'ffmpeg installed',
    state: ffmpeg ? 'ok' : 'missing',
    detail: ffmpeg || 'Installed by CallBot\'s first-install setup, or: winget install Gyan.FFmpeg',
    required: true,
    action: ffmpeg ? undefined : { label: 'Copy install', kind: 'command', target: 'winget install --id Gyan.FFmpeg' },
  });
  const devices = ffmpeg ? listDshowDevices(ffmpeg) : null;
  const cablePresent = devices?.audio.includes(VB_CABLE_CAPTURE_DEVICE) ?? false;
  items.push({
    id: 'audio-devices',
    label: 'VB-CABLE virtual call device available',
    state: devices === null ? 'unknown' : cablePresent ? 'ok' : 'missing',
    detail: devices === null
      ? 'could not list audio devices (ffmpeg missing)'
      : cablePresent ? VB_CABLE_CAPTURE_DEVICE : 'VB-CABLE is not installed, or Windows needs a restart after installing it',
    required: true,
    action: cablePresent ? undefined : { label: 'Download', kind: 'external', target: 'https://vb-audio.com/Cable/' },
  });

  const ok = items.every((i) => !i.required || i.state === 'ok');
  return { items, ok };
}
