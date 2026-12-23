import { museProjectionWriterAlive } from '@/lib/meta-model-api/muse-code-projection';
import { replyTitleText } from '@/lib/selection-reply-format';
import { CODEX_ASYNC_QUESTION_TOOL, codexAsyncQuestionFromArguments } from '@/lib/session-transcripts/codex-parser';
import fs from 'fs';
import { codexTradingSkillConfig, tradingSkillEnvironment } from '@/lib/trading-skill-activation';
import os from 'os';
import path from 'path';
import { execFileSync, spawn, spawnSync } from 'child_process';
import { createHash } from 'crypto';
import { StringDecoder } from 'string_decoder';
import { stripBrowserMemory, visibleSessionTitle } from '@/lib/browser-memory';
import { ensureCodexCliLoggedIn } from '@/lib/codex-cli-auth';
import { codexBrowserDisabledConfig } from '@/lib/codex-browser-policy';
import { codexHarnessCapabilities } from '@/lib/codex-harness-capabilities';
import {
  bindCodexSessionLease,
  clearCodexProviderTurn,
  codexSessionLeaseHandle,
  recordCodexProviderTurn,
  type CodexTurnCredentials,
} from '@/lib/codex-session-leases';
import {
  claimCodexTurn,
  codexHarnessTurnClaim,
  releaseCodexHarnessTurn,
  releaseCodexTurn,
  type CodexHarnessClaimProvider,
} from '@/lib/codex-turn-claims';
import { uiRefFromToolResult } from '@/lib/mcp-ui';
import { CODEX_SESSIONS_DIR, CORTEX_DATA_DIR, DEFAULT_LOCAL_SESSION_CWD, SESSIONS_FILE, findCodexBin, isGoalEvalDir } from '@/lib/paths';
import { parseAttachments } from '@/lib/sessions';
import { codexProjectForCwd } from './codex-project';
export { codexProjectForCwd } from './codex-project';
import { normalizeTurnModel } from '@/lib/turn-model';
import type { ChatMessage, Conversation, MessageImage, Project, ProjectSession, ToolUse } from '@/lib/types';
import type { CompactContextInput, ContextStatus, Engine, EngineGoal, EngineGoalStatus, EngineKind, RunTurnControlCallbacks, RunTurnInput, RunTurnResult } from './types';
import {
  runAppServerCompaction,
  runAppServerGoalOperation,
  runAppServerThreadNameOperation,
  runAppServerThreadInject,
  runAppServerThreadRevert,
  runAppServerTurn,
  type AppServerThreadTurn,
} from './codex-app-server';
import { chatGptWebError, classifyChatGptWebFailure, interruptChatGptWebTurn, isChatGptWebModel, prepareChatGptWebRoute } from '@/lib/chatgpt-web-app';
import { codexThreadMetadata, codexThreadNames, codexThreadNamesVerified, fillBlankCodexThreadName, invalidateCodexThreadNames } from './codex-thread-names';
import { humanizeToolJsonText } from './codex-text';
import {
  forgetMaterializedRolloutHistory,
  materializeRolloutHistory,
  resolveRolloutHistoryChain,
  rolloutFileIdentity,
  rolloutFileStartMs,
  rolloutHasHistoryBase,
  supersedesRolloutHead,
} from './codex-history-chain';
import { readCodexContextTail } from '@/lib/session-transcripts/context-tail';
import { stripRealtimeDelegationWrapper } from '@/lib/injected-messages';
import { sessionCacheByteBudget } from '@/lib/session-transcripts/cache-limits';
import { iterateJsonlSnapshot } from '@/lib/session-transcripts/jsonl-source';
import { daemonOwnsCodexThread } from '@/lib/codex-remote-control/manager';
import {
  normalizeCodexTranscriptLines,
  normalizeCodexTranscriptSource,
} from '@/lib/session-transcripts/codex-parser';
import { promptSuggestionsEnabled } from '@/lib/prompt-suggestions-settings';
import { readCortexSessionMetadata } from '@/lib/session-metadata/store';
import {
  codexParserMessageToChat,
  createCodexHostParserPolicy,
  materializeCodexTitleText,
} from '@/lib/session-transcripts/codex-host-policy';

declare global {
  // Test-only probe installed by the isolated Node performance harness before
  // loading this module. It is absent in ordinary server and Electron runtime.
  // eslint-disable-next-line no-var
  var __cortexSessionPerformanceProbe: ((kind: 'codex_normalize') => void) | undefined;
  // eslint-disable-next-line no-var
  var __cortexSessionPerformanceNow: (() => number) | undefined;
  // Test-only observation of revision-cache misses in bounded rollout metadata.
  // eslint-disable-next-line no-var
  var __cortexCodexHeaderReadProbe: ((filePath: string) => void) | undefined;
  // Test-only mutation seam after zstd integrity validation and before prefix read.
  // eslint-disable-next-line no-var
  var __cortexCodexHeaderValidatedProbe: ((filePath: string) => void) | undefined;
}

function sessionPerformanceNow(): number {
  try {
    const value = globalThis.__cortexSessionPerformanceNow?.();
    if (Number.isFinite(value)) return value!;
  } catch {
    // The fixture clock must never alter normal lifecycle behavior.
  }
  return Date.now();
}

// 0 disables the kill-timer (the default): a Codex turn can legitimately run for
// minutes, so we wait for it to finish rather than cutting it off at an arbitrary
// deadline. Set CODEX_EXEC_TIMEOUT_MS to a positive value to re-enable a hard cap.
const CODEX_EXEC_TIMEOUT_MS = Number(process.env.CODEX_EXEC_TIMEOUT_MS || 0);
const CODEX_PROJECT_LIST_CACHE_MS = 10_000;
// How long an unfinished turn that Cortex does not own stays trusted. Codex
// appends to the rollout as a turn progresses (tool calls, messages, token
// counts), so a rollout this quiet belongs to a client that died mid-turn.
// Turns Cortex itself started are settled by process liveness instead, without
// waiting out this lease.
const CODEX_ACTIVE_TURN_LEASE_MS = 30 * 60 * 1000;
const MAX_CODEX_ROLLOUTS = 500;
// One read covers the header of nearly every rollout; the ceiling bounds the
// rare file whose opening entries are far larger than that.
const ROLLOUT_METADATA_BYTES = 256 * 1024;
const ROLLOUT_METADATA_MAX_BYTES = 4 * 1024 * 1024;
const ROLLOUT_METADATA_MAX_LINES = 80;
const ROLLOUT_METADATA_ZSTD_MAX_DECODED_BYTES = 512 * 1024;
const ROLLOUT_METADATA_ZSTD_MAX_SOURCE_BYTES = 256 * 1024 * 1024;
const ROLLOUT_METADATA_ZSTD_TIMEOUT_MS = 2_000;
const MAX_CODEX_HEADER_FACTS = 2048;
// The parsed-rollout cache used to hold four entries regardless of size, so a
// 22 KiB session evicted as readily as a 64 MiB one and four ordinary sessions
// were enough to drop the one a fork or export was about to re-read. Weigh
// entries by their source size instead. Serialized HTTP responses have a
// separate process-wide budget; full fork/export reads can reparse evicted
// entries. This limit applies separately to Codex, Meta and Local, and source
// size remains a proxy, not a measured retained-heap bound. The existing
// eviction policy also retains one oversized entry.
const MAX_PARSED_ROLLOUT_SOURCE_BYTES = sessionCacheByteBudget(process.env.CORTEX_SESSION_PARSED_CACHE_MB, 32);
const MAX_PARSED_ROLLOUTS = 64;

export function codexTurnBrowserConfig(
  access: RunTurnInput['providerBrowserAccess'],
): string[] | undefined {
  return access === 'disabled' ? codexBrowserDisabledConfig() : undefined;
}

// Rollout file+revision pairs already repaired by `abandonTurn`, so a read burst
// on the same stale revision appends one terminal row rather than one per reader.
const abandonedRevisions = new Set<string>();

interface RolloutFileEntry {
  filePath: string;
  stat: fs.Stats;
  sessionId: string;
}

export interface CodexRollout {
  filePath: string;
  sessionId: string;
  slug: string;
  label: string;
  cwd: string | null;
  title: string | null;
  mtime: number;
  messages: ChatMessage[];
  contextUsage: CodexContextUsage | null;
  activeTurn: boolean;
  // Turn ids that opened with `task_started` and never settled. Empty while
  // `activeTurn` is true only for legacy rollouts that predate per-turn ids.
  openTurnIds: string[];
  revision: string;
}

/**
 * Read-only rollout authority for worker-backed transcript pages. It proves the
 * session's own slug from bounded metadata without calling the full reader.
 */
export interface CodexSessionPageSource {
  readonly filePath: string;
  readonly sessionsDir: string;
  /** Root the file must stay below when it is not under `sessionsDir` (an effective history file). */
  readonly readRoot?: string;
  readonly cwd: string | null;
  /** Host-owned bounded title metadata; it is never reconstructed from a page item. */
  readonly title: string | null;
  /** Exact file identity observed while resolving the bounded metadata authority. */
  readonly fileRevision: string;
  readonly mtimeMs: number;
}

/** Persisted worker facts which the host may reconcile into a send-safe lifecycle. */
export interface CodexSessionPageLifecycleInput {
  readonly sessionId: string;
  readonly filePath: string;
  readonly fileRevision: string;
  readonly mtimeMs: number;
  readonly persistedActiveTurn: boolean;
  readonly openTurnIds: readonly string[];
}

export interface CodexSessionPageLifecycle {
  readonly status: 'active' | 'inactive' | 'unavailable';
  readonly persistedActiveTurn: boolean;
  /** The host changed or observed a different source; discard this page and reread. */
  readonly retrySource: boolean;
}

export interface CodexCachedSessionSummary {
  title: string | null;
  cwd: string;
  messageCount: number;
  activeTurn: boolean;
  revision: string;
}

interface CodexContextUsage {
  usedTokens: number;
  limitTokens: number;
}

interface CodexRolloutStore {
  sessionsDir: string;
  contactProvider: EngineKind;
  projectsCache: { at: number; data: Project[] } | null;
  rolloutFilesCache: { at: number; data: RolloutFileEntry[] } | null;
  rolloutFilePaths: Map<string, string>;
  /** Every rollout file by history id (thread id, or segment id for a segment), from the last walk. */
  historyFilePaths: Map<string, string>;
  /** Each thread's live file (its newest segment, else its rollout), from the last walk. */
  threadHeads: Map<string, string>;
  /** Cortex-owned directory for effective histories of segmented threads. */
  effectiveHistoryDir: string;
  parsedRollouts: Map<string, { fileRevision: string; rollout: CodexRollout; sourceBytes: number }>;
}

function effectiveHistoryDirFor(sessionsDir: string): string {
  const key = createHash('sha256').update(path.resolve(sessionsDir), 'utf8').digest('hex').slice(0, 16);
  return path.join(CORTEX_DATA_DIR, 'codex-effective-history', key);
}

function createRolloutStore(sessionsDir: string, contactProvider: EngineKind, effectiveHistoryDir?: string): CodexRolloutStore {
  return {
    sessionsDir,
    contactProvider,
    projectsCache: null,
    rolloutFilesCache: null,
    rolloutFilePaths: new Map(),
    historyFilePaths: new Map(),
    threadHeads: new Map(),
    effectiveHistoryDir: effectiveHistoryDir || effectiveHistoryDirFor(sessionsDir),
    parsedRollouts: new Map(),
  };
}

const codexStore = createRolloutStore(CODEX_SESSIONS_DIR, 'codex');

