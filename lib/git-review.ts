import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { STATE_DIR } from './paths';
import { resolveSessionPath, slugToCwd } from './sessions';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const BASELINE_DIR = path.join(STATE_DIR, '.turn-baselines');
const GIT_MAX_BUFFER = 64 * 1024 * 1024;
const DIFF_TEXT_LIMIT = 160 * 1024;
const RECORD_DIFF_LIMIT = 4 * 1024 * 1024;
const DEFAULT_HISTORY_LIMIT = 50;
const MAX_HISTORY_LIMIT = 100;

export interface GitFileChange {
  path: string;
  oldPath?: string;
  status: string;
  additions: number;
  deletions: number;
  binary?: boolean;
  diffOmitted?: boolean;
}

export interface GitReviewSummary {
  files: number;
  additions: number;
  deletions: number;
}

export interface GitReviewData {
  cwd: string;
  repoRoot: string;
  branch: string;
  branches: GitBranch[];
  head: string | null;
  baselineId?: string;
  baselineCreatedAt?: string;
  baselineTurnId?: string;
  selectedFile?: string;
  summary: GitReviewSummary;
  files: GitFileChange[];
  turnBaselines: GitTurnBaseline[];
  turnBaselinesOffset: number;
  turnBaselinesHasMore: boolean;
  diff: string;
  baselineState?: GitTurnState;
  baselineLegacy?: boolean;
  baselineFinalizedAt?: string;
  baselineUndoneAt?: string;
}

export type GitTurnState = 'running' | 'done' | 'stopped' | 'error';

export interface GitTurnBaseline {
  baselineId: string;
  createdAt: string;
  branch: string;
  head: string | null;
  repoRoot: string;
  turnId?: string;
  finalizedAt?: string;
  state?: GitTurnState;
  promptExcerpt?: string;
  summary?: GitReviewSummary;
  files?: GitFileChange[];
  legacy?: boolean;
  undoneAt?: string;
}

export interface GitBranch {
  name: string;
  current: boolean;
}

export interface GitTurnIdentity {
  slug?: string;
  sessionId?: string;
  turnId?: string;
  provider?: string;
  providerHomeKey?: string;
}

export interface GitTurnRecord extends GitTurnBaseline, GitTurnIdentity {
  schemaVersion: 2;
  cwd: string;
  tree: string;
  afterTree?: string;
  files?: GitFileChange[];
  diffs?: Record<string, string>;
  patchFile?: string;
  captureWarning?: string;
}

type StoredBaseline = GitTurnRecord | (GitTurnBaseline & {
  slug: string;
  sessionId: string;
  cwd: string;
  tree: string;
  schemaVersion?: undefined;
});

export type GitReviewAvailability =
  | { available: true; cwd: string; repoRoot: string }
  | { available: false; cwd?: string; reason: 'session_not_found' | 'cwd_unresolved' | 'not_git' };

export function readSessionGitAvailability(slug: string, sessionId: string): GitReviewAvailability {
  if (!resolveSessionPath(slug, sessionId)) return { available: false, reason: 'session_not_found' };
  const cwd = slugToCwd(slug);
  if (!cwd) return { available: false, reason: 'cwd_unresolved' };
  try {
    const repoRoot = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
    }).trim();
    return { available: true, cwd, repoRoot };
  } catch {
    return { available: false, cwd, reason: 'not_git' };
  }
}

export function createSessionGitBaseline(slug: string, sessionId: string): StoredBaseline {
  const context = resolveSessionGitContext(slug, sessionId);
  return beginGitTurnCapture({ cwd: context.cwd, slug, sessionId });
}

