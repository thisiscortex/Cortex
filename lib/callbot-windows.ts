import { spawn, spawnSync, execFileSync } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

// CallBot on Windows ships as a per-user NSIS installer (CallBot-Setup.exe)
// published next to the macOS archives in the same callbot-dist release. Its
// manifest (callbot-release-windows-x64.json) pins the installer's size and
// SHA-256. Cortex resolves the newest release that actually carries both
// Windows assets, verifies the download against the manifest, then runs the
// installer silently. The installer itself installs VB-CABLE (one UAC prompt);
// ffmpeg, the VC++ runtime and WhatsApp Desktop are handled by CallBot's own
// first-install setup.

export const CALLBOT_WINDOWS_INSTALLER = 'CallBot-Setup.exe';
export const CALLBOT_WINDOWS_MANIFEST = 'callbot-release-windows-x64.json';
const CALLBOT_WINDOWS_TARGET = 'win32-x64';
const MAX_INSTALLER_BYTES = 2 * 1024 * 1024 * 1024;

function localAppData(): string {
  return process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
}

/** Fixed per-user install directory, passed to the installer with /D= so the
 *  location never depends on the NSIS default or a previous custom choice. */
export function callbotWindowsInstallDir(): string {
  return path.join(localAppData(), 'Programs', 'CallBot');
}

export function callbotWindowsExe(): string {
  return path.join(callbotWindowsInstallDir(), 'CallBot.exe');
}

export function callbotWindowsAudioHelper(): string {
  return path.join(callbotWindowsInstallDir(), 'resources', 'native', 'windows-audio-helper', 'windows-audio-helper.exe');
}

/** Windows on x64, or Windows 11 on Arm running the x64 build under emulation. */
export function windowsCallbotSupported(arch: string = process.arch): boolean {
  return arch === 'x64' || arch === 'arm64';
}

export interface WindowsReleaseManifest {
  releaseTag: string;
  bytes: number;
  sha256: string;
}

function exactKeys(value: unknown, keys: string[], label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    throw new Error(`${label} has unexpected fields`);
  }
  return value as Record<string, unknown>;
}

/** Same rules as the macOS installer's manifest validator, for the Windows target. */
export function validateWindowsManifest(
  raw: Buffer,
  expected: { repo: string; tag: string; appName: string; bundleId: string; qualification: 'prebuilt' | 'development' },
): WindowsReleaseManifest {
  if (raw.length < 2 || raw.length > 64 * 1024) throw new Error('manifest size is invalid');
  const manifest = exactKeys(JSON.parse(raw.toString('utf8')), [
    'schemaVersion', 'productId', 'target', 'releaseTag', 'sourceCommit',
    'distributionRepo', 'qualification', 'app',
  ], 'manifest');
  const app = exactKeys(manifest.app, ['artifact', 'bytes', 'sha256', 'bundleName', 'bundleId'], 'manifest app');
  if (manifest.schemaVersion !== 1 || manifest.productId !== 'callbot' || manifest.target !== CALLBOT_WINDOWS_TARGET) {
    throw new Error('manifest identity is invalid');
  }
  if (manifest.releaseTag !== expected.tag || manifest.distributionRepo !== expected.repo) {
    throw new Error('manifest release channel does not match the request');
  }
  if (typeof manifest.sourceCommit !== 'string' || !/^[a-f0-9]{40}$/.test(manifest.sourceCommit)) {
    throw new Error('manifest source commit is invalid');
  }
  if (manifest.qualification !== expected.qualification) {
    throw new Error('manifest qualification does not match the selected CallBot channel');
  }
  if (app.artifact !== CALLBOT_WINDOWS_INSTALLER) throw new Error('manifest app artifact is invalid');
  if (typeof app.bytes !== 'number' || !Number.isSafeInteger(app.bytes) || app.bytes < 1024 || app.bytes > MAX_INSTALLER_BYTES) {
    throw new Error('manifest app size is invalid');
  }
  if (typeof app.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(app.sha256)) throw new Error('manifest app checksum is invalid');
  if (app.bundleName !== expected.appName || app.bundleId !== expected.bundleId) {
    throw new Error('manifest app identity does not match the selected CallBot channel');
  }
  return { releaseTag: expected.tag, bytes: app.bytes, sha256: app.sha256 };
}

interface GitHubRelease {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: Array<{ name?: unknown }>;
}

/** Picks the newest published release that carries both Windows assets, so a
 *  macOS-only release published later never breaks Windows installs. */
export function pickWindowsRelease(releases: GitHubRelease[]): string | null {
  for (const release of releases) {
    if (release.draft || release.prerelease) continue;
    const tag = typeof release.tag_name === 'string' ? release.tag_name : '';
    if (!/^callbot-v\d+\.\d+\.\d+$/.test(tag)) continue;
    const names = new Set((release.assets || []).map((asset) => asset.name));
    if (names.has(CALLBOT_WINDOWS_INSTALLER) && names.has(CALLBOT_WINDOWS_MANIFEST)) return tag;
  }
  return null;
}

