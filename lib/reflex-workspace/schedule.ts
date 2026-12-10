import crypto from 'node:crypto';
import {
  nextNativeAutomationOccurrence,
  readNativeAutomationStore,
  writeNativeAutomationStore,
} from '@/lib/codex-app-tools';
import { ReflexWorkspaceError, STIMULUS_FILE_NAME } from './roles';
import { readReflexWorkspaces, type ReflexWorkspaceRecord } from './store';

/**
 * Cortex schedules for a workspace's Stimulus session. A native scheduled task
 * is normally bound to the session that creates it, so the Settings session
 * cannot create one for Stimulus through the provider tools; this writes the
 * same task record (the one the Electron scheduler watches and runs) for an
 * existing Stimulus session instead. Only tasks on Stimulus sessions of a Reflex
 * workspace can be created, changed or removed here.
 */

export const DEFAULT_SCHEDULE_PROMPT = `Follow ${STIMULUS_FILE_NAME} in this folder.`;
const MAX_SCHEDULES = 10;
/** Each fire is a real agent turn, so a tight loop would burn provider quota. */
const MIN_MINUTELY_INTERVAL = 5;
const SUPPORTED_FREQUENCIES = ['MINUTELY', 'HOURLY', 'DAILY', 'WEEKLY', 'MONTHLY'];

type Task = Record<string, any>;

export interface ReflexScheduleView {
  readonly taskId: string;
  readonly workspace: string;
  readonly stimulusSessionId: string;
  readonly name: string;
  readonly rrule: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly status: string;
  readonly nextRunTime: string | null;
  readonly lastRunTime: string | null;
  readonly lastError: string | null;
}

function stimulusTargets(): Map<string, ReflexWorkspaceRecord> {
  const targets = new Map<string, ReflexWorkspaceRecord>();
  for (const workspace of readReflexWorkspaces()) targets.set(workspace.sessions.stimulus.sessionId, workspace);
  return targets;
}

function view(task: Task, workspace: ReflexWorkspaceRecord): ReflexScheduleView {
  return {
    taskId: task.id, workspace: workspace.name, stimulusSessionId: task.sessionId, name: task.title, rrule: task.schedule,
    prompt: task.prompt, enabled: task.isEnabled === true, status: String(task.status ?? 'idle'),
    nextRunTime: task.nextRunTime ?? null, lastRunTime: task.lastRunTime ?? null, lastError: task.lastError ?? null,
  };
}

function ownedTasks(tasks: Task[], targets: Map<string, ReflexWorkspaceRecord>): Task[] {
  return tasks.filter((task) => task?.owner === 'native' && targets.has(task.sessionId) && task.provider === targets.get(task.sessionId)!.provider);
}

/** An RRULE this scheduler runs, with a floor on how often an agent turn may fire. */
export function validateReflexRrule(value: unknown): string {
  const rrule = typeof value === 'string' ? value.trim() : '';
  if (!rrule.startsWith('RRULE:') || rrule.length > 500 || /[\r\n]/.test(rrule)) {
    throw new ReflexWorkspaceError('rrule must be one line starting with RRULE:, for example RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0.');
  }
  const fields = new Map(rrule.slice(6).split(';').map((pair) => {
    const index = pair.indexOf('=');
    return [pair.slice(0, index).toUpperCase(), pair.slice(index + 1)] as const;
  }));
  const frequency = fields.get('FREQ') ?? '';
  if (!SUPPORTED_FREQUENCIES.includes(frequency)) {
    throw new ReflexWorkspaceError(`FREQ must be one of ${SUPPORTED_FREQUENCIES.join(', ')}.`);
  }
  if (frequency === 'MINUTELY' && (Number(fields.get('INTERVAL')) || 1) < MIN_MINUTELY_INTERVAL) {
    throw new ReflexWorkspaceError(`A schedule that runs an agent turn cannot fire more often than every ${MIN_MINUTELY_INTERVAL} minutes (INTERVAL=${MIN_MINUTELY_INTERVAL} or more).`);
  }
  if (!nextNativeAutomationOccurrence(rrule, Date.now())) throw new ReflexWorkspaceError('That schedule has no future occurrence.');
  return rrule;
}