export function beginGitTurnCapture(options: {
  cwd: string;
  slug?: string;
  sessionId?: string;
  turnId?: string;
  provider?: string;
  providerHomeKey?: string;
  prompt?: string;
}): GitTurnRecord {
  const repoRoot = resolveRepoRoot(options.cwd);
  const tree = writeWorktreeSnapshot(repoRoot);
  const baselineId = randomUUID();
  const baseline: GitTurnRecord = {
    schemaVersion: 2,
    baselineId,
    ...(options.slug ? { slug: options.slug } : {}),
    ...(options.sessionId ? { sessionId: options.sessionId } : {}),
    ...(options.turnId ? { turnId: options.turnId } : {}),
    ...(options.provider ? { provider: options.provider } : {}),
    ...(options.providerHomeKey ? { providerHomeKey: options.providerHomeKey } : {}),
    ...(options.prompt?.trim() ? { promptExcerpt: options.prompt.trim().slice(0, 240) } : {}),
    cwd: options.cwd,
    repoRoot,
    tree,
    branch: readBranch(repoRoot),
    head: readHead(repoRoot),
    createdAt: new Date().toISOString(),
    state: 'running',
  };
  writeBaseline(baseline);
  return baseline;
}

export function adoptGitTurnCapture(baselineId: string, identity: GitTurnIdentity): GitTurnRecord {
  const baseline = requireCurrentBaseline(readBaseline(baselineId));
  for (const key of ['slug', 'sessionId', 'turnId', 'provider', 'providerHomeKey'] as const) {
    const next = identity[key];
    const current = baseline[key];
    const draftSessionAdoption = key === 'sessionId' && current?.startsWith('draft:') && !baseline.finalizedAt;
    if (next && current && next !== current && !draftSessionAdoption) {
      throw httpError(`Turn baseline ${key} does not match`, 409);
    }
    if (next) baseline[key] = next;
  }
  if (baseline.finalizedAt) return baseline;
  writeBaseline(baseline);
  return baseline;
}

export function finalizeGitTurnCapture(
  baselineId: string,
  options: { status: Exclude<GitTurnState, 'running'>; identity?: GitTurnIdentity },
): GitTurnRecord {
  let baseline = requireCurrentBaseline(readBaseline(baselineId));
  if (options.identity) baseline = adoptGitTurnCapture(baselineId, options.identity);
  if (baseline.finalizedAt) return baseline;

  const afterTree = writeWorktreeSnapshot(baseline.repoRoot);
  const files = diffFiles(baseline.repoRoot, baseline.tree, afterTree);
  const patch = git(baseline.repoRoot, ['diff', '--binary', '--no-ext-diff', '--find-renames', baseline.tree, afterTree]);
  const patchFile = `${baseline.baselineId}.patch`;
  writeAtomic(path.join(BASELINE_DIR, patchFile), patch);

  const diffs: Record<string, string> = {};
  let storedBytes = 0;
  const capturedFiles = files.map((file) => {
    const diff = git(baseline.repoRoot, [
      'diff', '--binary', '--no-ext-diff', '--find-renames', baseline.tree, afterTree, '--', file.path,
    ]);
    const bytes = Buffer.byteLength(diff);
    if (bytes <= DIFF_TEXT_LIMIT && storedBytes + bytes <= RECORD_DIFF_LIMIT) {
      diffs[file.path] = diff;
      storedBytes += bytes;
      return file;
    }
    return { ...file, diffOmitted: true };
  });

  baseline = {
    ...baseline,
    afterTree,
    files: capturedFiles,
    diffs,
    summary: summarize(capturedFiles),
    patchFile,
    state: options.status,
    finalizedAt: new Date().toISOString(),
  };
  writeBaseline(baseline);
  return baseline;
}

export function readGitTurnCapture(baselineId: string): GitTurnRecord {
  return requireCurrentBaseline(readBaseline(baselineId));
}

