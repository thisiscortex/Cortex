import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { InstalledAppError } from '../errors';
import type { DetectedMiniAppProject } from '../project-detector';
import { ELECTRON_RECIPE } from './electron';
import { TAURI_RECIPE } from './tauri';
import type { LocalRuntimeKind, NativeSourceFile, NativeSourceManifest } from './types';

const MAX_FILES = 20_000;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 1024 * 1024;
const EXCLUDED_DIRECTORIES = new Set([
  '.git', '.next', '.turbo', '.cache', '.parcel-cache', '.cortex',
  'node_modules', 'target', 'dist', 'build', 'out', 'coverage', 'release', 'artifacts',
]);
const EXCLUDED_FILES = new Set(['.DS_Store', '.npmrc', '.yarnrc.yml', '.pypirc']);

function excludedFile(name: string): boolean {
  return EXCLUDED_FILES.has(name) || name === '.env' || name.startsWith('.env.') || name.endsWith('.log');
}

function inside(child: string, root: string): boolean {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function fail(message: string): never {
  throw new InstalledAppError(message, 'installed_app_native_source_invalid', 409);
}

function stableFile(file: string, relativePath: string): { file: NativeSourceFile; bytes: Buffer } {
  let initial: fs.Stats;
  try { initial = fs.lstatSync(file); } catch { fail(`Native source file ${relativePath} is unavailable.`); }
  if (!initial.isFile() || initial.isSymbolicLink()) fail(`Native source file ${relativePath} must be a regular non-symlink file.`);
  if (initial.size > MAX_FILE_BYTES) fail(`Native source file ${relativePath} exceeds 100 MiB.`);
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  let fd: number;
  try { fd = fs.openSync(file, flags); } catch { fail(`Native source file ${relativePath} could not be opened safely.`); }
  try {
    const before = fs.fstatSync(fd);
    const bytes = fs.readFileSync(fd);
    const after = fs.fstatSync(fd);
    if (!after.isFile() || before.dev !== after.dev || before.ino !== after.ino
      || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) {
      fail(`Native source file ${relativePath} changed while reading.`);
    }
    return {
      file: { path: relativePath, size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') },
      bytes,
    };
  } finally { fs.closeSync(fd); }
}

function adapter(runtime: LocalRuntimeKind): { id: NativeSourceManifest['adapterId']; version: string } {
  return runtime === 'electron'
    ? { id: ELECTRON_RECIPE.id, version: ELECTRON_RECIPE.version }
    : { id: TAURI_RECIPE.id, version: TAURI_RECIPE.version };
}

export function createNativeSourceManifest(project: DetectedMiniAppProject, runtime: LocalRuntimeKind): NativeSourceManifest {
  let root: string;
  let sessionRoot: string;
  try {
    root = fs.realpathSync(project.projectRoot);
    sessionRoot = fs.realpathSync(project.sessionRoot);
  } catch { fail('The native source root is unavailable.'); }
  if (!inside(root, sessionRoot) || !inside(project.htmlPath, root)) fail('Native source must stay inside the provider session project.');
  const recipe = adapter(runtime);
  const discovered: string[] = [];
  let excludedCount = 0;

  function walk(directory: string, relativeDirectory = ''): void {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(directory, { withFileTypes: true }); }
    catch { fail('The native source tree could not be read.'); }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      if (entry.isDirectory() && EXCLUDED_DIRECTORIES.has(entry.name)) { excludedCount += 1; continue; }
      if (entry.isFile() && excludedFile(entry.name)) { excludedCount += 1; continue; }
      const absolute = path.join(directory, entry.name);
      let stat: fs.Stats;
      try { stat = fs.lstatSync(absolute); } catch { fail(`Native source path ${relative} is unavailable.`); }
      if (stat.isSymbolicLink()) fail(`Native source path ${relative} cannot be a symlink.`);
      if (stat.isDirectory()) walk(absolute, relative);
      else if (stat.isFile()) {
        discovered.push(relative);
        if (discovered.length > MAX_FILES) fail('Native source exceeds 20,000 files.');
      } else fail(`Native source path ${relative} must be a regular file or directory.`);
    }
  }
  walk(root);

  const digest = crypto.createHash('sha256');
  digest.update('cortex-native-source-v1\0').update(runtime).update('\0').update(recipe.id).update('\0').update(recipe.version);
  const files: NativeSourceFile[] = [];
  let totalBytes = 0;
  let packageJson: Record<string, unknown> | null = null;
  for (const relative of discovered.sort((left, right) => left.localeCompare(right))) {
    const absolute = path.join(root, ...relative.split('/'));
    const read = stableFile(absolute, relative);
    totalBytes += read.bytes.length;
    if (totalBytes > MAX_TOTAL_BYTES) fail('Native source exceeds 1 GiB.');
    digest.update('\0').update(relative).update('\0').update(read.bytes);
    files.push(read.file);
    if (relative === 'package.json') {
      if (read.bytes.length > MAX_PACKAGE_BYTES) fail('Native package.json exceeds 1 MiB.');
      try {
        const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(read.bytes));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) fail('Native package.json must be an object.');
        packageJson = parsed as Record<string, unknown>;
      } catch (error) {
        if (error instanceof InstalledAppError) throw error;
        fail('Native package.json must be valid UTF-8 JSON.');
      }
    }
  }
  const entry = path.relative(root, project.htmlPath).split(path.sep).join('/');
  return {
    version: 1,
    runtime,
    adapterId: recipe.id,
    adapterVersion: recipe.version,
    projectRoot: root,
    entry,
    sourceHash: digest.digest('hex'),
    fileCount: files.length,
    totalBytes,
    excludedCount,
    files,
    packageJson,
  };
}
