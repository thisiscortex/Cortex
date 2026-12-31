import { readReflexAccess } from '@/lib/reflex-workspace/access';
import { readReflexWorkspaces } from '@/lib/reflex-workspace/store';
import { ReflexWorkspaceError } from '@/lib/reflex-workspace/roles';
import {
  DEFAULT_SCHEDULE_PROMPT,
  assertStimulusSession,
  createReflexSchedule,
  deleteReflexSchedule,
  listReflexSchedules,
  updateReflexSchedule,
  validateReflexRrule,
  type ReflexScheduleView,
} from '@/lib/reflex-workspace/schedule';
import { MessengerToolError, type MessengerToolArguments } from './contract';
import { approve, internal, type MessengerAuthority } from './host';

/**
 * Cortex schedules on a Reflex workspace's Stimulus session, for the Settings
 * session's agent. Every change shows one approval card first: each fire is a
 * real agent turn, so it costs provider quota for as long as the schedule lives.
 */

const FULL_ACCESS_NOTE = 'Also sets the Stimulus session to Full access. A scheduled run has nobody to approve anything and its sandbox has no network, so without it the trigger cannot reach the webhook. With it the session runs commands and uses the network without asking, so only what STIMULUS.md tells it to do should be there.';

/** Full access for the Stimulus session, through the route the session header's permission control uses. */
export async function grantFullAccess(authority: MessengerAuthority, stimulusSessionId: string): Promise<void> {
  const workspace = assertStimulusSession(stimulusSessionId);
  const ref = workspace.sessions.stimulus;
  await internal(authority, `/api/session/${encodeURIComponent(ref.slug)}/${encodeURIComponent(ref.sessionId)}?provider=${encodeURIComponent(workspace.provider)}`, {
    method: 'PATCH',
    body: { provider: workspace.provider, settings: { permissionMode: 'full' } },
  });
}

const text = (value: unknown) => (typeof value === 'string' ? value : undefined);

function lift(error: unknown): never {
  if (error instanceof ReflexWorkspaceError) throw new MessengerToolError(error.code, error.message, error.status);
  throw error;
}

const describe = (schedule: ReflexScheduleView) =>
  `Workspace: ${schedule.workspace}\nSchedule: ${schedule.rrule}\nPrompt: ${schedule.prompt}\nNext run: ${schedule.nextRunTime ?? 'none (paused)'}`;

export function reflexScheduleStatus(): Record<string, unknown> {
  const schedules = listReflexSchedules();
  const sources = readReflexAccess().sources ?? {};
  return {
    schedules,
    eventTriggers: readReflexWorkspaces().flatMap(({ id, name }) => (sources[id] ? [{ workspace: name, ...sources[id] }] : [])),
    nextStep: schedules.length
      ? 'Schedules run only while Cortex is open (one missed fire is caught up after relaunch). Change or remove one with cortex_reflex_schedule_set and its taskId.'
      : 'No Cortex Reflex schedule yet. Create one on the Stimulus session with cortex_reflex_schedule_set (stimulusSessionId, rrule).',
  };
}

export async function reflexScheduleSet(authority: MessengerAuthority, args: MessengerToolArguments): Promise<Record<string, unknown>> {
  const taskId = text(args.taskId);
  try {
    if (args.delete === true) {
      if (!taskId) throw new MessengerToolError('invalid_arguments', 'delete needs the taskId from cortex_reflex_schedule_status.');
      const existing = listReflexSchedules().find((schedule) => schedule.taskId === taskId);
      if (!existing) throw new ReflexWorkspaceError('No such Cortex Reflex schedule.', 404, 'schedule_not_found');
      await approve(authority, 'Remove a Cortex Reflex schedule?', 'cortex.cortex_reflex_schedule_set',
        'The Stimulus session stops being woken by this schedule. Nothing else changes.', describe(existing));
      deleteReflexSchedule(taskId);
      return { deleted: true, taskId, nextStep: 'The schedule is removed. Update STIMULUS.md if it still describes it.' };
    }

    if (taskId) {
      const existing = listReflexSchedules().find((schedule) => schedule.taskId === taskId);
      if (!existing) throw new ReflexWorkspaceError('No such Cortex Reflex schedule.', 404, 'schedule_not_found');
      await approve(authority, 'Change a Cortex Reflex schedule?', 'cortex.cortex_reflex_schedule_set',
        `Each fire runs one agent turn on the Stimulus session and uses provider quota.${args.fullAccess === true ? ` ${FULL_ACCESS_NOTE}` : ''}`,
        `${describe(existing)}\n\nChange: ${[args.rrule !== undefined ? `schedule -> ${String(args.rrule)}` : '', args.prompt !== undefined ? 'prompt' : '', typeof args.enabled === 'boolean' ? (args.enabled ? 'resume' : 'pause') : ''].filter(Boolean).join(', ') || 'none'}`);
      const schedule = updateReflexSchedule({ taskId, rrule: args.rrule, prompt: text(args.prompt), name: text(args.name), enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined });
      if (args.fullAccess === true) await grantFullAccess(authority, schedule.stimulusSessionId);
      return { schedule, ...(args.fullAccess === true ? { fullAccess: true } : {}), nextStep: 'Updated. Cortex picks the change up within a second; read it back with cortex_reflex_schedule_status.' };
    }

    const stimulusSessionId = text(args.stimulusSessionId);
    if (!stimulusSessionId || args.rrule === undefined) {
      throw new MessengerToolError('invalid_arguments', 'Creating a schedule needs stimulusSessionId and rrule.');
    }
    // Validate before asking, so the user never approves something that cannot run.
    const preview = createPreview(stimulusSessionId, args);
    await approve(authority, 'Create a Cortex Reflex schedule?', 'cortex.cortex_reflex_schedule_set',
      `Cortex will wake the Stimulus session on this schedule. Each fire runs one agent turn and uses provider quota, and it only runs while Cortex is open.${args.fullAccess === true ? ` ${FULL_ACCESS_NOTE}` : ''}`, preview);
    const schedule = createReflexSchedule({ stimulusSessionId, rrule: args.rrule, prompt: text(args.prompt), name: text(args.name), enabled: typeof args.enabled === 'boolean' ? args.enabled : undefined });
    if (args.fullAccess === true) await grantFullAccess(authority, stimulusSessionId);
    return { schedule, ...(args.fullAccess === true ? { fullAccess: true } : {}), nextStep: 'Created. The Stimulus session now runs on this schedule. Make sure STIMULUS.md says what to do, and offer a real test with cortex_reflex_test.' };
  } catch (error) {
    return lift(error);
  }
}

function createPreview(stimulusSessionId: string, args: MessengerToolArguments): string {
  // Throws for an unknown Stimulus session or an invalid schedule, before any card.
  const workspace = assertStimulusSession(stimulusSessionId);
  const rrule = validateReflexRrule(args.rrule);
  return `Workspace: ${workspace.name}\nStimulus session: ${stimulusSessionId}\nSchedule: ${rrule}\nPrompt: ${text(args.prompt) ?? DEFAULT_SCHEDULE_PROMPT}\nFull access: ${args.fullAccess === true ? 'yes' : 'no'}`;
}
