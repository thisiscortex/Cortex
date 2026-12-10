import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { EngineKind } from '@/lib/engines/types';
import { readProviderDisplayNames } from '@/lib/display-names';
import { codexThreadMetadata, codexThreadNames } from '@/lib/engines/codex-thread-names';
import { codexSubagentSessionInfoFromRolloutFile } from '@/lib/engines/codex';
import { codexProjectForCwd } from '@/lib/engines/codex-project';
import { rolloutFileIdentity } from '@/lib/engines/codex-history-chain';
import { GOAL_EVAL_DIR, isGoalEvalDir } from '@/lib/paths';
import { disambiguateProjectLabels, projectLabelForCwd } from '@/lib/project-label';
import { claudeProjectIdentity, cwdToSlug, DEFAULT_CLAUDE_SESSION_TITLE, readSessionTitleOrThrow } from '@/lib/sessions';
import { materializeCodexAttachments, materializeCodexUserText } from '@/lib/session-transcripts/codex-host-policy';
import type { Project, ProjectSession } from '@/lib/types';
import { beginCatalogFileMemoScan } from './file-memo';
import { sessionCatalogAntigravityImportedHomes, sessionCatalogProviderHome } from './provider-home';
import { visibleSessionTitle } from '@/lib/browser-memory';
import { readCortexSessionMetadata } from '@/lib/session-metadata/store';
import { antigravityDatabaseCwd } from '@/lib/session-metadata/antigravity';
import { withoutStaleTemporaryProjects } from '@/lib/session-metadata/temp';

const MAX_CATALOG_FILES = 100_000;
const CODEX_HEADER_BYTES = 512 * 1024;

export interface SessionCatalogAdapterResult {
  readonly projects: CatalogProject[];
  readonly complete: boolean;
}

// `cwd` only tells same-named projects apart; it never reaches the catalog rows.
type CatalogProject = Project & { cwd?: string };
type CatalogEntry = { slug: string; label: string; cwd?: string; session: ProjectSession };

function groupedProjects(entries: CatalogEntry[]): CatalogProject[] {
  const canonical = new Map<string, CatalogEntry>();
  for (const entry of entries) {
    const key = `${entry.slug}\0${entry.session.sessionId}`;
    const previous = canonical.get(key);
    if (!previous
      || entry.session.mtime > previous.session.mtime
      || entry.session.mtime === previous.session.mtime
        && `${entry.label}\0${entry.session.title}\0${entry.session.contactName ?? ''}`
          .localeCompare(`${previous.label}\0${previous.session.title}\0${previous.session.contactName ?? ''}`) < 0) {
      canonical.set(key, entry);
    }
  }
  const groups = new Map<string, CatalogProject>();
  for (const entry of canonical.values()) {
    const project = groups.get(entry.slug) || { slug: entry.slug, label: entry.label, ...(entry.cwd ? { cwd: entry.cwd } : {}), sessions: [] };
    project.sessions.push(entry.session);
    groups.set(entry.slug, project);
  }
  return [...groups.values()]
    .map((project) => ({ ...project, sessions: project.sessions.sort((left, right) => right.mtime - left.mtime || left.sessionId.localeCompare(right.sessionId)) }))
    .sort((left, right) => (right.sessions[0]?.mtime || 0) - (left.sessions[0]?.mtime || 0) || left.slug.localeCompare(right.slug));
}

// Internal goal-evaluator / memory-extractor turns run in a reserved
// `.goal-eval` cwd. They are Cortex plumbing, not user work, so every catalog
// hides them — matching the legacy lib/sessions.ts and engines/codex.ts lists.
const GOAL_EVAL_SLUG_SUFFIX = cwdToSlug(`${path.sep}${path.basename(GOAL_EVAL_DIR)}`);

function isGoalEvalClaudeSlug(slug: string): boolean {
  return slug === cwdToSlug(GOAL_EVAL_DIR) || slug.endsWith(GOAL_EVAL_SLUG_SUFFIX);
}

