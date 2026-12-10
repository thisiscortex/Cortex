import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { installedCallbotApp, selectedCallbotApp } from './callbot-config';
import { builderPublishChannel, ownBuildOptIn } from './builder/product-channel';
import { STATE_DIR } from './paths';

export const CALLBOT_OFFICIAL_REPO = 'thisiscortex/callbot-dist';
const VERSION = /^\d+\.\d+\.\d+$/;
const TAG = /^callbot-v(\d+\.\d+\.\d+)$/;

export function callbotVersionIsNewer(next: string, current: string): boolean {
  if (!VERSION.test(next) || !VERSION.test(current)) return false;
  const a = next.split('.').map(Number);
  const b = current.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

export function readCallbotVersion(appPath: string, platform = process.platform): string | null {
  const file = platform === 'win32'
    ? path.join(path.dirname(appPath), 'resources', 'app', 'package.json')
    : path.join(appPath, 'Contents', 'Resources', 'app', 'package.json');
  try {
    const version = JSON.parse(fs.readFileSync(file, 'utf8')).version;
    return typeof version === 'string' && VERSION.test(version) ? version : null;
  } catch { return null; }
}

export interface CallbotUpdateChannel {
  repo: string;
  tag: string | null;
  target: string;
  manifest: string;
  artifact: string;
  appName: string;
  bundleId: string;
  qualification: 'prebuilt' | 'development';
}

export function callbotUpdateChannel(): CallbotUpdateChannel {
  const own = ownBuildOptIn('callbot');
  const builder = own ? builderPublishChannel('callbot') : null;
  if (own && (!builder || process.platform === 'win32')) {
    throw new Error('The selected CallBot Builder release is unavailable. Publish your build or select the official channel in Cortex Builder.');
  }
  let arch: string = process.arch;
  if (process.platform === 'darwin') {
    try {
      arch = execFileSync('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'], { encoding: 'utf8', timeout: 5000 }).trim() === '1' ? 'arm64' : 'x64';
    } catch { /* process architecture remains the fallback */ }
  }
  const windows = process.platform === 'win32';
  if (!windows && (process.platform !== 'darwin' || !['arm64', 'x64'].includes(arch))) {
    throw new Error('CallBot updates support macOS and Windows only.');
  }
  return {
    repo: builder ? `${builder.owner}/${builder.repo}` : CALLBOT_OFFICIAL_REPO,
    tag: builder?.tag || null,
    target: windows ? 'win32-x64' : `darwin-${arch}`,
    manifest: windows ? 'callbot-release-windows-x64.json' : arch === 'arm64' ? 'callbot-release.json' : 'callbot-release-x64.json',
    artifact: windows ? 'CallBot-Setup.exe' : arch === 'arm64' ? 'CallBot-arm64.zip' : 'CallBot-x64.zip',
    appName: own ? 'CallBot Development' : 'CallBot',
    bundleId: own ? 'com.local.callbot.development' : 'com.agentsmarketcap.callbot',
    qualification: own ? 'development' : 'prebuilt',
  };
}

export function pickCallbotUpdateRelease(releases: unknown, channel: CallbotUpdateChannel): string | null {
  if (!Array.isArray(releases)) throw new Error('Invalid CallBot release listing.');
  const tags = releases.filter((r) => r && !r.draft && !r.prerelease && typeof r.tag_name === 'string'
    && TAG.test(r.tag_name) && (!channel.tag || r.tag_name === channel.tag)
    && Array.isArray(r.assets) && [channel.manifest, channel.artifact].every((name) => r.assets.some((a: { name?: string }) => a.name === name)))
    .map((r) => r.tag_name as string);
  return tags.sort((a, b) => callbotVersionIsNewer(a.slice(9), b.slice(9)) ? -1 : callbotVersionIsNewer(b.slice(9), a.slice(9)) ? 1 : 0)[0] || null;
}

export function validateCallbotUpdateManifest(raw: unknown, channel: CallbotUpdateChannel, tag: string): void {
  const m = raw as Record<string, any> | null;
  if (!m || m.schemaVersion !== 1 || m.productId !== 'callbot' || m.target !== channel.target
    || m.distributionRepo !== channel.repo || m.releaseTag !== tag || !TAG.test(tag)
    || m.qualification !== channel.qualification || !/^[a-f0-9]{40}$/.test(m.sourceCommit)
    || m.app?.artifact !== channel.artifact || m.app?.bundleName !== channel.appName || m.app?.bundleId !== channel.bundleId
    || !Number.isSafeInteger(m.app?.bytes) || m.app.bytes < 1024 || m.app.bytes > 4 * 1024 ** 3
    || !/^[a-f0-9]{64}$/.test(m.app?.sha256)) {
    throw new Error('CallBot release manifest does not match the selected channel.');
  }
}

async function githubJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'cortex-callbot-updater' },
    signal: AbortSignal.timeout(20000), cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Could not check CallBot updates (HTTP ${response.status}).`);
  const text = await response.text();
  if (text.length > 4 * 1024 * 1024) throw new Error('CallBot release response is too large.');
  return JSON.parse(text);
}

/** Poll-safe disk read; only an explicit check or update reaches GitHub. */
export async function checkCallbotUpdate(force = false) {
  const app = installedCallbotApp();
  const installedVersion = app ? readCallbotVersion(app.path) : null;
  const channel = callbotUpdateChannel();
  const key = [channel.repo, channel.target, channel.tag || 'latest'].join(':');
  const cacheFile = path.join(STATE_DIR, 'callbot-update-cache.json');
  let cached: { key?: string; tag?: string } | null = null;
  try { cached = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* no cached check */ }
  let tag = cached?.key === key && TAG.test(cached.tag || '') ? cached.tag! : null;
  if (force) {
    const url = `https://api.github.com/repos/${channel.repo}/releases${channel.tag ? `/tags/${channel.tag}` : '?per_page=100'}`;
    const listing = await githubJson(url);
    tag = pickCallbotUpdateRelease(channel.tag ? [listing] : listing, channel);
    if (!tag) throw new Error('No published CallBot release includes the app for this platform.');
    const manifest = await githubJson(`https://github.com/${channel.repo}/releases/download/${tag}/${channel.manifest}`);
    validateCallbotUpdateManifest(manifest, channel, tag);
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const temporary = `${cacheFile}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify({ key, tag }), { mode: 0o600 });
    fs.renameSync(temporary, cacheFile);
  }
  const availableVersion = tag?.match(TAG)?.[1] || null;
  return {
    installed: app !== null,
    installedVersion,
    availableVersion,
    updateAvailable: !!app && !!installedVersion && !!availableVersion && callbotVersionIsNewer(availableVersion, installedVersion),
    fromCache: !force,
    surfaces: { window: false, launch: false, settings: false },
    localSource: false,
  };
}

export function installedSelectedCallbotVersion(): string | null {
  return readCallbotVersion(selectedCallbotApp().path);
}
