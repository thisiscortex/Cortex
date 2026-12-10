import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getEngine } from '@/lib/engines';
import { parseEngineKind } from './schema';
import { InstalledAppError } from './errors';
import { INSTALLED_APPS_PROJECTS_FILE } from './paths';
import { inspectInstalledAppSource } from './service';
import type { EngineKind } from '@/lib/engines/types';
import type { Conversation } from '@/lib/types';
import { detectorFor } from './detectors';
import { sessionAppFolder } from './session-apps-dir';

export interface MiniAppProjectSource {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

export interface MiniAppProjectAssociation {
  projectRoot: string;
  path: string;
  source: MiniAppProjectSource;
  updatedAt: string;
}

interface MiniAppProjectAssociationIndex {
  version: 1;
  projects: MiniAppProjectAssociation[];
}

const EMPTY_INDEX: MiniAppProjectAssociationIndex = { version: 1, projects: [] };

function text(value: unknown, max: number): string | null {
  return typeof value === 'string' && value.length > 0 && value.length <= max && !/[\0\r\n]/.test(value) ? value : null;
}

function parseAssociation(value: unknown): MiniAppProjectAssociation | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  const source = item.source && typeof item.source === 'object' && !Array.isArray(item.source)
    ? item.source as Record<string, unknown> : null;
  const projectRoot = text(item.projectRoot, 4096);
  const entryPath = text(item.path, 4096);
  const slug = text(source?.slug, 512);
  const sessionId = text(source?.sessionId, 256);
  const updatedAt = text(item.updatedAt, 64);
  if (!projectRoot || !entryPath || !path.isAbsolute(projectRoot) || !path.isAbsolute(entryPath)
    || !slug || !sessionId || !updatedAt || !Number.isFinite(Date.parse(updatedAt))) return null;
  try {
    return { projectRoot, path: entryPath, source: { provider: parseEngineKind(source?.provider), slug, sessionId }, updatedAt };
  } catch {
    return null;
  }
}

export function readMiniAppProjectAssociations(file = INSTALLED_APPS_PROJECTS_FILE): MiniAppProjectAssociationIndex {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown; projects?: unknown };
    if (raw.version !== 1 || !Array.isArray(raw.projects)) return EMPTY_INDEX;
    const projects: MiniAppProjectAssociation[] = [];
    for (const item of raw.projects) {
      const parsed = parseAssociation(item);
      if (parsed) projects.push(parsed);
    }
    return { version: 1, projects };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return EMPTY_INDEX;
    throw new InstalledAppError('Mini App project state could not be read.', 'installed_app_project_state_unreadable', 500);
  }
}

function writeMiniAppProjectAssociations(index: MiniAppProjectAssociationIndex, file = INSTALLED_APPS_PROJECTS_FILE): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = path.join(path.dirname(file), `.projects-${process.pid}-${randomUUID()}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(temporary, file);
  try { fs.chmodSync(file, 0o600); } catch { /* Windows. */ }
}

export function rememberMiniAppProjectAssociation(input: {
  projectRoot: string;
  path: string;
  source: MiniAppProjectSource;
}, file = INSTALLED_APPS_PROJECTS_FILE): MiniAppProjectAssociation {
  const projectRoot = fs.realpathSync(path.resolve(input.projectRoot));
  const entryPath = fs.realpathSync(path.resolve(input.path));
  const record: MiniAppProjectAssociation = {
    projectRoot,
    path: entryPath,
    source: { provider: parseEngineKind(input.source.provider), slug: input.source.slug, sessionId: input.source.sessionId },
    updatedAt: new Date().toISOString(),
  };
  // An app made from one conversation must not become what every other session
  // in the folder shows; its own transcript still finds it.
  if (sessionAppFolder(projectRoot, entryPath) !== projectRoot) return record;
  const current = readMiniAppProjectAssociations(file);
  writeMiniAppProjectAssociations({
    version: 1,
    projects: [...current.projects.filter((item) => item.projectRoot !== projectRoot), record]
      .sort((left, right) => left.projectRoot.localeCompare(right.projectRoot)),
  }, file);
  return record;
}

/** Forgets what a deleted app's folder was remembered for. */
export function forgetMiniAppProjectAssociations(folder: string, file = INSTALLED_APPS_PROJECTS_FILE): void {
  const current = readMiniAppProjectAssociations(file);
  const inside = `${folder}${path.sep}`;
  const projects = current.projects.filter((item) => item.projectRoot !== folder && !item.path.startsWith(inside));
  if (projects.length !== current.projects.length) writeMiniAppProjectAssociations({ version: 1, projects }, file);
}

function sessionProjectContext(source: MiniAppProjectSource): { projectRoot: string; conversation: Conversation } | null {
  const provider = parseEngineKind(source.provider);
  const engine = getEngine(provider);
  const cwd = engine.getProjectDirectory?.(source.slug);
  if (!cwd || !path.isAbsolute(cwd)) return null;
  try {
    const conversation = engine.readSession(source.slug, source.sessionId, { full: true });
    if (!conversation) return null;
    return { projectRoot: fs.realpathSync(cwd), conversation };
  } catch {
    return null;
  }
}

export function resolveMiniAppProjectAssociation(source: MiniAppProjectSource): {
  association: MiniAppProjectAssociation;
  inspected: ReturnType<typeof inspectInstalledAppSource>;
} | null {
  const context = sessionProjectContext(source);
  if (!context) return null;
  const association = readMiniAppProjectAssociations().projects.find((item) => item.projectRoot === context.projectRoot);
  if (association) {
    try {
      const inspected = inspectInstalledAppSource({ ...association.source, path: association.path });
      return { association, inspected };
    } catch {
      // Fall through to a fresh discovery from the current full transcript.
    }
  }
  const detector = detectorFor(parseEngineKind(source.provider));
  const detections = detector.detect({
    cwd: context.projectRoot,
    conversation: { ...context.conversation, messages: [...context.conversation.messages].reverse() },
  });
  for (const detection of detections) {
    try {
      const inspected = inspectInstalledAppSource({ ...source, path: detection.path });
      const remembered = rememberMiniAppProjectAssociation({
        projectRoot: context.projectRoot,
        path: inspected.source.path,
        source: inspected.source,
      });
      return { association: remembered, inspected };
    } catch {
      // Try the next verified transcript candidate.
    }
  }
  return null;
}

export function writeMiniAppProjectAssociationsForTest(index: MiniAppProjectAssociationIndex, file: string): void {
  writeMiniAppProjectAssociations(index, file);
}