export function createCodexRolloutReader(
  sessionsDir: string,
  contactProvider: EngineKind = 'codex',
  options: { effectiveHistoryDir?: string } = {},
) {
  const store = createRolloutStore(sessionsDir, contactProvider, options.effectiveHistoryDir);
  return {
    listProjects: () => listProjects(store),
    readSession: (_slug: string, sessionId: string): Conversation => {
      const rollout = findRollout(sessionId, store);
      if (!rollout) throw Object.assign(new Error('Not found'), { status: 404 });
      return {
        title: codexSessionTitle(rollout, store),
        messages: rollout.messages,
        activeTurn: rolloutHasFreshActiveTurn(rollout, store.contactProvider),
        revision: rollout.revision,
      };
    },
    findRollout: (sessionId: string) => findRollout(sessionId, store),
    getContextStatus: (_slug: string, sessionId: string): ContextStatus | null => {
      return contextStatusForSession(sessionId, store);
    },
    getProjectDirectory: (slug: string) => projectDirectoryForSlug(slug, store),
    getSessionDirectory: (slug: string, sessionId: string) => sessionDirectoryForSession(slug, sessionId, store),
    getSessionPageSource: (slug: string, sessionId: string) => sessionPageSourceForSession(slug, sessionId, store),
    reconcilePageLifecycle: (input: CodexSessionPageLifecycleInput) => reconcilePageLifecycle(input, store),
    getCachedSessionSummary: (slug: string, sessionId: string) => cachedSessionSummaryForSession(slug, sessionId, store),
    invalidate: () => invalidateCodexSessionCaches(store),
    getSessionFilePath: (_slug: string, sessionId: string): string | null => findRolloutFile(sessionId, store),
    getSessionExportFilePath: (_slug: string, sessionId: string): string | null => sessionExportFile(sessionId, store),
    getSessionArtifactPaths: (_slug: string, sessionId: string): string[] => sessionArtifactFiles(sessionId, store),
    deleteSession: (_slug: string, sessionId: string): void => deleteRollout(sessionId, store),
  };
}

/**
 * The name to show for a rollout.
 *
 * Codex's own index holds the short name its app-server generated, and that is
 * what its UI shows, so it wins when present. It only exists for sessions a
 * person ran in Codex itself — a headless turn Cortex started has none — so the
 * rollout-derived title remains the fallback for everything else. Both are
 * scoped to this store's own Codex home, which keeps the isolated Meta harness
 * reading its own index rather than the user's.
 */
function codexSessionTitle(
  rollout: CodexRollout,
  store: CodexRolloutStore,
  threadNames = codexThreadNames(path.dirname(store.sessionsDir)),
): string | null {
  return visibleSessionTitle(threadNames.get(rollout.sessionId)) || rollout.title;
}

// A DST change shifts file-name stamps by an hour; stay well clear of that.
const DESCENDANT_START_SLACK_MS = 3 * 60 * 60_000;

function deleteRollout(sessionId: string, store: CodexRolloutStore): void {
  const files = walkRolloutFiles(store.sessionsDir);
  const rootId = sessionId.toLowerCase();
  const stamped = files.map((file) => ({ file, identity: rolloutFileIdentity(file), startMs: rolloutFileStartMs(file) }));
  // A child agent cannot start before the session that spawned it, so rollouts
  // older than this session are never its descendants. Skipping them matters:
  // each compressed archive costs two synchronous `zstd` runs, and a large
  // history (thousands of archives, header cache capped at 512) froze the whole
  // server for tens of seconds on every delete, including Council cleanup.
  const rootStarts = stamped
    .filter((record) => record.identity?.threadId === rootId && record.startMs !== null)
    .map((record) => record.startMs as number);
  const earliestDescendant = rootStarts.length ? Math.min(...rootStarts) - DESCENDANT_START_SLACK_MS : null;
  const records = stamped.map(({ file, identity, startMs }) => ({
    file,
    identity,
    subagent: earliestDescendant === null || startMs === null || startMs >= earliestDescendant
      ? codexSubagentSessionInfoFromRolloutFile(file)
      : null,
  }));
  const deletedThreadIds = new Set([sessionId.toLowerCase()]);
  // Child agents can spawn their own children. Close the exact parent chain
  // transitively without treating ordinary user forks as descendants.
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const record of records) {
      const childId = record.identity?.threadId;
      const parentId = record.subagent?.parentThreadId?.toLowerCase();
      if (childId && parentId && deletedThreadIds.has(parentId) && !deletedThreadIds.has(childId)) {
        deletedThreadIds.add(childId);
        expanded = true;
      }
    }
  }
  const threadFiles = records.filter((record) => record.identity && deletedThreadIds.has(record.identity.threadId));
  if (threadFiles.length) {
    // A reverted thread is its rollout plus every history segment named for
    // it; subagent rollouts are owned by the root session and leave with it.
    for (const { file } of threadFiles) {
      fs.unlinkSync(file);
      store.parsedRollouts.delete(file);
    }
    for (const threadId of deletedThreadIds) {
      forgetMaterializedRolloutHistory(effectiveHistoryPath(threadId, store));
    }
  }
  invalidateCodexSessionCaches(store);
}

export const codexEngine: Engine = {
  kind: 'codex',
  listProjects: () => listProjects(codexStore),
  getProjectDirectory: (slug: string) => projectDirectoryForSlug(slug, codexStore),
  readSession(_slug: string, sessionId: string): Conversation {
    const rollout = findRollout(sessionId, codexStore);
    if (!rollout) throw Object.assign(new Error('Not found'), { status: 404 });
    return {
      title: codexSessionTitle(rollout, codexStore),
      messages: rollout.messages,
      activeTurn: rolloutHasFreshActiveTurn(rollout, 'codex'),
      revision: rollout.revision,
    };
  },
  runTurn(input: RunTurnInput): Promise<RunTurnResult> {
    return runCodexTurn(input);
  },
  async compactContext(input: CompactContextInput) {
    const rollout = findRollout(input.sessionId, codexStore);
    if (!rollout) throw Object.assign(new Error('Codex session not found.'), { status: 404 });
    // A ChatGPT Web session must compact through the same GPT x Codex route as its turns.
    const sessionModel = [...rollout.messages].reverse().find((message) => message.model)?.model;
    const chatGptWebRoute = isChatGptWebModel(sessionModel)
      ? await prepareChatGptWebRoute({ model: sessionModel, signal: input.signal })
      : null;
    return runAppServerCompaction({
      binPath: findCodexBin(),
      cwd: rollout.cwd || os.homedir(),
      sessionId: input.sessionId,
      signal: input.signal,
      ...(chatGptWebRoute ? { model: sessionModel, extraConfig: chatGptWebRoute.extraConfig } : {}),
    });
  },
  getContextStatus({ sessionId }: { slug: string; sessionId: string }): ContextStatus | null {
    return contextStatusForSession(sessionId, codexStore);
  },
  getGoal(sessionId: string): Promise<EngineGoal | null> {
    return runCodexGoalOperation({ kind: 'get', threadId: sessionId });
  },
  setGoal(sessionId: string, objective: string, status: EngineGoalStatus = 'active'): Promise<EngineGoal> {
    return runCodexGoalOperation({ kind: 'set', threadId: sessionId, objective, status }).then((goal) => {
      if (!goal) throw Object.assign(new Error('Codex did not return a goal after setting it'), { status: 502 });
      return goal;
    });
  },
  updateGoalStatus(sessionId: string, status: EngineGoalStatus): Promise<EngineGoal | null> {
    return runCodexGoalOperation({ kind: 'status', threadId: sessionId, status });
  },
  async clearGoal(sessionId: string): Promise<void> {
    await runCodexGoalOperation({ kind: 'clear', threadId: sessionId });
  },
  getSessionFilePath(_slug: string, sessionId: string): string | null {
    return findRolloutFile(sessionId, codexStore);
  },
  getSessionExportFilePath(_slug: string, sessionId: string): string | null {
    return sessionExportFile(sessionId, codexStore);
  },
  getSessionArtifactPaths(_slug: string, sessionId: string): string[] {
    return sessionArtifactFiles(sessionId, codexStore);
  },
  async assertSessionLockable(_slug: string, sessionId: string): Promise<void> {
    if (await daemonOwnsCodexThread(sessionId)) throw Object.assign(new Error('Close this thread in Codex Remote Control before locking it.'), { status: 409, code: 'chat_lock_external_writer' });
  },
  deleteSession(_slug: string, sessionId: string): void {
    deleteRollout(sessionId, codexStore);
  },
};

export function codexSessionDirectory(slug: string, sessionId: string): string | null {
  return sessionDirectoryForSession(slug, sessionId, codexStore);
}

export function codexSessionPageSource(slug: string, sessionId: string): CodexSessionPageSource | null {
  return sessionPageSourceForSession(slug, sessionId, codexStore);
}

/** The thread's head rollout file, only when the session belongs to `slug`. */
export function codexSessionRolloutFile(slug: string, sessionId: string): string | null {
  const filePath = findRolloutFile(sessionId, codexStore);
  return filePath && codexSessionSlugFromRolloutFile(filePath) === slug ? filePath : null;
}

export function codexSessionPageLifecycle(input: CodexSessionPageLifecycleInput): CodexSessionPageLifecycle {
  return reconcilePageLifecycle(input, codexStore);
}

export function codexCachedSessionSummary(slug: string, sessionId: string): CodexCachedSessionSummary | null {
  return cachedSessionSummaryForSession(slug, sessionId, codexStore);
}

/** Canonical rollout ownership check for route parameters; `readSession` itself
 * accepts a slug only for the common Engine interface and therefore ignores it. */
export function codexSessionSlug(sessionId: string): string | null {
  return findRollout(sessionId, codexStore)?.slug || null;
}

function sessionSlugMatchesCatalogIdentity(
  slug: string,
  sessionId: string,
  rolloutSlug: string,
  store: CodexRolloutStore,
): boolean {
  if (rolloutSlug === slug) return true;
  const captured = readCortexSessionMetadata({ provider: store.contactProvider, sessionId });
  const capturedSlug = captured?.cwd ? codexProjectForCwd(captured.cwd).slug : null;
  const indexedCwd = codexThreadMetadata(path.dirname(store.sessionsDir)).get(sessionId)?.cwd;
  const indexedSlug = indexedCwd ? codexProjectForCwd(indexedCwd).slug : null;
  return (captured?.slug === slug && capturedSlug === slug) || indexedSlug === slug;
}

/** Canonical rollout or validated immutable catalog identity for route guards. */
export function codexSessionMatchesSlug(slug: string, sessionId: string): boolean {
  const rollout = findRollout(sessionId, codexStore);
  return !!rollout && sessionSlugMatchesCatalogIdentity(slug, sessionId, rollout.slug, codexStore);
}

function runCodexGoalOperation(operation: Parameters<typeof runAppServerGoalOperation>[0]['operation']) {
  return runAppServerGoalOperation({
    binPath: findCodexBin(),
    cwd: goalOperationCwd(operation.threadId, codexStore),
    operation,
  });
}

// The app-server addresses goals by thread id; cwd is only its working
// directory. Opening a session queries the goal, so reuse a resident parse or
// read the rollout header instead of normalizing a whole transcript, which
// blocked the server for hundreds of milliseconds on large sessions.
function goalOperationCwd(sessionId: string, store: CodexRolloutStore): string {
  const cached = findCachedRollout(sessionId, store);
  if (cached) return cached.cwd || os.homedir();
  const filePath = findRolloutFile(sessionId, store);
  if (!filePath) return os.homedir();
  if (filePath.endsWith('.zst')) return findRollout(sessionId, store)?.cwd || os.homedir();
  try {
    return parseRolloutMetadata(filePath, fs.statSync(filePath))?.cwd || os.homedir();
  } catch {
    return os.homedir();
  }
}

export async function renameCodexSession(slug: string, sessionId: string, name: string): Promise<void> {
  const rollout = findRollout(sessionId, codexStore);
  if (!rollout || rollout.slug !== slug) throw Object.assign(new Error('Codex session not found.'), { status: 404 });
  await runAppServerThreadNameOperation({
    binPath: findCodexBin(),
    cwd: rollout.cwd || os.homedir(),
    threadId: sessionId,
    name,
  });
  // Codex has been seen to log the rename but leave `threads.name` blank.
  fillBlankCodexThreadName(path.dirname(codexStore.sessionsDir), sessionId, name);
  invalidateCodexThreadNames();
  invalidateCodexSessionCaches(codexStore);
}

/** Add a conversation held elsewhere (Jarvis Live) to a Codex thread, without running a turn. */
export async function appendCodexThreadMessages(
  sessionId: string,
  note: string,
  messages: readonly { role: 'user' | 'assistant'; text: string }[],
): Promise<void> {
  const rollout = findRollout(sessionId, codexStore);
  if (!rollout) throw Object.assign(new Error('Codex session not found.'), { status: 404 });
  if (rolloutHasFreshActiveTurn(rollout, 'codex')) throw Object.assign(new Error('The chat is still working.'), { status: 409 });
  const message = (role: string, text: string) => ({
    type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }],
  });
  try {
    await runAppServerThreadInject({
      binPath: findCodexBin(),
      cwd: rollout.cwd || os.homedir(),
      threadId: sessionId,
      // A developer message is not shown in the chat; it tells the model where the rest came from.
      items: [message('developer', note), ...messages.map((item) => message(item.role, item.text))],
    });
  } finally {
    invalidateCodexSessionCaches(codexStore);
  }
}

