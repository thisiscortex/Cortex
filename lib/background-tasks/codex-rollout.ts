import type { BackgroundTaskOutput } from './types';

/** Rollout-derived facts for one Codex background terminal, before liveness is applied. */
export interface CodexRolloutTask {
  /** Stable row id: the process id, suffixed when Codex reused it later in the thread. */
  id: string;
  /** Codex's unified exec process id (`session_id` to the model). */
  processId: string;
  itemId?: string;
  command?: string;
  startedAt?: number;
  /** `CommandExecution` status once it finished; absent while unfinished. */
  finalStatus?: string;
  exitCode?: number;
  endedAt?: number;
  output?: BackgroundTaskOutput;
}

interface CallFacts { input: string; at?: number }

// Only these markers can contribute a task, so every other line is skipped
// before JSON.parse — long rollouts are mostly unrelated traffic.
const LINE_MARKERS = ['session_id', 'Process running with session ID', '"CommandExecution"', 'exec_command'];
// A still-running exec chunk names its process; a finished one has `exit_code` instead.
const RUNNING_RES = [/"session_id"\s*:\s*(\d+)/, /Process running with session ID (\d+)/];
const CMD_RE = /["']?cmd["']?\s*:\s*("(?:[^"\\]|\\.)*")/;
const MAX_TEXT = 2_000;
const OUTPUT_TAIL_CHARS = 16 * 1024;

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

function outputText(output: unknown): string {
  if (typeof output === 'string') return output;
  if (!Array.isArray(output)) return '';
  return output.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n');
}

/** The `cmd` argument of an `exec_command` call, from JSON arguments or a code-mode script. */
function commandFromCall(input: string): string | undefined {
  try {
    const args = JSON.parse(input);
    if (typeof args?.cmd === 'string') return clip(args.cmd);
  } catch { /* a code-mode script, not JSON */ }
  const match = input.match(CMD_RE);
  if (!match) return undefined;
  try { return clip(JSON.parse(match[1])); } catch { return undefined; }
}

/** `/bin/zsh -lc '<cmd>'` → `<cmd>`; anything else joined as-is. */
function commandFromItem(item: any): string | undefined {
  const parsed = Array.isArray(item?.parsed_cmd) && item.parsed_cmd.length === 1 ? clip(item.parsed_cmd[0]?.cmd) : undefined;
  if (parsed) return parsed;
  if (!Array.isArray(item?.command)) return clip(item?.command);
  const argv = item.command.filter((part: unknown): part is string => typeof part === 'string');
  return clip(argv.length === 3 && /^-l?c$/.test(argv[1]) ? argv[2] : argv.join(' '));
}

function tail(text: unknown): BackgroundTaskOutput | undefined {
  if (typeof text !== 'string') return undefined;
  if (text.length <= OUTPUT_TAIL_CHARS) return { text, truncated: false };
  const cut = text.slice(-OUTPUT_TAIL_CHARS);
  return { text: cut.slice(cut.indexOf('\n') + 1), truncated: true };
}

/**
 * Rebuild a Codex thread's background terminals from rollout lines. A
 * terminal starts when an exec tool result still names a running process
 * (`session_id`), which happens only once the command outlived its yield;
 * it finishes with the `CommandExecution` item carrying that process id.
 * Order follows the launch order.
 */
export function parseCodexBackgroundTasks(lines: Iterable<string>): CodexRolloutTask[] {
  const calls = new Map<string, CallFacts>();
  const tasks: CodexRolloutTask[] = [];
  const open = new Map<string, CodexRolloutTask>();
  const launches = new Map<string, number>();

  for (const line of lines) {
    if (!LINE_MARKERS.some((marker) => line.includes(marker))) continue;
    let record: any;
    try { record = JSON.parse(line); } catch { continue; }
    const at = timestamp(record?.timestamp);
    const payload = record?.payload;
    if (!payload || typeof payload !== 'object') continue;

    if (record.type === 'response_item' && (payload.type === 'custom_tool_call' || payload.type === 'function_call')) {
      const input = typeof payload.input === 'string' ? payload.input : typeof payload.arguments === 'string' ? payload.arguments : '';
      // Only calls that can start a process; a bare `write_stdin` poll never does.
      if (typeof payload.call_id === 'string' && (payload.name === 'exec_command' || input.includes('exec_command'))) {
        calls.set(payload.call_id, { input, at });
      }
      continue;
    }

    if (record.type === 'response_item' && (payload.type === 'custom_tool_call_output' || payload.type === 'function_call_output')) {
      const text = outputText(payload.output);
      const processId = RUNNING_RES.map((re) => text.match(re)?.[1]).find(Boolean);
      if (!processId || open.has(processId)) continue;
      const call = typeof payload.call_id === 'string' ? calls.get(payload.call_id) : undefined;
      if (!call) continue;
      const count = (launches.get(processId) ?? 0) + 1;
      launches.set(processId, count);
      const task: CodexRolloutTask = {
        id: count === 1 ? processId : `${processId}-${count}`,
        processId,
        command: commandFromCall(call.input),
        startedAt: call.at ?? at,
      };
      tasks.push(task);
      open.set(processId, task);
      continue;
    }

    const item = payload.type === 'item_completed' ? payload.item : undefined;
    if (item?.type !== 'CommandExecution' || typeof item.process_id !== 'string') continue;
    const task = open.get(item.process_id);
    if (!task) continue;
    open.delete(item.process_id);
    task.itemId = typeof item.id === 'string' ? item.id : undefined;
    task.command = commandFromItem(item) ?? task.command;
    task.finalStatus = typeof item.status === 'string' ? item.status : 'completed';
    if (Number.isInteger(item.exit_code)) task.exitCode = item.exit_code;
    task.endedAt = timestamp(record.timestamp) ?? at;
    task.output = tail(item.aggregated_output);
  }

  return tasks;
}