export function readSessionGitReview(
  slug: string,
  sessionId: string,
  options: {
    baselineId?: string;
    file?: string;
    includeDiff?: boolean;
    historyOffset?: number;
    historyLimit?: number;
    includeHistoryFiles?: boolean;
    owner?: Pick<GitTurnIdentity, 'provider' | 'providerHomeKey'>;
  } = {},
): GitReviewData {
  const context = resolveSessionGitContext(slug, sessionId);
  const historyOffset = clampInteger(options.historyOffset, 0, Number.MAX_SAFE_INTEGER, 0);
  const historyLimit = clampInteger(options.historyLimit, 1, MAX_HISTORY_LIMIT, DEFAULT_HISTORY_LIMIT);
  const history = listSessionGitBaselines(
    slug,
    sessionId,
    context.repoRoot,
    historyOffset,
    historyLimit,
    options.owner,
    options.includeHistoryFiles === true,
  );
  const baseline = options.baselineId ? readBaseline(options.baselineId) : null;
  if (baseline) assertBaselineOwner(baseline, { slug, sessionId, repoRoot: context.repoRoot, ...options.owner });

  const review = baseline
    ? readTurnReview(context.repoRoot, baseline, options.file, options.includeDiff !== false)
    : readWorkingTreeReview(context.repoRoot, options.file, options.includeDiff !== false);

  return {
    cwd: context.cwd,
    repoRoot: context.repoRoot,
    branch: readBranch(context.repoRoot),
    branches: listBranches(context.repoRoot),
    head: readHead(context.repoRoot),
    ...(baseline ? { baselineId: baseline.baselineId, baselineCreatedAt: baseline.createdAt } : {}),
    ...(baseline && isCurrentBaseline(baseline) && baseline.turnId ? { baselineTurnId: baseline.turnId } : {}),
    ...(review.selectedFile ? { selectedFile: review.selectedFile } : {}),
    summary: summarize(review.files),
    files: review.files,
    turnBaselines: history.items,
    turnBaselinesOffset: historyOffset,
    turnBaselinesHasMore: history.hasMore,
    diff: review.diff,
    ...(baseline?.state ? { baselineState: baseline.state } : {}),
    ...(baseline && !isCurrentBaseline(baseline) ? { baselineLegacy: true } : {}),
    ...(baseline?.finalizedAt ? { baselineFinalizedAt: baseline.finalizedAt } : {}),
    ...(baseline?.undoneAt ? { baselineUndoneAt: baseline.undoneAt } : {}),
  };
}

export function checkoutSessionGitBranch(
  slug: string,
  sessionId: string,
  options: { branch: string; create?: boolean },
): GitReviewData {
  const context = resolveSessionGitContext(slug, sessionId);
  const branch = sanitizeBranchName(options.branch);
  if (!branch) throw httpError('Invalid branch name', 400);
  git(context.repoRoot, options.create ? ['checkout', '-b', branch] : ['checkout', branch]);
  return readSessionGitReview(slug, sessionId, { includeDiff: false });
}

export function undoSessionGitBaseline(
  slug: string,
  sessionId: string,
  baselineId: string,
  owner?: Pick<GitTurnIdentity, 'provider' | 'providerHomeKey'>,
): GitReviewData {
  const context = resolveSessionGitContext(slug, sessionId);
  const baseline = readBaseline(baselineId);
  assertBaselineOwner(baseline, { slug, sessionId, repoRoot: context.repoRoot, ...owner });
  undoGitTurnCapture(baselineId);
  return readSessionGitReview(slug, sessionId, { baselineId, includeDiff: false, owner });
}

export function undoGitTurnCapture(baselineId: string): GitTurnRecord {
  const current = requireCurrentBaseline(readBaseline(baselineId));
  if (!current.finalizedAt || !current.patchFile) {
    throw httpError('Turn baseline has no immutable patch to undo', 409);
  }
  if (current.undoneAt) throw httpError('Turn changes were already undone', 409);
  const patchPath = path.join(BASELINE_DIR, path.basename(current.patchFile));
  let patch: string;
  try {
    patch = fs.readFileSync(patchPath, 'utf8');
  } catch {
    throw httpError('Turn patch is no longer available', 404);
  }
  if (patch.trim()) reverseApplyPatch(current.repoRoot, patch);
  current.undoneAt = new Date().toISOString();
  writeBaseline(current);
  return current;
}

