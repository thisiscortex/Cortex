import { replyDisplayText } from '../selection-reply-format';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { ENGINE_KINDS, getEngine } from '../engines';
import type { EngineKind } from '../engines/types';
import { listProjects, slugToCwd } from '../sessions';
import type { Conversation } from '../types';
import type { IndexedDoc } from './types';

/**
 * The Data Indexing Layer: read Cortex's raw material — conversations, source
 * code, git commits, and pull requests — into a flat list of `IndexedDoc`s that
 * the extractor and builder consume. Every source is bounded with the same
 * defensive caps style as lib/sessions.ts so indexing a machine with many large
 * repos can't run unbounded.
 */

/**
 * Per-doc excerpt kept in the graph — and the hard limit on what any extractor
 * ever sees of a document. Exported so the per-conversation graph can size its
 * incremental chunks to it instead of silently feeding the extractor a
 * truncated transcript.
 */
export const SNIPPET_MAX = 2000;
const MAX_PROJECTS = 40; // repos to scan for code/commits (conversations use listProjects' own cap)
const MAX_SOURCE_FILES_PER_REPO = 400;
const MAX_FILE_BYTES = 64 * 1024;
const MAX_COMMITS_PER_REPO = 200;
const MAX_PR_COMMITS_SCAN = 500;
const GIT_TIMEOUT_MS = 8_000;

const SOURCE_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.go', '.rs', '.java',
  '.kt', '.swift', '.c', '.cc', '.cpp', '.h', '.hpp', '.cs', '.php', '.sh', '.sql',
  '.css', '.scss', '.vue', '.svelte',
]);
const DOC_EXTENSIONS = new Set(['.md', '.mdx', '.txt', '.rst']);

export interface IndexOptions {
  includeConversations?: boolean;
  includeSourceCode?: boolean;
  includeCommits?: boolean;
  includePullRequests?: boolean;
}

const DEFAULT_OPTIONS: Required<IndexOptions> = {
  includeConversations: true,
  includeSourceCode: true,
  includeCommits: true,
  includePullRequests: true,
};

export function indexAll(options: IndexOptions = {}): IndexedDoc[] {
  const opts = { ...DEFAULT_OPTIONS, ...options };
  const docs: IndexedDoc[] = [];

  // Conversations come from all three engines (Claude/Codex/Local all expose
  // the same listProjects()/readSession() shape — see lib/engines/types.ts),
  // so a full rebuild sees Codex/Local sessions too, not just Claude CLI ones.
  if (opts.includeConversations) {
    for (const kind of ENGINE_KINDS) {
      const engine = getEngine(kind);
      let engineProjects;
      try {
        engineProjects = engine.listProjects();
      } catch {
        continue; // this provider isn't configured/available on this machine
      }
      for (const project of engineProjects) {
        for (const session of project.sessions) {
          let conversation: Conversation;
          try {
            conversation = engine.readSession(project.slug, session.sessionId);
          } catch {
            continue;
          }
          const doc = buildConversationDoc(kind, project.slug, project.label, session.sessionId, session.mtime, conversation);
          if (doc) docs.push(doc);
        }
      }
    }
  }

  // Source code / git history is scanned per distinct repo. Multiple project
  // slugs can resolve to the same repo root, so dedupe on the resolved root.
  // Git history isn't per-engine, so repo discovery still walks Claude's
  // project list (cwd is recoverable from a Claude slug; that's enough to
  // find every repo worth scanning).
  const projects = listProjects();
  const seenRepos = new Set<string>();
  let scanned = 0;
  for (const project of projects) {
    if (scanned >= MAX_PROJECTS) break;
    const cwd = slugToCwd(project.slug);
    if (!cwd) continue;
    const repoRoot = gitRepoRoot(cwd);
    if (!repoRoot || seenRepos.has(repoRoot)) continue;
    seenRepos.add(repoRoot);
    scanned++;

    if (opts.includeSourceCode) docs.push(...indexSourceFiles(repoRoot, project.label));
    if (opts.includeCommits) docs.push(...indexCommits(repoRoot, project.label));
    if (opts.includePullRequests) docs.push(...indexPullRequests(repoRoot, project.label));
  }

  return docs;
}

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > SNIPPET_MAX ? trimmed.slice(0, SNIPPET_MAX) : trimmed;
}

// ── Conversations ──────────────────────────────────────────────────────────

/**
 * The whole-conversation doc: one per session, full transcript (bounded).
 * Used by a full rebuild, and by the manual "Sync via LLM" button (which
 * re-extracts and upserts this same doc id — see lib/knowledge-graph/index.ts's
 * syncConversationWithLlm).
 */
export function buildConversationDoc(
  providerKind: EngineKind,
  slug: string,
  label: string,
  sessionId: string,
  mtime: number,
  conversation: Conversation,
): IndexedDoc | null {
  const text = conversation.messages.map((m) => m.role === 'user' ? replyDisplayText(m.text) : m.text).filter(Boolean).join('\n');
  if (!text.trim()) return null;
  return {
    id: `conversation:${providerKind}:${slug}/${sessionId}`,
    kind: 'conversation',
    title: conversation.title || `${label} session`,
    snippet: clip(text),
    project: label,
    timestamp: mtime,
  };
}

/**
 * The marginal doc for exactly one just-completed turn: the triggering user
 * message plus the assistant reply that ends it (not the whole transcript).
 * Its id is keyed by the *index* of the completing assistant message, which
 * never moves once written — so this doc is immutable and only ever needs to
 * be extracted once (see lib/knowledge-graph/index.ts's recordChatTurn, which
 * skips extraction entirely if a note for this id already exists).
 */
