/**
 * Server side of one Claude native voice call. Node owns the claude.ai socket
 * (the renderer cannot send the Desktop session's cookie); audio flows directly
 * between the renderer and Claude over WebRTC.
 */
import { randomUUID } from 'node:crypto';
import { clearClaudeCookieCache, getCookies } from '@/lib/claude';
import { startCall, type ClaudeCall } from '../../../packages/claude-voice/call.mjs';
import type { ClaudeTaskOutcome, ClaudeVoiceEvent } from './protocol';

export { ClaudeVoiceUnavailableError } from '../../../packages/claude-voice/call.mjs';

// A renderer that reloaded or crashed never sends Stop.
const UNWATCHED_CLOSE_MS = 20_000;

interface Call {
  claude: ClaudeCall;
  unwatched: NodeJS.Timeout | null;
}

// Route bundles each get their own module state.
const registry = ((globalThis as typeof globalThis & { __cortexClaudeVoiceCalls?: Map<string, Call> })
  .__cortexClaudeVoiceCalls ??= new Map<string, Call>());

export function stopClaudeVoiceCall(handle: string): boolean {
  const call = registry.get(handle);
  if (!call) return false;
  registry.delete(handle);
  if (call.unwatched) clearTimeout(call.unwatched);
  call.claude.stop();
  return true;
}

function watchForRenderer(handle: string, call: Call): void {
  if (call.unwatched) clearTimeout(call.unwatched);
  call.unwatched = setTimeout(() => stopClaudeVoiceCall(handle), UNWATCHED_CLOSE_MS);
}

export async function startClaudeVoiceCall(input: {
  sdp: string;
  agentName: string;
  agentSetup: string;
  language?: string;
  timezone?: string;
  signal?: AbortSignal;
}): Promise<{ handle: string; answerSdp: string }> {
  const claude = await startCall({
    sdp: input.sdp,
    name: input.agentName,
    setup: input.agentSetup,
    language: input.language,
    timezone: input.timezone,
    signal: input.signal,
    getCookies,
    // A rejected cookie jar must be re-read from Claude Desktop next time.
    onUnauthorized: clearClaudeCookieCache,
  });
  const handle = randomUUID();
  const call: Call = { claude, unwatched: null };
  registry.set(handle, call);
  watchForRenderer(handle, call);
  return { handle, answerSdp: claude.answerSdp };
}

export function watchClaudeVoiceCall(handle: string, listener: (event: ClaudeVoiceEvent) => void): (() => void) | null {
  const call = registry.get(handle);
  if (!call) return null;
  if (call.unwatched) clearTimeout(call.unwatched);
  call.unwatched = null;
  const detach = call.claude.listen((event) => {
    listener(event);
    // The server ended the call: forget it once the renderer has been told.
    if (event.type === 'closed') stopClaudeVoiceCall(handle);
  });
  return () => {
    if (detach() && registry.has(handle)) watchForRenderer(handle, call);
  };
}

export function reportClaudeVoiceTask(handle: string, report:
  | { kind: 'result'; taskId: string; outcome: ClaudeTaskOutcome; text: string }
  | { kind: 'status'; taskId: string; text: string },
): boolean {
  const call = registry.get(handle);
  if (!call) return false;
  return report.kind === 'result'
    ? call.claude.result(report.taskId, report.outcome, report.text)
    : call.claude.status(report.taskId, report.text);
}
