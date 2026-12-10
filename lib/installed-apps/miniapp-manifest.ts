import fs from 'node:fs';
import path from 'node:path';
import { InstalledAppError } from './errors';

export const MINIAPP_MANIFEST_NAME = 'cortex-miniapp.json';
export const MINIAPP_RUNTIME_KINDS = ['hosted-web', 'electron', 'tauri'] as const;
export type MiniAppRuntimeKind = (typeof MINIAPP_RUNTIME_KINDS)[number];

export const MINIAPP_RUNTIME_ADAPTERS = {
  'hosted-web': 'cortex-hosted-v2',
  electron: 'cortex-electron-v1',
  tauri: 'cortex-tauri-v1',
} as const satisfies Record<MiniAppRuntimeKind, string>;
export type MiniAppRuntimeAdapterId = (typeof MINIAPP_RUNTIME_ADAPTERS)[MiniAppRuntimeKind];

export const MINIAPP_CAPABILITIES = [
  'llm:invoke',
  'storage:app',
  'notifications:show',
  'shortcuts:global',
  'tray:manage',
  'files:bounded',
  'process:bounded',
  'windows:multiple',
  'background:run',
  'tasks:schedule',
  'database:sqlite',
  'native:node',
  'native:rust',
  'native:binary',
  'computer:control',
  'protocol:custom',
  'file-associations',
] as const;
export type MiniAppCapability = (typeof MINIAPP_CAPABILITIES)[number];

export interface MiniAppRuntimeManifest {
  kind: MiniAppRuntimeKind;
  adapter: MiniAppRuntimeAdapterId;
  projectRoot: string;
}

export interface MiniAppManifest {
  schemaVersion: 1;
  name?: string;
  entry: string;
  runtime?: MiniAppRuntimeManifest;
  capabilities: MiniAppCapability[];
  portableDataVersion?: number;
  tests?: string;
  /** Exact additional project-relative files for runtime-discovered data assets. */
  include?: string[];
}

const MAX_MANIFEST_BYTES = 64 * 1024;
const ROOT_KEYS = new Set(['schemaVersion', 'name', 'entry', 'runtime', 'capabilities', 'portableDataVersion', 'tests', 'include']);
const RUNTIME_KEYS = new Set(['kind', 'adapter', 'projectRoot']);
const CAPABILITY_SET = new Set<string>(MINIAPP_CAPABILITIES);