function readWorkingTreeReview(
  repoRoot: string,
  requestedFile?: string,
  includeDiff = true,
): { files: GitFileChange[]; selectedFile?: string; diff: string } {
  const baseTree = readHeadTree(repoRoot);
  const tracked = diffFiles(repoRoot, baseTree, null);
  const trackedPaths = new Set(tracked.map((file) => file.path));
  const untracked = listUntrackedFiles(repoRoot)
    .filter((filePath) => !trackedPaths.has(filePath))
    .map((filePath): GitFileChange => {
      const stats = countFileLines(path.join(repoRoot, filePath));
      return {
        path: filePath,
        status: 'A',
        additions: stats.binary ? 0 : stats.lines,
        deletions: 0,
        ...(stats.binary ? { binary: true } : {}),
      };
    });
  const files = [...tracked, ...untracked].sort((a, b) => a.path.localeCompare(b.path));
  const selectedFile = sanitizeRepoPath(requestedFile) || files[0]?.path;
  const isUntracked = !!selectedFile && untracked.some((file) => file.path === selectedFile);
  const diff = includeDiff && selectedFile
    ? isUntracked
      ? untrackedFileDiff(repoRoot, selectedFile)
      : git(repoRoot, ['diff', '--no-ext-diff', '--find-renames', baseTree, '--', selectedFile])
    : '';
  return { files, selectedFile, diff };
}

function readTurnReview(
  repoRoot: string,
  baseline: StoredBaseline,
  requestedFile?: string,
  includeDiff = true,
): { files: GitFileChange[]; selectedFile?: string; diff: string } {
  if (isCurrentBaseline(baseline) && baseline.finalizedAt && baseline.files) {
    const files = baseline.files;
    const selectedFile = sanitizeRepoPath(requestedFile) || files[0]?.path;
    const selected = files.find((file) => file.path === selectedFile);
    const diff = includeDiff && selectedFile
      ? baseline.diffs?.[selectedFile] || (selected?.diffOmitted ? 'Diff omitted because it exceeded the stored review limit.' : '')
      : '';
    return { files, selectedFile, diff };
  }
  const currentTree = writeWorktreeSnapshot(repoRoot);
  const files = diffFiles(repoRoot, baseline.tree, currentTree);
  const selectedFile = sanitizeRepoPath(requestedFile) || files[0]?.path;
  const diff = includeDiff && selectedFile
    ? git(repoRoot, ['diff', '--no-ext-diff', '--find-renames', baseline.tree, currentTree, '--', selectedFile])
    : '';
  return { files, selectedFile, diff };
}

function resolveSessionGitContext(slug: string, sessionId: string): { cwd: string; repoRoot: string } {
  if (!resolveSessionPath(slug, sessionId)) throw httpError('Session not found', 404);
  const cwd = slugToCwd(slug);
  if (!cwd) throw httpError('Could not resolve session working directory', 404);
  let repoRoot: string;
  try {
    repoRoot = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
    }).trim();
  } catch {
    throw httpError('Session working directory is not inside a git repository', 404);
  }
  return { cwd, repoRoot };
}

function writeWorktreeSnapshot(repoRoot: string): string {
  const indexPath = path.join(os.tmpdir(), `cortex-git-index-${process.pid}-${Date.now()}-${randomUUID()}`);
  const env = { ...process.env, GIT_INDEX_FILE: indexPath };
  try {
    const headTree = readHeadTree(repoRoot);
    if (headTree === EMPTY_TREE) {
      git(repoRoot, ['read-tree', '--empty'], { env });
    } else {
      git(repoRoot, ['read-tree', headTree], { env });
    }
    git(repoRoot, ['add', '-u', '--', '.'], { env });
    for (const filePath of listUntrackedFiles(repoRoot)) {
      const absolute = path.join(repoRoot, filePath);
      try {
        const stat = fs.statSync(absolute);
        // Large untracked directories make review unusably slow. Keep the turn
        // snapshot focused on tracked edits and small new files.
        if (!stat.isFile() || stat.size > DIFF_TEXT_LIMIT) continue;
        git(repoRoot, ['add', '--', filePath], { env });
      } catch {
        // Ignore paths that disappeared while the agent was working.
      }
    }
    return git(repoRoot, ['write-tree'], { env }).trim();
  } finally {
    try {
      fs.rmSync(indexPath, { force: true });
    } catch {
      // best effort cleanup
    }
  }
}