/** Revert a Codex thread before the turn `selectTurn` picks (see runAppServerThreadRevert). */
export async function revertCodexThread(
  sessionId: string,
  selectTurn: (turns: readonly AppServerThreadTurn[]) => string,
): Promise<void> {
  const rollout = findRollout(sessionId, codexStore);
  if (!rollout) throw Object.assign(new Error('Codex session not found.'), { status: 404 });
  try {
    await runAppServerThreadRevert({
      binPath: findCodexBin(),
      cwd: rollout.cwd || os.homedir(),
      threadId: sessionId,
      selectTurn,
    });
  } finally {
    invalidateCodexSessionCaches(codexStore);
  }
}

function listProjects(store: CodexRolloutStore): Project[] {
  if (store.projectsCache && Date.now() - store.projectsCache.at < CODEX_PROJECT_LIST_CACHE_MS) {
    return store.projectsCache.data;
  }

  const rollouts = listRollouts(store);
  const contactNames = loadCodexContactNames(store.contactProvider);
  const threadNames = codexThreadNames(path.dirname(store.sessionsDir));
  const groups = new Map<string, Project & { sessions: ProjectSession[] }>();

  for (const r of rollouts) {
    // Hide throwaway evaluator rollouts even when an older dev/packaged state
    // root created them; `.goal-eval` is reserved for Cortex internals.
    if (r.cwd && isGoalEvalDir(r.cwd)) continue;
    const contactName = contactNames.get(r.sessionId);
    const existing = groups.get(r.slug) || { slug: r.slug, label: r.label, sessions: [] };
    existing.sessions.push({
      sessionId: r.sessionId,
      title: codexSessionTitle(r, store, threadNames) || r.sessionId.slice(0, 8) + '...',
      mtime: r.mtime,
      ...(contactName ? { contactName } : {}),
    });
    groups.set(r.slug, existing);
  }

  const projects = Array.from(groups.values())
    .map((p) => ({ ...p, sessions: p.sessions.sort((a, b) => b.mtime - a.mtime) }))
    .sort((a, b) => b.sessions[0].mtime - a.sessions[0].mtime);
  store.projectsCache = { at: Date.now(), data: projects };
  return projects;
}

function projectDirectoryForSlug(slug: string, store: CodexRolloutStore): string | null {
  const directories = new Set(
    listRollouts(store)
      .filter((rollout) => rollout.slug === slug && rollout.cwd && path.isAbsolute(rollout.cwd))
      .map((rollout) => path.resolve(rollout.cwd!)),
  );
  return directories.size === 1 ? [...directories][0] : null;
}

function sessionDirectoryForSession(
  slug: string,
  sessionId: string,
  store: CodexRolloutStore,
): string | null {
  const rollout = findRollout(sessionId, store);
  if (!rollout || rollout.slug !== slug || !rollout.cwd || !path.isAbsolute(rollout.cwd)) return null;
  return path.resolve(rollout.cwd);
}

function sessionPageSourceForSession(
  slug: string,
  sessionId: string,
  store: CodexRolloutStore,
): CodexSessionPageSource | null {
  const headPath = findRolloutFile(sessionId, store);
  if (!headPath) return null;
  const filePath = effectiveRolloutSource(headPath, store);
  // The worker may read only below its root; an effective file lives in Cortex state.
  const readRoot = filePath === headPath ? {} : { readRoot: store.effectiveHistoryDir };
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return null;
  }
  // Compressed archives are verified asynchronously by the page worker. The
  // route validates its parsed session/cwd before publishing a page.
  if (filePath.endsWith('.zst')) {
    return {
      filePath,
      sessionsDir: store.sessionsDir,
      cwd: null,
      title: null,
      fileRevision: rolloutRevision(stat),
      mtimeMs: stat.mtimeMs,
    };
  }
  try {
    const rollout = parseRolloutMetadata(filePath, stat);
    if (!rollout || rollout.sessionId !== sessionId) return null;
    // The catalog deliberately keeps the immutable create/resume directory.
    // Older provider-owned index metadata is the same catalog fallback. A
    // long-lived or reverted thread can later run from another cwd; accept
    // either validated catalog identity while retaining the parsed cwd for Send.
    if (!sessionSlugMatchesCatalogIdentity(slug, sessionId, rollout.slug, store)) return null;
    const title = pageSourceTitle(filePath, stat, rollout, store);
    return {
      filePath,
      sessionsDir: store.sessionsDir,
      ...readRoot,
      cwd: rollout.cwd,
      title: title && Buffer.byteLength(title, 'utf8') <= 512 ? title : null,
      fileRevision: rollout.revision,
      mtimeMs: rollout.mtime,
    };
  } catch {
    return null;
  }
}

/**
 * The parser's metadata title is intentionally not reused for pages: it can
 * already be truncated before a host policy removes hidden Cortex context.
 * A title index name is provider-owned display metadata; otherwise scan only
 * the existing bounded header and run the same host policy before truncating.
 */
function pageSourceTitle(
  filePath: string,
  stat: fs.Stats,
  rollout: CodexRollout,
  store: CodexRolloutStore,
): string | null {
  const indexed = visibleSessionTitle(codexThreadNames(path.dirname(store.sessionsDir)).get(rollout.sessionId));
  if (indexed && Buffer.byteLength(indexed, 'utf8') <= 512) return indexed;
  for (const line of rolloutHeadLines(filePath, stat)) {
    if (!line.trim()) continue;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const message = messageFromEvent(entry);
    if (message?.role !== 'user' || !message.text) continue;
    const visible = materializeCodexTitleText(message.text);
    return visible ? codexTitleFromUserText(visible, 60) : null;
  }
  return null;
}

function cachedSessionSummaryForSession(
  slug: string,
  sessionId: string,
  store: CodexRolloutStore,
): CodexCachedSessionSummary | null {
  const rollout = findCachedRollout(sessionId, store);
  if (!rollout || rollout.slug !== slug || !rollout.cwd || !path.isAbsolute(rollout.cwd)) return null;
  const codexHome = path.dirname(store.sessionsDir);
  const threadNames = codexThreadNames(codexHome);
  // A failed index read can retain last-good names for display, but it cannot
  // prove a conditional representation unchanged.
  if (!codexThreadNamesVerified(codexHome)) return null;
  const activeTurn = rollout.activeTurn
    ? rolloutHasFreshActiveTurn(rollout, store.contactProvider)
    : false;
  // An active record that was just repaired needs a fresh parse so the route
  // sees its new revision instead of returning a stale conditional response.
  if (rollout.activeTurn && !activeTurn) return null;
  return {
    title: codexSessionTitle(rollout, store, threadNames),
    cwd: path.resolve(rollout.cwd),
    messageCount: rollout.messages.length,
    activeTurn,
    revision: rollout.revision,
  };
}

function loadCodexContactNames(provider: EngineKind): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const raw = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    for (const entry of Object.values(raw)) {
      if (entry && typeof entry === 'object' && 'sessionId' in entry) {
        const value = entry as { sessionId?: string; name?: string; provider?: string };
        if (value.provider === provider && value.sessionId && value.name) {
          map.set(value.sessionId, value.name);
        }
      }
    }
  } catch {
    // sessions.json missing or malformed
  }
  return map;
}

function findRollout(sessionId: string, store: CodexRolloutStore = codexStore): CodexRollout | null {
  const filePath = findRolloutFile(sessionId, store);
  return filePath ? parseRollout(filePath, store) : null;
}

function findCachedRollout(sessionId: string, store: CodexRolloutStore): CodexRollout | null {
  const filePath = findRolloutFile(sessionId, store);
  if (!filePath) return null;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(effectiveRolloutSource(filePath, store));
  } catch {
    store.parsedRollouts.delete(filePath);
    return null;
  }
  const cached = store.parsedRollouts.get(filePath);
  if (!cached || cached.fileRevision !== rolloutCacheRevision(stat)) return null;
  store.parsedRollouts.delete(filePath);
  store.parsedRollouts.set(filePath, cached);
  return cached.rollout;
}

function listRollouts(store: CodexRolloutStore): CodexRollout[] {
  return listRolloutFiles(store)
    .filter((entry) => codexSubagentSessionInfoFromRolloutFile(entry.filePath) === null)
    .map((entry) => withChainRootTitle(parseRolloutMetadata(entry.filePath, entry.stat), store))
    .filter((r): r is CodexRollout => r !== null)
    .sort((a, b) => b.mtime - a.mtime);
}

/** A segment opens after the revert point; the thread's title is its root's first prompt. */
function withChainRootTitle(rollout: CodexRollout | null, store: CodexRolloutStore): CodexRollout | null {
  if (!rollout || !rolloutHasHistoryBase(rollout.filePath)) return rollout;
  const chain = resolveRolloutHistoryChain(rollout.filePath, (historyId) => locateHistoryFile(historyId, store));
  const root = chain.ok ? chain.links[0] : null;
  if (!root || root.filePath.endsWith('.zst')) return rollout;
  const title = parseRolloutMetadata(root.filePath, root.stat)?.title;
  return title ? { ...rollout, title } : rollout;
}

function listRolloutFiles(store: CodexRolloutStore): RolloutFileEntry[] {
  if (rolloutListingFresh(store)) return store.rolloutFilesCache!.data;
  if (!fs.existsSync(store.sessionsDir)) return [];

  const files = walkRolloutFiles(store.sessionsDir);
  store.historyFilePaths = new Map();
  for (const filePath of files) {
    const identity = rolloutFileIdentity(filePath);
    if (identity) store.historyFilePaths.set(identity.historyId, filePath);
  }
  store.threadHeads = rolloutThreadHeads(files);
  const data = [...store.threadHeads].map(([sessionId, filePath]) => {
    try {
      return { filePath, stat: fs.statSync(filePath), sessionId };
    } catch {
      return null;
    }
  })
    .filter((entry): entry is RolloutFileEntry => !!entry)
    .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs)
    .slice(0, MAX_CODEX_ROLLOUTS);

  for (const entry of data) store.rolloutFilePaths.set(entry.sessionId, entry.filePath);
  store.rolloutFilesCache = { at: Date.now(), data };
  return data;
}

function rolloutListingFresh(store: CodexRolloutStore): boolean {
  return !!store.rolloutFilesCache && Date.now() - store.rolloutFilesCache.at < CODEX_PROJECT_LIST_CACHE_MS;
}

/** One live file per thread: segments are listed as their thread, never as rows. */
function rolloutThreadHeads(files: readonly string[]): Map<string, string> {
  const heads = new Map<string, string>();
  for (const filePath of files) {
    const identity = rolloutFileIdentity(filePath);
    if (!identity) continue;
    const current = heads.get(identity.threadId);
    if (!current || supersedesRolloutHead(identity, rolloutFileIdentity(current)!)) heads.set(identity.threadId, filePath);
  }
  return heads;
}

function findRolloutFile(sessionId: string, store: CodexRolloutStore, cachedOnly = false): string | null {
  const known = store.rolloutFilePaths.get(sessionId);
  // A revert writes a new head file, so a remembered path is trusted only
  // while the listing that would reveal a newer head is still fresh.
  if (known && (rolloutListingFresh(store) || cachedOnly)) {
    if (fs.existsSync(known)) return known;
    store.rolloutFilePaths.delete(sessionId);
    store.parsedRollouts.delete(known);
  }
  listRolloutFiles(store);
  const listed = store.threadHeads.get(sessionId);
  if (listed && fs.existsSync(listed)) {
    store.rolloutFilePaths.set(sessionId, listed);
    return listed;
  }
  if (cachedOnly) return null;
  if (!fs.existsSync(store.sessionsDir)) return null;
  const found = rolloutThreadHeads(walkRolloutFiles(store.sessionsDir)).get(sessionId) || null;
  if (found) store.rolloutFilePaths.set(sessionId, found);
  return found;
}

function locateHistoryFile(historyId: string, store: CodexRolloutStore): string | null {
  const known = store.historyFilePaths.get(historyId);
  if (known && fs.existsSync(known)) return known;
  const found = walkRolloutFiles(store.sessionsDir).find((file) => rolloutFileIdentity(file)?.historyId === historyId) || null;
  if (found) store.historyFilePaths.set(historyId, found);
  return found;
}

