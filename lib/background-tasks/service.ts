import fs from 'fs';
import { chatLockForTarget, readChatLockConversation } from '../chat-lock/service';
import { findClaudeSessionOwner } from '../claude-remote-control/session-owner';
import { stopRunningClaudeTask } from '../engines/claude-held-sessions';
import { resolveSessionPath } from '../sessions';
import { sessionTurnOwner } from '../session-turn-gate';
import { readClaudeBackgroundTasks, type ClaudeTranscriptTask } from './claude-transcript';
import { listCodexBackgroundTasks, readCodexBackgroundTaskOutput, stopCodexBackgroundTask } from './codex-service';
import { BackgroundTaskError } from './errors';
import {
  BACKGROUND_TASK_STOP_SUPPORTED,
  heldTaskOutputs,
  readTaskOutputTail,
  safeTaskOutputFile,
  stopTaskProcesses,
} from './process';
import {
  isBackgroundTaskProvider,
  type BackgroundTask,
  type BackgroundTaskOutput,
  type BackgroundTaskProvider,
  type BackgroundTaskStatus,
} from './types';

interface CachedTranscript { size: number; mtimeMs: number; tasks: ClaudeTranscriptTask[] }

declare global {
  // Next route bundles load separate module copies; keep one process-wide map.
  // eslint-disable-next-line no-var
  var __cortexBackgroundTaskTranscripts: Map<string, CachedTranscript> | undefined;
  // eslint-disable-next-line no-var
  var __cortexBackgroundTaskStops: Map<string, number> | undefined;
}

const MAX_CACHED_TRANSCRIPTS = 16;
const MAX_STOP_RECORDS = 256;
const transcripts = globalThis.__cortexBackgroundTaskTranscripts || new Map<string, CachedTranscript>();
globalThis.__cortexBackgroundTaskTranscripts = transcripts;
const userStops = globalThis.__cortexBackgroundTaskStops || new Map<string, number>();
globalThis.__cortexBackgroundTaskStops = userStops;

export { BackgroundTaskError };

/**
 * Route guard: a supported provider, and an encrypted chat only while it is
 * unlocked (reading a locked one throws the chat-lock error).
 */
export function backgroundTaskTarget(provider: unknown, slug: string, sessionId: string): BackgroundTaskProvider {
  if (!isBackgroundTaskProvider(provider)) throw new BackgroundTaskError('Unsupported provider.', 400);
  if (chatLockForTarget({ provider, slug, sessionId })) readChatLockConversation({ provider, slug, sessionId });
  return provider;
}

function stopKey(sessionId: string, taskId: string): string {
  return `${sessionId}\0${taskId}`;
}

function transcriptTasks(slug: string, sessionId: string): ClaudeTranscriptTask[] {
  const transcriptPath = resolveSessionPath(slug, sessionId);
  if (!transcriptPath) throw new BackgroundTaskError('Session not found.', 404);
  let stat: fs.Stats;
  try { stat = fs.statSync(transcriptPath); } catch { throw new BackgroundTaskError('Session not found.', 404); }
  const cached = transcripts.get(transcriptPath);
  if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.tasks;
  const tasks = readClaudeBackgroundTasks(transcriptPath);
  transcripts.delete(transcriptPath);
  transcripts.set(transcriptPath, { size: stat.size, mtimeMs: stat.mtimeMs, tasks });
  while (transcripts.size > MAX_CACHED_TRANSCRIPTS) transcripts.delete(transcripts.keys().next().value!);
  return tasks;
}

function finishedStatus(raw: string, stoppedByUser: boolean): BackgroundTaskStatus {
  if (raw === 'completed') return 'completed';
  if (raw === 'killed' || raw === 'stopped' || stoppedByUser) return 'stopped';
  return 'failed';
}

interface Liveness {
  sessionLive: boolean;
  /** Output files a process still holds (POSIX only). */
  held: Set<string>;
}