function diffFiles(repoRoot: string, baseTree: string, targetTree: string | null): GitFileChange[] {
  const diffRange = targetTree ? [baseTree, targetTree] : [baseTree];
  const statusByPath = new Map<string, { status: string; oldPath?: string }>();
  const nameStatus = git(repoRoot, ['diff', '--name-status', '--find-renames', ...diffRange]);
  for (const line of nameStatus.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const status = parts[0] || 'M';
    if (status.startsWith('R') || status.startsWith('C')) {
      const oldPath = parts[1] || '';
      const nextPath = parts[2] || oldPath;
      statusByPath.set(nextPath, { status: status.charAt(0), oldPath });
    } else {
      const nextPath = parts[1] || '';
      if (nextPath) statusByPath.set(nextPath, { status: status.charAt(0) });
    }
  }

  const byPath = new Map<string, GitFileChange>();
  const numstat = git(repoRoot, ['diff', '--numstat', '--find-renames', ...diffRange]);
  for (const line of numstat.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    const binary = parts[0] === '-' || parts[1] === '-';
    const additions = binary ? 0 : Number(parts[0]) || 0;
    const deletions = binary ? 0 : Number(parts[1]) || 0;
    const nextPath = parts.length >= 4 ? parts[3] : parts[2];
    if (!nextPath) continue;
    const status = statusByPath.get(nextPath) || { status: 'M' };
    byPath.set(nextPath, {
      path: nextPath,
      oldPath: status.oldPath,
      status: status.status,
      additions,
      deletions,
      ...(binary ? { binary: true } : {}),
    });
  }

  for (const [nextPath, status] of statusByPath) {
    if (!byPath.has(nextPath)) {
      byPath.set(nextPath, {
        path: nextPath,
        oldPath: status.oldPath,
        status: status.status,
        additions: 0,
        deletions: 0,
      });
    }
  }

  return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
}

function summarize(files: GitFileChange[]): GitReviewSummary {
  return files.reduce(
    (acc, file) => ({
      files: acc.files + 1,
      additions: acc.additions + file.additions,
      deletions: acc.deletions + file.deletions,
    }),
    { files: 0, additions: 0, deletions: 0 },
  );
}

function listSessionGitBaselines(
  slug: string,
  sessionId: string,
  repoRoot: string,
  offset: number,
  limit: number,
  owner?: Pick<GitTurnIdentity, 'provider' | 'providerHomeKey'>,
  includeFiles = false,
): { items: GitTurnBaseline[]; hasMore: boolean } {
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(BASELINE_DIR);
  } catch {
    return { items: [], hasMore: false };
  }
  const matches = entries
    .filter((entry) => entry.endsWith('.json'))
    .map((entry) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(BASELINE_DIR, entry), 'utf8')) as StoredBaseline;
      } catch {
        return null;
      }
    })
    .filter((baseline): baseline is StoredBaseline => (
      !!baseline &&
      baseline.slug === slug &&
      baseline.sessionId === sessionId &&
      baseline.repoRoot === repoRoot &&
      (!owner?.provider || !isCurrentBaseline(baseline) || baseline.provider === owner.provider) &&
      (!owner?.providerHomeKey || !isCurrentBaseline(baseline) || baseline.providerHomeKey === owner.providerHomeKey) &&
      typeof baseline.baselineId === 'string'
    ))
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return {
    hasMore: matches.length > offset + limit,
    items: matches.slice(offset, offset + limit)
    .map((baseline) => ({
      baselineId: baseline.baselineId,
      createdAt: baseline.createdAt,
      branch: baseline.branch,
      head: baseline.head,
      repoRoot: baseline.repoRoot,
      ...(isCurrentBaseline(baseline) && baseline.turnId ? { turnId: baseline.turnId } : {}),
      ...(baseline.finalizedAt ? { finalizedAt: baseline.finalizedAt } : {}),
      ...(baseline.state ? { state: baseline.state } : {}),
      ...(baseline.promptExcerpt ? { promptExcerpt: baseline.promptExcerpt } : {}),
      ...(baseline.summary ? { summary: baseline.summary } : {}),
      ...(includeFiles && isCurrentBaseline(baseline) && baseline.finalizedAt && baseline.files
        ? { files: baseline.files }
        : {}),
      ...(!isCurrentBaseline(baseline) ? { legacy: true } : {}),
      ...(baseline.undoneAt ? { undoneAt: baseline.undoneAt } : {}),
    })),
  };
}

