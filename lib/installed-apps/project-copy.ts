import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { InstalledAppError } from './errors';
import type { InstalledAppSnapshot } from './types';

function inside(child: string, root: string): boolean {
  const relative = path.relative(root, child);
  return !relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function canonicalDirectory(raw: string): string {
  let canonical: string;
  let stat: fs.Stats;
  try {
    canonical = fs.realpathSync(path.resolve(raw));
    stat = fs.statSync(canonical);
  } catch {
    throw new InstalledAppError('The session working directory is unavailable.', 'installed_app_session_directory_missing', 409);
  }
  if (!stat.isDirectory()) {
    throw new InstalledAppError('The session working directory is unavailable.', 'installed_app_session_directory_missing', 409);
  }
  return canonical;
}

export interface InstalledAppSourceLocation {
  projectRoot: string;
  inProject: boolean;
  inHome: boolean;
  requiresProjectCopy: boolean;
}

export function installedAppSourceLocation(sourcePath: string, rawProjectRoot: string): InstalledAppSourceLocation {
  const projectRoot = canonicalDirectory(rawProjectRoot);
  let home: string;
  try { home = fs.realpathSync(os.homedir()); } catch { home = path.resolve(os.homedir()); }
  const inProject = inside(sourcePath, projectRoot);
  const inHome = inside(sourcePath, home);
  return { projectRoot, inProject, inHome, requiresProjectCopy: !inProject && !inHome };
}

function ensureManagedDirectory(projectRoot: string, segments: readonly string[]): string {
  let current = projectRoot;
  for (const segment of segments) {
    const candidate = path.join(current, segment);
    try {
      const stat = fs.lstatSync(candidate);
      if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new InstalledAppError('The managed project copy location is not a safe directory.', 'installed_app_project_copy_forbidden', 409);
      }
    } catch (error) {
      if (error instanceof InstalledAppError) throw error;
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw new InstalledAppError('The managed project copy location is unavailable.', 'installed_app_project_copy_failed', 409);
      }
      try { fs.mkdirSync(candidate, { mode: 0o700 }); } catch {
        throw new InstalledAppError('Cortex could not create the managed app folder in this Project.', 'installed_app_project_copy_failed', 409);
      }
    }
    try {
      const verified = fs.lstatSync(candidate);
      if (!verified.isDirectory() || verified.isSymbolicLink()) {
        throw new InstalledAppError('The managed project copy location is not a safe directory.', 'installed_app_project_copy_forbidden', 409);
      }
    } catch (error) {
      if (error instanceof InstalledAppError) throw error;
      throw new InstalledAppError('The managed project copy location is unavailable.', 'installed_app_project_copy_failed', 409);
    }
    try { current = fs.realpathSync(candidate); } catch {
      throw new InstalledAppError('The managed project copy location is unavailable.', 'installed_app_project_copy_failed', 409);
    }
    if (!inside(current, projectRoot)) {
      throw new InstalledAppError('The managed project copy must stay inside the current Project.', 'installed_app_project_copy_forbidden', 409);
    }
  }
  return current;
}

export function persistInstalledAppProjectCopy(input: {
  snapshot: InstalledAppSnapshot;
  projectRoot: string;
  sourceIdentity: string;
}): string {
  const root = canonicalDirectory(input.projectRoot);
  const sourceKey = crypto.createHash('sha256').update(input.sourceIdentity).digest('hex').slice(0, 24);
  const parent = ensureManagedDirectory(root, ['.cortex', 'installed-app-sources', sourceKey]);
  const temporary = path.join(parent, `.copy-${process.pid}-${crypto.randomUUID()}.tmp`);
  const destination = path.join(parent, `${input.snapshot.hash}-${crypto.randomUUID().slice(0, 8)}`);
  let createdTemporary = false;
  try {
    fs.mkdirSync(temporary, { mode: 0o700 });
    createdTemporary = true;
    fs.mkdirSync(path.join(temporary, 'assets'), { mode: 0o700 });
    if (input.snapshot.projectFiles?.length) fs.mkdirSync(path.join(temporary, 'project'), { mode: 0o700 });
    fs.writeFileSync(path.join(temporary, 'index.html'), input.snapshot.html, { mode: 0o600, flag: 'wx' });
    for (const asset of input.snapshot.assets) {
      fs.writeFileSync(path.join(temporary, 'assets', asset.name), asset.bytes, { mode: 0o600, flag: 'wx' });
    }
    for (const file of input.snapshot.projectFiles ?? []) {
      if (!file.path || file.path.includes('\\') || path.posix.isAbsolute(file.path)
        || path.posix.normalize(file.path) !== file.path || file.path === '..' || file.path.startsWith('../')) {
        throw new InstalledAppError('The hosted project copy contains an unsafe path.', 'installed_app_project_copy_forbidden', 409);
      }
      const target = path.join(temporary, 'project', ...file.path.split('/'));
      if (!inside(target, path.join(temporary, 'project'))) {
        throw new InstalledAppError('The hosted project copy escaped its managed root.', 'installed_app_project_copy_forbidden', 409);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      fs.writeFileSync(target, file.bytes, { mode: 0o600, flag: 'wx' });
    }
    fs.writeFileSync(path.join(temporary, 'manifest.json'), `${JSON.stringify({
      version: input.snapshot.projectFiles?.length ? 2 : 1,
      snapshotHash: input.snapshot.hash,
      sourceIdentityHash: sourceKey,
      assets: input.snapshot.assets.map(({ name, bytes, mime }) => ({ name, size: bytes.length, mime })),
      ...(input.snapshot.projectFiles?.length ? {
        projectFiles: input.snapshot.projectFiles.map(({ path: filePath, bytes, mime }) => ({ path: filePath, size: bytes.length, mime })),
      } : {}),
    }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temporary, destination);
    return path.join(destination, 'index.html');
  } catch (error) {
    if (createdTemporary) fs.rmSync(temporary, { recursive: true, force: true });
    if (error instanceof InstalledAppError) throw error;
    throw new InstalledAppError('Cortex could not save this HTML app into the current Project.', 'installed_app_project_copy_failed', 409);
  }
}