export function scanClaudeCatalogProjects(projectsDir = sessionCatalogProviderHome('claude')): SessionCatalogAdapterResult {
  const titles = beginCatalogFileMemoScan<string | null>(`claude\0${projectsDir}`);
  const entries: CatalogEntry[] = [];
  let complete = true;
  let projectDirs: fs.Dirent[];
  try { projectDirs = fs.readdirSync(projectsDir, { withFileTypes: true }); } catch { return { projects: [], complete: true }; }
  outer: for (const projectDir of projectDirs) {
    if (!projectDir.isDirectory()) continue;
    const slug = projectDir.name;
    if (isGoalEvalClaudeSlug(slug)) continue;
    const dir = path.join(projectsDir, slug);
    let files: fs.Dirent[];
    try { files = fs.readdirSync(dir, { withFileTypes: true }); } catch { complete = false; continue; }
    const sessionFiles = files
      .filter((file) => file.isFile() && file.name.endsWith('.jsonl'))
      .map((file) => {
        const filePath = path.join(dir, file.name);
        try { return { file, filePath, stat: fs.statSync(filePath) }; }
        catch { complete = false; return null; }
      })
      .filter((entry): entry is { file: fs.Dirent; filePath: string; stat: fs.Stats } => !!entry)
      .sort((left, right) => right.stat.mtimeMs - left.stat.mtimeMs);
    const { label, cwd } = claudeProjectIdentity(slug, sessionFiles.map((session) => session.filePath));
    for (const { file, filePath, stat } of sessionFiles) {
      if (entries.length >= MAX_CATALOG_FILES) { complete = false; break outer; }
      try {
        const sessionId = file.name.slice(0, -'.jsonl'.length);
        let title: string | null = null;
        // An unreadable transcript keeps its row under the default title and is
        // retried by the next scan rather than remembered as untitled.
        try { title = titles.read(filePath, stat, () => readSessionTitleOrThrow(filePath)); } catch { /* retried */ }
        entries.push({
          slug,
          label,
          ...(cwd ? { cwd } : {}),
          session: {
            sessionId,
            title: title || DEFAULT_CLAUDE_SESSION_TITLE,
            mtime: stat.mtimeMs,
          },
        });
      } catch { complete = false; }
    }
  }
  titles.commit();
  return { projects: groupedProjects(entries), complete };
}

function walkCodexFiles(root: string): { files: string[]; complete: boolean } {
  const files: string[] = [];
  const pending = [root];
  let complete = true;
  while (pending.length) {
    const dir = pending.pop()!;
    let children: fs.Dirent[];
    try { children = fs.readdirSync(dir, { withFileTypes: true }); } catch { complete = false; continue; }
    for (const child of children) {
      const candidate = path.join(dir, child.name);
      if (child.isDirectory()) pending.push(candidate);
      else if (child.isFile() && /\.jsonl(?:\.zst)?$/i.test(child.name)) {
        if (files.length >= MAX_CATALOG_FILES) return { files, complete: false };
        files.push(candidate);
      }
    }
  }
  return { files, complete };
}

function textFromContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const record = value as Record<string, unknown>;
  if (typeof record.text === 'string') return record.text;
  if (typeof record.content === 'string') return record.content;
  if (Array.isArray(record.content)) return record.content.map(textFromContent).join('');
  return '';
}

function readBoundedJson(filePath: string, maxBytes = 512 * 1024): Record<string, any> | null {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const value: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : null;
  } catch {
    return null;
  }
}

function newestMtime(paths: readonly string[]): number {
  let newest = 0;
  for (const filePath of paths) {
    try { newest = Math.max(newest, fs.statSync(filePath).mtimeMs); } catch { /* optional metadata file */ }
  }
  return newest;
}

interface CodexHeader {
  readonly sessionId: string | null;
  readonly cwd: string | null;
  readonly title: string | null;
}

function codexHeader(filePath: string): CodexHeader {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const buffer = Buffer.alloc(Math.min(size, CODEX_HEADER_BYTES));
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const text = buffer.toString('utf8', 0, read);
    const lines = text.split('\n');
    if (read < size) lines.pop();
    let sessionId: string | null = null;
    let cwd: string | null = null;
    let title: string | null = null;
    for (const line of lines) {
      let entry: Record<string, any>;
      try { entry = JSON.parse(line); } catch { continue; }
      const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
      sessionId ||= typeof payload.session_id === 'string' ? payload.session_id : typeof payload.sessionId === 'string' ? payload.sessionId : null;
      if ((entry.type === 'session_meta' || entry.type === 'thread.started') && typeof payload.id === 'string') sessionId ||= payload.id;
      cwd ||= typeof payload.cwd === 'string' ? payload.cwd : typeof entry.cwd === 'string' ? entry.cwd : null;
      const role = payload.role || payload.item?.role;
      if (!title && (role === 'user' || payload.type === 'user_message')) {
        const raw = textFromContent(payload.item || payload);
        const visible = raw ? materializeCodexUserText(raw) : null;
        if (visible) title = materializeCodexAttachments(visible).text.split('\n').find(Boolean)?.slice(0, 80) || null;
      }
    }
    return { sessionId, cwd, title };
  } finally {
    fs.closeSync(fd);
  }
}