function effectiveHistoryPath(sessionId: string, store: CodexRolloutStore): string {
  return path.join(store.effectiveHistoryDir, `rollout-effective-${path.basename(sessionId)}.jsonl`);
}

const reportedChainFailures = new Set<string>();

/**
 * The single JSONL file holding a thread's history: the head itself, or for a
 * history segment the Cortex-owned effective file materialized from its chain.
 * An unresolvable chain degrades to the head's own records and is logged.
 */
function effectiveRolloutSource(headPath: string, store: CodexRolloutStore): string {
  if (!rolloutHasHistoryBase(headPath)) return headPath;
  const identity = rolloutFileIdentity(headPath)!;
  const chain = resolveRolloutHistoryChain(headPath, (historyId) => locateHistoryFile(historyId, store));
  const result = chain.ok ? materializeRolloutHistory(chain, effectiveHistoryPath(identity.threadId, store)) : chain;
  if (result.ok) return effectiveHistoryPath(identity.threadId, store);
  const key = `${headPath}\0${result.reason}`;
  if (!reportedChainFailures.has(key)) {
    reportedChainFailures.add(key);
    console.warn('[codex] history segment chain unresolved; showing the segment alone', {
      provider: store.contactProvider,
      threadId: identity.threadId,
      segmentId: identity.segmentId,
      reason: result.reason,
    });
  }
  return headPath;
}

/** A reverted thread's head holds only its newest segment; export the whole history. */
function sessionExportFile(sessionId: string, store: CodexRolloutStore): string | null {
  const headPath = findRolloutFile(sessionId, store);
  return headPath ? effectiveRolloutSource(headPath, store) : null;
}

function sessionArtifactFiles(sessionId: string, store: CodexRolloutStore): string[] {
  const headPath = findRolloutFile(sessionId, store);
  if (!headPath) return [];
  const files = new Set<string>([headPath]);
  if (rolloutHasHistoryBase(headPath)) {
    const chain = resolveRolloutHistoryChain(headPath, (historyId) => locateHistoryFile(historyId, store));
    if (chain.ok) for (const link of chain.links) files.add(link.filePath);
  }
  const effective = effectiveHistoryPath(sessionId, store);
  if (fs.existsSync(effective)) files.add(effective);
  return [...files];
}

/** The thread head behind a page source that points at its effective file. */
function effectiveHistoryHead(filePath: string, sessionId: string, store: CodexRolloutStore): string | null {
  try {
    if (path.dirname(fs.realpathSync(filePath)) !== fs.realpathSync(store.effectiveHistoryDir)) return null;
  } catch {
    return null;
  }
  if (path.basename(filePath) !== path.basename(effectiveHistoryPath(sessionId, store))) return null;
  return findRolloutFile(sessionId, store);
}

export interface CodexSubagentSessionInfo {
  parentThreadId: string | null;
  agentPath: string | null;
}

interface CodexRolloutHeaderFacts {
  revision: string;
  slug: string | null;
  subagent: CodexSubagentSessionInfo | null;
  originator: string | null;
}

interface CodexRolloutHeaderFactsCache {
  entries: Map<string, CodexRolloutHeaderFacts>;
}

// Next can emit this module into multiple route bundles. Share small metadata
// facts across those copies and development reloads without retaining rollout
// text or parsed transcript rows.
const codexHeaderShared = globalThis as typeof globalThis & {
  __cortexCodexRolloutHeaderFacts?: CodexRolloutHeaderFactsCache;
};
const codexHeaderFactsCache = (codexHeaderShared.__cortexCodexRolloutHeaderFacts ??= { entries: new Map() });

export function clearCodexRolloutHeaderFacts(): void {
  codexHeaderFactsCache.entries.clear();
}

function compressedRolloutHeadLines(filePath: string, stat: fs.Stats): string[] | null {
  if (stat.size > ROLLOUT_METADATA_ZSTD_MAX_SOURCE_BYTES) return null;
  // Prefix bytes alone cannot prove archive integrity: a valid first frame may
  // be followed by a truncated/corrupt tail. Validate the complete archive with
  // no decoded output before using any prefix as parent/slug authority.
  const validation = spawnSync('zstd', ['-t', '--', filePath], {
    timeout: ROLLOUT_METADATA_ZSTD_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    stdio: 'ignore',
  });
  if (validation.error || validation.status !== 0) return null;
  try { globalThis.__cortexCodexHeaderValidatedProbe?.(filePath); } catch { return null; }
  const result = spawnSync('zstd', ['-dc', '--', filePath], {
    encoding: null,
    maxBuffer: ROLLOUT_METADATA_ZSTD_MAX_DECODED_BYTES,
    timeout: ROLLOUT_METADATA_ZSTD_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  // ENOBUFS is expected once the bounded decoded prefix is full. Other decoder
  // failures, timeouts and malformed/truncated archives fail authorization
  // closed even if they emitted a plausible prefix.
  if (result.error && (result.error as NodeJS.ErrnoException).code !== 'ENOBUFS') return null;
  if (!result.error && result.status !== 0) return null;
  const output = Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout || '');
  const stdout = output.subarray(0, ROLLOUT_METADATA_ZSTD_MAX_DECODED_BYTES);
  if (!stdout.length) return [];
  const decoder = new StringDecoder('utf8');
  const decoded = decoder.write(stdout);
  const lines = decoded.split('\n');
  // A killed decoder or full prefix can end inside a UTF-8 sequence/JSON row.
  // Only complete newline-terminated records are eligible metadata.
  if (result.error || !decoded.endsWith('\n')) lines.pop();
  return lines.slice(0, ROLLOUT_METADATA_MAX_LINES);
}

function rolloutHeaderFacts(filePath: string): CodexRolloutHeaderFacts | null {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    codexHeaderFactsCache.entries.delete(filePath);
    return null;
  }
  if (stat.size <= 0) return null;
  const revision = rolloutCacheRevision(stat);
  const cached = codexHeaderFactsCache.entries.get(filePath);
  if (cached?.revision === revision) {
    codexHeaderFactsCache.entries.delete(filePath);
    codexHeaderFactsCache.entries.set(filePath, cached);
    return cached;
  }

  let lines: Iterable<string>;
  if (filePath.endsWith('.zst')) {
    try { globalThis.__cortexCodexHeaderReadProbe?.(filePath); } catch { /* Test observation must not change reads. */ }
    const compressedLines = compressedRolloutHeadLines(filePath, stat);
    // Decoder absence, timeout, failed integrity validation, or bounded-prefix
    // failure is transient/untrusted. Never cache it as an authoritative 404.
    if (compressedLines === null) return null;
    lines = compressedLines;
  } else {
    try { globalThis.__cortexCodexHeaderReadProbe?.(filePath); } catch { /* Test observation must not change reads. */ }
    lines = rolloutHeadLines(filePath, stat);
  }

  const facts = buildHeaderFacts(filePath, lines, revision);
  return facts;
}

/**
 * Pure header-fact computation shared by the sync reader and the async
 * prefetch: parse head lines, re-check the file revision (TOCTOU guard),
 * then publish revision-keyed facts to the shared cache. Transient failures
 * return null without caching, so the next reader retries.
 */
function buildHeaderFacts(
  filePath: string,
  lines: Iterable<string>,
  revision: string,
): CodexRolloutHeaderFacts | null {
  let cwd: string | null = null;
  let subagent: CodexSubagentSessionInfo | null = null;
  let originator: string | null = null;
  let classified = false;
  for (const line of lines) {
    if (!line.trim()) continue;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const payload = entry?.payload && typeof entry.payload === 'object' ? entry.payload : entry;
    cwd = cwd || stringValue(payload?.cwd) || stringValue(entry?.cwd);
    if (entry?.type !== 'session_meta' || classified) continue;
    classified = true;
    originator = stringValue(payload.originator);
    if (payload.thread_source === 'subagent' && payload.source?.subagent) {
      const threadSpawn = payload.source.subagent.thread_spawn;
      subagent = {
        parentThreadId: stringValue(payload.parent_thread_id)
          || stringValue(threadSpawn?.parent_thread_id),
        agentPath: stringValue(payload.agent_path) || stringValue(threadSpawn?.agent_path),
      };
    }
  }
  try {
    if (rolloutCacheRevision(fs.statSync(filePath)) !== revision) return null;
  } catch {
    return null;
  }
  const facts: CodexRolloutHeaderFacts = {
    revision,
    slug: cwd ? codexProjectForCwd(cwd).slug : filePath.endsWith('.zst') ? null : codexProjectForCwd(os.homedir()).slug,
    subagent,
    originator,
  };
  codexHeaderFactsCache.entries.delete(filePath);
  codexHeaderFactsCache.entries.set(filePath, facts);
  // The working set is every live rollout (hundreds of files); the cap only
  // needs to exceed it so warm listings never re-fork for evicted entries.
  while (codexHeaderFactsCache.entries.size > MAX_CODEX_HEADER_FACTS) {
    codexHeaderFactsCache.entries.delete(codexHeaderFactsCache.entries.keys().next().value!);
  }
  return facts;
}

/** Slug of a Codex session with a non-empty rollout on disk, otherwise null. */
export function codexSessionSlugFromRolloutFile(filePath: string): string | null {
  return rolloutHeaderFacts(filePath)?.slug || null;
}

export function codexSessionOriginatorFromRolloutFile(filePath: string): string | null {
  return rolloutHeaderFacts(filePath)?.originator || null;
}

/** External `codex exec` threads must yield their writer after a Cortex turn so
 * the owning CLI or standalone Mini App can resume them again. */
export function codexSessionUsesExternalExecWriter(sessionId: string): boolean {
  const filePath = findRolloutFile(sessionId, codexStore);
  return !!filePath && codexSessionOriginatorFromRolloutFile(filePath) === 'codex_exec';
}

const HEADER_PROBE_CONCURRENCY = 16;

function execFileStatus(
  file: string,
  args: string[],
  timeoutMs: number,
): Promise<{ status: number | null }> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(file, args, { stdio: ['ignore', 'ignore', 'ignore'] });
    } catch {
      resolve({ status: null });
      return;
    }
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited; the close handler below settles the result.
      }
      resolve({ status: null });
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ status: null });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ status: code });
    });
  });
}

/**
 * Streaming `zstd -dc` with the same bounded-prefix contract as the sync
 * reader: the first ROLLOUT_METADATA_ZSTD_MAX_DECODED_BYTES are kept and the
 * decoder is then destroyed (the sync ENOBUFS path), while a timeout, kill,
 * spawn failure, or nonzero exit fails closed with null.
 */
function decodeZstdPrefixAsync(filePath: string): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn('zstd', ['-dc', '--', filePath], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      resolve(null);
      return;
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    const finish = (out: Buffer | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill('SIGKILL');
      } catch {
        // Already exited; below we only use what was captured.
      }
      resolve(out);
    };
    const timer = setTimeout(() => finish(null), ROLLOUT_METADATA_ZSTD_TIMEOUT_MS);
    if (typeof timer.unref === 'function') timer.unref();
    child.stdout?.on('data', (chunk: Buffer) => {
      if (settled) return;
      const room = ROLLOUT_METADATA_ZSTD_MAX_DECODED_BYTES - bytes;
      if (room <= 0) {
        finish(Buffer.concat(chunks, bytes));
        return;
      }
      const slice = chunk.length > room ? chunk.subarray(0, room) : chunk;
      chunks.push(slice);
      bytes += slice.length;
      if (bytes >= ROLLOUT_METADATA_ZSTD_MAX_DECODED_BYTES) {
        finish(Buffer.concat(chunks, bytes));
      }
    });
    child.on('error', () => finish(null));
    child.on('close', (code) => {
      // A full bounded prefix ends the stream early by design; only an
      // uncapped nonzero exit is a decoder failure.
      if (bytes >= ROLLOUT_METADATA_ZSTD_MAX_DECODED_BYTES || code === 0) {
        finish(Buffer.concat(chunks, bytes));
      } else {
        finish(null);
      }
    });
  });
}