function toRow(sessionId: string, task: ClaudeTranscriptTask, outputFile: string | null, live: Liveness): BackgroundTask {
  const stoppedAt = userStops.get(stopKey(sessionId, task.id));
  const stoppedByUser = stoppedAt !== undefined;
  let status: BackgroundTaskStatus;
  if (task.finalStatus) {
    status = finishedStatus(task.finalStatus, stoppedByUser);
  } else if (task.kind === 'shell' && outputFile && BACKGROUND_TASK_STOP_SUPPORTED) {
    status = live.held.has(outputFile) ? 'running' : 'ended';
  } else {
    // Without a process to inspect, a task is live only while its session's
    // Claude Code process is still running.
    status = live.sessionLive ? 'running' : 'ended';
  }
  const endedAt = task.endedAt ?? (status === 'stopped' ? stoppedAt : undefined);
  return {
    id: task.id,
    kind: task.kind,
    description: task.description || task.command || task.id,
    ...(task.command ? { command: task.command } : {}),
    status,
    ...(task.startedAt ? { startedAt: task.startedAt } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(task.summary ? { summary: task.summary } : {}),
    ...(stoppedByUser ? { stoppedByUser } : {}),
    canStop: status === 'running' && task.kind === 'shell' && !!outputFile && BACKGROUND_TASK_STOP_SUPPORTED,
    hasOutput: !!outputFile,
  };
}

function recency(row: BackgroundTask): number {
  return (row.status === 'running' ? row.startedAt : row.endedAt ?? row.startedAt) ?? 0;
}

const ORPHAN_WRITE_WINDOW_MS = 10 * 60_000;

function recentlyWritten(file: string): boolean {
  try { return Date.now() - fs.statSync(file).mtimeMs < ORPHAN_WRITE_WINDOW_MS; } catch { return false; }
}

/**
 * Most recent activity first: running tasks by start, finished ones by when
 * they finished. Tasks launched together finish in any order, so launch order
 * alone reads as shuffled.
 */
export async function listBackgroundTasks(
  provider: BackgroundTaskProvider,
  slug: string,
  sessionId: string,
): Promise<BackgroundTask[]> {
  if (provider === 'codex') return listCodexBackgroundTasks(slug, sessionId);
  const tasks = transcriptTasks(slug, sessionId);
  // A Cortex-owned turn, or any Claude Code process (terminal, Claude Desktop)
  // that records it holds this session.
  const sessionLive = sessionTurnOwner(provider, sessionId) !== null || findClaudeSessionOwner(sessionId) !== null;
  const outputs = tasks.map((task) => safeTaskOutputFile(task.outputFile, task.id));
  // `lsof` scans every process (~200 ms on macOS), so only ask about files
  // that can still be live: Claude Code ends its shells when it exits, but a
  // shell orphaned by a crashed CLI keeps writing its output.
  const unfinishedShells = tasks.flatMap((task, index) => {
    const output = outputs[index];
    if (task.finalStatus || task.kind !== 'shell' || !output) return [];
    return sessionLive || recentlyWritten(output) ? [output] : [];
  });
  const live: Liveness = { sessionLive, held: await heldTaskOutputs(unfinishedShells) };
  const rows = tasks.map((task, index) => toRow(sessionId, task, outputs[index], live));
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => recency(b.row) - recency(a.row) || b.index - a.index)
    .map(({ row }) => row);
}

function findTask(slug: string, sessionId: string, taskId: string): ClaudeTranscriptTask {
  const task = transcriptTasks(slug, sessionId).find((candidate) => candidate.id === taskId);
  if (!task) throw new BackgroundTaskError('Background task not found.', 404);
  return task;
}

export async function readBackgroundTaskOutput(
  provider: BackgroundTaskProvider,
  slug: string,
  sessionId: string,
  taskId: string,
): Promise<BackgroundTaskOutput> {
  if (provider === 'codex') return readCodexBackgroundTaskOutput(slug, sessionId, taskId);
  const outputFile = safeTaskOutputFile(findTask(slug, sessionId, taskId).outputFile, taskId);
  const output = outputFile ? readTaskOutputTail(outputFile) : null;
  if (!output) throw new BackgroundTaskError('Output is no longer available.', 410);
  return output;
}

export async function stopBackgroundTask(
  provider: BackgroundTaskProvider,
  slug: string,
  sessionId: string,
  taskId: string,
): Promise<{ stopped: boolean }> {
  if (provider === 'codex') return stopCodexBackgroundTask(slug, sessionId, taskId);
  if (!BACKGROUND_TASK_STOP_SUPPORTED) throw new BackgroundTaskError('Stopping background tasks is not supported on this platform.', 501);
  const task = findTask(slug, sessionId, taskId);
  if (task.finalStatus) return { stopped: false };
  if (task.kind !== 'shell') throw new BackgroundTaskError('Only background shell commands can be stopped.', 409);
  const outputFile = safeTaskOutputFile(task.outputFile, taskId);
  if (!outputFile) throw new BackgroundTaskError('The task output file is unavailable.', 409);
  const key = stopKey(sessionId, taskId);
  userStops.set(key, Date.now());
  // A stream-json process can stop its own task; signals are for one-shot turns and other clients.
  const stopped = await stopRunningClaudeTask(sessionId, taskId) || await stopTaskProcesses(outputFile);
  if (!stopped) userStops.delete(key);
  while (userStops.size > MAX_STOP_RECORDS) userStops.delete(userStops.keys().next().value!);
  return { stopped };
}
