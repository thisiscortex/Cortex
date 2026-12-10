import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as tar from 'tar';
import { singleFlight } from './runtime-singleflight';

/**
 * Cortex-managed CPython for App Store apps that need Python.
 *
 * Not bundled in the app (it would cost ~60 MB per architecture for three
 * apps): downloaded once, on first need, from astral-sh/python-build-standalone,
 * pinned by exact release + sha256 per target, into
 * `<data>/runtimes/python/<version>-<target>/`. Every app shares that one copy,
 * and concurrent installs share one download (`singleFlight`).
 */

export const MANAGED_PYTHON_VERSION = '3.12.16';
const RELEASE = '20261026';
const MAX_ARCHIVE_BYTES = 128 * 1024 * 1024;
export const MANAGED_PYTHON_MARKER = '.cortex-python.json';
export const MANAGED_PYTHON_ENV = 'CORTEX_APPSTORE_PYTHON';

interface PythonTarget { triple: string; sha256: string; bin: string; binDir: string }

export const PYTHON_TARGETS: Readonly<Record<string, PythonTarget>> = Object.freeze({
  'darwin-arm64': { triple: 'aarch64-apple-darwin', sha256: '353d5f1b4fd2715e7053f12f068435d5bbad16b91e057006b5d01e0925709a7e', bin: 'bin/python3', binDir: 'bin' },
  'darwin-x64': { triple: 'x86_64-apple-darwin', sha256: '37c38fda76fec1fbf310adcbafb7f0d96af13b5511bf8ea954c3aa8eec185734', bin: 'bin/python3', binDir: 'bin' },
  'win32-x64': { triple: 'x86_64-pc-windows-msvc', sha256: '1f2ab53880fc67ea323398c6388e05af28addc99a8e389209f08a51fdff4b149', bin: 'python.exe', binDir: '.' },
});

export class ManagedPythonError extends Error {
  constructor(message: string, readonly code: 'python_unsupported_platform' | 'python_download_failed' | 'python_invalid') {
    super(message);
    this.name = 'ManagedPythonError';
  }
}

export interface ManagedPython {
  root: string;
  version: string;
  pythonBin: string;
  binDir: string;
}

export interface PythonRuntimeOptions {
  dataDir?: string;
  platform?: NodeJS.Platform;
  arch?: string;
  fetchImpl?: typeof fetch;
  /** Override the download base (tests only). */
  baseUrl?: string;
  onProgress?: (message: string) => void;
}

function defaultDataDir(): string {
  return process.env.CORTEX_DATA_DIR || path.join(os.homedir(), '.cortex-ai-sessions');
}

function targetKey(options: PythonRuntimeOptions): string {
  return `${options.platform ?? process.platform}-${options.arch ?? process.arch}`;
}

function runtimeRoot(options: PythonRuntimeOptions): { root: string; target: PythonTarget; key: string } {
  const key = targetKey(options);
  const target = PYTHON_TARGETS[key];
  if (!target) {
    throw new ManagedPythonError(`Cortex cannot set up Python automatically on ${key}. Install Python ${MANAGED_PYTHON_VERSION.split('.').slice(0, 2).join('.')} from python.org, then try again.`, 'python_unsupported_platform');
  }
  const dataDir = options.dataDir ?? defaultDataDir();
  return { root: path.join(dataDir, 'runtimes', 'python', `${MANAGED_PYTHON_VERSION}-${key}`), target, key };
}

function sha256File(file: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(file));
  return hash.digest('hex');
}

/** The ready managed Python, or null (never downloads). Cheap: one stat + marker read. */
export function findManagedPython(options: PythonRuntimeOptions = {}): ManagedPython | null {
  let resolved;
  try { resolved = runtimeRoot(options); } catch { return null; }
  const { root, target } = resolved;
  try {
    const marker = JSON.parse(fs.readFileSync(path.join(root, MANAGED_PYTHON_MARKER), 'utf8')) as { version?: string; archiveSha256?: string };
    if (marker.version !== MANAGED_PYTHON_VERSION || marker.archiveSha256 !== target.sha256) return null;
    const pythonBin = path.join(root, 'python', ...target.bin.split('/'));
    if (!fs.statSync(pythonBin).isFile()) return null;
    return { root, version: MANAGED_PYTHON_VERSION, pythonBin, binDir: path.join(root, 'python', target.binDir) };
  } catch {
    return null;
  }
}

