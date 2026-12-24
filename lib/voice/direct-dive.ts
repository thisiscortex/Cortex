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
nothing should be changed. If it returns status "unavailable", call execute_task.`;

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