export function scanCodexCatalogProjects(
  sessionsDir: string,
  provider: Extract<EngineKind, 'codex' | 'meta' | 'local'>,
): SessionCatalogAdapterResult {
  const scan = walkCodexFiles(sessionsDir);
  const headers = beginCatalogFileMemoScan<CodexHeader | null>(`${provider}\0${sessionsDir}`);
  const codexHome = path.dirname(sessionsDir);
  const names = codexThreadNames(codexHome);
  const indexedMetadata = codexThreadMetadata(codexHome);
  const entries: Array<CatalogEntry & { segment?: boolean }> = [];
  let complete = scan.complete;
  for (const filePath of scan.files) {
    let stat: fs.Stats;
    try { stat = fs.statSync(filePath); } catch { complete = false; continue; }
    // A history segment (`<threadId>_<segmentId>`) belongs to its thread's row.
    const identity = rolloutFileIdentity(filePath);
    const fileId = identity?.threadId || /([0-9a-f]{8}-[0-9a-f-]{27,})\.jsonl(?:\.zst)?$/i.exec(path.basename(filePath))?.[1] || path.basename(filePath).replace(/\.jsonl(?:\.zst)?$/i, '');
    const segment = !!identity?.segmentId;
    const indexed = indexedMetadata.get(fileId);
    if (filePath.endsWith('.zst')) {
      // Keep catalog discovery bounded: compressed archives use provider/Cortex
      // metadata below and are never decompressed merely to classify a row.
      const cwd = readCortexSessionMetadata({ provider, sessionId: fileId })?.cwd || indexed?.cwd;
      if (cwd) {
        if (isGoalEvalDir(cwd)) continue;
        const project = codexProjectForCwd(cwd);
        entries.push({
          segment,
          slug: project.slug,
          label: project.label,
          ...(project.label === 'Chat' ? {} : { cwd }),
          session: { sessionId: fileId, title: indexed?.name || names.get(fileId) || `${fileId.slice(0, 8)}...`, mtime: Math.max(stat.mtimeMs, indexed?.updatedAtMs || 0) },
        });
        continue;
      }
      complete = false;
      entries.push({
        segment,
        slug: `${provider}-compressed`,
        label: 'Compressed archives',
        session: { sessionId: fileId, title: names.get(fileId) || `${fileId.slice(0, 8)}...`, mtime: stat.mtimeMs },
      });
      continue;
    }
    try {
      // Codex stores child-agent rollouts beside root threads. Their session_meta
      // carries the parent's session_id, so treating them as ordinary rollouts
      // resurrects a deleted parent row while any child file remains. A child is
      // remembered as a null header so its bounded read also stops repeating.
      const header = headers.read(filePath, stat, () => (
        codexSubagentSessionInfoFromRolloutFile(filePath) ? null : codexHeader(filePath)
      ));
      if (!header) continue;
      const sessionId = header.sessionId || fileId;
      const sessionMetadata = indexedMetadata.get(sessionId) || indexed;
      const saved = readCortexSessionMetadata({ provider, sessionId });
      const cwd = saved?.cwd || sessionMetadata?.cwd || (header.cwd && path.isAbsolute(header.cwd) ? path.resolve(header.cwd) : os.homedir());
      if (!saved?.cwd && !header.cwd && !sessionMetadata?.cwd) complete = false;
      if (isGoalEvalDir(cwd)) continue;
      const project = codexProjectForCwd(cwd);
      entries.push({
        segment,
        slug: project.slug,
        label: project.label,
        ...(project.label === 'Chat' ? {} : { cwd }),
        session: {
          sessionId,
          title: sessionMetadata?.name || names.get(sessionId) || header.title || `${sessionId.slice(0, 8)}...`,
          mtime: Math.max(stat.mtimeMs, sessionMetadata?.updatedAtMs || 0),
        },
      });
    } catch { complete = false; }
  }
  headers.commit();
  return { projects: groupedProjects(mergeHistorySegments(entries)), complete };
}

/**
 * One row per thread: a segment carries the thread's latest activity, while
 * its header starts after the revert point, so the title stays the rollout's.
 */
