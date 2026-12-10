import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { EngineKind } from '@/lib/engines/types';
import { STATE_DIR } from '@/lib/paths';

type JsonObject = Record<string, any>;

export interface NativeAutomationToolCall {
  threadId: string;
  namespace: string | null;
  tool: string;
  arguments: unknown;
}

type CodexHarnessAutomationProvider = Extract<EngineKind, 'codex' | 'meta'>;

/**
 * Build the host-owned dynamic scheduling namespace for an app-server-backed
 * provider. Meta uses a Cortex namespace and provider-neutral descriptions so
 * Muse never receives Codex identity copy merely because app-server is the
 * transport harness underneath it.
 */
export function cortexAppToolsForProvider(provider: CodexHarnessAutomationProvider): Array<Record<string, unknown>> {
  const namespace = provider === 'meta' ? 'cortex_app' : 'codex_app';
  const providerLabel = provider === 'meta' ? 'Meta' : 'Codex';
  return [{
    type: 'namespace',
    name: namespace,
    description: 'Built-in scheduling tools provided by the Cortex desktop app.',
    tools: [
    {
      type: 'function',
      name: 'automation_update',
      description: `Create, update, view, or delete recurring automations in Cortex. Use this when the user asks for a scheduled task, automation, recurring run, repeated task, reminder, follow-up, monitor, or asks you to keep working later. Automations run as fresh standalone ${providerLabel} sessions in the selected project. Use list_projects to find the current project, and save the automation instead of merely describing a schedule.`,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mode: { type: 'string', enum: ['create', 'suggested_create', 'view', 'update', 'suggested_update', 'delete'] },
          id: { description: 'Required for view, update, suggested_update, and delete.', type: 'string', minLength: 1 },
          name: { description: 'Short human-readable automation name.', type: 'string', minLength: 1 },
          prompt: { description: 'Self-contained task instructions only; keep schedule and project details in their separate fields.', type: 'string', minLength: 1 },
          rrule: { description: 'RRULE schedule using the user\'s local wall-clock time.', type: 'string', minLength: 1 },
          status: { type: 'string', enum: ['ACTIVE', 'PAUSED'] },
          kind: { type: 'string', const: 'cron' },
          projectId: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] },
          model: { type: 'string', minLength: 1 },
          reasoningEffort: { type: 'string', enum: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
          destination: { type: 'string', enum: ['local', 'worktree'] },
          executionEnvironment: { type: 'string', enum: ['local', 'worktree'] },
          notificationPolicy: { anyOf: [{ type: 'string', const: 'failed_runs_only' }, { type: 'null' }] },
        },
        required: ['mode'],
        allOf: [
          {
            if: { properties: { mode: { enum: ['create', 'suggested_create'] } } },
            then: { required: ['name', 'prompt', 'rrule', 'status', 'kind', 'projectId', 'model', 'reasoningEffort', 'executionEnvironment'] },
          },
          {
            if: { properties: { mode: { enum: ['view', 'update', 'suggested_update', 'delete'] } } },
            then: { required: ['id'] },
          },
        ],
      },
    },
    {
      type: 'function',
      name: 'list_projects',
      description: `List the current local project available for a standalone recurring ${providerLabel} automation.`,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
    ],
  }];
}

/** Backward-compatible Codex export used by the Codex automation verifier. */
export const CORTEX_CODEX_APP_TOOLS = cortexAppToolsForProvider('codex');

export function createCodexAppToolHandler(cwd: string, provider: CodexHarnessAutomationProvider = 'codex') {
  return createNativeAutomationToolHandler(cwd, {
    provider,
    namespace: provider === 'meta' ? 'cortex_app' : 'codex_app',
  });
}

export function createNativeAutomationToolHandler(
  cwd: string,
  adapter: { provider: EngineKind; namespace: string },
) {
  const resolvedCwd = path.resolve(cwd);
  const projectId = `local-${crypto.createHash('sha256').update(resolvedCwd).digest('hex').slice(0, 32)}`;
  return async (call: NativeAutomationToolCall): Promise<unknown> => {
    if (call.namespace !== adapter.namespace) throw new Error(`Unsupported dynamic tool namespace: ${call.namespace || '(none)'}`);
    if (call.tool === 'list_projects') {
      return { projects: [{ projectId, name: path.basename(resolvedCwd), cwd: resolvedCwd, hostId: 'local' }] };
    }
    if (call.tool !== 'automation_update') throw new Error(`Unsupported ${adapter.namespace} tool: ${call.tool}`);
    return automationUpdate(asObject(call.arguments), {
      cwd: resolvedCwd,
      projectId,
      threadId: call.threadId,
      provider: adapter.provider,
      namespace: adapter.namespace,
    });
  };
}

