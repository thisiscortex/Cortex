import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { downloadVerified } from './runtime-download';
import { singleFlight } from './runtime-singleflight';

/**
 * Cortex-managed FFmpeg + ffprobe for apps that need them (video-use,
 * pyVideoTrans, ...). Same model as the managed Python: downloaded once on the
 * first `ffmpeg` preflight, pinned by URL + sha256 per target, shared by every
 * app, one download however many apps ask (`singleFlight`).
 *
 * Builds are GPL (libx264, libx265, libass) and not "nonfree", so they may be
 * fetched and used locally; Cortex never bundles or redistributes them, and the
 * folder gets a NOTICE with the source and license. None of these static builds
 * ships `rubberband`; an app that needs it (pyVideoTrans) still reports that.
 */

export const MANAGED_FFMPEG_ENV = 'CORTEX_APPSTORE_FFMPEG';
export const MANAGED_FFMPEG_MARKER = '.cortex-ffmpeg.json';
const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;

export interface FfmpegTarget {
  id: string;
  version: string;
  /** One zip per tool (macOS) or one zip holding both (Windows). */
  archives: Array<{ url: string; sha256: string; entries: Record<string, string> }>;
  source: string;
  licenseUrl: string;
}

export const FFMPEG_TARGETS: Readonly<Record<string, FfmpegTarget>> = Object.freeze<Record<string, FfmpegTarget>>({
  'darwin-arm64': {
    id: 'martin-riedl-9.0.2',
    version: '9.0.2',
    archives: [
      { url: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffmpeg.zip', sha256: 'c8ed4c4e6978a03c485edbfe4e0a5dc2380f8a30bba5150531b31b094492d924', entries: { ffmpeg: 'ffmpeg' } },
      { url: 'https://ffmpeg.martin-riedl.de/download/macos/arm64/1789931890_9.0.2/ffprobe.zip', sha256: 'fcbe839537485eaee7a7a8bc5cbc0f90d53617e80943e8a5b2e31cb851197ea6', entries: { ffprobe: 'ffprobe' } },
    ],
    source: 'https://ffmpeg.martin-riedl.de (FFmpeg 9.0.2, GPL v3, static)',
    licenseUrl: 'https://www.gnu.org/licenses/gpl-3.0.html',
  },
  'darwin-x64': {
    id: 'martin-riedl-N-122320',
    version: 'N-122320-g38e89fe502',
    archives: [
      { url: 'https://ffmpeg.martin-riedl.de/download/macos/amd64/1767299902_N-122320-g38e89fe502/ffmpeg.zip', sha256: '6f0736d424b7426f8cbb7bba5c5448d94c976c138c669593b1f40ba534ed192f', entries: { ffmpeg: 'ffmpeg' } },
      { url: 'https://ffmpeg.martin-riedl.de/download/macos/amd64/1767299902_N-122320-g38e89fe502/ffprobe.zip', sha256: '46852ce00ae6f722ed30be269f310ea96c106a4246f2905d3147c5e02293081c', entries: { ffprobe: 'ffprobe' } },
    ],
    source: 'https://ffmpeg.martin-riedl.de (FFmpeg git N-122320-g38e89fe502, GPL, static)',
    licenseUrl: 'https://www.gnu.org/licenses/gpl-3.0.html',
  },
  'win32-x64': {
    id: 'gyan-2026-11-02',
    version: '2026-11-02-git-b034eb5e7e',
    archives: [
      {
        url: 'https://github.com/GyanD/codexffmpeg/releases/download/2026-11-02-git-b034eb5e7e/ffmpeg-2026-11-02-git-b034eb5e7e-essentials_build.zip',
        sha256: 'ff646d864bd9b0fa6e0be55acaa2e1f0ad7210c309325f13853c89bf7afd79e7',
        entries: {
          'ffmpeg.exe': 'ffmpeg-2026-11-02-git-b034eb5e7e-essentials_build/bin/ffmpeg.exe',
          'ffprobe.exe': 'ffmpeg-2026-11-02-git-b034eb5e7e-essentials_build/bin/ffprobe.exe',
          'LICENSE.txt': 'ffmpeg-2026-11-02-git-b034eb5e7e-essentials_build/LICENSE',
        },
      },
    ],
    source: 'https://www.gyan.dev/ffmpeg/builds/ (GyanD/codexffmpeg essentials, GPL v3, static)',
    licenseUrl: 'https://www.gnu.org/licenses/gpl-3.0.html',
  },
});

export class ManagedFfmpegError extends Error {
  constructor(message: string, readonly code: 'ffmpeg_unsupported_platform' | 'ffmpeg_download_failed' | 'ffmpeg_invalid') {
    super(message);
    this.name = 'ManagedFfmpegError';
  }
}

export interface ManagedFfmpeg { root: string; ffmpeg: string; ffprobe: string; binDir: string; version: string }

export interface FfmpegRuntimeOptions {
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchImpl?: typeof fetch;
  onProgress?: (message: string) => void;
  /** Tests only: replace the pinned archives. */
  targetOverride?: FfmpegTarget;
  /** Tests only: skip running the downloaded binary. */
  skipQualification?: boolean;
}

function resolve(options: FfmpegRuntimeOptions): { root: string; target: FfmpegTarget; key: string; windows: boolean } {
  const platform = options.platform ?? process.platform;
  const key = `${platform}-${options.arch ?? process.arch}`;
  const target = options.targetOverride ?? FFMPEG_TARGETS[key];
  if (!target) {
    throw new ManagedFfmpegError(`Cortex cannot set up FFmpeg automatically on ${key}. Install FFmpeg yourself, then try again.`, 'ffmpeg_unsupported_platform');
  }
  const dataDir = options.dataDir ?? (process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions'));
  return { root: path.join(dataDir, 'runtimes', 'ffmpeg', `${target.id}-${key}`), target, key, windows: platform === 'win32' };
}

/** The ready managed FFmpeg, or null. Never downloads. */
export function findManagedFfmpeg(options: FfmpegRuntimeOptions = {}): ManagedFfmpeg | null {
  let r;
  try { r = resolve(options); } catch { return null; }
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(r.root, MANAGED_FFMPEG_MARKER), 'utf8')) as { id?: string };
    if (marker.id !== r.target.id) return null;
    const ffmpeg = path.join(r.root, r.windows ? 'ffmpeg.exe' : 'ffmpeg');
    const ffprobe = path.join(r.root, r.windows ? 'ffprobe.exe' : 'ffprobe');
    if (!fs.statSync(ffmpeg).isFile() || !fs.statSync(ffprobe).isFile()) return null;
    return { root: r.root, ffmpeg, ffprobe, binDir: r.root, version: r.target.version };
  } catch {
    return null;
  }
}