async function compressedRolloutHeadLinesAsync(
  filePath: string,
  stat: fs.Stats,
): Promise<string[] | null> {
  if (stat.size > ROLLOUT_METADATA_ZSTD_MAX_SOURCE_BYTES) return null;
  // Same integrity gate as the sync reader: a valid first frame may be
  // followed by a truncated/corrupt tail, so the complete archive is
  // validated before any prefix is used as parent/slug authority.
  const validation = await execFileStatus('zstd', ['-t', '--', filePath], ROLLOUT_METADATA_ZSTD_TIMEOUT_MS);
  if (validation.status !== 0) return null;
  try {
    globalThis.__cortexCodexHeaderValidatedProbe?.(filePath);
  } catch {
    return null;
  }
  const output = await decodeZstdPrefixAsync(filePath);
  if (output === null) return null;
  if (!output.length) return [];
  const capped = output.length >= ROLLOUT_METADATA_ZSTD_MAX_DECODED_BYTES;
  const decoder = new StringDecoder('utf8');
  const decoded = decoder.write(output);
  const lines = decoded.split('\n');
  // A killed decoder or full prefix can end inside a UTF-8 sequence/JSON row.
  // Only complete newline-terminated records are eligible metadata.
  if (capped || !decoded.endsWith('\n')) lines.pop();
  return lines.slice(0, ROLLOUT_METADATA_MAX_LINES);
}

async function rolloutHeaderFactsAsync(filePath: string): Promise<CodexRolloutHeaderFacts | null> {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    codexHeaderFactsCache.entries.delete(filePath);
    return null;
  }
  if (stat.size <= 0) return null;
  const revision = rolloutCacheRevision(stat);
  const cached = codexHeaderFactsCache.entries.get(filePath);
  if (cached?.revision === revision) {
    codexHeaderFactsCache.entries.delete(filePath);
    codexHeaderFactsCache.entries.set(filePath, cached);
    return cached;
  }

  let lines: Iterable<string>;
  if (filePath.endsWith('.zst')) {
    try {
      globalThis.__cortexCodexHeaderReadProbe?.(filePath);
    } catch {
      /* Test observation must not change reads. */
    }
    const compressedLines = await compressedRolloutHeadLinesAsync(filePath, stat);
    // Decoder absence, timeout, failed integrity validation, or bounded-prefix
    // failure is transient/untrusted. Never cache it as an authoritative 404.
    if (compressedLines === null) return null;
    lines = compressedLines;
  } else {
    try {
      globalThis.__cortexCodexHeaderReadProbe?.(filePath);
    } catch {
      /* Test observation must not change reads. */
    }
    lines = rolloutHeadLines(filePath, stat);
  }

  return buildHeaderFacts(filePath, lines, revision);
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      out[index] = await fn(items[index]);
    }
  });
  await Promise.all(workers);
  return out;
}

const pendingHeaderPrefetches = new Map<string, Promise<CodexRolloutHeaderFacts | null>>();

function rolloutHeaderFactsAsyncDeduped(filePath: string): Promise<CodexRolloutHeaderFacts | null> {
  const pending = pendingHeaderPrefetches.get(filePath);
  if (pending) return pending;
  const job = rolloutHeaderFactsAsync(filePath).finally(() => {
    if (pendingHeaderPrefetches.get(filePath) === job) pendingHeaderPrefetches.delete(filePath);
  });
  pendingHeaderPrefetches.set(filePath, job);
  return job;
}

export interface CodexHeaderPrefetchResult {
  files: number;
  cached: number;
  probed: number;
}

/**
 * Warms the shared revision-gated header-facts cache concurrently so the
 * synchronous listing that follows finds every entry cached. Semantics are
 * identical to the sync reader (same validation, same fail-closed gaps, same
 * probes); only the wait overlaps. Failures are never cached, so the sync
 * path simply retries them on demand.
 */
export async function prefetchCodexHeaderFacts(filePaths?: string[]): Promise<CodexHeaderPrefetchResult> {
  const entries = filePaths ?? listRolloutFiles(codexStore).map((entry) => entry.filePath);
  let cached = 0;
  let probed = 0;
  await mapLimit(entries, HEADER_PROBE_CONCURRENCY, async (filePath) => {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(filePath);
    } catch {
      return;
    }
    if (stat.size <= 0) return;
    const known = codexHeaderFactsCache.entries.get(filePath);
    if (known?.revision === rolloutCacheRevision(stat)) {
      cached += 1;
      return;
    }
    probed += 1;
    await rolloutHeaderFactsAsyncDeduped(filePath);
  });
  return { files: entries.length, cached, probed };
}

export function persistedCodexSessionSlug(
  sessionId: string,
  options: { cachedOnly?: boolean } = {},
): string | null {
  const filePath = options.cachedOnly === true
    ? codexStore.rolloutFilesCache?.data.find((entry) => entry.sessionId === sessionId)?.filePath || null
    : findRolloutFile(sessionId, codexStore);
  return filePath ? codexSessionSlugFromRolloutFile(filePath) : null;
}

/**
 * Return metadata only when Codex itself marks a rollout as a multi-agent
 * sub-agent. `forked_from_id` is deliberately insufficient: ordinary user
 * forks remain directly resumable and must keep their existing voice path.
 */
export function codexSubagentSessionInfoFromRolloutFile(filePath: string): CodexSubagentSessionInfo | null {
  const info = rolloutHeaderFacts(filePath)?.subagent;
  return info ? { ...info } : null;
}

export function codexSubagentSessionInfo(sessionId: string): CodexSubagentSessionInfo | null {
  const filePath = findRolloutFile(sessionId, codexStore);
  return filePath ? codexSubagentSessionInfoFromRolloutFile(filePath) : null;
}

function walkRolloutFiles(dir: string): string[] {
  let out: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out = out.concat(walkRolloutFiles(full));
    else if (entry.isFile() && /^rollout-.*\.jsonl(?:\.zst)?$/.test(entry.name)) out.push(full);
  }
  return out;
}

function parseRolloutMetadata(filePath: string, stat: fs.Stats): CodexRollout | null {
  let cwd: string | null = null;
  let sessionId: string | null = sessionIdFromFilePath(filePath);
  let title: string | null = null;

  for (const line of rolloutHeadLines(filePath, stat)) {
    if (!line.trim()) continue;
    cwd = cwd || decodeJsonStringMatch(line.match(/"cwd":"((?:\\.|[^"\\])*)"/)?.[1]) || null;
    let entry: any;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }

    const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
    cwd = cwd || stringValue(payload.cwd) || stringValue(entry.cwd);
    sessionId =
      sessionId ||
      stringValue(payload.session_id) ||
      stringValue(payload.sessionId) ||
      sessionIdFromEvent(entry) ||
      stringValue(entry.session_id) ||
      stringValue(entry.sessionId);

    const msg = messageFromEvent(entry);
    if (msg?.role === 'user' && !title && msg.text) title = codexTitleFromUserText(msg.text, 60);
    if (cwd && sessionId && title) break;
  }

  if (!sessionId) return null;
  const effectiveCwd = cwd || os.homedir();
  const project = codexProjectForCwd(effectiveCwd);
  return {
    filePath,
    sessionId,
    slug: project.slug,
    label: project.label,
    cwd,
    title,
    mtime: stat.mtimeMs,
    messages: [],
    contextUsage: null,
    activeTurn: false,
    openTurnIds: [],
    revision: rolloutRevision(stat),
  };
}

/**
 * Yield whole JSONL entries from the start of a rollout, stopping as soon as
 * the caller has what it needs.
 *
 * A rollout opens with a session_meta, developer instructions, an injected
 * context message, and a world_state snapshot that together run past 130KB, so
 * the first message a person actually typed starts deep into the file — and
 * when it carries a pasted image it is another ~120KB on its own. Reading a
 * fixed byte window therefore used to cut that one entry in half, and a half
 * entry is not parseable, so the session fell back to showing its id. Lines are
 * assembled across reads instead, and the decoder is stateful so a multi-byte
 * character split across two reads is not corrupted.
 */
function* rolloutHeadLines(filePath: string, stat: fs.Stats): Generator<string> {
  if (filePath.endsWith('.zst')) return;
  let fd: number;
  try {
    fd = fs.openSync(filePath, 'r');
  } catch {
    return;
  }

  try {
    const decoder = new StringDecoder('utf8');
    const chunk = Buffer.alloc(ROLLOUT_METADATA_BYTES);
    const ceiling = Math.min(stat.size, ROLLOUT_METADATA_MAX_BYTES);
    let position = 0;
    let pending = '';
    let emitted = 0;

    while (position < ceiling) {
      let read: number;
      try {
        read = fs.readSync(fd, chunk, 0, Math.min(chunk.length, ceiling - position), position);
      } catch {
        return;
      }
      if (!read) break;
      position += read;

      pending += decoder.write(chunk.subarray(0, read));
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (++emitted > ROLLOUT_METADATA_MAX_LINES) return;
        yield line;
      }
    }

    // A final entry without a trailing newline is whole only if the read
    // reached the end of the file rather than the ceiling.
    pending += decoder.end();
    if (pending && position >= stat.size && emitted < ROLLOUT_METADATA_MAX_LINES) yield pending;
  } finally {
    try { fs.closeSync(fd); } catch { /* ignore */ }
  }
}

/**
 * Derive a session title from a user message.
 *
 * Codex prefixes a message that carries attachments with a block listing them,
 * so the first line is the boilerplate heading rather than anything the person
 * wrote; the request itself follows a "My request" heading. Everything after
 * that heading is the real title.
 */
const CODEX_ATTACHMENT_PREAMBLE = /^#[ \t]*Files mentioned by the user:/;
const CODEX_REQUEST_HEADING = /^##[ \t]*My request(?:[ \t]+for[ \t]+[^\n:]{1,40})?:[ \t]*$/m;

function codexTitleFromUserText(text: string, max: number): string {
  text = replyTitleText(text);
  const trimmed = text.trimStart();
  if (CODEX_ATTACHMENT_PREAMBLE.test(trimmed)) {
    const heading = CODEX_REQUEST_HEADING.exec(trimmed);
    if (heading) return firstLine(trimmed.slice(heading.index + heading[0].length).trim(), max);
  }
  return firstLine(text, max);
}

function sessionIdFromFilePath(filePath: string): string | null {
  return rolloutFileIdentity(filePath)?.threadId || null;
}

function decodeJsonStringMatch(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return null;
  }
}

function legacyNormalizerHooks() {
  return createCodexHostParserPolicy({
    titleResolver: codexTitleFromUserText,
    projectResolver: codexProjectForCwd,
    defaultCwd: () => os.homedir(),
  });
}

/** Decode to an owner-only disposable file so large archives use the same
 * re-iterable parser as plain JSONL, without a 64 MiB stdout buffer ceiling. */
function normalizeCompressedRollout(filePath: string) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-codex-read-'));
  try {
    const decoded = path.join(scratch, 'rollout.jsonl');
    const output = fs.openSync(decoded, 'wx', 0o600);
    let result;
    try {
      result = spawnSync('zstd', ['-dc', '--', filePath], {
        stdio: ['ignore', output, 'ignore'], timeout: 30_000, killSignal: 'SIGKILL',
      });
    } finally { fs.closeSync(output); }
    if (result.error || result.status !== 0) return null;
    const fd = fs.openSync(decoded, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      return normalizeCodexTranscriptSource({ lines: () => iterateJsonlSnapshot(fd, size) }, legacyNormalizerHooks());
    } finally { fs.closeSync(fd); }
  } finally { fs.rmSync(scratch, { recursive: true, force: true }); }
}

