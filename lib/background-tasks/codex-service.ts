import fs from 'fs';
import { readRolloutText, codexSessionRolloutFile } from '../engines/codex';
import { recheckHeldCodexThread } from '../engines/codex-held-threads';
import { liveCodexCommandOutput, liveCodexThreadConnection } from '../engines/codex-live-threads';
import { parseCodexBackgroundTasks, type CodexRolloutTask } from './codex-rollout';
import { BackgroundTaskError } from './errors';
import type { BackgroundTask, BackgroundTaskOutput, BackgroundTaskStatus } from './types';

interface CachedRollout { size: number; mtimeMs: number; tasks: CodexRolloutTask[] }

/** One entry of `thread/backgroundTerminals/list`. */
interface LiveTerminal { itemId: string; processId: string; command: string }

declare global {
  // eslint-disable-next-line no-var
  var __cortexCodexBackgroundRollouts: Map<string, CachedRollout> | undefined;
  // eslint-disable-next-line no-var
  var __cortexCodexBackgroundStops: Map<string, number> | undefined;
}

const MAX_CACHED_ROLLOUTS = 16;
const MAX_STOP_RECORDS = 256;
const LIVE_REQUEST_TIMEOUT_MS = 3_000;
/** Codex's exit code when the process had none, e.g. its app-server shut down under it. */
const NO_EXIT_CODE = -1;
const rollouts = globalThis.__cortexCodexBackgroundRollouts ??= new Map<string, CachedRollout>();
const userStops = globalThis.__cortexCodexBackgroundStops ??= new Map<string, number>();

function stopKey(sessionId: string, taskId: string): string {
  return `${sessionId}\0${taskId}`;
}

/** Row ids are the process id, suffixed (`<pid>-<n>`) when Codex reused it. */
function processIdOf(taskId: string): string {
  return taskId.replace(/-\d+$/, '');
}

function rolloutTasks(slug: string, sessionId: string): CodexRolloutTask[] {
  const rolloutPath = codexSessionRolloutFile(slug, sessionId);
  if (!rolloutPath) throw new BackgroundTaskError('Session not found.', 404);
  let stat: fs.Stats;
  try { stat = fs.statSync(rolloutPath); } catch { throw new BackgroundTaskError('Session not found.', 404); }
  const cached = rollouts.get(rolloutPath);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.tasks;
  const tasks = parseCodexBackgroundTasks((readRolloutText(rolloutPath) ?? '').split('\n'));
  rollouts.delete(rolloutPath);
  rollouts.set(rolloutPath, { size: stat.size, mtimeMs: stat.mtimeMs, tasks });
  while (rollouts.size > MAX_CACHED_ROLLOUTS) rollouts.delete(rollouts.keys().next().value!);
  return tasks;
}

function withinLiveTimeout<T>(work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new Error('Codex did not answer in time.')), LIVE_REQUEST_TIMEOUT_MS);
    timer.unref?.();
  })]);
}

/**
 * The thread's running background terminals, or null when no Cortex-owned
 * app-server holds the thread (then nothing it started is still running) or
 * it could not answer.
 */