function mergeHistorySegments<T extends { slug: string; session: ProjectSession; segment?: boolean }>(entries: readonly T[]): T[] {
  const segmentMtime = new Map<string, number>();
  const hasRollout = new Set<string>();
  for (const entry of entries) {
    const key = entry.session.sessionId;
    if (entry.segment) segmentMtime.set(key, Math.max(segmentMtime.get(key) || 0, entry.session.mtime));
    else hasRollout.add(key);
  }
  return entries
    .filter((entry) => !entry.segment || !hasRollout.has(entry.session.sessionId))
    .map((entry) => {
      const mtime = segmentMtime.get(entry.session.sessionId);
      return mtime === undefined || mtime <= entry.session.mtime ? entry : { ...entry, session: { ...entry.session, mtime } };
    });
}

export function scanGrokCatalogProjects(sessionsDir = sessionCatalogProviderHome('grok')): SessionCatalogAdapterResult {
  const entries: CatalogEntry[] = [];
  let complete = true;
  let workspaces: fs.Dirent[];
  try { workspaces = fs.readdirSync(sessionsDir, { withFileTypes: true }); } catch { return { projects: [], complete: true }; }
  outer: for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue;
    const workspaceDir = path.join(sessionsDir, workspace.name);
    let sessions: fs.Dirent[];
    try { sessions = fs.readdirSync(workspaceDir, { withFileTypes: true }); } catch { complete = false; continue; }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      if (entries.length >= MAX_CATALOG_FILES) { complete = false; break outer; }
      const dir = path.join(workspaceDir, session.name);
      const summaryPath = path.join(dir, 'summary.json');
      const transcriptPath = path.join(dir, 'chat_history.jsonl');
      const summary = readBoundedJson(summaryPath);
      if (!summary && !fs.existsSync(transcriptPath)) continue;
      const sessionId = typeof summary?.info?.id === 'string' ? summary.info.id : session.name;
      const cwd = readCortexSessionMetadata({ provider: 'grok', sessionId })?.cwd
        || (typeof summary?.info?.cwd === 'string' ? summary.info.cwd : null);
      if (!cwd || !path.isAbsolute(cwd)) { complete = false; continue; }
      const updated = Date.parse(typeof summary?.updated_at === 'string' ? summary.updated_at : '');
      entries.push({
        slug: cwdToSlug(cwd),
        label: projectLabelForCwd(cwd),
        cwd,
        session: {
          sessionId,
          title: visibleSessionTitle(summary?.session_summary) || `Grok ${sessionId.slice(0, 8)}…`,
          mtime: Number.isFinite(updated) ? updated : newestMtime([summaryPath, transcriptPath]),
        },
      });
    }
  }
  return { projects: groupedProjects(entries), complete };
}

export function scanKimiCatalogProjects(sessionsDir = sessionCatalogProviderHome('kimi')): SessionCatalogAdapterResult {
  const metadata = readBoundedJson(path.join(path.dirname(sessionsDir), 'kimi.json'), 2 * 1024 * 1024);
  const cwdByWorkspace = new Map<string, string>();
  for (const workDir of Array.isArray(metadata?.work_dirs) ? metadata.work_dirs : []) {
    const cwd = typeof workDir?.path === 'string' ? workDir.path : null;
    if (!cwd || !path.isAbsolute(cwd)) continue;
    const hash = createHash('md5').update(cwd, 'utf8').digest('hex');
    cwdByWorkspace.set(hash, cwd);
    if (typeof workDir?.kaos === 'string' && workDir.kaos) cwdByWorkspace.set(`${workDir.kaos}_${hash}`, cwd);
  }
  const entries: CatalogEntry[] = [];
  let complete = true;
  let workspaces: fs.Dirent[];
  try { workspaces = fs.readdirSync(sessionsDir, { withFileTypes: true }); } catch { return { projects: [], complete: true }; }
  outer: for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue;
    const workspaceCwd = cwdByWorkspace.get(workspace.name);
    const workspaceDir = path.join(sessionsDir, workspace.name);
    let sessions: fs.Dirent[];
    try { sessions = fs.readdirSync(workspaceDir, { withFileTypes: true }); } catch { complete = false; continue; }
    for (const session of sessions) {
      if (!session.isDirectory()) continue;
      if (entries.length >= MAX_CATALOG_FILES) { complete = false; break outer; }
      const dir = path.join(workspaceDir, session.name);
      const statePath = path.join(dir, 'state.json');
      const wirePath = path.join(dir, 'wire.jsonl');
      const contextPath = path.join(dir, 'context.jsonl');
      if (![statePath, wirePath, contextPath].some((filePath) => fs.existsSync(filePath))) continue;
      const cwd = readCortexSessionMetadata({ provider: 'kimi', sessionId: session.name })?.cwd || workspaceCwd;
      if (!cwd) { complete = false; continue; }
      const state = readBoundedJson(statePath);
      entries.push({
        slug: cwdToSlug(cwd),
        label: projectLabelForCwd(cwd),
        cwd,
        session: {
          sessionId: session.name,
          title: visibleSessionTitle(state?.title) || `Kimi ${session.name.slice(0, 8)}…`,
          mtime: newestMtime([statePath, wirePath, contextPath]),
        },
      });
    }
  }
  return { projects: groupedProjects(entries), complete };
}