export function listReflexSchedules(): ReflexScheduleView[] {
  const targets = stimulusTargets();
  return ownedTasks(readNativeAutomationStore().tasks, targets).map((task) => view(task, targets.get(task.sessionId)!));
}

export function assertStimulusSession(stimulusSessionId: string): ReflexWorkspaceRecord {
  const workspace = stimulusTargets().get(stimulusSessionId);
  if (!workspace) {
    throw new ReflexWorkspaceError('That is not the Stimulus session of a Cortex Reflex workspace. Use the Stimulus session id from this workspace.', 404, 'stimulus_not_found');
  }
  return workspace;
}

export function createReflexSchedule(input: { stimulusSessionId: string; rrule: unknown; prompt?: string; name?: string; enabled?: boolean }): ReflexScheduleView {
  const targets = stimulusTargets();
  const workspace = assertStimulusSession(input.stimulusSessionId);
  const rrule = validateReflexRrule(input.rrule);
  const store = readNativeAutomationStore();
  if (ownedTasks(store.tasks, targets).length >= MAX_SCHEDULES) {
    throw new ReflexWorkspaceError(`At most ${MAX_SCHEDULES} Cortex Reflex schedules are kept. Remove one first.`, 409, 'too_many_schedules');
  }
  const enabled = input.enabled !== false;
  const now = new Date().toISOString();
  const ref = workspace.sessions.stimulus;
  const task: Task = {
    id: crypto.randomUUID(), owner: 'native',
    title: (input.name?.trim() || `Reflex ${workspace.name}`).slice(0, 200),
    prompt: (input.prompt?.trim() || DEFAULT_SCHEDULE_PROMPT).slice(0, 2000),
    provider: workspace.provider, slug: ref.slug, sessionId: ref.sessionId, freshSession: false, cwd: workspace.cwd,
    schedule: rrule, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    isEnabled: enabled, status: 'idle', nextRunTime: enabled ? nextNativeAutomationOccurrence(rrule, Date.now()) : null,
    lastRunTime: null, lastAttemptTime: null, lastSessionId: null, lastError: null, createdAt: now, updatedAt: now,
  };
  store.tasks.push(task);
  writeNativeAutomationStore(store);
  return view(task, workspace);
}

export function updateReflexSchedule(input: { taskId: string; rrule?: unknown; prompt?: string; name?: string; enabled?: boolean }): ReflexScheduleView {
  const targets = stimulusTargets();
  const store = readNativeAutomationStore();
  const task = ownedTasks(store.tasks, targets).find((candidate) => candidate.id === input.taskId);
  if (!task) throw new ReflexWorkspaceError('No such Cortex Reflex schedule.', 404, 'schedule_not_found');
  if (input.rrule !== undefined) task.schedule = validateReflexRrule(input.rrule);
  if (input.prompt !== undefined) task.prompt = input.prompt.trim().slice(0, 2000) || DEFAULT_SCHEDULE_PROMPT;
  if (input.name !== undefined && input.name.trim()) task.title = input.name.trim().slice(0, 200);
  if (typeof input.enabled === 'boolean') task.isEnabled = input.enabled;
  task.nextRunTime = task.isEnabled ? nextNativeAutomationOccurrence(task.schedule, Date.now()) : null;
  task.updatedAt = new Date().toISOString();
  writeNativeAutomationStore(store);
  return view(task, targets.get(task.sessionId)!);
}

export function deleteReflexSchedule(taskId: string): void {
  const targets = stimulusTargets();
  const store = readNativeAutomationStore();
  if (!ownedTasks(store.tasks, targets).some((task) => task.id === taskId)) {
    throw new ReflexWorkspaceError('No such Cortex Reflex schedule.', 404, 'schedule_not_found');
  }
  store.tasks = store.tasks.filter((task) => task?.id !== taskId);
  writeNativeAutomationStore(store);
}