function readBaseline(id: string): StoredBaseline {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw httpError('Invalid turn baseline id', 400);
  try {
    const baseline = JSON.parse(fs.readFileSync(baselinePath(id), 'utf8'));
    if (!baseline || typeof baseline !== 'object' || typeof baseline.tree !== 'string') {
      throw new Error('Invalid baseline');
    }
    if (!baseline.baselineId && typeof baseline.id === 'string') baseline.baselineId = baseline.id;
    return baseline as StoredBaseline;
  } catch {
    throw httpError('Turn baseline is no longer available', 404);
  }
}

function baselinePath(id: string): string {
  return path.join(BASELINE_DIR, `${id}.json`);
}

function writeBaseline(baseline: StoredBaseline): void {
  writeAtomic(baselinePath(baseline.baselineId), `${JSON.stringify(baseline, null, 2)}\n`);
}

function writeAtomic(target: string, contents: string): void {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, contents, { mode: 0o600 });
    fs.renameSync(temporary, target);
  } finally {
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
  }
}

function isCurrentBaseline(baseline: StoredBaseline): baseline is GitTurnRecord {
  return baseline.schemaVersion === 2;
}

function requireCurrentBaseline(baseline: StoredBaseline): GitTurnRecord {
  if (!isCurrentBaseline(baseline)) throw httpError('Legacy turn baseline cannot be finalized or undone safely', 409);
  return baseline;
}

function assertBaselineOwner(
  baseline: StoredBaseline,
  expected: { slug: string; sessionId: string; repoRoot: string; provider?: string; providerHomeKey?: string },
): void {
  if (
    baseline.repoRoot !== expected.repoRoot ||
    baseline.slug !== expected.slug ||
    baseline.sessionId !== expected.sessionId ||
    (isCurrentBaseline(baseline) && !!expected.provider && baseline.provider !== expected.provider) ||
    (isCurrentBaseline(baseline) && !!expected.providerHomeKey && baseline.providerHomeKey !== expected.providerHomeKey)
  ) {
    throw httpError('Turn baseline belongs to another session', 400);
  }
}

function resolveRepoRoot(cwd: string): string {
  try {
    return execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
    }).trim();
  } catch {
    throw httpError('Session working directory is not inside a git repository', 404);
  }
}

function clampInteger(value: number | undefined, min: number, max: number, fallback: number): number {
  return Number.isInteger(value) ? Math.min(max, Math.max(min, value!)) : fallback;
}

function listUntrackedFiles(repoRoot: string): string[] {
  const raw = git(repoRoot, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  return raw
    .split('\0')
    .filter((entry) => entry.startsWith('?? '))
    .map((entry) => sanitizeRepoPath(entry.slice(3)))
    .filter((file): file is string => !!file);
}

function countFileLines(filePath: string): { lines: number; binary: boolean } {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > DIFF_TEXT_LIMIT) return { lines: 0, binary: true };
    const buf = fs.readFileSync(filePath);
    if (buf.includes(0)) return { lines: 0, binary: true };
    if (!buf.length) return { lines: 0, binary: false };
    let lines = 1;
    for (const byte of buf) if (byte === 10) lines += 1;
    return { lines, binary: false };
  } catch {
    return { lines: 0, binary: true };
  }
}