export function buildTurnDoc(
  providerKind: EngineKind,
  slug: string,
  label: string,
  sessionId: string,
  mtime: number,
  conversation: Conversation,
): { doc: IndexedDoc; turnIndex: number } | null {
  const messages = conversation.messages;
  let turnIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant') {
      turnIndex = i;
      break;
    }
  }
  if (turnIndex === -1) return null;

  let start = turnIndex;
  while (start > 0 && messages[start - 1].role !== 'user') start--;
  if (start > 0) start--; // include the triggering user message

  const text = messages.slice(start, turnIndex + 1).map((m) => m.role === 'user' ? replyDisplayText(m.text) : m.text).filter(Boolean).join('\n');
  if (!text.trim()) return null;

  return {
    doc: {
      id: `conversation-turn:${providerKind}:${slug}/${sessionId}#${turnIndex}`,
      kind: 'conversation',
      title: conversation.title || `${label} session (turn ${turnIndex})`,
      snippet: clip(text),
      project: label,
      timestamp: mtime,
    },
    turnIndex,
  };
}

// ── Git plumbing ───────────────────────────────────────────────────────────

function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    timeout: GIT_TIMEOUT_MS,
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function gitRepoRoot(cwd: string): string | null {
  try {
    return git(cwd, ['rev-parse', '--show-toplevel']).trim() || null;
  } catch {
    return null;
  }
}

// ── Source code ────────────────────────────────────────────────────────────

function indexSourceFiles(repoRoot: string, label: string): IndexedDoc[] {
  let files: string[];
  try {
    files = git(repoRoot, ['ls-files']).split('\n').map((f) => f.trim()).filter(Boolean);
  } catch {
    return [];
  }
  const docs: IndexedDoc[] = [];
  let count = 0;
  for (const rel of files) {
    if (count >= MAX_SOURCE_FILES_PER_REPO) break;
    const ext = path.extname(rel).toLowerCase();
    const isSource = SOURCE_EXTENSIONS.has(ext);
    const isDoc = DOC_EXTENSIONS.has(ext);
    if (!isSource && !isDoc) continue;
    const abs = path.join(repoRoot, rel);
    let content: string;
    try {
      const fd = fs.openSync(abs, 'r');
      try {
        const buf = Buffer.alloc(MAX_FILE_BYTES);
        const read = fs.readSync(fd, buf, 0, MAX_FILE_BYTES, 0);
        content = buf.toString('utf8', 0, read);
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      continue;
    }
    count++;
    docs.push({
      id: `${isDoc ? 'document' : 'source_code'}:${abs}`,
      kind: isDoc ? 'document' : 'source_code',
      title: path.basename(rel),
      snippet: clip(content),
      project: label,
      path: abs,
    });
  }
  return docs;
}

// ── Commits ────────────────────────────────────────────────────────────────

const UNIT = '\x1f'; // field separator within a commit record

function indexCommits(repoRoot: string, label: string): IndexedDoc[] {
  let out: string;
  try {
    out = git(repoRoot, [
      'log', '--no-merges', `-n${MAX_COMMITS_PER_REPO}`,
      `--pretty=format:%H${UNIT}%an${UNIT}%ct${UNIT}%s`,
    ]);
  } catch {
    return [];
  }
  const web = webRemoteUrl(repoRoot);
  const docs: IndexedDoc[] = [];
  for (const line of out.split('\n')) {
    const [sha, author, ct, subject] = line.split(UNIT);
    if (!sha || !subject) continue;
    docs.push({
      id: `commit:${sha}`,
      kind: 'commit',
      title: subject,
      snippet: clip(subject),
      project: label,
      author: author || undefined,
      url: web ? `${web}/commit/${sha}` : undefined,
      timestamp: ct ? Number(ct) * 1000 : undefined,
    });
  }
  return docs;
}

// ── Pull requests (derived from local git history — no gh/GitHub API) ────────

function indexPullRequests(repoRoot: string, label: string): IndexedDoc[] {
  let out: string;
  try {
    out = git(repoRoot, ['log', `-n${MAX_PR_COMMITS_SCAN}`, `--pretty=format:%ct${UNIT}%s`]);
  } catch {
    return [];
  }
  const web = webRemoteUrl(repoRoot);
  const byNumber = new Map<number, IndexedDoc>();
  for (const line of out.split('\n')) {
    const [ct, subject] = line.split(UNIT);
    if (!subject) continue;
    // "Merge pull request #123 from …" or a squash-merge subject "… (#123)".
    const match = subject.match(/Merge pull request #(\d+)/) || subject.match(/\(#(\d+)\)\s*$/);
    if (!match) continue;
    const num = Number(match[1]);
    if (byNumber.has(num)) continue;
    byNumber.set(num, {
      id: `pull_request:${repoRoot}#${num}`,
      kind: 'pull_request',
      title: `#${num} ${subject.replace(/^Merge pull request #\d+ from \S+\s*/, '').trim()}`.trim(),
      snippet: clip(subject),
      project: label,
      url: web ? `${web}/pull/${num}` : undefined,
      timestamp: ct ? Number(ct) * 1000 : undefined,
    });
  }
  return [...byNumber.values()];
}

// Normalise an origin remote (git@host:owner/repo.git or https://…/repo.git)
// into a browsable https base URL, so commit/PR notes can link out.
function webRemoteUrl(repoRoot: string): string | null {
  let raw: string;
  try {
    raw = git(repoRoot, ['remote', 'get-url', 'origin']).trim();
  } catch {
    return null;
  }
  if (!raw) return null;
  const ssh = raw.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`;
  const https = raw.match(/^https?:\/\/(?:[^@]+@)?(.+?)(?:\.git)?$/);
  if (https) return `https://${https[1]}`;
  return null;
}