function automationUpdate(
  input: JsonObject,
  context: { cwd: string; projectId: string; threadId: string; provider: EngineKind; namespace: string },
): unknown {
  const mode = requiredText(input.mode, 'mode', 40);
  const store = readStore();
  const now = new Date().toISOString();

  if (mode === 'view') return publicAutomation(findTask(store.tasks, requiredText(input.id, 'id', 200)));
  if (mode === 'delete') {
    const id = requiredText(input.id, 'id', 200);
    findTask(store.tasks, id);
    store.tasks = store.tasks.filter((task: JsonObject) => task.id !== id);
    writeStore(store);
    return { ok: true, automationId: id };
  }

  if (mode === 'create' || mode === 'suggested_create') {
    if (input.kind !== 'cron') throw new Error('Cortex currently supports standalone cron automations only');
    if (input.projectId !== context.projectId) throw new Error(`projectId must come from ${context.namespace}__list_projects`);
    if (input.executionEnvironment !== 'local') throw new Error('New Cortex automations must use the local execution environment');
    const schedule = requiredText(input.rrule, 'rrule', 2_000);
    const name = requiredText(input.name, 'name', 200);
    const id = uniqueId(store.tasks, slugify(name));
    const enabled = input.status !== 'PAUSED';
    const task = {
      id,
      owner: 'native',
      title: name,
      prompt: requiredText(input.prompt, 'prompt', 50_000),
      provider: context.provider,
      slug: path.basename(context.cwd),
      sessionId: context.threadId,
      freshSession: true,
      cwd: context.cwd,
      projectId: context.projectId,
      model: requiredText(input.model, 'model', 200),
      reasoning: requiredText(input.reasoningEffort, 'reasoningEffort', 40),
      schedule,
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      isEnabled: enabled,
      status: 'idle',
      nextRunTime: enabled ? nextOccurrence(schedule, Date.now()) : null,
      lastRunTime: null,
      lastAttemptTime: null,
      lastSessionId: null,
      lastError: null,
      notificationPolicy: input.notificationPolicy ?? null,
      createdAt: now,
      updatedAt: now,
    };
    if (enabled && !task.nextRunTime) throw new Error('Schedule has no future occurrence');
    store.tasks.push(task);
    writeStore(store);
    return { automationId: id, automation: publicAutomation(task) };
  }

  if (mode === 'update' || mode === 'suggested_update') {
    const task = findTask(store.tasks, requiredText(input.id, 'id', 200));
    if (task.provider !== context.provider || task.freshSession !== true) {
      throw new Error(`Only ${context.provider} automations created through this tool can be updated here`);
    }
    if (typeof input.name === 'string') task.title = requiredText(input.name, 'name', 200);
    if (typeof input.prompt === 'string') task.prompt = requiredText(input.prompt, 'prompt', 50_000);
    if (typeof input.model === 'string') task.model = requiredText(input.model, 'model', 200);
    if (typeof input.reasoningEffort === 'string') task.reasoning = requiredText(input.reasoningEffort, 'reasoningEffort', 40);
    if (typeof input.rrule === 'string') task.schedule = requiredText(input.rrule, 'rrule', 2_000);
    if (input.notificationPolicy === null || input.notificationPolicy === 'failed_runs_only') task.notificationPolicy = input.notificationPolicy;
    if (input.status === 'ACTIVE' || input.status === 'PAUSED') task.isEnabled = input.status === 'ACTIVE';
    task.nextRunTime = task.isEnabled ? nextOccurrence(task.schedule, Date.now()) : null;
    task.updatedAt = now;
    writeStore(store);
    return { automationId: task.id, automation: publicAutomation(task) };
  }

  throw new Error(`Unsupported automation mode: ${mode}`);
}

function storePath(): string {
  return path.join(STATE_DIR, 'native-automations.json');
}

function readStore(): { version: number; tasks: JsonObject[] } {
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    return { version: 1, tasks: Array.isArray(parsed?.tasks) ? parsed.tasks : [] };
  } catch (error: any) {
    if (error?.code === 'ENOENT') return { version: 1, tasks: [] };
    throw error;
  }
}

function writeStore(store: { version: number; tasks: JsonObject[] }): void {
  const target = storePath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, target);
  try { fs.chmodSync(target, 0o600); } catch { /* best effort on Windows */ }
}

function findTask(tasks: JsonObject[], id: string): JsonObject {
  const task = tasks.find((candidate) => candidate?.id === id);
  if (!task) throw new Error('Scheduled task not found');
  return task;
}