function parseRollout(filePath: string, store: CodexRolloutStore): CodexRollout | null {
  // `filePath` is the thread's head; a history segment is read through its
  // effective file. The rollout keeps the head as its identity.
  const sourcePath = effectiveRolloutSource(filePath, store);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(sourcePath);
  } catch {
    store.parsedRollouts.delete(filePath);
    return null;
  }

  let fileRevision = rolloutCacheRevision(stat);
  const cached = store.parsedRollouts.get(filePath);
  if (cached && cached.fileRevision === fileRevision) {
    store.parsedRollouts.delete(filePath);
    store.parsedRollouts.set(filePath, cached);
    return cached.rollout;
  }

  try {
    globalThis.__cortexSessionPerformanceProbe?.('codex_normalize');
  } catch {
    // Observability must never change a provider transcript read.
  }
  // Large plain rollouts otherwise retain a whole UTF-16 file and split-line
  // backing strings across both parser passes. Small/compressed reads keep the
  // existing path; the canonical normalizer and all host hooks are unchanged.
  let normalized = (() => {
    if (sourcePath.endsWith('.zst')) return normalizeCompressedRollout(sourcePath);
    if (stat.size < 1024 * 1024) {
      const text = readRolloutText(sourcePath);
      return text ? normalizeCodexTranscriptLines(text.split('\n'), legacyNormalizerHooks()) : null;
    }
    let fd: number;
    try { fd = fs.openSync(sourcePath, 'r'); } catch { return null; }
    try {
      if (rolloutCacheRevision(fs.fstatSync(fd)) !== fileRevision) return null;
      const parsed = normalizeCodexTranscriptSource({
        lines: () => iterateJsonlSnapshot(fd, stat.size),
      }, legacyNormalizerHooks());
      if (rolloutCacheRevision(fs.fstatSync(fd)) !== fileRevision
        || rolloutCacheRevision(fs.statSync(sourcePath)) !== fileRevision) return null;
      return parsed;
    } catch (error) {
      if (error instanceof Error && error.message === 'Transcript changed during read') return null;
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    } finally { fs.closeSync(fd); }
  })();
  // A growing external transcript must not become a false "Not found". Fall
  // back to the legacy immutable-string snapshot on a descriptor revision race.
  if (!normalized && !sourcePath.endsWith('.zst')) {
    try { stat = fs.statSync(sourcePath); } catch { return null; }
    fileRevision = rolloutCacheRevision(stat);
    const text = readRolloutText(sourcePath);
    normalized = text ? normalizeCodexTranscriptLines(text.split('\n'), legacyNormalizerHooks()) : null;
  }
  if (!normalized) return null;
  if (sourcePath.endsWith('.zst') && rolloutCacheRevision(fs.statSync(sourcePath)) !== fileRevision) return null;
  let sessionId = normalized.sessionId;
  if (!sessionId) {
    const m = path.basename(filePath).match(/rollout-.*-([0-9a-f-]{20,})(?:\.jsonl(?:\.zst)?)?$/i);
    sessionId = m?.[1] || path.basename(filePath).replace(/^rollout-/, '').replace(/\.jsonl(\.zst)?$/, '');
  }
  const effectiveCwd = normalized.cwd || os.homedir();
  const project = normalized.project || codexProjectForCwd(effectiveCwd);
  const rollout = {
    filePath,
    sessionId,
    slug: project.slug,
    label: project.label,
    cwd: normalized.cwd,
    title: normalized.derivedTitle,
    mtime: stat.mtimeMs,
    messages: normalized.messages.map(codexParserMessageToChat),
    contextUsage: normalized.contextUsage,
    activeTurn: normalized.activeTurn,
    openTurnIds: normalized.openTurnIds,
    revision: rolloutRevision(stat),
  };
  store.parsedRollouts.set(filePath, { fileRevision, rollout, sourceBytes: stat.size });
  evictParsedRollouts(store);
  return rollout;
}

/** Evict least-recently-used entries until both the byte and entry caps hold. */
function evictParsedRollouts(store: CodexRolloutStore): void {
  let retained = 0;
  for (const entry of store.parsedRollouts.values()) retained += entry.sourceBytes;
  while (store.parsedRollouts.size > 1
    && (store.parsedRollouts.size > MAX_PARSED_ROLLOUTS || retained > MAX_PARSED_ROLLOUT_SOURCE_BYTES)) {
    const oldest = store.parsedRollouts.keys().next().value;
    if (!oldest) break;
    retained -= store.parsedRollouts.get(oldest)?.sourceBytes || 0;
    store.parsedRollouts.delete(oldest);
  }
}

function rolloutCacheRevision(stat: fs.Stats): string {
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
}

function contextStatusFromRollout(rollout: CodexRollout | null): ContextStatus | null {
  if (!rollout?.contextUsage) return null;
  return {
    usedTokens: rollout.contextUsage.usedTokens,
    limitTokens: rollout.contextUsage.limitTokens,
    source: 'provider',
    canCompact: true,
    automaticCompaction: true,
  };
}

function contextStatusForSession(sessionId: string, store: CodexRolloutStore): ContextStatus | null {
  const cached = contextStatusFromRollout(findCachedRollout(sessionId, store));
  if (cached) return cached;
  const filePath = findRolloutFile(sessionId, store);
  if (!filePath) return null;
  return readCodexContextTail(filePath) ?? contextStatusFromRollout(findRollout(sessionId, store));
}

function codexContextUsage(info: any): CodexContextUsage | null {
  if (!info || typeof info !== 'object') return null;
  const last = info.last_token_usage;
  const usedTokens = safeNumber(last?.total_tokens)
    || safeNumber(last?.input_tokens) + safeNumber(last?.output_tokens);
  const limitTokens = safeNumber(info.model_context_window);
  if (usedTokens <= 0 && limitTokens <= 0) return null;
  return { usedTokens, limitTokens };
}

function rolloutRevision(stat: fs.Stats): string {
  // This revision reaches HTTP ETags as well as the parsed-rollout cache. The
  // old mtime+size form allowed an atomic replacement with preserved mtime and
  // size to hide changed transcript content behind a stale 304.
  return rolloutCacheRevision(stat);
}

/**
 * Whether a rollout's unfinished turn is really still running.
 *
 * A rollout row only settles a turn when Codex writes `task_complete` or
 * `turn_aborted`, so any client that dies mid-turn leaves the session looking
 * active forever. Two signals bound that: a turn Cortex started is dead as soon
 * as the process that started it is gone, and a turn owned by another client is
 * dead once its rollout has been silent well past the time Codex takes between
 * writes. In both cases the rollout is repaired so every reader agrees.
 */
function isCodexHarnessClaimProvider(provider: EngineKind): provider is CodexHarnessClaimProvider {
  return provider === 'codex' || provider === 'meta' || provider === 'local';
}

function rolloutHasFreshActiveTurn(rollout: CodexRollout, provider: EngineKind = 'codex'): boolean {
  if (!rollout.activeTurn) return false;

  const claim = isCodexHarnessClaimProvider(provider)
    ? codexHarnessTurnClaim(provider, rollout.sessionId)
    : null;
  if (claim) {
    if (claim.ownerAlive) return true;
    return !abandonTurn(rollout, 'cortex_owner_exited', provider);
  }

  if (provider === 'meta') {
    const writer = museProjectionWriterAlive(rollout.filePath);
    if (writer !== undefined) return writer || !abandonTurn(rollout, 'muse_writer_exited', provider);
  }
  if (rollout.mtime >= sessionPerformanceNow() - CODEX_ACTIVE_TURN_LEASE_MS) return true;
  return !abandonTurn(rollout, 'rollout_silent', provider);
}

/**
 * Close an unfinished turn by appending the same `turn_aborted` row Codex
 * writes when a turn is interrupted. Returns whether the rollout is now settled:
 * the append changes the file's size and mtime, so the parse cache re-reads it
 * and every consumer (the send guard, the header banner, the context route)
 * stops reporting an active turn.
 */
function abandonTurn(
  rollout: Pick<CodexRollout, 'filePath' | 'sessionId' | 'revision' | 'openTurnIds'>,
  reason: string,
  provider: EngineKind = 'codex',
): boolean {
  // Compressed rollouts are archives; nothing appends to them, and a plain-text
  // append would corrupt the file.
  if (!rollout.filePath.endsWith('.jsonl')) return false;
  const repairKey = `${rollout.filePath}#${rollout.revision}`;
  if (abandonedRevisions.has(repairKey)) return true;

  // An unmatched `task_started` with no turn id predates per-turn ids, and the
  // reader settles the whole rollout on a terminal row without one.
  const turnIds = rollout.openTurnIds.length ? rollout.openTurnIds : [null];
  const rows = turnIds
    .map((turnId) => JSON.stringify({
      timestamp: new Date().toISOString(),
      type: 'event_msg',
      payload: {
        type: 'turn_aborted',
        ...(turnId ? { turn_id: turnId } : {}),
        reason: `cortex_recovered_abandoned_turn:${reason}`,
      },
    }))
    .join('\n');
  try {
    if (reason === 'muse_writer_exited' && (rolloutRevision(fs.statSync(rollout.filePath)) !== rollout.revision
      || museProjectionWriterAlive(rollout.filePath) !== false)) return false;
    fs.appendFileSync(rollout.filePath, `${rows}\n`);
  } catch {
    // Read-only or missing rollout: leave the turn reported as active rather
    // than letting two clients drive the same thread.
    return false;
  }
  abandonedRevisions.add(repairKey);
  if (isCodexHarnessClaimProvider(provider)) releaseCodexHarnessTurn(provider, rollout.sessionId);
  return true;
}

/**
 * Reconcile worker-persisted lifecycle facts with the host's owner claim and
 * lease policy. The worker never owns a PID claim or appends provider rows.
 * A successful recovery changes the source, so callers must reread instead of
 * combining the old page with the new lifecycle metadata.
 */
function reconcilePageLifecycle(
  input: CodexSessionPageLifecycleInput,
  store: CodexRolloutStore,
): CodexSessionPageLifecycle {
  // A segmented thread's page reads its effective file; bring that file up to
  // date first so a head change surfaces as a source change, and repair the head.
  const headPath = effectiveHistoryHead(input.filePath, input.sessionId, store);
  if (headPath) effectiveRolloutSource(headPath, store);
  const repairPath = headPath || input.filePath;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(input.filePath);
  } catch {
    return { status: 'unavailable', persistedActiveTurn: true, retrySource: true };
  }
  if (rolloutRevision(stat) !== input.fileRevision || stat.mtimeMs !== input.mtimeMs) {
    return { status: 'unavailable', persistedActiveTurn: true, retrySource: true };
  }
  if (!input.persistedActiveTurn) {
    return { status: 'inactive', persistedActiveTurn: false, retrySource: false };
  }

  const claim = isCodexHarnessClaimProvider(store.contactProvider)
    ? codexHarnessTurnClaim(store.contactProvider, input.sessionId)
    : null;
  if (claim?.ownerAlive) {
    return { status: 'active', persistedActiveTurn: true, retrySource: false };
  }
  const writer = !claim && store.contactProvider === 'meta' ? museProjectionWriterAlive(repairPath) : undefined;
  if (!claim && (writer ?? (stat.mtimeMs >= sessionPerformanceNow() - CODEX_ACTIVE_TURN_LEASE_MS))) {
    return { status: 'active', persistedActiveTurn: true, retrySource: false };
  }

  // A compressed archive cannot be repaired in place. Keep it unavailable so
  // a caller never turns a persisted active turn into an unsafe Send decision.
  if (!repairPath.endsWith('.jsonl')) {
    return { status: 'unavailable', persistedActiveTurn: true, retrySource: false };
  }
  const repaired = abandonTurn({
    filePath: repairPath,
    sessionId: input.sessionId,
    revision: input.fileRevision,
    openTurnIds: [...input.openTurnIds],
  }, claim ? 'cortex_owner_exited' : writer === false ? 'muse_writer_exited' : 'rollout_silent', store.contactProvider);
  return repaired
    ? { status: 'unavailable', persistedActiveTurn: true, retrySource: true }
    : { status: 'unavailable', persistedActiveTurn: true, retrySource: false };
}