function invalid(message: string): never {
  throw new InstalledAppError(message, 'installed_app_manifest_invalid', 409);
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${label} must be an object.`);
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, allowed: ReadonlySet<string>, label: string): void {
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown) invalid(`${label} contains unsupported field "${unknown}".`);
}

function relativePath(value: unknown, label: string, allowDot = false): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 512 || /[\0\r\n\\]/.test(value)) {
    invalid(`${label} must be a bounded POSIX relative path.`);
  }
  const trimmed = value.trim();
  if (allowDot && trimmed === '.') return '.';
  if (path.posix.isAbsolute(trimmed)) invalid(`${label} must be relative.`);
  const normalized = path.posix.normalize(trimmed);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.split('/').includes('..')) {
    invalid(`${label} cannot leave the Mini App project.`);
  }
  if (normalized !== trimmed.replace(/^\.\//, '')) invalid(`${label} must be normalized.`);
  return normalized;
}

function parseRuntime(value: unknown): MiniAppRuntimeManifest | undefined {
  if (value === undefined) return undefined;
  const runtime = object(value, 'Mini App runtime');
  exactKeys(runtime, RUNTIME_KEYS, 'Mini App runtime');
  if (!MINIAPP_RUNTIME_KINDS.includes(runtime.kind as MiniAppRuntimeKind)) {
    invalid('Mini App runtime kind is unsupported.');
  }
  const kind = runtime.kind as MiniAppRuntimeKind;
  const expectedAdapter = MINIAPP_RUNTIME_ADAPTERS[kind];
  const adapter = runtime.adapter === undefined ? expectedAdapter : runtime.adapter;
  if (adapter !== expectedAdapter) invalid(`Mini App runtime ${kind} must use adapter ${expectedAdapter}.`);
  return {
    kind,
    adapter: expectedAdapter,
    projectRoot: runtime.projectRoot === undefined ? '.' : relativePath(runtime.projectRoot, 'Mini App projectRoot', true),
  };
}

export function parseMiniAppManifest(value: unknown): MiniAppManifest {
  const manifest = object(value, 'Mini App manifest');
  exactKeys(manifest, ROOT_KEYS, 'Mini App manifest');
  if (manifest.schemaVersion !== 1) invalid('Mini App manifest schemaVersion must be 1.');
  const entry = relativePath(manifest.entry, 'Mini App entry');
  if (!/\.html?$/i.test(entry)) invalid('Mini App entry must be an HTML file.');
  let name: string | undefined;
  if (manifest.name !== undefined) {
    if (typeof manifest.name !== 'string' || !manifest.name.trim() || manifest.name.length > 80 || /[\0\r\n]/.test(manifest.name)) {
      invalid('Mini App name is invalid.');
    }
    name = manifest.name.trim();
  }
  const capabilities = manifest.capabilities === undefined ? [] : manifest.capabilities;
  if (!Array.isArray(capabilities) || capabilities.length > 32) invalid('Mini App capabilities are invalid.');
  const normalizedCapabilities: MiniAppCapability[] = [];
  for (const capability of capabilities) {
    if (typeof capability !== 'string' || !CAPABILITY_SET.has(capability)) invalid(`Mini App capability "${String(capability)}" is unsupported.`);
    if (!normalizedCapabilities.includes(capability as MiniAppCapability)) normalizedCapabilities.push(capability as MiniAppCapability);
  }
  const portableDataVersion = manifest.portableDataVersion;
  if (portableDataVersion !== undefined && (!Number.isSafeInteger(portableDataVersion) || Number(portableDataVersion) < 1 || Number(portableDataVersion) > 9999)) {
    invalid('Mini App portableDataVersion is invalid.');
  }
  const runtime = parseRuntime(manifest.runtime);
  const includeInput = manifest.include === undefined ? [] : manifest.include;
  if (!Array.isArray(includeInput) || includeInput.length > 256) invalid('Mini App include must contain at most 256 paths.');
  const include: string[] = [];
  for (const item of includeInput) {
    const normalized = relativePath(item, 'Mini App include path');
    if (!include.includes(normalized)) include.push(normalized);
  }
  return {
    schemaVersion: 1,
    ...(name ? { name } : {}),
    entry,
    ...(runtime ? { runtime } : {}),
    capabilities: normalizedCapabilities,
    ...(portableDataVersion === undefined ? {} : { portableDataVersion: Number(portableDataVersion) }),
    ...(manifest.tests === undefined ? {} : { tests: relativePath(manifest.tests, 'Mini App tests') }),
    ...(include.length ? { include } : {}),
  };
}

export interface ReadMiniAppManifestResult {
  path: string;
  manifest: MiniAppManifest;
}

export function readMiniAppManifest(directory: string): ReadMiniAppManifestResult | null {
  const manifestPath = path.join(directory, MINIAPP_MANIFEST_NAME);
  let initial: fs.Stats;
  try { initial = fs.lstatSync(manifestPath); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    invalid('Mini App manifest is unavailable.');
  }
  if (!initial.isFile() || initial.isSymbolicLink()) invalid('Mini App manifest must be a regular, non-symlink file.');
  if (initial.size > MAX_MANIFEST_BYTES) invalid('Mini App manifest exceeds 64 KiB.');
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  let fd: number;
  try { fd = fs.openSync(manifestPath, flags); }
  catch { invalid('Mini App manifest could not be opened safely.'); }
  try {
    const before = fs.fstatSync(fd);
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      invalid('Mini App manifest changed while reading.');
    }
    let parsed: unknown;
    try { parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { invalid('Mini App manifest must be valid UTF-8 JSON.'); }
    return { path: fs.realpathSync(manifestPath), manifest: parseMiniAppManifest(parsed) };
  } finally { fs.closeSync(fd); }
}
