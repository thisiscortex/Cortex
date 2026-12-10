import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as tar from 'tar';
import { downloadVerified } from './runtime-download';
import { singleFlight } from './runtime-singleflight';

/**
 * Cortex-managed `uv` (Astral's Python package/project manager) for apps whose
 * install adapter calls `uv sync` (Market Maker). Same model as Python/FFmpeg:
 * pinned release + sha256 per target, downloaded once on the first `uv`
 * preflight, shared by every app, one download however many ask. uv fetches its
 * own CPython when an app asks for a version (`uv sync --python 3.11`).
 */

export const MANAGED_UV_VERSION = '0.11.21';
export const MANAGED_UV_ENV = 'CORTEX_APPSTORE_UV';
export const MANAGED_UV_MARKER = '.cortex-uv.json';
const MAX_ARCHIVE_BYTES = 96 * 1024 * 1024;

export interface UvTarget { asset: string; sha256: string; kind: 'tar.gz' | 'zip'; windows: boolean }

export const UV_TARGETS: Readonly<Record<string, UvTarget>> = Object.freeze<Record<string, UvTarget>>({
  'darwin-arm64': { asset: 'uv-aarch64-apple-darwin.tar.gz', sha256: '1f921d491ba5ffeea774eb04d6681ecee379101341cbb1500394993b541bf3f4', kind: 'tar.gz', windows: false },
  'darwin-x64': { asset: 'uv-x86_64-apple-darwin.tar.gz', sha256: 'f3c8e5708a84b920c18b691214d54d2b0da6b984789caae95d47c95120cb7765', kind: 'tar.gz', windows: false },
  'win32-x64': { asset: 'uv-x86_64-pc-windows-msvc.zip', sha256: 'ace861f360c6de2babedc1607d0f454b6b09a820dbc8182dc15af927e4df9589', kind: 'zip', windows: true },
});

export class ManagedUvError extends Error {
  constructor(message: string, readonly code: 'uv_unsupported_platform' | 'uv_download_failed' | 'uv_invalid') {
    super(message);
    this.name = 'ManagedUvError';
  }
}

export interface ManagedUv { root: string; uv: string; binDir: string; version: string }

export interface UvRuntimeOptions {
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
  onProgress?: (message: string) => void;
  /** Tests only. */
  targetOverride?: UvTarget;
  skipQualification?: boolean;
}

function resolve(options: UvRuntimeOptions): { root: string; target: UvTarget; key: string } {
  const key = `${options.platform ?? process.platform}-${options.arch ?? process.arch}`;
  const target = options.targetOverride ?? UV_TARGETS[key];
  if (!target) throw new ManagedUvError(`Cortex cannot set up uv automatically on ${key}. Install uv from astral.sh, then try again.`, 'uv_unsupported_platform');
  const dataDir = options.dataDir ?? (process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions'));
  return { root: path.join(dataDir, 'runtimes', 'uv', `${MANAGED_UV_VERSION}-${key}`), target, key };
}

export function findManagedUv(options: UvRuntimeOptions = {}): ManagedUv | null {
  let r;
  try { r = resolve(options); } catch { return null; }
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(r.root, MANAGED_UV_MARKER), 'utf8')) as { version?: string; sha256?: string };
    if (marker.version !== MANAGED_UV_VERSION || marker.sha256 !== r.target.sha256) return null;
    const uv = path.join(r.root, r.target.windows ? 'uv.exe' : 'uv');
    if (!fs.statSync(uv).isFile()) return null;
    return { root: r.root, uv, binDir: r.root, version: MANAGED_UV_VERSION };
  } catch {
    return null;
  }
}

async function install(options: UvRuntimeOptions): Promise<ManagedUv> {
  const { root, target, key } = resolve(options);
  const fail = (message: string) => new ManagedUvError(message, 'uv_download_failed');
  const base = options.baseUrl ?? `https://github.com/astral-sh/uv/releases/download/${MANAGED_UV_VERSION}`;
  fs.mkdirSync(path.dirname(root), { recursive: true, mode: 0o700 });
  const staging = fs.mkdtempSync(path.join(path.dirname(root), `.staging-${key}-`));
  try {
    const archive = path.join(staging, target.asset);
    options.onProgress?.(`Downloading uv ${MANAGED_UV_VERSION} (shared by all apps)`);
    await downloadVerified({ url: `${base}/${target.asset}`, destination: archive, expectedSha256: target.sha256, maxBytes: MAX_ARCHIVE_BYTES, fetchImpl: options.fetchImpl, userAgent: 'Cortex-AppStore-uv/1', fail });
    options.onProgress?.('Unpacking uv');
    const unpacked = path.join(staging, 'unpacked');
    fs.mkdirSync(unpacked);
    if (target.kind === 'tar.gz') await tar.x({ file: archive, cwd: unpacked, strip: 1, preserveOwner: false });
    else if (spawnSync('tar', ['-xf', archive, '-C', unpacked], { timeout: 120_000, windowsHide: true }).status !== 0) throw new ManagedUvError('The uv download could not be unpacked. Try again.', 'uv_invalid');
    for (const name of target.windows ? ['uv.exe', 'uvx.exe'] : ['uv', 'uvx']) {
      const from = path.join(unpacked, name);
      const stat = fs.lstatSync(from, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.isSymbolicLink()) {
        if (name.startsWith('uvx')) continue;
        throw new ManagedUvError('The uv download was incomplete. Try again.', 'uv_invalid');
      }
      fs.copyFileSync(from, path.join(staging, name));
      if (!target.windows) fs.chmodSync(path.join(staging, name), 0o755);
    }
    fs.rmSync(archive, { force: true });
    fs.rmSync(unpacked, { recursive: true, force: true });
    if (!options.skipQualification) {
      const probe = spawnSync(path.join(staging, target.windows ? 'uv.exe' : 'uv'), ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
      if (probe.status !== 0 || !probe.stdout.includes(MANAGED_UV_VERSION)) throw new ManagedUvError('The downloaded uv did not start. Try again.', 'uv_invalid');
    }
    fs.writeFileSync(path.join(staging, MANAGED_UV_MARKER), `${JSON.stringify({ schemaVersion: 1, version: MANAGED_UV_VERSION, target: key, sha256: target.sha256, installedAt: new Date().toISOString() }, null, 2)}\n`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.renameSync(staging, root);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  const ready = findManagedUv(options);
  if (!ready) throw new ManagedUvError('uv was unpacked but could not be verified. Try again.', 'uv_invalid');
  return ready;
}

export async function ensureManagedUv(options: UvRuntimeOptions & { onShared?: () => void } = {}): Promise<ManagedUv> {
  const existing = findManagedUv(options);
  if (existing) return existing;
  const { root } = resolve(options);
  return await singleFlight('uv', async () => findManagedUv(options) ?? install(options), {
    lockDir: path.join(path.dirname(path.dirname(root)), '.locks'),
    isReady: () => findManagedUv(options) !== null,
    onShared: () => { options.onProgress?.('uv is already being prepared for another app; waiting for it'); options.onShared?.(); },
  });
}
