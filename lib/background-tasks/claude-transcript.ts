import fs from 'fs';
import type { BackgroundTaskKind } from './types';

/** Transcript-derived facts for one task, before liveness is applied. */
export interface ClaudeTranscriptTask {
  id: string;
  toolUseId?: string;
  kind: BackgroundTaskKind;
  description: string;
  command?: string;
  startedAt?: number;
  outputFile?: string;
  /** Raw `<status>` of the final notification; absent while unfinished. */
  finalStatus?: string;
  endedAt?: number;
  summary?: string;
}

interface ToolUseFacts {
  name: string;
  description?: string;
  command?: string;
  at?: number;
}

// Only these markers can contribute a task, so every other line is skipped
// before JSON.parse — long transcripts are mostly unrelated tool traffic.
const LINE_MARKERS = ['"tool_use"', 'backgroundTaskId', 'async_launched', 'task-notification'];
const OUTPUT_FILE_RE = /Output is being written to: (\S+?\.output)/;
const NOTIFICATION_RE = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const MAX_TEXT = 2_000;

function clip(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text ? text.slice(0, MAX_TEXT) : undefined;
}

function timestamp(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

function tag(body: string, name: string): string | undefined {
  const match = body.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return match ? clip(match[1]) : undefined;
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block) => {
    if (typeof block === 'string') return block;
    if (block && typeof block === 'object' && typeof (block as { text?: unknown }).text === 'string') {
      return (block as { text: string }).text;
    }
    return '';
  }).join('\n');
}

function kindForTool(name: string | undefined): BackgroundTaskKind {
  if (name === 'Bash') return 'shell';
  if (name === 'Agent' || name === 'Task') return 'agent';
  return 'other';
}

/**
 * Rebuild a session's background tasks from Claude Code transcript lines.
 * Launches come from a tool result carrying `backgroundTaskId` (shell) or an
 * `async_launched` agent; completion comes from `<task-notification>` text in
 * a user record or a queued input. Order follows the launch order.
 */
export function parseClaudeBackgroundTasks(lines: Iterable<string>): ClaudeTranscriptTask[] {
  const toolUses = new Map<string, ToolUseFacts>();
  const tasks = new Map<string, ClaudeTranscriptTask>();

  const taskFor = (id: string): ClaudeTranscriptTask => {
    let task = tasks.get(id);
    if (!task) {
      task = { id, kind: 'other', description: '' };
      tasks.set(id, task);
    }
    return task;
  };

  const applyNotifications = (text: string, at: number | undefined) => {
    for (const match of text.matchAll(NOTIFICATION_RE)) {
      const body = match[1];
      const id = tag(body, 'task-id');
      if (!id) continue;
      const task = taskFor(id);
      const toolUseId = tag(body, 'tool-use-id');
      if (toolUseId && !task.toolUseId) task.toolUseId = toolUseId;
      task.outputFile ||= tag(body, 'output-file');
      task.finalStatus = tag(body, 'status') || 'completed';
      task.summary = tag(body, 'summary') || task.summary;
      task.endedAt = at ?? task.endedAt;
      if (!task.description && task.summary) task.description = task.summary;
    }
  };

  for (const line of lines) {
    if (!LINE_MARKERS.some((marker) => line.includes(marker))) continue;
    let record: any;
    try { record = JSON.parse(line); } catch { continue; }
    const at = timestamp(record?.timestamp);

    if (record?.type === 'queue-operation') {
      if (typeof record.content === 'string') applyNotifications(record.content, at);
      continue;
    }
    const content = record?.message?.content;
    if (record?.type === 'assistant' && Array.isArray(content)) {
      for (const block of content) {
        if (block?.type !== 'tool_use' || typeof block.id !== 'string') continue;
        const input = block.input && typeof block.input === 'object' ? block.input : {};
        toolUses.set(block.id, {
          name: String(block.name || ''),
          description: clip(input.description),
          command: block.name === 'Bash' ? clip(input.command) : undefined,
          at,
        });
      }
      continue;
    }
    if (record?.type !== 'user') continue;

    const result = record.toolUseResult;
    const launchedId = typeof result?.backgroundTaskId === 'string'
      ? result.backgroundTaskId
      : result?.status === 'async_launched' && typeof result?.agentId === 'string' ? result.agentId : '';
    if (launchedId && Array.isArray(content)) {
      const block = content.find((item: any) => item?.type === 'tool_result');
      const toolUseId = typeof block?.tool_use_id === 'string' ? block.tool_use_id : undefined;
      const use = toolUseId ? toolUses.get(toolUseId) : undefined;
      const task = taskFor(launchedId);
      task.toolUseId = toolUseId ?? task.toolUseId;
      task.kind = typeof result.backgroundTaskId === 'string' ? 'shell' : kindForTool(use?.name);
      task.description = use?.description || clip(result.description) || use?.command || task.description;
      task.command = use?.command ?? task.command;
      task.startedAt = use?.at ?? at;
      task.outputFile ||= textOf(block?.content).match(OUTPUT_FILE_RE)?.[1];
    }
    applyNotifications(textOf(content), at);
  }

  return [...tasks.values()].filter((task) => task.description || task.command);
}

/** Read a transcript file and parse it; missing files have no tasks. */
export function readClaudeBackgroundTasks(transcriptPath: string): ClaudeTranscriptTask[] {
  let text: string;
  try { text = fs.readFileSync(transcriptPath, 'utf8'); } catch { return []; }
  return parseClaudeBackgroundTasks(text.split('\n'));
}