function extract(archive: string, into: string, windows: boolean): void {
  const result = windows
    ? spawnSync('tar', ['-xf', archive, '-C', into], { encoding: 'utf8', timeout: 5 * 60_000, windowsHide: true })
    : spawnSync('/usr/bin/unzip', ['-qq', '-o', archive, '-d', into], { encoding: 'utf8', timeout: 5 * 60_000 });
  if (result.status !== 0) throw new ManagedFfmpegError('The FFmpeg download could not be unpacked. Try again.', 'ffmpeg_invalid');
}

async function install(options: FfmpegRuntimeOptions): Promise<ManagedFfmpeg> {
  const { root, target, key, windows } = resolve(options);
  const fail = (message: string) => new ManagedFfmpegError(message, 'ffmpeg_download_failed');
  fs.mkdirSync(path.dirname(root), { recursive: true, mode: 0o700 });
  const staging = fs.mkdtempSync(path.join(path.dirname(root), `.staging-${key}-`));
  try {
    for (const [index, archive] of target.archives.entries()) {
      const file = path.join(staging, `download-${index}.zip`);
      const out = path.join(staging, `unpacked-${index}`);
      options.onProgress?.(`Downloading FFmpeg ${target.version} (shared by all apps)`);
      await downloadVerified({ url: archive.url, destination: file, expectedSha256: archive.sha256, maxBytes: MAX_ARCHIVE_BYTES, fetchImpl: options.fetchImpl, userAgent: 'Cortex-AppStore-FFmpeg/1', fail });
      options.onProgress?.('Unpacking FFmpeg');
      fs.mkdirSync(out);
      extract(file, out, windows);
      for (const [name, entry] of Object.entries(archive.entries)) {
        const from = path.join(out, ...entry.split('/'));
        const stat = fs.lstatSync(from, { throwIfNoEntry: false });
        if (!stat?.isFile() || stat.isSymbolicLink()) throw new ManagedFfmpegError('The FFmpeg download was incomplete. Try again.', 'ffmpeg_invalid');
        fs.copyFileSync(from, path.join(staging, name));
        if (!windows && (name === 'ffmpeg' || name === 'ffprobe')) fs.chmodSync(path.join(staging, name), 0o755);
      }
      fs.rmSync(file, { force: true });
      fs.rmSync(out, { recursive: true, force: true });
    }
    const ffmpegBin = path.join(staging, windows ? 'ffmpeg.exe' : 'ffmpeg');
    if (!options.skipQualification) {
      const version = spawnSync(ffmpegBin, ['-version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
      const encoders = spawnSync(ffmpegBin, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
      const filters = spawnSync(ffmpegBin, ['-hide_banner', '-filters'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
      const missing = [
        ...['libx264', 'aac'].filter((e) => !new RegExp(`\\s${e}\\s`).test(encoders.stdout)),
        ...['loudnorm', 'ass', 'subtitles'].filter((f) => !new RegExp(`\\s${f}\\s`).test(filters.stdout)),
      ];
      if (version.status !== 0 || missing.length) {
        throw new ManagedFfmpegError(`The downloaded FFmpeg did not start or is missing ${missing.join(', ') || 'features'}. Try again.`, 'ffmpeg_invalid');
      }
    }
    fs.writeFileSync(path.join(staging, 'NOTICE.txt'), `FFmpeg ${target.version}, downloaded by Cortex on demand (not bundled with Cortex).\nSource and build: ${target.source}\nLicense: GNU GPL, see ${target.licenseUrl}. FFmpeg source: https://ffmpeg.org/download.html\n`);
    fs.writeFileSync(path.join(staging, MANAGED_FFMPEG_MARKER), `${JSON.stringify({ schemaVersion: 1, id: target.id, version: target.version, target: key, installedAt: new Date().toISOString() }, null, 2)}\n`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.renameSync(staging, root);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  const ready = findManagedFfmpeg(options);
  if (!ready) throw new ManagedFfmpegError('FFmpeg was unpacked but could not be verified. Try again.', 'ffmpeg_invalid');
  return ready;
}

export async function ensureManagedFfmpeg(options: FfmpegRuntimeOptions & { onShared?: () => void } = {}): Promise<ManagedFfmpeg> {
  const existing = findManagedFfmpeg(options);
  if (existing) return existing;
  const { root } = resolve(options);
  return await singleFlight('ffmpeg', async () => findManagedFfmpeg(options) ?? install(options), {
    lockDir: path.join(path.dirname(path.dirname(root)), '.locks'),
    isReady: () => findManagedFfmpeg(options) !== null,
    onShared: () => { options.onProgress?.('FFmpeg is already being prepared for another app; waiting for it'); options.onShared?.(); },
  });
}