export function scanAntigravityCliCatalogProjects(
  conversationsDir = sessionCatalogProviderHome('antigravity'),
): SessionCatalogAdapterResult {
  const cliRoot = path.dirname(conversationsDir);
  const reverse = readBoundedJson(path.join(cliRoot, 'cache', 'last_conversations.json'), 2 * 1024 * 1024);
  const cwdById = new Map<string, string>();
  for (const [cwd, id] of Object.entries(reverse || {})) {
    if (typeof id === 'string' && path.isAbsolute(cwd)) cwdById.set(id, cwd);
  }
  const entries: CatalogEntry[] = [];
  let complete = true;
  let files: fs.Dirent[];
  try { files = fs.readdirSync(conversationsDir, { withFileTypes: true }); } catch (error) {
    return { projects: [], complete: (error as NodeJS.ErrnoException).code === 'ENOENT' };
  }
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith('.db')) continue;
    if (entries.length >= MAX_CATALOG_FILES) { complete = false; break; }
    const sessionId = file.name.slice(0, -3);
    const cwd = readCortexSessionMetadata({ provider: 'antigravity', sessionId })?.cwd || cwdById.get(sessionId)
      || antigravityDatabaseCwd(path.join(conversationsDir, file.name));
    if (!cwd) { complete = false; continue; }
    const transcriptPath = path.join(cliRoot, 'brain', sessionId, '.system_generated', 'logs', 'transcript.jsonl');
    entries.push({
      slug: cwdToSlug(cwd),
      label: projectLabelForCwd(cwd),
      cwd,
      session: {
        sessionId,
        title: `Agent ${sessionId.slice(0, 8)}...`,
        mtime: newestMtime([transcriptPath, path.join(conversationsDir, file.name)]),
      },
    });
  }
  return { projects: groupedProjects(entries), complete };
}

function boundedJsonlMetadata(filePath: string): { cwd: string | null; title: string | null; mtime: number } | null {
  let stat: fs.Stats;
  let fd: number;
  try {
    const leaf = fs.lstatSync(filePath);
    if (!leaf.isFile() || leaf.isSymbolicLink()) return null;
    stat = fs.statSync(filePath);
    fd = fs.openSync(filePath, 'r');
  } catch {
    return null;
  }
  try {
    const buffer = Buffer.alloc(Math.min(stat.size, CODEX_HEADER_BYTES));
    const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const lines = buffer.toString('utf8', 0, read).split('\n');
    if (read < stat.size) lines.pop();
    let cwd: string | null = null;
    let title: string | null = null;
    for (const line of lines) {
      let value: any;
      try { value = JSON.parse(line); } catch { continue; }
      const payload = value?.payload && typeof value.payload === 'object' ? value.payload : value;
      const directCwd = [payload?.cwd, payload?.working_directory, payload?.workspace, value?.cwd]
        .find((entry) => typeof entry === 'string' && path.isAbsolute(entry));
      if (directCwd) cwd ||= path.resolve(directCwd);
      const type = String(payload?.type || value?.type || '').toUpperCase();
      const role = String(payload?.role || payload?.item?.role || '').toLowerCase();
      if (!title && (role === 'user' || type === 'USER_INPUT' || type === 'USER_MESSAGE')) {
        const text = textFromContent(payload?.item || payload);
        const request = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(text)?.[1] || text;
        title = visibleSessionTitle(request.split('\n').find(Boolean)?.slice(0, 80)) || null;
      }
    }
    return { cwd, title, mtime: stat.mtimeMs };
  } finally {
    fs.closeSync(fd);
  }
}

