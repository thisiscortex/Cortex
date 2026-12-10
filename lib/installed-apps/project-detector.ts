import fs from 'node:fs';
import path from 'node:path';
import { InstalledAppError } from './errors';
import { readMiniAppManifest, type MiniAppManifest, type MiniAppRuntimeKind } from './miniapp-manifest';
import { resolveInstalledAppHtmlPath } from './snapshot';

export const MINIAPP_PROJECT_KINDS = ['simple-html', 'web-project', 'electron', 'tauri', 'ambiguous'] as const;
export type MiniAppProjectKind = (typeof MINIAPP_PROJECT_KINDS)[number];
export type MiniAppProjectConfidence = 'exact' | 'strong' | 'fallback';

export interface MiniAppProjectEvidence {
  kind: 'manifest' | 'tauri-config' | 'cargo' | 'electron-dependency' | 'electron-main' | 'package' | 'lockfile' | 'workspace' | 'invalid-package' | 'html-fallback';
  marker: string;
}

export interface DetectedMiniAppProject {
  htmlPath: string;
  sessionRoot: string;
  projectRoot: string;
  workspaceRoot?: string;
  inSessionProject: boolean;
  kind: MiniAppProjectKind;
  confidence: MiniAppProjectConfidence;
  suggestedRuntime: MiniAppRuntimeKind;
  manifestPath?: string;
  manifest?: MiniAppManifest;
  evidence: MiniAppProjectEvidence[];
}

interface PackageRead {
  exists: boolean;
  invalid: boolean;
  value: Record<string, unknown> | null;
}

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
  if (!stat.isDirectory()) throw new InstalledAppError('The session working directory is unavailable.', 'installed_app_session_directory_missing', 409);
  return canonical;
}

function regularFile(file: string): boolean {
  try {
    const stat = fs.lstatSync(file);
    return stat.isFile() && !stat.isSymbolicLink();
  } catch { return false; }
}

function readPackageJson(directory: string): PackageRead {
  const file = path.join(directory, 'package.json');
  if (!regularFile(file)) return { exists: false, invalid: false, value: null };
  try {
    const stat = fs.statSync(file);
    if (stat.size > 1024 * 1024) return { exists: true, invalid: true, value: null };
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { exists: true, invalid: true, value: null };
    return { exists: true, invalid: false, value: parsed as Record<string, unknown> };
  } catch { return { exists: true, invalid: true, value: null }; }
}

function dependency(packageJson: Record<string, unknown> | null, name: string): boolean {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
    const dependencies = packageJson?.[field];
    if (dependencies && typeof dependencies === 'object' && !Array.isArray(dependencies) && name in dependencies) return true;
  }
  return false;
}

function ancestorDirectories(start: string, boundary: string): string[] {
  if (!inside(start, boundary)) return [start];
  const directories: string[] = [];
  let current = start;
  while (true) {
    directories.push(current);
    if (current === boundary) break;
    const parent = path.dirname(current);
    if (parent === current || !inside(parent, boundary)) break;
    current = parent;
  }
  return directories;
}