function untrackedFileDiff(repoRoot: string, filePath: string): string {
  const absolute = path.join(repoRoot, filePath);
  try {
    if (fs.statSync(absolute).isDirectory()) {
      return [
        `diff --git a/${filePath} b/${filePath}`,
        'new file mode 040000',
        '--- /dev/null',
        `+++ b/${filePath}`,
        'Untracked directory changed',
      ].join('\n');
    }
  } catch {
    return '';
  }
  const stats = countFileLines(absolute);
  const header = [
    `diff --git a/${filePath} b/${filePath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${filePath}`,
  ];
  if (stats.binary) return [...header, 'Binary file changed'].join('\n');
  const text = fs.readFileSync(absolute, 'utf8');
  const lines = text.split('\n');
  if (text.length > DIFF_TEXT_LIMIT) return [...header, 'Binary file changed'].join('\n');
  const body = [
    `@@ -0,0 +1,${Math.max(1, lines.length)} @@`,
    ...lines.map((line) => `+${line}`),
  ];
  return [...header, ...body].join('\n');
}

function readHeadTree(repoRoot: string): string {
  try {
    return git(repoRoot, ['rev-parse', '--verify', 'HEAD^{tree}']).trim();
  } catch {
    return EMPTY_TREE;
  }
}

function readHead(repoRoot: string): string | null {
  try {
    return git(repoRoot, ['rev-parse', '--short', 'HEAD']).trim();
  } catch {
    return null;
  }
}

function readBranch(repoRoot: string): string {
  const branch = git(repoRoot, ['branch', '--show-current']).trim();
  if (branch) return branch;
  const head = readHead(repoRoot);
  return head ? `detached ${head}` : 'No commits';
}

function listBranches(repoRoot: string): GitBranch[] {
  const current = readBranch(repoRoot);
  const raw = git(repoRoot, ['for-each-ref', '--format=%(refname:short)', 'refs/heads']);
  return raw
    .split('\n')
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => ({ name, current: name === current }))
    .sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
}

function sanitizeBranchName(branch: string): string | null {
  const trimmed = branch.trim();
  if (!trimmed || trimmed.startsWith('-') || trimmed.includes('..') || /[\s~^:?*[\\\x00-\x1f]/.test(trimmed)) {
    return null;
  }
  if (trimmed.startsWith('/') || trimmed.endsWith('/') || trimmed.endsWith('.lock') || trimmed.includes('//')) {
    return null;
  }
  return trimmed;
}

function sanitizeRepoPath(file?: string): string | undefined {
  if (!file) return undefined;
  const normalized = path.posix.normalize(file.replaceAll('\\', '/'));
  if (path.isAbsolute(normalized) || normalized === '.' || normalized.startsWith('../')) return undefined;
  return normalized;
}

function git(
  repoRoot: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv } = {},
): string {
  return execFileSync('git', ['-C', repoRoot, ...args], {
    encoding: 'utf8',
    maxBuffer: GIT_MAX_BUFFER,
    env: options.env || process.env,
  });
}

function reverseApplyPatch(repoRoot: string, patch: string): void {
  const options = {
    input: patch,
    encoding: 'utf8' as const,
    maxBuffer: GIT_MAX_BUFFER,
    env: process.env,
    stdio: ['pipe', 'pipe', 'ignore'] as ['pipe', 'pipe', 'ignore'],
  };
  try {
    execFileSync('git', ['-C', repoRoot, 'apply', '-R', '--check', '--whitespace=nowarn'], options);
  } catch {
    throw httpError('Turn changes conflict with later work and were not undone', 409);
  }
  execFileSync('git', ['-C', repoRoot, 'apply', '-R', '--whitespace=nowarn'], options);
}

function httpError(message: string, status: number) {
  return Object.assign(new Error(message), { status });
}