export function readRolloutText(filePath: string): string | null {
  if (!filePath.endsWith('.zst')) {
    try {
      return fs.readFileSync(filePath, 'utf8');
    } catch {
      return null;
    }
  }

  try {
    return execFileSync('zstd', ['-dc', filePath], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

/**
 * Attach an MCP-UI resource from an `mcp_tool_call_end` event to the most
 * recent tool row. Returns true when the entry was one of those events, so the
 * caller skips it — the event itself is not a message.
 */
function attachRolloutToolUi(entry: any, messages: ChatMessage[]): boolean {
  const payload = entry?.payload && typeof entry.payload === 'object' ? entry.payload : entry;
  if (entry?.type !== 'event_msg' || payload?.type !== 'mcp_tool_call_end') return false;
  // `result` is a Rust Result serialized as {Ok:…} / {Err:…}; only a success
  // carries content.
  const content = payload?.result?.Ok?.content;
  const ui = uiRefFromToolResult(content);
  if (!ui) return true;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const toolUses = messages[index].toolUses;
    if (!toolUses?.length) continue;
    const last = toolUses[toolUses.length - 1];
    if (!last.ui) last.ui = ui;
    break;
  }
  return true;
}

function messageFromEvent(entry: any, currentModel?: string): ChatMessage | null {
  const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
  const type = String(payload.type || entry.type || '');
  if (entry.type === 'event_msg' && (type === 'agent_message' || type === 'user_message')) {
    return null;
  }
  if (type === 'function_call' && payload.name === CODEX_ASYNC_QUESTION_TOOL) {
    const asyncQuestion = codexAsyncQuestionFromArguments(payload.arguments);
    if (asyncQuestion?.kind === 'question') {
      return { role: 'assistant', text: '', timestamp: entry.timestamp || payload.timestamp,
        toolUses: [{ name: 'AskUserQuestion', input: asyncQuestion.input }] };
    }
    if (asyncQuestion) return { role: 'assistant', text: asyncQuestion.text, timestamp: entry.timestamp || payload.timestamp };
  }
  if (type === 'function_call' && payload.namespace === 'collaboration') {
    let args: Record<string, unknown> = {};
    try { args = typeof payload.arguments === 'string' ? JSON.parse(payload.arguments) : payload.arguments && typeof payload.arguments === 'object' ? payload.arguments : {}; } catch { /* Unknown provider shape. */ }
    const tool = String(payload.name || 'collaboration');
    const target = String(args.target || args.task_name || 'sub-agent');
    const kind = tool === 'spawn_agent' ? 'spawned' : tool === 'wait_agent' ? 'waiting' : tool === 'close_agent' ? 'completed' : tool === 'send_message' || tool === 'followup_task' ? 'message_sent' : 'message_received';
    const label = kind === 'spawned' ? `Starting ${target}` : kind === 'waiting' ? 'Waiting for sub-agents…' : kind === 'completed' ? `Closing ${target}` : kind === 'message_sent' ? `Message sent to ${target} · Codex encrypted this message` : `Collaboration: ${tool}`;
    return { role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp || payload.timestamp,
      subagentEvent: { kind, agentId: kind === 'waiting' ? '' : target, text: label, ...(kind === 'message_sent' ? { encrypted: true } : {}) },
    };
  }
  const activity = payload.item;
  if (activity?.type === 'SubAgentActivity' && typeof activity.agent_thread_id === 'string') {
    const name = typeof activity.agent_path === 'string' ? activity.agent_path : activity.agent_thread_id;
    const kind = activity.kind === 'completed' ? 'completed' : activity.kind === 'failed' ? 'failed' : activity.kind === 'interacted' ? 'message_received' : 'spawned';
    return { role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp || payload.timestamp,
      subagentEvent: { kind, agentId: activity.agent_thread_id, text: `${name} · ${kind === 'spawned' ? 'started' : kind === 'message_received' ? 'active' : kind}` },
    };
  }
  if (type === 'agent_message' && typeof payload.author === 'string' && typeof payload.recipient === 'string') {
    const content = Array.isArray(payload.content) ? payload.content.map(extractText).join('') : extractText(payload);
    const envelope = /Message Type:\s*(\w+)[\s\S]*?Payload:\s*([\s\S]*)/i.exec(content);
    const encrypted = envelope?.[1] !== 'FINAL_ANSWER';
    const result = !encrypted ? envelope?.[2]?.trim() || '' : '';
    return {
      role: 'assistant', text: '', phase: 'subagent_event', timestamp: entry.timestamp || payload.timestamp,
      subagentEvent: {
        kind: envelope?.[1] === 'NEW_TASK' ? 'new_task' : envelope?.[1] === 'FINAL_ANSWER' ? 'completed' : 'message_received', agentId: payload.author,
        text: encrypted ? `${payload.author} → ${payload.recipient} · Codex encrypted this message` : `${payload.author} → ${payload.recipient} · ${result || 'Message received'}`,
        ...(encrypted ? { encrypted: true } : {}),
        ...(result ? { result } : {}),
      },
    };
  }
  const role = payload.role || payload.item?.role || entry.role || entry.item?.role;
  const item = payload.item || entry.item || payload.message || entry.message || payload;
  const timestamp = entry.timestamp || payload.timestamp || item?.timestamp;
  const phase = typeof item?.phase === 'string'
    ? item.phase
    : typeof payload.phase === 'string'
      ? payload.phase
      : undefined;
  const messageModel = normalizeTurnModel(modelFromPayload(item))
    || normalizeTurnModel(modelFromPayload(payload))
    || normalizeTurnModel(currentModel);

  if (role === 'user' || type === 'user_message') {
    const text = extractText(item) || extractText(payload);
    if (!text) return null;
    if (isCodexInjectedContextMessage(text)) return null;
    const visibleText = stripRealtimeDelegationWrapper(stripWhatsappPreamble(stripBrowserMemory(text)));
    if (!visibleText) return null;
    const parsed = parseAttachments(visibleText);
    const images = mergeImages(parsed.images, extractImages(item), extractImages(payload));
    return { role: 'user', text: parsed.text, images, ...(parsed.files ? { files: parsed.files } : {}), timestamp };
  }

  if (role === 'assistant' || type === 'agent_message' || type === 'assistant_message') {
    const text = humanizeToolJsonText(extractText(item) || extractText(payload));
    const toolUses = extractToolUses(item).concat(extractToolUses(payload));
    const images = mergeImages(extractImages(item), extractImages(payload));
    if (!text && !toolUses.length && !images?.length) return null;
    return {
      role: 'assistant',
      text,
      model: messageModel,
      images,
      toolUses: toolUses.length ? toolUses : undefined,
      phase,
      timestamp,
    };
  }

  const images = mergeImages(extractImages(item), extractImages(payload));
  if (images?.length) {
    return {
      role: 'assistant',
      text: humanizeToolJsonText(extractText(item) || extractText(payload)),
      model: messageModel,
      images,
      phase,
      timestamp,
    };
  }

  const toolUses = extractToolUses(item);
  if (toolUses.length) {
    return { role: 'assistant', text: '', model: messageModel, toolUses, timestamp };
  }

  return null;
}

function reasoningSummariesFromEvent(entry: any): Array<{ text: string; source: 'event' | 'summary' }> {
  const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
  const type = String(payload.type || entry.type || '');
  if (entry.type === 'event_msg' && type === 'agent_reasoning') {
    const text = stringValue(payload.text)?.trim();
    return text ? [{ text, source: 'event' }] : [];
  }
  if (entry.type !== 'response_item' || type !== 'reasoning' || !Array.isArray(payload.summary)) return [];
  return payload.summary
    .map((item: any) => stringValue(item?.text)?.trim() || '')
    .filter(Boolean)
    .map((text: string) => ({ text, source: 'summary' as const }));
}

interface ReasoningTurnCursor {
  currentKey: string;
  legacyOrdinal: number;
}

function createReasoningTurnCursor(): ReasoningTurnCursor {
  return { currentKey: 'rollout', legacyOrdinal: 0 };
}

function reasoningTurnKeyForEntry(entry: any, cursor: ReasoningTurnCursor): string {
  const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
  const item = payload.item && typeof payload.item === 'object' ? payload.item : null;
  const type = String(payload.type || entry.type || '');
  const role = payload.role || item?.role || entry.role;
  const explicitTurnId = reasoningTurnId(entry);
  const startsProviderTurn = entry.type === 'event_msg' && type === 'task_started';
  // Legacy rollouts may not have lifecycle events or turn IDs. A persisted user
  // response item is the safest available boundary in that format. Public
  // event_msg/user_message mirrors are deliberately ignored to avoid counting
  // the same user input as a second boundary.
  const startsLegacyUserTurn = entry.type === 'response_item' && (role === 'user' || type === 'user_message');

  if (startsProviderTurn || startsLegacyUserTurn) {
    if (explicitTurnId) {
      cursor.currentKey = `turn:${explicitTurnId}`;
    } else {
      cursor.legacyOrdinal += 1;
      cursor.currentKey = `legacy:${cursor.legacyOrdinal}`;
    }
  } else if (cursor.currentKey === 'rollout' && explicitTurnId) {
    // Some intermediate rollout versions carried turn metadata on response
    // items without a task_started row.
    cursor.currentKey = `turn:${explicitTurnId}`;
  }

  return explicitTurnId ? `turn:${explicitTurnId}` : cursor.currentKey;
}

function reasoningTurnId(entry: any): string | null {
  const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
  const item = payload.item && typeof payload.item === 'object' ? payload.item : null;
  const metadata =
    (payload.internal_chat_message_metadata_passthrough &&
    typeof payload.internal_chat_message_metadata_passthrough === 'object'
      ? payload.internal_chat_message_metadata_passthrough
      : null) ||
    (item?.internal_chat_message_metadata_passthrough &&
    typeof item.internal_chat_message_metadata_passthrough === 'object'
      ? item.internal_chat_message_metadata_passthrough
      : null);
  return (
    stringValue(payload.turn_id) ||
    stringValue(payload.turnId) ||
    stringValue(item?.turn_id) ||
    stringValue(item?.turnId) ||
    stringValue(metadata?.turn_id) ||
    stringValue(metadata?.turnId)
  );
}

function reasoningCountKey(turnKey: string, text: string): string {
  return JSON.stringify([turnKey, text]);
}

function collectAgentReasoningCountsByTurn(lines: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  const cursor = createReasoningTurnCursor();
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      const turnKey = reasoningTurnKeyForEntry(entry, cursor);
      for (const summary of reasoningSummariesFromEvent(entry)) {
        if (summary.source !== 'event') continue;
        const countKey = reasoningCountKey(turnKey, summary.text);
        counts.set(countKey, (counts.get(countKey) || 0) + 1);
      }
    } catch {
      // A partially-written trailing JSONL row is ignored until the next read.
    }
  }
  return counts;
}

function extractText(value: any): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  if (typeof value.text === 'string') return value.text;
  if (typeof value.message === 'string') return value.message;
  if (typeof value.content === 'string') return value.content;
  if (Array.isArray(value.content)) {
    return value.content.map(extractText).filter(Boolean).join('');
  }
  if (Array.isArray(value.parts)) {
    return value.parts.map(extractText).filter(Boolean).join('');
  }
  return '';
}

function extractImages(value: any): MessageImage[] {
  if (!value || typeof value !== 'object') return [];
  const out: MessageImage[] = [];
  collectImages(value, out);
  return out;
}

function collectImages(value: any, out: MessageImage[]): void {
  if (!value || typeof value !== 'object') return;
  const type = String(value.type || '');
  const isImageBlock = type === 'input_image' || type === 'output_image' || type === 'image';
  const isGeneratedImage = type === 'image_generation_call' || type === 'image_generation_end';
  const source = value.source && typeof value.source === 'object' ? value.source : null;
  const imageUrl = imageUrlValue(value.image_url) || imageUrlValue(value.url) || imageUrlValue(value.dataUrl) || imageUrlValue(value.data_url);
  const data = stringValue(value.data) || stringValue(value.b64_json) || stringValue(source?.data) || (isGeneratedImage ? stringValue(value.result) : null);
  const filePath = stringValue(value.path) || stringValue(value.file_path) || stringValue(value.filePath);
  const mime =
    stringValue(value.mime_type) ||
    stringValue(value.media_type) ||
    stringValue(value.mimeType) ||
    stringValue(source?.media_type) ||
    stringValue(source?.mimeType) ||
    'image/png';

  if (isImageBlock && imageUrl) {
    out.push({ name: imageName(value), url: proxyLocalImageUrl(imageUrl) });
  } else if ((isImageBlock || isGeneratedImage) && data) {
    out.push({ name: imageName(value), url: data.startsWith('data:') ? data : `data:${mime};base64,${data}` });
  } else if (isLikelyImagePath(filePath)) {
    out.push({ name: path.basename(filePath), url: proxyLocalImageUrl(filePath) });
  }

  for (const key of ['content', 'items', 'calls', 'output', 'result', 'results', 'source']) {
    if (Array.isArray(value[key])) {
      for (const child of value[key]) collectImages(child, out);
    } else if (value[key] && typeof value[key] === 'object') {
      collectImages(value[key], out);
    }
  }
}

function imageUrlValue(value: unknown): string | null {
  if (typeof value === 'string' && value) return value;
  if (value && typeof value === 'object') {
    const object = value as { url?: unknown };
    return stringValue(object.url);
  }
  return null;
}

function imageName(value: any): string {
  return stringValue(value.name) || stringValue(value.file_name) || stringValue(value.filename) || 'Image';
}