async function fetchOk(url: string, accept: string): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { Accept: accept, 'User-Agent': 'cortex-callbot-installer' },
        redirect: 'follow',
      });
      if (response.ok) return response;
      lastError = new Error(`${response.status} ${response.statusText}`);
      if (response.status < 500 && response.status !== 429) break;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
  }
  throw new Error(`${url}: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

async function downloadVerified(url: string, dest: string, expected: WindowsReleaseManifest): Promise<void> {
  const response = await fetchOk(url, 'application/octet-stream');
  if (!response.body) throw new Error('the CallBot installer download was empty');
  const hash = crypto.createHash('sha256');
  let bytes = 0;
  const body = Readable.fromWeb(response.body as import('stream/web').ReadableStream);
  body.on('data', (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes > expected.bytes) body.destroy(new Error('the CallBot installer is larger than its manifest'));
    hash.update(chunk);
  });
  await pipeline(body, fs.createWriteStream(dest, { mode: 0o600 }));
  if (bytes !== expected.bytes) throw new Error('the CallBot installer has an unexpected size');
  if (hash.digest('hex') !== expected.sha256) throw new Error('the CallBot installer failed SHA-256 verification');
}

function runAndWait(file: string, args: string[], verbatim = false): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: verbatim });
    child.on('error', reject);
    child.on('close', (code) => resolve(code ?? 1));
  });
}

// VB-CABLE Driver Pack 45 is the first pack with an Arm64 kernel driver
// (vbaudio_cable64arm_win10.sys); the x64 setup picks it on Windows on Arm.
// The CallBot 1.3.15 installer still fetches Pack 43 (x86/x64 only) and passes
// `/S`, which VB-CABLE's setup ignores, so Cortex installs the driver itself
// first and the CallBot installer then finds it and skips its own step.
const VBCABLE_PACK_URL = 'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack45.zip';
const VBCABLE_PACK: WindowsReleaseManifest = {
  releaseTag: 'VBCABLE_Driver_Pack45',
  bytes: 1318877,
  sha256: 'b950e39f01af1d04ea623c8f6d8eb9b6ea5c477c637295fabf20631c85116bfb',
};

/** True when the VB-CABLE sound device is present and working. Its registry
 *  key is not used: it can outlive an uninstall and appear after the device. */
export function vbCableInstalled(): boolean {
  const command = "if (Get-CimInstance Win32_SoundDevice | Where-Object { $_.Name -match 'VB-Audio Virtual Cable' -and $_.Status -eq 'OK' }) { exit 0 } else { exit 1 }";
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    stdio: 'ignore', windowsHide: true, timeout: 20_000,
  });
  return result.status === 0;
}

async function ensureVbCable(work: string, log: (line: string) => void): Promise<void> {
  if (vbCableInstalled()) {
    log('  VB-CABLE already installed');
    return;
  }
  log('[Cortex] Installing VB-CABLE audio driver (approve the administrator prompt)');
  const zip = path.join(work, 'VBCABLE_Driver_Pack45.zip');
  await downloadVerified(VBCABLE_PACK_URL, zip, VBCABLE_PACK);
  const extracted = path.join(work, 'vbcable');
  fs.mkdirSync(extracted);
  // tar.exe ships with Windows 10 1803+ and reads zip archives.
  if (await runAndWait(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', extracted]) !== 0) {
    throw new Error('Could not extract the VB-CABLE driver pack.');
  }
  const setup = path.join(extracted, 'VBCABLE_Setup_x64.exe');
  if (!fs.existsSync(setup)) throw new Error('The VB-CABLE driver pack does not contain VBCABLE_Setup_x64.exe.');
  // `-i -h` is VB-CABLE's silent install. The setup does not elevate itself,
  // so ask for administrator rights explicitly; a declined prompt throws.
  const psQuote = (value: string) => `'${value.replace(/'/g, "''")}'`;
  // The signer check matches the Call Assistant installer's VB-Audio pin.
  const command = [
    `$s = Get-AuthenticodeSignature -LiteralPath ${psQuote(setup)}`,
    "if ($s.Status -ne 'Valid' -or !$s.SignerCertificate -or $s.SignerCertificate.Subject -notmatch 'BUREL VINCENT') { exit 91 }",
    `$p = Start-Process -FilePath ${psQuote(setup)} -ArgumentList '-i','-h' -Verb RunAs -Wait -PassThru`,
    'exit $p.ExitCode',
  ].join('; ');
  const code = await runAndWait('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command]);
  if (code === 91) throw new Error('The VB-CABLE installer failed Authenticode verification and was not run.');
  // The setup can exit 0 after showing an error, so trust only the result. It
  // also finishes registering the driver a few seconds after it exits.
  for (let waited = 0; waited < 20 && !vbCableInstalled(); waited += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (!vbCableInstalled()) {
    throw new Error(code === 0
      ? 'VB-CABLE did not install. Run the install again, or install VB-CABLE from https://vb-audio.com/Cable/.'
      : 'VB-CABLE needs the Windows administrator prompt approved. Run the install again and choose Yes.');
  }
  log('  VB-CABLE installed');
}

export function quitCallbotWindows(): void {
  try {
    execFileSync('taskkill', ['/IM', 'CallBot.exe', '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 15_000 });
  } catch {
    /* not running */
  }
}

export async function installCallbotWindows(
  options: { repo: string; appName: string; bundleId: string; tag?: string },
  log: (line: string) => void,
): Promise<void> {
  if (!windowsCallbotSupported()) throw new Error(`CallBot for Windows needs an x64 or Arm64 PC; this one is ${process.arch}.`);

  log('[Cortex] Resolving verified release');
  let tag = options.tag;
  if (tag && !/^callbot-v\d+\.\d+\.\d+$/.test(tag)) throw new Error('Invalid CallBot release tag.');
  if (!tag) {
    const listing = await fetchOk(`https://api.github.com/repos/${options.repo}/releases?per_page=100`, 'application/vnd.github+json');
    tag = pickWindowsRelease(await listing.json() as GitHubRelease[]) || undefined;
  }
  if (!tag) throw new Error(`No CallBot release in ${options.repo} includes the Windows installer yet.`);
  log(`  release ${options.repo}@${tag}`);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-callbot-win-'));
  try {
    log('[Cortex] Downloading release manifest');
    const base = `https://github.com/${options.repo}/releases/download/${tag}`;
    const rawManifest = Buffer.from(await (await fetchOk(`${base}/${CALLBOT_WINDOWS_MANIFEST}`, 'application/octet-stream')).arrayBuffer());
    const manifest = validateWindowsManifest(rawManifest, {
      repo: options.repo, tag, appName: options.appName, bundleId: options.bundleId, qualification: 'prebuilt',
    });
    log('  manifest verified (prebuilt, win32-x64)');

    log(`[Cortex] Downloading prebuilt CallBot (${(manifest.bytes / 1024 / 1024).toFixed(0)} MB)`);
    const installer = path.join(work, CALLBOT_WINDOWS_INSTALLER);
    await downloadVerified(`${base}/${CALLBOT_WINDOWS_INSTALLER}`, installer, manifest);
    log('[Cortex] Verifying release');
    log('  size and SHA-256 match the release manifest');

    await ensureVbCable(work, log);

    log('[Cortex] Quitting Callbot if it is running.');
    quitCallbotWindows();

    log('[Cortex] Running CallBot installer');
    // NSIS: /S is silent; /D= must be the last argument and unquoted.
    const installDir = callbotWindowsInstallDir();
    const code = await runAndWait(installer, ['/S', `/D=${installDir}`], true);
    if (code !== 0) {
      throw new Error(`The CallBot installer exited with code ${code}. VB-CABLE needs the administrator prompt approved; run the install again.`);
    }
    if (!fs.existsSync(callbotWindowsExe())) throw new Error('The CallBot installer finished without installing CallBot.exe.');
    log(`  installed ${installDir}`);
    log('[Cortex] CallBot installation complete');
  } finally {
    // Best effort: an elevated child can still hold extracted files open, and a
    // cleanup error must never replace the install's own result.
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { /* left in %TEMP% */ }
  }
}

export async function uninstallCallbotWindows(log: (line: string) => void): Promise<void> {
  log('[Cortex] Quitting Callbot if it is running.');
  quitCallbotWindows();
  const installDir = callbotWindowsInstallDir();
  const uninstaller = path.join(installDir, 'Uninstall CallBot.exe');
  log('[Cortex] Removing the official CallBot application');
  if (fs.existsSync(uninstaller)) {
    // The NSIS uninstaller relaunches itself from %TEMP% and returns at once,
    // so wait for the application itself to disappear.
    await runAndWait(uninstaller, ['/S']);
    for (let waited = 0; waited < 120 && fs.existsSync(callbotWindowsExe()); waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  if (fs.existsSync(callbotWindowsExe())) fs.rmSync(installDir, { recursive: true, force: true });
  log('[Cortex] Callbot removed.');
}

/** Starts CallBot.exe detached from Cortex so it outlives the request. */
export function launchCallbotWindows(): void {
  const child = spawn(callbotWindowsExe(), [], { detached: true, stdio: 'ignore', windowsHide: false });
  child.unref();
}

/** DirectShow device names (`ffmpeg -list_devices true -f dshow -i dummy`), or
 *  null when ffmpeg is unavailable or its output cannot be parsed. */
export function listDshowDevices(ffmpeg: string): { audio: string[]; video: string[] } | null {
  // The listing goes to stderr; depending on the ffmpeg version the exit code
  // is 0 or 1, so read stderr either way.
  const result = spawnSync(ffmpeg, ['-hide_banner', '-list_devices', 'true', '-f', 'dshow', '-i', 'dummy'], {
    encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  const output = String(result.stderr || '');
  const audio: string[] = [];
  const video: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    if (/Alternative name/i.test(line)) continue;
    const match = line.match(/"([^"]+)"\s*\((audio|video)\)/);
    if (match) (match[2] === 'audio' ? audio : video).push(match[1]);
  }
  return audio.length || video.length ? { audio, video } : null;
}