export function scanAntigravityImportedCatalogProjects(
  sessionsDir: string,
  brainDir: string,
  source: 'agent' | 'ide',
): SessionCatalogAdapterResult {
  const entries: CatalogEntry[] = [];
  let complete = true;
  let files: fs.Dirent[];
  try { files = fs.readdirSync(sessionsDir, { withFileTypes: true }); } catch (error) {
    return { projects: [], complete: (error as NodeJS.ErrnoException).code === 'ENOENT' };
  }
  for (const file of files) {
    if (!file.isFile() || !/\.(?:db|pb)$/i.test(file.name)) continue;
    if (entries.length >= MAX_CATALOG_FILES) { complete = false; break; }
    const rawId = file.name.replace(/\.(?:db|pb)$/i, '');
    const transcriptFull = path.join(brainDir, rawId, '.system_generated', 'logs', 'transcript_full.jsonl');
    const transcript = path.join(brainDir, rawId, '.system_generated', 'logs', 'transcript.jsonl');
    const metadata = boundedJsonlMetadata(fs.existsSync(transcriptFull) ? transcriptFull : transcript);
    let stat: fs.Stats;
    try { stat = fs.statSync(path.join(sessionsDir, file.name)); } catch { complete = false; continue; }
    const cwd = readCortexSessionMetadata({ provider: 'antigravity', sessionId: `import:${rawId}` })?.cwd
      || antigravityDatabaseCwd(path.join(sessionsDir, file.name)) || metadata?.cwd;
    if (!cwd) complete = false;
    entries.push({
      slug: cwd ? cwdToSlug(cwd) : `antigravity-${source}`,
      label: cwd ? projectLabelForCwd(cwd) : source === 'ide' ? 'Antigravity IDE' : 'Antigravity',
      ...(cwd ? { cwd } : {}),
      session: {
        sessionId: `import:${rawId}`,
        title: metadata?.title || `${source === 'ide' ? 'IDE' : 'Agent'} ${rawId.slice(0, 8)}...`,
        mtime: Math.max(stat.mtimeMs, metadata?.mtime || 0),
      },
    });
  }
  return { projects: groupedProjects(entries), complete };
}

export function scanAntigravityCatalogProjects(input: {
  readonly cliConversationsDir?: string;
  readonly agentSessionsDir?: string;
  readonly agentBrainDir?: string;
  readonly ideSessionsDir?: string;
  readonly ideBrainDir?: string;
} = {}): SessionCatalogAdapterResult {
  const imported = sessionCatalogAntigravityImportedHomes();
  const results = [
    scanAntigravityCliCatalogProjects(input.cliConversationsDir),
    scanAntigravityImportedCatalogProjects(input.agentSessionsDir || imported.agentSessionsDir, input.agentBrainDir || imported.agentBrainDir, 'agent'),
    scanAntigravityImportedCatalogProjects(input.ideSessionsDir || imported.ideSessionsDir, input.ideBrainDir || imported.ideBrainDir, 'ide'),
  ];
  const entries = results.flatMap((result) => result.projects.flatMap((project) => project.sessions.map((session) => ({ slug: project.slug, label: project.label, ...(project.cwd ? { cwd: project.cwd } : {}), session }))));
  return { projects: groupedProjects(entries), complete: results.every((result) => result.complete) };
}

export function readProviderCatalogProjects(provider: EngineKind, displayNamesFile?: string): SessionCatalogAdapterResult {
  const result = (() => {
    switch (provider) {
      case 'claude': return scanClaudeCatalogProjects();
      case 'codex': return scanCodexCatalogProjects(sessionCatalogProviderHome('codex'), 'codex');
      case 'meta': return scanCodexCatalogProjects(sessionCatalogProviderHome('meta'), 'meta');
      case 'local': return scanCodexCatalogProjects(sessionCatalogProviderHome('local'), 'local');
      case 'grok': return scanGrokCatalogProjects();
      case 'kimi': return scanKimiCatalogProjects();
      case 'antigravity': return scanAntigravityCatalogProjects();
    }
  })();
  const names = readProviderDisplayNames(provider, displayNamesFile);
  return {
    ...result,
    projects: disambiguateProjectLabels(withoutStaleTemporaryProjects(provider, result.projects)).map(({ cwd: _cwd, ...project }) => {
      const derivedLabel = project.derivedLabel ?? project.label;
      return {
        ...project,
        derivedLabel,
        label: names.projects[project.slug] ?? project.label,
        sessions: project.sessions.map((session) => {
          const derivedTitle = session.derivedTitle ?? session.title;
          return {
            ...session,
            derivedTitle,
            title: names.sessions[`${project.slug}\0${session.sessionId}`] ?? session.title,
          };
        }),
      };
    }),
  };
}