async function liveTerminals(sessionId: string): Promise<LiveTerminal[] | null> {
  const connection = liveCodexThreadConnection(sessionId);
  if (!connection) return null;
  try {
    const terminals: LiveTerminal[] = [];
    let cursor: string | null = null;
    do {
      const page: any = await withinLiveTimeout(connection.request('thread/backgroundTerminals/list', {
        threadId: sessionId,
        ...(cursor ? { cursor } : {}),
      }));
      for (const entry of Array.isArray(page?.data) ? page.data : []) {
        if (typeof entry?.processId !== 'string' || typeof entry?.itemId !== 'string') continue;
        terminals.push({ itemId: entry.itemId, processId: entry.processId, command: String(entry.command ?? '') });
      }
      cursor = typeof page?.nextCursor === 'string' ? page.nextCursor : null;
    } while (cursor);
    return terminals;
  } catch (error) {
    console.warn('[background-tasks] listing Codex background terminals failed', {
      sessionId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

function finishedStatus(task: CodexRolloutTask, stoppedByUser: boolean): BackgroundTaskStatus {
  if (stoppedByUser) return 'stopped';
  // Cortex closes a chat's app-server when its turn ends, which kills the
  // chat's background terminals without an exit status: not a failure.
  if (task.exitCode === NO_EXIT_CODE) return 'ended';
  return task.finalStatus === 'completed' && (task.exitCode ?? 0) === 0 ? 'completed' : 'failed';
}

function toRow(sessionId: string, task: CodexRolloutTask, live: LiveTerminal | undefined, liveKnown: boolean): BackgroundTask {
  const stoppedAt = userStops.get(stopKey(sessionId, task.id));
  const stoppedByUser = stoppedAt !== undefined;
  const status: BackgroundTaskStatus = task.finalStatus
    ? finishedStatus(task, stoppedByUser)
    : live ? 'running' : stoppedByUser ? 'stopped' : 'ended';
  const itemId = task.itemId ?? live?.itemId;
  const endedAt = task.endedAt ?? (status === 'stopped' ? stoppedAt : undefined);
  const command = task.command || live?.command || undefined;
  return {
    id: task.id,
    kind: 'shell',
    description: command || `Terminal ${task.processId}`,
    ...(command ? { command } : {}),
    status,
    ...(task.startedAt ? { startedAt: task.startedAt } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(status === 'failed' && task.exitCode !== undefined ? { summary: `Exited with code ${task.exitCode}.` } : {}),
    ...(stoppedByUser ? { stoppedByUser } : {}),
    canStop: status === 'running' && liveKnown,
    // An ended terminal's partial output reads like a result it never produced.
    hasOutput: status !== 'ended' && (!!task.output || (!!itemId && status === 'running')),
  };
}

function recency(row: BackgroundTask): number {
  return (row.status === 'running' ? row.startedAt : row.endedAt ?? row.startedAt) ?? 0;
}

/**
 * Codex background terminals, most recent activity first. History comes from
 * the rollout; whether an unfinished one still runs comes from the app-server
 * holding the thread. A terminal the rollout has not recorded yet is still
 * listed from the live answer.
 */
export async function listCodexBackgroundTasks(slug: string, sessionId: string): Promise<BackgroundTask[]> {
  const tasks = rolloutTasks(slug, sessionId);
  const terminals = await liveTerminals(sessionId);
  const byProcess = new Map((terminals ?? []).map((terminal) => [terminal.processId, terminal]));
  const known = new Set(tasks.filter((task) => !task.finalStatus).map((task) => task.processId));
  const unrecorded: CodexRolloutTask[] = (terminals ?? [])
    .filter((terminal) => !known.has(terminal.processId))
    .map((terminal) => {
      const launches = tasks.filter((task) => task.processId === terminal.processId).length;
      return {
        id: launches ? `${terminal.processId}-${launches + 1}` : terminal.processId,
        processId: terminal.processId,
        itemId: terminal.itemId,
        command: terminal.command || undefined,
      };
    });
  const rows = [...tasks, ...unrecorded].map((task) => toRow(
    sessionId,
    task,
    task.finalStatus ? undefined : byProcess.get(task.processId),
    terminals !== null,
  ));
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => recency(b.row) - recency(a.row) || b.index - a.index)
    .map(({ row }) => row);
}

function findTask(slug: string, sessionId: string, taskId: string): CodexRolloutTask | null {
  return rolloutTasks(slug, sessionId).find((candidate) => candidate.id === taskId) ?? null;
}

export async function readCodexBackgroundTaskOutput(slug: string, sessionId: string, taskId: string): Promise<BackgroundTaskOutput> {
  const task = findTask(slug, sessionId, taskId);
  if (task?.output) return task.output;
  // Unfinished, or not in the rollout yet: whatever this connection streamed.
  const itemId = task?.itemId
    ?? (await liveTerminals(sessionId))?.find((terminal) => terminal.processId === (task?.processId ?? processIdOf(taskId)))?.itemId;
  const text = itemId ? liveCodexCommandOutput(sessionId, itemId) : undefined;
  if (text === undefined) {
    if (!task && !itemId) throw new BackgroundTaskError('Background task not found.', 404);
    throw new BackgroundTaskError('Output is no longer available.', 410);
  }
  return { text, truncated: false };
}

export async function stopCodexBackgroundTask(slug: string, sessionId: string, taskId: string): Promise<{ stopped: boolean }> {
  const task = findTask(slug, sessionId, taskId);
  if (task?.finalStatus) return { stopped: false };
  const processId = task?.processId ?? processIdOf(taskId);
  const terminals = await liveTerminals(sessionId);
  if (!task && !terminals?.some((terminal) => terminal.processId === processId)) {
    throw new BackgroundTaskError('Background task not found.', 404);
  }
  const connection = liveCodexThreadConnection(sessionId);
  if (!connection || !terminals?.some((terminal) => terminal.processId === processId)) return { stopped: false };
  const key = stopKey(sessionId, taskId);
  userStops.set(key, Date.now());
  let stopped = false;
  try {
    const result: any = await withinLiveTimeout(connection.request('thread/backgroundTerminals/terminate', { threadId: sessionId, processId }));
    stopped = result?.terminated === true;
  } catch (error) {
    userStops.delete(key);
    console.warn('[background-tasks] stopping a Codex background terminal failed', {
      sessionId,
      taskId,
      error: error instanceof Error ? error.message : String(error),
    });
    throw new BackgroundTaskError('Codex could not stop this task.', 503);
  }
  if (!stopped) userStops.delete(key);
  // A process held only for its terminals is released as soon as the last one ends.
  else recheckHeldCodexThread(sessionId);
  while (userStops.size > MAX_STOP_RECORDS) userStops.delete(userStops.keys().next().value!);
  return { stopped };
}