function lockfile(directory: string): string | null {
  for (const name of ['bun.lock', 'bun.lockb', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json']) {
    if (regularFile(path.join(directory, name))) return name;
  }
  return null;
}

function workspaceMarker(directory: string, packageJson: Record<string, unknown> | null): string | null {
  if (packageJson && (Array.isArray(packageJson.workspaces)
    || (packageJson.workspaces && typeof packageJson.workspaces === 'object'))) return 'package.json#workspaces';
  if (regularFile(path.join(directory, 'pnpm-workspace.yaml'))) return 'pnpm-workspace.yaml';
  return null;
}

function resolveManifestProject(
  htmlPath: string,
  sessionRoot: string,
  adjacent: NonNullable<ReturnType<typeof readMiniAppManifest>>,
): DetectedMiniAppProject {
  const base = path.dirname(adjacent.path);
  const requestedRoot = adjacent.manifest.runtime?.projectRoot ?? '.';
  let projectRoot: string;
  try { projectRoot = fs.realpathSync(path.resolve(base, ...requestedRoot.split('/'))); }
  catch { throw new InstalledAppError('The Mini App project root is unavailable.', 'installed_app_manifest_invalid', 409); }
  const inSessionProject = inside(htmlPath, sessionRoot);
  if (!inside(htmlPath, projectRoot) || (inSessionProject && !inside(projectRoot, sessionRoot))) {
    throw new InstalledAppError('The Mini App manifest project root does not contain the HTML artifact safely.', 'installed_app_manifest_invalid', 409);
  }
  const manifestEntry = path.resolve(projectRoot, ...adjacent.manifest.entry.split('/'));
  let canonicalEntry: string;
  try { canonicalEntry = fs.realpathSync(manifestEntry); }
  catch { throw new InstalledAppError('The Mini App manifest entry is unavailable.', 'installed_app_manifest_invalid', 409); }
  if (canonicalEntry !== htmlPath) throw new InstalledAppError('The Mini App manifest entry must be the transcript-proven HTML artifact.', 'installed_app_manifest_invalid', 409);
  const runtime = adjacent.manifest.runtime?.kind ?? 'hosted-web';
  const kind: MiniAppProjectKind = runtime === 'electron' ? 'electron' : runtime === 'tauri' ? 'tauri' : 'web-project';
  return {
    htmlPath,
    sessionRoot,
    projectRoot,
    inSessionProject,
    kind,
    confidence: 'exact',
    suggestedRuntime: runtime,
    manifestPath: adjacent.path,
    manifest: adjacent.manifest,
    evidence: [{ kind: 'manifest', marker: 'cortex-miniapp.json' }],
  };
}

function workspaceRootFor(projectRoot: string, sessionRoot: string): { root?: string; evidence?: MiniAppProjectEvidence } {
  if (!inside(projectRoot, sessionRoot)) return {};
  const ancestors = ancestorDirectories(projectRoot, sessionRoot);
  let found: { root: string; marker: string } | null = null;
  for (const directory of ancestors) {
    const packageRead = readPackageJson(directory);
    const marker = workspaceMarker(directory, packageRead.value);
    if (marker) found = { root: directory, marker };
  }
  return found ? { root: found.root, evidence: { kind: 'workspace', marker: found.marker } } : {};
}

export function detectMiniAppProject(input: { htmlPath: unknown; sessionCwd: string }): DetectedMiniAppProject {
  const htmlPath = resolveInstalledAppHtmlPath(input.htmlPath);
  const sessionRoot = canonicalDirectory(input.sessionCwd);
  const htmlDirectory = fs.realpathSync(path.dirname(htmlPath));
  const inSessionProject = inside(htmlPath, sessionRoot);
  const adjacentManifest = readMiniAppManifest(htmlDirectory);
  if (adjacentManifest) return resolveManifestProject(htmlPath, sessionRoot, adjacentManifest);

  if (!inSessionProject) {
    return {
      htmlPath,
      sessionRoot,
      projectRoot: htmlDirectory,
      inSessionProject: false,
      kind: 'simple-html',
      confidence: 'fallback',
      suggestedRuntime: 'hosted-web',
      evidence: [{ kind: 'html-fallback', marker: path.basename(htmlPath) }],
    };
  }

  const ancestors = ancestorDirectories(htmlDirectory, sessionRoot);
  let webCandidate: { root: string; evidence: MiniAppProjectEvidence[]; invalid: boolean } | null = null;
  for (const directory of ancestors) {
    const packageRead = readPackageJson(directory);
    const tauriConfig = regularFile(path.join(directory, 'src-tauri', 'tauri.conf.json'));
    const cargo = regularFile(path.join(directory, 'src-tauri', 'Cargo.toml'));
    const electronDependency = dependency(packageRead.value, 'electron');
    const electronMain = typeof packageRead.value?.main === 'string'
      || regularFile(path.join(directory, 'electron', 'main.js'))
      || regularFile(path.join(directory, 'electron', 'main.cjs'))
      || regularFile(path.join(directory, 'electron', 'main.ts'));
    if (tauriConfig && cargo && electronDependency) {
      return {
        htmlPath,
        sessionRoot,
        projectRoot: directory,
        inSessionProject: true,
        kind: 'ambiguous',
        confidence: 'fallback',
        suggestedRuntime: 'hosted-web',
        evidence: [
          { kind: 'tauri-config', marker: 'src-tauri/tauri.conf.json' },
          { kind: 'cargo', marker: 'src-tauri/Cargo.toml' },
          { kind: 'electron-dependency', marker: 'package.json#electron' },
        ],
      };
    }
    if (tauriConfig && cargo) {
      const workspace = workspaceRootFor(directory, sessionRoot);
      return {
        htmlPath,
        sessionRoot,
        projectRoot: directory,
        ...(workspace.root && workspace.root !== directory ? { workspaceRoot: workspace.root } : {}),
        inSessionProject: true,
        kind: 'tauri',
        confidence: 'exact',
        suggestedRuntime: 'tauri',
        evidence: [
          { kind: 'tauri-config', marker: 'src-tauri/tauri.conf.json' },
          { kind: 'cargo', marker: 'src-tauri/Cargo.toml' },
          ...(workspace.evidence ? [workspace.evidence] : []),
        ],
      };
    }
    if (electronDependency) {
      const workspace = workspaceRootFor(directory, sessionRoot);
      return {
        htmlPath,
        sessionRoot,
        projectRoot: directory,
        ...(workspace.root && workspace.root !== directory ? { workspaceRoot: workspace.root } : {}),
        inSessionProject: true,
        kind: 'electron',
        confidence: electronMain ? 'exact' : 'strong',
        suggestedRuntime: 'electron',
        evidence: [
          { kind: 'electron-dependency', marker: 'package.json#electron' },
          ...(electronMain ? [{ kind: 'electron-main' as const, marker: typeof packageRead.value?.main === 'string' ? 'package.json#main' : 'electron/main.*' }] : []),
          ...(workspace.evidence ? [workspace.evidence] : []),
        ],
      };
    }
    if (!webCandidate && packageRead.exists) {
      const foundLockfile = lockfile(directory);
      webCandidate = {
        root: directory,
        invalid: packageRead.invalid,
        evidence: [
          { kind: packageRead.invalid ? 'invalid-package' : 'package', marker: 'package.json' },
          ...(foundLockfile ? [{ kind: 'lockfile' as const, marker: foundLockfile }] : []),
        ],
      };
    }
  }

  if (webCandidate) {
    const workspace = workspaceRootFor(webCandidate.root, sessionRoot);
    return {
      htmlPath,
      sessionRoot,
      projectRoot: webCandidate.root,
      ...(workspace.root && workspace.root !== webCandidate.root ? { workspaceRoot: workspace.root } : {}),
      inSessionProject: true,
      kind: webCandidate.invalid ? 'ambiguous' : 'web-project',
      confidence: webCandidate.invalid ? 'fallback' : 'strong',
      suggestedRuntime: 'hosted-web',
      evidence: [...webCandidate.evidence, ...(workspace.evidence ? [workspace.evidence] : [])],
    };
  }

  return {
    htmlPath,
    sessionRoot,
    projectRoot: htmlDirectory,
    inSessionProject: true,
    kind: 'simple-html',
    confidence: 'fallback',
    suggestedRuntime: 'hosted-web',
    evidence: [{ kind: 'html-fallback', marker: path.basename(htmlPath) }],
  };
}

export interface PublicMiniAppProjectSummary {
  kind: MiniAppProjectKind;
  confidence: MiniAppProjectConfidence;
  suggestedRuntime: MiniAppRuntimeKind;
  projectName: string;
  workspace: boolean;
  manifest: boolean;
  inSessionProject: boolean;
  evidence: MiniAppProjectEvidence[];
}

export function publicMiniAppProjectSummary(project: DetectedMiniAppProject): PublicMiniAppProjectSummary {
  return {
    kind: project.kind,
    confidence: project.confidence,
    suggestedRuntime: project.suggestedRuntime,
    projectName: path.basename(project.projectRoot),
    workspace: !!project.workspaceRoot,
    manifest: !!project.manifest,
    inSessionProject: project.inSessionProject,
    evidence: project.evidence,
  };
}