function publicAutomation(task: JsonObject): JsonObject {
  return {
    id: task.id,
    name: task.title,
    prompt: task.prompt,
    rrule: task.schedule,
    status: task.isEnabled ? 'ACTIVE' : 'PAUSED',
    kind: 'cron',
    projectId: task.projectId,
    model: task.model,
    reasoningEffort: task.reasoning,
    executionEnvironment: 'local',
    destination: 'local',
    nextRunTime: task.nextRunTime,
    lastRunTime: task.lastRunTime,
    lastSessionId: task.lastSessionId,
    lastError: task.lastError,
  };
}

function asObject(value: unknown): JsonObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Tool arguments must be an object');
  return value as JsonObject;
}

function requiredText(value: unknown, name: string, maxLength: number): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new Error(`${name} is required`);
  if (text.length > maxLength) throw new Error(`${name} is too long`);
  return text;
}

function slugify(value: string): string {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'scheduled-task';
}

function uniqueId(tasks: JsonObject[], base: string): string {
  const ids = new Set(tasks.map((task) => task?.id));
  if (!ids.has(base)) return base;
  for (let index = 2; index < 10_000; index += 1) if (!ids.has(`${base}-${index}`)) return `${base}-${index}`;
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

function nextOccurrence(schedule: string, afterMs: number): string | null {
  const line = schedule.split(/\r?\n/).find((part) => part.startsWith('RRULE:')) || (schedule.startsWith('RRULE:') ? schedule : '');
  const fields: Record<string, string> = {};
  for (const pair of line.slice(6).split(';')) {
    const index = pair.indexOf('=');
    if (index > 0) fields[pair.slice(0, index).toUpperCase()] = pair.slice(index + 1);
  }
  const interval = Math.max(1, Number(fields.INTERVAL) || 1);
  const hour = Math.max(0, Math.min(23, Number(fields.BYHOUR) || 0));
  const minute = Math.max(0, Math.min(59, Number(fields.BYMINUTE) || 0));
  const after = new Date(afterMs);
  const untilMatch = String(fields.UNTIL || '').match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  const until = untilMatch
    ? Date.UTC(Number(untilMatch[1]), Number(untilMatch[2]) - 1, Number(untilMatch[3]), Number(untilMatch[4]), Number(untilMatch[5]), Number(untilMatch[6]))
    : null;
  let candidate: Date | null = null;
  if (fields.FREQ === 'MINUTELY') {
    candidate = new Date(afterMs);
    candidate.setSeconds(0, 0);
    candidate.setMinutes(Math.floor(candidate.getMinutes() / interval) * interval + interval);
  } else if (fields.FREQ === 'HOURLY') {
    candidate = new Date(afterMs);
    candidate.setMinutes(minute, 0, 0);
    while (candidate.getTime() <= afterMs) candidate.setHours(candidate.getHours() + interval);
  } else if (fields.FREQ === 'DAILY') {
    candidate = new Date(after.getFullYear(), after.getMonth(), after.getDate(), hour, minute, 0, 0);
    if (candidate.getTime() <= afterMs) candidate.setDate(candidate.getDate() + interval);
  } else if (fields.FREQ === 'WEEKLY') {
    const weekday: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
    const allowed = new Set(String(fields.BYDAY || 'MO').split(',').map((code) => weekday[code]).filter(Number.isInteger));
    for (let offset = 0; offset <= 14; offset += 1) {
      const day = new Date(after.getFullYear(), after.getMonth(), after.getDate() + offset, hour, minute, 0, 0);
      if (day.getTime() > afterMs && allowed.has(day.getDay())) { candidate = day; break; }
    }
  } else if (fields.FREQ === 'MONTHLY') {
    const day = Math.max(1, Math.min(31, Number(fields.BYMONTHDAY) || 1));
    for (let offset = 0; offset <= 24; offset += 1) {
      const date = new Date(after.getFullYear(), after.getMonth() + offset, day, hour, minute, 0, 0);
      if (date.getDate() === day && date.getTime() > afterMs) { candidate = date; break; }
    }
  } else {
    throw new Error('Unsupported schedule frequency');
  }
  if (!candidate || !Number.isFinite(candidate.getTime())) return null;
  return until !== null && candidate.getTime() > until ? null : candidate.toISOString();
}

// The native automation store helpers, shared with the Cortex Reflex workspace
// scheduler so a schedule is persisted by exactly the code the tools above use.
export {
  nextOccurrence as nextNativeAutomationOccurrence,
  readStore as readNativeAutomationStore,
  writeStore as writeNativeAutomationStore,
};