async function download(url: string, destination: string, expected: string, fetchImpl: typeof fetch): Promise<void> {
  const response = await fetchImpl(url, { redirect: 'follow', signal: AbortSignal.timeout(10 * 60_000), headers: { 'User-Agent': 'Cortex-AppStore-Python/1', 'Accept-Encoding': 'identity' } });
  if (!response.ok || !response.body) throw new ManagedPythonError(`Downloading Python failed (HTTP ${response.status}). Check your internet connection and try again.`, 'python_download_failed');
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(destination, 'wx', 0o600);
  try {
    const reader = response.body.getReader();
    let bytes = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      const chunk = Buffer.from(part.value);
      bytes += chunk.length;
      if (bytes > MAX_ARCHIVE_BYTES) throw new ManagedPythonError('The Python download was larger than expected, so Cortex stopped it.', 'python_download_failed');
      fs.writeSync(fd, chunk);
      hash.update(chunk);
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (hash.digest('hex') !== expected) throw new ManagedPythonError('The downloaded Python did not match its expected checksum, so Cortex discarded it. Try again.', 'python_download_failed');
}

async function install(options: PythonRuntimeOptions): Promise<ManagedPython> {
  const { root, target, key } = runtimeRoot(options);
  const fetchImpl = options.fetchImpl ?? fetch;
  const asset = `cpython-${MANAGED_PYTHON_VERSION}+${RELEASE}-${target.triple}-install_only_stripped.tar.gz`;
  const base = options.baseUrl ?? `https://github.com/astral-sh/python-build-standalone/releases/download/${RELEASE}`;
  fs.mkdirSync(path.dirname(root), { recursive: true, mode: 0o700 });
  const staging = fs.mkdtempSync(path.join(path.dirname(root), `.staging-${key}-`));
  try {
    const archive = path.join(staging, 'python.tar.gz');
    options.onProgress?.(`Downloading Python ${MANAGED_PYTHON_VERSION} (shared by all apps)`);
    await download(`${base}/${encodeURIComponent(asset)}`, archive, target.sha256, fetchImpl);
    options.onProgress?.('Unpacking Python');
    await tar.x({ file: archive, cwd: staging, preserveOwner: false });
    fs.rmSync(archive, { force: true });
    const pythonBin = path.join(staging, 'python', ...target.bin.split('/'));
    if (!fs.existsSync(pythonBin)) throw new ManagedPythonError('The Python download was incomplete. Try again.', 'python_invalid');
    if (process.platform !== 'win32') fs.chmodSync(pythonBin, 0o755);
    // `python` on PATH for scripts that spell it that way; `python3` on Windows.
    if (process.platform === 'win32') fs.copyFileSync(pythonBin, path.join(staging, 'python', 'python3.exe'));
    const probe = spawnSync(pythonBin, ['--version'], { encoding: 'utf8', timeout: 30_000, windowsHide: true });
    if (probe.status !== 0 || !probe.stdout.includes(MANAGED_PYTHON_VERSION)) {
      throw new ManagedPythonError('The downloaded Python did not start. Try again, or install Python from python.org.', 'python_invalid');
    }
    fs.writeFileSync(path.join(staging, MANAGED_PYTHON_MARKER), `${JSON.stringify({ schemaVersion: 1, version: MANAGED_PYTHON_VERSION, release: RELEASE, target: key, archiveSha256: target.sha256, installedAt: new Date().toISOString() }, null, 2)}\n`);
    fs.rmSync(root, { recursive: true, force: true });
    fs.renameSync(staging, root);
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }
  const ready = findManagedPython(options);
  if (!ready) throw new ManagedPythonError('Python was unpacked but could not be verified. Try again.', 'python_invalid');
  return ready;
}

/**
 * Make sure the managed Python exists. Safe to call from many apps at once:
 * one download, everyone else waits and reuses it (`onShared` fires for them).
 */
export async function ensureManagedPython(options: PythonRuntimeOptions & { onShared?: () => void } = {}): Promise<ManagedPython> {
  const existing = findManagedPython(options);
  if (existing) return existing;
  const { root } = runtimeRoot(options);
  return await singleFlight('python', async () => findManagedPython(options) ?? install(options), {
    lockDir: path.join(path.dirname(path.dirname(root)), '.locks'),
    isReady: () => findManagedPython(options) !== null,
    onShared: () => { options.onProgress?.('Python is already being prepared for another app; waiting for it'); options.onShared?.(); },
  });
}