function isLikelyImagePath(value: string | null): value is string {
  return !!value && /\.(png|jpe?g|gif|webp|bmp|svg|heic)(?:[?#]|$)/i.test(value);
}

function proxyLocalImageUrl(value: string): string {
  if (/^(?:https?:|data:|\/api\/)/i.test(value)) return value;
  let filePath = value;
  if (filePath.startsWith('file://')) filePath = decodeURIComponent(filePath.slice('file://'.length));
  if (path.isAbsolute(filePath)) return `/api/local-file?path=${encodeURIComponent(filePath)}`;
  return value;
}

function mergeImages(...groups: Array<MessageImage[] | undefined>): MessageImage[] | undefined {
  const images = groups.flatMap((group) => group || []);
  if (!images.length) return undefined;
  const seen = new Set<string>();
  return images.filter((image) => {
    if (seen.has(image.url)) return false;
    seen.add(image.url);
    return true;
  });
}

function messageDedupeKey(msg: ChatMessage): string {
  const images = JSON.stringify(msg.images || []);
  if (msg.images?.length && !msg.text && !msg.toolUses?.length) {
    return `${msg.role}:images:${images}`;
  }
  return `${msg.role}:${msg.timestamp || ''}:${msg.text}:${JSON.stringify(msg.toolUses || [])}:${images}`;
}

// The WhatsApp auto-reply bot used to prepend its system prompt to the first Codex
// message as "<prompt>\n\nUser message:\n<body>" because Codex has no system-prompt
// flag. Newer runs inject the prompt via AGENTS.md instead, but older rollouts still
// carry the preamble — strip it so only the real message shows in the bubble.
const WHATSAPP_PROMPT_PREFIX =
  /^You are a friendly and helpful support assistant[\s\S]*?\n\nUser message:\n/;
function stripWhatsappPreamble(text: string): string {
  return text.replace(WHATSAPP_PROMPT_PREFIX, '');
}

// Codex persists machine-facing context as a synthetic user turn. Depending
// on the app/CLI version it can contain environment and recommended-plugin XML
// blocks plus the repository's AGENTS.md contents. `turn_aborted` joins them:
// app-server records an interruption the same way, so it otherwise renders as a
// bubble claiming the person wrote it. Hide the row only when the entire message
// is made up of those known blocks, so similarly prefixed real prompts keep
// rendering.
const CODEX_CONTEXT_BLOCK = /^(?:<(environment_context|recommended_plugins|turn_aborted)>[\s\S]*?<\/\1>|# AGENTS\.md instructions(?: for[^\r\n]*)?(?:\r?\n)+\s*<INSTRUCTIONS>[\s\S]*?<\/INSTRUCTIONS>)\s*/;

function isCodexInjectedContextMessage(text: string): boolean {
  let rest = text.trim();
  if (!CODEX_CONTEXT_BLOCK.test(rest)) return false;
  while (CODEX_CONTEXT_BLOCK.test(rest)) rest = rest.replace(CODEX_CONTEXT_BLOCK, '');
  return rest.trim() === '';
}

function extractToolUses(value: any): ToolUse[] {
  if (!value || typeof value !== 'object') return [];
  const out: ToolUse[] = [];
  const maybeType = String(value.type || '');
  if (isCodexToolCallType(maybeType)) {
    if (value.namespace === 'collaboration') return out;
    const name = value.name || value.tool_name || value.function?.name || toolNameFromCodexType(maybeType);
    let input = value.input ?? value.arguments ?? value.function?.arguments ?? value.params ?? {};
    if (value.namespace === 'collaboration' && typeof input === 'string') {
      try { input = JSON.parse(input); } catch { /* Keep malformed provider input opaque. */ }
    }
    if (value.namespace === 'collaboration' && input && typeof input === 'object' && typeof input.message === 'string' && /^gAAAA/.test(input.message)) {
      input = { ...input, message: '[encrypted by Codex]' };
    }
    out.push({ name: String(name), input });
  }
  for (const key of ['content', 'items', 'calls']) {
    if (Array.isArray(value[key])) {
      for (const child of value[key]) out.push(...extractToolUses(child));
    }
  }
  return out;
}

function isCodexToolCallType(type: string): boolean {
  return (
    type === 'function_call' ||
    type === 'custom_tool_call' ||
    type === 'tool_search_call' ||
    type === 'tool_call'
  );
}

function toolNameFromCodexType(type: string): string {
  if (type === 'tool_search_call') return 'tool_search';
  return type || 'tool';
}

async function runCodexTurn({
  sessionId,
  prompt,
  systemPrompt,
  cwd: inputCwd,
  model,
  reasoning,
  fastMode,
  chatGptWebAccess,
  onDelta,
  onEvent,
  onApproval,
  permissionMode,
  approvalTurnId,
  computerControl,
  computerControlCuaMutation,
  sessionIdentity,
  obsidian,
  crm,
  concierge,
  cortexBuilder,
  cortexContext,
  appMcps,
  providerBrowserAccess,
  control,
  signal,
}: RunTurnInput): Promise<RunTurnResult> {
  // ChatGPT Web models run through the GPT x Codex app: route only this app-server process there,
  // and only for Cortex's own chat surfaces — never AG-UI, App Store apps, council or voice.
  if (isChatGptWebModel(model) && chatGptWebAccess !== 'cortex-chat') throw chatGptWebError('CHATGPT_WEB_SURFACE_FORBIDDEN');
  ensureCodexCliLoggedIn();
  const chatGptWebRoute = isChatGptWebModel(model) ? await prepareChatGptWebRoute({ model, signal }) : null;

  const existing = sessionId ? findRollout(sessionId, codexStore) : null;
  const cwd = inputCwd || existing?.cwd || DEFAULT_LOCAL_SESSION_CWD;
  fs.mkdirSync(cwd, { recursive: true });

  // Record which session this process is driving. The rollout's own rows cannot
  // distinguish a running turn from one whose owner died before writing a
  // terminal row, so the claim is what lets a later read settle the difference.
  let claimedSessionId = '';
  let providerTurnStarted = false;
  let providerTurn: { threadId: string; providerTurnId: string } | null = null;
  // One lease per Codex session process instead of per-turn credentials in its
  // MCP env, so the process can serve this thread's later turns. The route
  // still mints and revokes them per turn; MCP children fetch them per call.
  const lease = codexSessionLeaseHandle(sessionId);
  const turnCredentials: CodexTurnCredentials = {
    ...(crm ? { crm: { token: crm.token, sessionId: crm.sessionId, turnId: crm.turnId } } : {}),
    ...(concierge ? { concierge: { token: concierge.token } } : {}),
  };
  const claimControl: RunTurnControlCallbacks = {
    ...control,
    onSessionIdentified: (identified: string) => {
      claimedSessionId = identified;
      claimCodexTurn(identified);
      control?.onSessionIdentified?.(identified);
    },
  };

  // Drive the turn through `codex app-server` (JSON-RPC over stdio). The
  // app-server persists the same rollout files under ~/.codex/sessions that
  // listProjects/readSession read, and returns a thread id that equals the
  // on-disk session id — so the value we get back round-trips through both
  // resume and the rollout reader unchanged. `onDelta` now receives real token
  // deltas as they stream, matching the Claude engine.
  try {
    const { sessionId: nextSessionId, reply } = await runAppServerTurn({
      binPath: findCodexBin(),
      cwd,
      sessionId,
      prompt,
      systemPrompt,
      model,
      reasoning,
      // GPT x Codex is a web transport and never receives native service tiers.
      fastMode: !chatGptWebRoute && fastMode?.provider === 'codex' ? fastMode : undefined,
      timeoutMs: CODEX_EXEC_TIMEOUT_MS,
      onDelta,
      onEvent,
      onApproval,
      permissionMode,
      onProviderTurnStarted: (turn) => {
        providerTurnStarted = true;
        providerTurn = turn;
        bindCodexSessionLease(lease.token, turn.threadId);
        if (approvalTurnId) recordCodexProviderTurn(turn.threadId, turn.providerTurnId, approvalTurnId, turnCredentials);
      },
      control: claimControl,
      signal,
      // A thread created by `codex exec` is shared with its external CLI owner.
      // Release its writer after the turn; Cortex-owned threads keep the warm hold.
      idleHold: !sessionId || !codexSessionUsesExternalExecWriter(sessionId),
      sessionLease: lease.token,
      // Predicted next message for the composer; GPT x Codex web routes are not covered.
      promptSuggestion: !chatGptWebRoute && promptSuggestionsEnabled(),
      ...codexHarnessCapabilities({
        provider: 'codex',
        cwd,
        prompt,
        sessionId,
        approvalTurnId,
        computerControl,
        computerControlCuaMutation,
        sessionIdentity,
        obsidian,
        crm,
        concierge,
        cortexBuilder,
        cortexContext,
        codexLease: lease,
        appMcps,
        permissionMode,
      }),
      extraConfig: [
        'features.multi_agent_v2=true',
        ...(codexTurnBrowserConfig(providerBrowserAccess) || []),
        ...(chatGptWebRoute?.extraConfig ?? []),
        ...codexTradingSkillConfig(prompt),
      ],
      env: tradingSkillEnvironment(prompt),
    });

    invalidateCodexSessionCaches(codexStore);

    return {
      slug: codexProjectForCwd(cwd).slug,
      sessionId: nextSessionId,
      reply,
      model: normalizeTurnModel(model),
    };
  } catch (error) {
    // Settle only a turn that app-server actually accepted. A thread/resume
    // writer conflict identifies the existing session but never starts a new
    // provider turn, so appending an aborted row there would corrupt another
    // writer's lifecycle.
    if (claimedSessionId && providerTurnStarted) settleUnfinishedTurn(claimedSessionId);
    if (chatGptWebRoute) {
      // Stop closes Codex's HTTP stream but not the ChatGPT generation; end the browser turn too.
      const stopped = providerTurn as { threadId: string; providerTurnId: string } | null;
      if (signal?.aborted && stopped) void interruptChatGptWebTurn({ threadId: stopped.threadId, turnId: stopped.providerTurnId });
      throw classifyChatGptWebFailure(error);
    }
    throw error;
  } finally {
    if (claimedSessionId) releaseCodexTurn(claimedSessionId);
    const settled = providerTurn as { threadId: string; providerTurnId: string } | null;
    if (settled && approvalTurnId) clearCodexProviderTurn(settled.threadId, approvalTurnId);
  }
}

/**
 * Close a turn that ended without Codex writing a terminal row. A turn that
 * finished normally already has `task_complete` on disk, so this is a no-op for
 * the common path.
 */
function settleUnfinishedTurn(sessionId: string): void {
  settleCodexHarnessUnfinishedTurn(sessionId, {
    provider: 'codex',
    invalidate: () => invalidateCodexSessionCaches(codexStore),
    findRollout: (id) => findRollout(id, codexStore),
  });
}

/** Settle a failed app-server turn in the provider's own isolated rollout store. */
export function settleCodexHarnessUnfinishedTurn(
  sessionId: string,
  reader: {
    provider: CodexHarnessClaimProvider;
    invalidate: () => void;
    findRollout: (sessionId: string) => CodexRollout | null;
  },
): void {
  reader.invalidate();
  const rollout = reader.findRollout(sessionId);
  if (rollout?.activeTurn) abandonTurn(rollout, 'turn_ended_without_terminal_row', reader.provider);
}

function invalidateCodexSessionCaches(store: CodexRolloutStore): void {
  store.projectsCache = null;
  store.rolloutFilesCache = null;
  store.rolloutFilePaths.clear();
  invalidateCodexThreadNames();
}

function firstLine(text: string, max: number): string {
  const line = text.split('\n').find(Boolean) || text;
  return line.length > max ? line.slice(0, max) + '...' : line;
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function safeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function modelFromPayload(payload: any): string | null {
  return (
    stringValue(payload.model) ||
    stringValue(payload.model_id) ||
    stringValue(payload.modelId) ||
    stringValue(payload.model_slug) ||
    null
  );
}

function tokenCountSignature(lastUsage: any, totalUsage: any): string {
  return JSON.stringify({
    last: canonicalTokenUsage(lastUsage),
    total: totalUsage && typeof totalUsage === 'object' ? canonicalTokenUsage(totalUsage) : null,
  });
}

function canonicalTokenUsage(usage: any): Record<string, number> {
  return {
    input_tokens: safeNumber(usage?.input_tokens),
    cached_input_tokens: safeNumber(usage?.cached_input_tokens),
    output_tokens: safeNumber(usage?.output_tokens),
    reasoning_output_tokens: safeNumber(usage?.reasoning_output_tokens),
    total_tokens: safeNumber(usage?.total_tokens),
  };
}

function sessionIdFromEvent(entry: any): string | null {
  const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : entry;
  const type = String(entry.type || payload.type || '');
  if (type === 'session_meta' || type === 'thread.started') return stringValue(payload.id);
  return null;
}
