/**
 * Lets the voice relay drive Skydive itself, skipping the Codex executor turn.
 * On unless CORTEX_VOICE_DIRECT_DIVE=0, and only runs where approval cards are
 * already skipped.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const DIRECT_DIVE_TOOL = 'screen_task';
export const DIRECT_DIVE_SAFETY = 'Stop for any permission dialog, password, payment, sending a message, or destructive step.';

export function directDiveEnabled(env: Record<string, string | undefined> = process.env): boolean {
  // On unless switched off; directDiveRefusal still limits who it runs for.
  return env.CORTEX_VOICE_DIRECT_DIVE !== '0';
}

export const DIRECT_DIVE_TOOL_SPEC = {
  type: 'function',
  name: DIRECT_DIVE_TOOL,
  description: 'Do work that only needs the screen of this computer: open, click, type, draw, look at the screen '
    + 'to describe or judge what is on it, and check or redo on-screen work. '
    + 'Never use it for files, code, shell commands, sending or deleting anything, or questions the screen cannot answer.',
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      request: { type: 'string', minLength: 1, maxLength: 2000 },
      look: { type: 'boolean', description: 'True only when the user wants to be told what is on screen and nothing should be clicked or typed.' },
    },
    required: ['request'],
  },
} as const;

export const DIRECT_DIVE_INSTRUCTIONS = `
Exception to every rule above about execute_task, including the first utterance:
when the request only needs the screen of this computer, call
cortex_relay.${DIRECT_DIVE_TOOL} exactly once with the user's complete words
instead. That includes drawing, looking at the screen to describe or judge it,
and checking or redoing something just done on screen. Set look=true only when
nothing should be changed. Say a screen task is done only when its own status
is completed; report a failed one even if a later one succeeded. If it returns status "unavailable", call execute_task.`;

export function directDiveRefusal(input: { computerControl: boolean; approvalsSkipped: boolean; unsavedChat?: boolean; otherBackend?: boolean }): string {
  if (!input.computerControl) return 'Computer is off for this session.';
  if (!input.approvalsSkipped) return 'This permission mode needs approval cards, which only execute_task shows.';
  if (input.otherBackend) return 'This session uses another computer backend. Use execute_task.';
  // A direct task runs no executor turn, so a new chat would never be saved.
  if (input.unsavedChat) return 'This chat is not saved yet. Use execute_task for this request.';
  return '';
}

/** The handler returns MCP-shaped text; keep only what the voice should report. */
export function directDiveResult(
  raw: { isError?: boolean; content?: Array<{ text?: string }> },
  look = false,
): { status: string; summary: string } {
  const text = raw.content?.[0]?.text || '';
  try {
    const parsed = JSON.parse(text) as { outcome?: string; report?: string; actions?: number };
    // "Done" without touching the screen is a claim, not a completed task, unless
    // the user only asked to be told what is there.
    if (parsed.outcome === 'done' && parsed.actions === 0 && !(look && parsed.report)) {
      return { status: 'unconfirmed', summary: `Nothing was clicked or typed. ${parsed.report || ''}`.trim() };
    }
    if (parsed.outcome === 'done') return { status: 'completed', summary: parsed.report || 'Done.' };
    if (parsed.outcome === 'failed') return { status: 'failed', summary: parsed.report || 'The screen task failed.' };
    return { status: 'unconfirmed', summary: 'The screen agent stopped without confirming the result.' };
  } catch {
    return { status: 'failed', summary: text || 'The screen task failed.' };
  }
}

/** The exact prompt handed to Dive; the chat card finds its transcript by it. */
export function directDivePrompt(request: string): string {
  return `${request}\n${DIRECT_DIVE_SAFETY}`;
}

type ScreenResult = { status: string; summary: string };

/** One screen task at a time per call. A later one waits its turn, so a
 * correction spoken mid-task is not lost and two never share the mouse. */
export class DirectDiveLane {
  private tail: Promise<unknown> = Promise.resolve();
  private readonly jobs = new Map<string, Promise<ScreenResult>>();
  /** Turn and words of tasks already run, so a re-delegation cannot act again. */
  private readonly done = new Set<string>();
  private active: { request: string; startedAt: number; stop: () => void } | null = null;
  /** Bumped by stop(); work admitted before it must not start. */
  stops = 0;

  get busy(): boolean { return this.jobs.size > 0; }

  status(): { status: 'running'; elapsedSeconds: number; activity: string; queued: number } | null {
    if (!this.active) return null;
    return {
      status: 'running',
      elapsedSeconds: Math.floor((Date.now() - this.active.startedAt) / 1_000),
      activity: this.active.request,
      queued: this.jobs.size - 1,
    };
  }

  run(request: string, turn: number, since: number, task: (onStop: (stop: () => void) => void) => Promise<ScreenResult>): Promise<ScreenResult> {
    const cancelled: ScreenResult = { status: 'cancelled', summary: 'The task was stopped.' };
    if (since !== this.stops) return Promise.resolve(cancelled);
    // The same words delegated twice while pending are one task.
    const same = this.jobs.get(request);
    if (same) return same;
    // The voice model can hand an old utterance over again, minutes later,
    // without the user saying anything. Same turn and words: do not act twice.
    const key = `${turn}\n${request}`;
    if (this.done.has(key)) {
      return Promise.resolve({ status: 'already_done', summary: 'This request already ran. Do nothing unless the user asks again.' });
    }
    this.done.add(key);
    if (this.done.size > 32) this.done.delete(this.done.values().next().value!);
    const [ahead, waitingOn] = [...this.jobs].at(-1) || [];
    const job = this.tail.then(async () => {
      if (since !== this.stops) return cancelled;
      const active = { request, startedAt: Date.now(), stop: () => {} };
      this.active = active;
      try {
        const result = await task((stop) => { active.stop = stop; });
        const before = await waitingOn?.catch(() => undefined);
        if (!before || before.status === 'completed') return result;
        // Both reports reach the voice close together; a success here must not
        // read as success for the task before it.
        return {
          status: result.status === 'completed' ? before.status : result.status,
          summary: `Earlier task "${ahead}" was NOT completed (${before.status}): ${before.summary} `
            + `Follow-up (${result.status}): ${result.summary}`,
        };
      } finally {
        this.active = null;
      }
    });
    this.jobs.set(request, job);
    this.tail = job.catch(() => {}).then(() => { this.jobs.delete(request); });
    return job;
  }

  /** Halts the running task and drops the waiting ones; true if there were any. */
  stop(): boolean {
    this.stops += 1;
    this.active?.stop();
    return this.busy;
  }

  async whenIdle(): Promise<void> {
    while (this.busy) await this.tail;
  }
}

export async function runDirectDive(input: {
  request: string;
  env: Record<string, string>;
  look?: boolean;
}): Promise<{ status: string; summary: string }> {
  // Runtime path: the script ships beside the server, outside the bundle.
  const file = path.join(process.cwd(), 'scripts', 'computer-mcp', 'skydive-reverse-tools.mjs');
  const tools = await import(/* webpackIgnore: true */ pathToFileURL(file).href);
  const handle = tools.createSkydiveReverseToolHandler({
    env: { ...process.env, ...input.env, CC_SKYREVERSE_ENABLED: '1' },
  });
  return directDiveResult(await handle('run_screen_task', { prompt: directDivePrompt(input.request) }), input.look);
}
