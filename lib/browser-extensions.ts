import fs from 'fs';
import os from 'os';
import path from 'path';

export interface ExtensionManifest {
  name?: string;
  version?: string;
  description?: string;
  id?: string;
}

export interface ExtensionInfo {
  id: string;
  extensionId?: string;
  name: string;
  version: string;
  description?: string;
  enabled: boolean;
  loaded: boolean;
  path: string;
}

const EXTENSION_META_FILE = 'cortex-meta.json';

export function extensionsDir(): string {
  return path.join(appStateDir(), 'extensions');
}

function appStateDir(): string {
  if (process.env.CORTEX_INTERNAL_BROWSER_DIR) {
    return process.env.CORTEX_INTERNAL_BROWSER_DIR;
  }

  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Cortex', 'internal-browser');
  }

  if (process.platform === 'win32') {
    return path.join(
      process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
      'Cortex',
      'internal-browser',
    );
  }

  return path.join(
    process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'),
    'cortex',
    'internal-browser',
  );
}

export function listExtensions(loadedExtensions: Map<string, string> = new Map()): ExtensionInfo[] {
  return listExtensionFolders().reduce<ExtensionInfo[]>((acc, extensionPath) => {
    const manifest = readManifest(extensionPath);
    if (!manifest) return acc;

    const id = path.basename(extensionPath);
    const name = typeof manifest.name === 'string' && manifest.name.trim() ? manifest.name : id;
    const version = typeof manifest.version === 'string' ? manifest.version : '';

    acc.push({
      id,
      extensionId: loadedExtensions.get(id),
      name,
      version,
      description: typeof manifest.description === 'string' ? manifest.description : undefined,
      enabled: readEnabled(extensionPath),
      loaded: loadedExtensions.has(id),
      path: extensionPath,
    });

    return acc;
  }, []);
}

export function installExtensionFromPath(sourcePath: string): ExtensionInfo[] {
  if (!isValidExtensionSourcePath(sourcePath)) {
    throw new Error('Invalid extension source path');
  }
  const resolved = path.resolve(sourcePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new Error('sourcePath must be an existing directory');
  }

  const manifest = readManifest(resolved);
  if (!manifest) {
    throw new Error('Invalid extension source: manifest.json missing');
  }

  const extensionId = sanitizeExtensionId(typeof manifest.id === 'string' ? manifest.id.trim() : '') || path.basename(resolved);
  const destinationPath = path.join(extensionsDir(), extensionId);

  ensureExtensionsDirectory();
  if (fs.existsSync(destinationPath)) {
    fs.rmSync(destinationPath, { recursive: true, force: true });
  }
  copyFolder(resolved, destinationPath);
  writeMeta(destinationPath, true, 'manual');
  return listExtensions();
}

export function removeExtensionById(id: string): ExtensionInfo[] {
  if (!id) throw new Error('id is required');
  const dir = extensionDirectoryPath(id);
  if (!dir) {
    throw new Error('Invalid extension id');
  }
  if (!isDirectory(dir)) {
    throw new Error('Extension not found');
  }
  fs.rmSync(dir, { recursive: true, force: true });
  return listExtensions();
}

export function toggleExtensionById(id: string, enabled: boolean): ExtensionInfo[] {
  if (!id) throw new Error('id is required');
  const extensionPath = extensionDirectoryPath(id);
  if (!extensionPath || !isDirectory(extensionPath)) {
    throw new Error('Extension not found');
  }

  const meta = readMeta(extensionPath) as Record<string, unknown> | null;
  const next = {
    ...(typeof meta === 'object' ? meta : {}),
    installedAt: (meta && typeof meta === 'object' && typeof meta.installedAt === 'string')
      ? meta.installedAt
      : new Date().toISOString(),
    source:
      (meta && typeof meta === 'object' && typeof meta.source === 'string')
        ? meta.source
        : 'manual',
    enabled,
  };

  fs.writeFileSync(path.join(extensionPath, EXTENSION_META_FILE), `${JSON.stringify(next)}\n`, 'utf8');
  return listExtensions();
}

export function isValidExtensionSourcePath(sourcePath: string): boolean {
  const resolved = path.resolve(sourcePath);
  if (!path.isAbsolute(sourcePath)) return false;
  return fs.existsSync(path.join(resolved, 'manifest.json'));
}

function readManifest(extensionPath: string): ExtensionManifest | null {
  const value = readJsonSafe(path.join(extensionPath, 'manifest.json'));
  return value && typeof value === 'object' ? value as ExtensionManifest : null;
}

function readEnabled(extensionPath: string): boolean {
  const meta = readMeta(extensionPath);
  if (!meta || typeof meta.enabled !== 'boolean') return true;
  return meta.enabled;
}

function readMeta(extensionPath: string): { enabled?: unknown; source?: unknown; installedAt?: unknown } | null {
  const parsed = readJsonSafe(path.join(extensionPath, EXTENSION_META_FILE));
  return typeof parsed === 'object' && parsed !== null ? parsed as { enabled?: unknown; source?: unknown; installedAt?: unknown } : null;
}

function writeMeta(extensionPath: string, enabled: boolean, source: 'manual' | 'store') {
  fs.mkdirSync(extensionPath, { recursive: true });
  fs.writeFileSync(
    path.join(extensionPath, EXTENSION_META_FILE),
    `${JSON.stringify({
      installedAt: new Date().toISOString(),
      source,
      enabled,
    })}\n`,
    'utf8',
  );
}

function listExtensionFolders(): string[] {
  try {
    ensureExtensionsDirectory();
    return fs.readdirSync(extensionsDir(), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(extensionsDir(), entry.name));
  } catch {
    return [];
  }
}

function ensureExtensionsDirectory() {
  fs.mkdirSync(extensionsDir(), { recursive: true });
}

function sanitizeExtensionId(raw: string): string {
  return String(raw || '').replace(/[^a-zA-Z0-9._-]/g, '_').trim() || path.basename(String(raw || ''));
}

function isPathChild(parent: string, target: string) {
  const resolvedParent = path.resolve(parent);
  const resolvedTarget = path.resolve(target);
  const relativePath = path.relative(resolvedParent, resolvedTarget);
  return relativePath && !relativePath.startsWith('..') && !path.isAbsolute(relativePath);
}

function extensionDirectoryPath(extensionId: string): string | null {
  if (!extensionId || !extensionId.trim()) return null;
  const safeId = sanitizeExtensionId(extensionId);
  const extensionDir = path.join(extensionsDir(), safeId);
  if (!isPathChild(extensionsDir(), extensionDir)) return null;
  return extensionDir;
}

function isDirectory(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isDirectory();
  } catch {
    return false;
  }
}

function copyFolder(sourcePath: string, destinationPath: string) {
  if (typeof (fs as typeof fs & { cpSync: typeof fs.cpSync }).cpSync === 'function') {
    (fs as typeof fs & { cpSync: typeof fs.cpSync }).cpSync(sourcePath, destinationPath, {
      recursive: true,
      force: true,
    });
    return;
  }

  const stack: Array<{ from: string; to: string }> = [{ from: sourcePath, to: destinationPath }];
  while (stack.length) {
    const { from, to } = stack.pop() as { from: string; to: string };
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const childSource = path.join(from, entry.name);
      const childDestination = path.join(to, entry.name);
      if (entry.isDirectory()) {
        stack.push({ from: childSource, to: childDestination });
      } else {
        fs.copyFileSync(childSource, childDestination);
      }
    }
  }
}

function readJsonSafe(filePath: string) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}
