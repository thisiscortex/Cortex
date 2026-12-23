import { ENGINE_KINDS, type PermissionMode, type ReasoningLevel, type ApprovalUiDecision } from '@/lib/engines/types';
import type { ComputerBackend } from '@/lib/computer-backend';
import type { PonytailMode } from '@/lib/ponytail';
import type { ResponseStyleSessionOverride } from '@/lib/response-style/types';
import type { ChromeDevToolsTarget } from '@/lib/chrome-devtools-target';
import { normalizeTurnModel } from '@/lib/turn-model';
import type { VoiceNarrationVerbosity } from '@/lib/voice/types';
import { parseAskUserQuestions } from '@/lib/ask-user-question';
import type { PendingApproval } from './types';
import { adoptSessionForkTarget, type SessionForkTargetIdentity } from '@/lib/session-fork/adoption';

type DraftResponseStyleOverride = Extract<ResponseStyleSessionOverride, string>;

export interface SessionForkAdoptedStreamEvent {
  readonly type: 'session_adopted';
  readonly forkId: string;
  readonly forkRequestId: string;
  readonly dispatchId: string;
  readonly provider: string;
  readonly sessionId: string;
  readonly slug: string;
  readonly cwd: string;
}

export function isSessionForkAdoptedStreamEvent(value: unknown): value is SessionForkAdoptedStreamEvent {
  const event = value && typeof value === 'object' ? value as Record<string, unknown> : null;
  return !!event && event.type === 'session_adopted'
    && ['forkId', 'forkRequestId', 'dispatchId', 'provider', 'sessionId', 'slug', 'cwd'].every((key) => typeof event[key] === 'string' && (event[key] as string).length > 0)
    && ENGINE_KINDS.includes(event.provider as SessionForkTargetIdentity['provider']);
}

export function applySessionForkAdoptedStreamEvent(
  current: SessionForkTargetIdentity | null,
  value: unknown,
): SessionForkTargetIdentity | null {
  if (!isSessionForkAdoptedStreamEvent(value)) return current;
  return adoptSessionForkTarget(current, {
    provider: value.provider as SessionForkTargetIdentity['provider'],
    sessionId: value.sessionId,
    slug: value.slug,
    cwd: value.cwd,
  });
}

// Reads a newline-delimited-JSON streaming response, invoking `onMessage` for
// each complete `{type, …}` event as it arrives. Used by local CLI sends so the
// reply renders as it streams. `onMessage` may throw (e.g. on an in-band error
// event) to abort the read.
export async function readNdjson(res: Response, onMessage: (msg: any) => void): Promise<void> {
  if (!res.ok) {
    let body: any = null;
    try { body = await res.json(); } catch { /* not JSON */ }
    throw Object.assign(
      new Error(body?.error || `Request failed (${res.status})`),
      {
        code: typeof body?.code === 'string' ? body.code : undefined,
        loginCommand: typeof body?.loginCommand === 'string' ? body.loginCommand : undefined,
        actionUrl: typeof body?.actionUrl === 'string' ? body.actionUrl : undefined,
      },
    );
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Empty response body');
  const decoder = new TextDecoder();
  let buffer = '';
  const flush = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: any;
    try { msg = JSON.parse(trimmed); } catch { return; }
    onMessage(msg);
  };
  for (; ;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf('\n')) !== -1) {
      flush(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 1);
    }
  }
  flush(buffer);
}

// Create a new local CLI session. Sends multipart when the composer has
// attachments (so the server can stage them into the session cwd), else a plain
// JSON body — matching what /api/session/new accepts.
export function postNewSession(
  payload: {
    sessionOrigin?: 'continue';
    message: string;
    surface?: 'cortex-window';
    provider?: string;
    cwd?: string;
    chat?: boolean;
    browserMemory?: string;
    browserWorkspaceOwner?: string;
    model?: string;
    reasoning?: ReasoningLevel;
    permissionMode?: PermissionMode;
    ponytailMode?: PonytailMode;
    responseStyleOverride?: DraftResponseStyleOverride;
    computerControl?: boolean;
    computerBackend?: ComputerBackend;
    obsidian?: boolean;
    rea?: boolean;
    capforge?: boolean;
    cortexBuilder?: boolean;
    chromeDevToolsTarget?: ChromeDevToolsTarget;
    voice?: boolean;
    voiceSpoken?: boolean;
    voiceLanguage?: string;
    voiceNarration?: VoiceNarrationVerbosity;
    voiceInterruptedHeardPrefix?: string;
    forkCapability?: string;
    forkRequestId?: string;
  },
  files?: File[],
  signal?: AbortSignal,
): Promise<Response> {
  if (files?.length) {
    const form = new FormData();
    form.append('message', payload.message);
    if (payload.provider) form.append('provider', payload.provider);
    if (payload.surface) form.append('surface', payload.surface);
    if (payload.cwd) form.append('cwd', payload.cwd);
    if (payload.sessionOrigin) form.append('sessionOrigin', payload.sessionOrigin);
    if (payload.chat) form.append('chat', 'true');
    if (payload.browserMemory) form.append('browserMemory', payload.browserMemory);
    if (payload.browserWorkspaceOwner) form.append('browserWorkspaceOwner', payload.browserWorkspaceOwner);
    if (payload.model) form.append('model', payload.model);
    if (payload.reasoning) form.append('reasoning', payload.reasoning);
    if (payload.permissionMode) form.append('permissionMode', payload.permissionMode);
    if (payload.ponytailMode) form.append('ponytailMode', payload.ponytailMode);
    if (payload.responseStyleOverride) form.append('responseStyleOverride', payload.responseStyleOverride);
    if (payload.computerControl) form.append('computerControl', 'true');
    if (payload.computerBackend) form.append('computerBackend', payload.computerBackend);
    if (payload.obsidian) form.append('obsidian', 'true');
    if (payload.rea) form.append('rea', 'true');
    if (payload.capforge) form.append('capforge', 'true');
    if (payload.cortexBuilder) form.append('cortexBuilder', 'true');
    if (payload.chromeDevToolsTarget) form.append('chromeDevToolsTarget', payload.chromeDevToolsTarget);
    if (payload.voice) form.append('voice', 'true');
    if (payload.voiceSpoken !== undefined) form.append('voiceSpoken', payload.voiceSpoken ? 'true' : 'false');
    if (payload.voiceLanguage) form.append('voiceLanguage', payload.voiceLanguage);
    if (payload.voiceNarration) form.append('voiceNarration', payload.voiceNarration);
    if (payload.voiceInterruptedHeardPrefix) form.append('voiceInterruptedHeardPrefix', payload.voiceInterruptedHeardPrefix);
    if (payload.forkCapability) form.append('forkCapability', payload.forkCapability);
    if (payload.forkRequestId) form.append('forkRequestId', payload.forkRequestId);
    files.forEach((f) => form.append('files', f, f.name));
    return fetch('/api/session/new', {
      method: 'POST',
      headers: { 'x-cortex-meta-model-api': '1' },
      body: form,
      signal,
    });
  }
  return fetch('/api/session/new', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-cortex-meta-model-api': '1',
    },
    body: JSON.stringify(payload),
    signal,
  });
}

/** Identity of a provider session the first turn persisted before it failed or stopped. */
export interface StrandedSessionIdentity {
  readonly slug: string;
  readonly sessionId: string;
}

function strandedSessionIdentity(msg: any): StrandedSessionIdentity | undefined {
  const slug = typeof msg?.slug === 'string' ? msg.slug : '';
  const sessionId = typeof msg?.sessionId === 'string' ? msg.sessionId : '';
  return slug && sessionId ? { slug, sessionId } : undefined;
}

// Runs /api/session/new's NDJSON stream to completion. Forwards `approval`
// events (including the plan review card) to `onApproval` so Default/Plan
// permission mode works on a session's very first message — before this
// resolves, there's no slug/sessionId yet, so the composer can't fall back to
// the normal per-session send/approval flow.
export async function createSessionStreamed(
  payload: {
    sessionOrigin?: 'continue';
    message: string;
    surface?: 'cortex-window';
    provider?: string;
    cwd?: string;
    chat?: boolean;
    browserMemory?: string;
    browserWorkspaceOwner?: string;
    model?: string;
    reasoning?: ReasoningLevel;
    permissionMode?: PermissionMode;
    ponytailMode?: PonytailMode;
    responseStyleOverride?: DraftResponseStyleOverride;
    computerControl?: boolean;
    computerBackend?: ComputerBackend;
    obsidian?: boolean;
    rea?: boolean;
    capforge?: boolean;
    cortexBuilder?: boolean;
    chromeDevToolsTarget?: ChromeDevToolsTarget;
    voice?: boolean;
    voiceSpoken?: boolean;
    voiceLanguage?: string;
    voiceNarration?: VoiceNarrationVerbosity;
    voiceInterruptedHeardPrefix?: string;
    forkCapability?: string;
    forkRequestId?: string;
  },
  files: File[] | undefined,
  onApproval: ((approval: PendingApproval) => void) | undefined,
  // Live turn events (delta / message / tool / thinking / goal) for the new
  // session's first turn — and any /goal auto-continuation turns, which run over
  // this same stream. Forwarded to the caller's transcript renderer so a brand-
  // new session started with /goal streams as it works instead of only showing
  // the whole run at once when it finishes. Undefined for web-chat drafts.
  onStream?: (msg: any) => void,
  // Aborting only detaches this renderer from the stream (e.g. the user opened
  // another conversation). It is not a Stop: the server keeps running the turn.
  signal?: AbortSignal,
  approvalTitle = 'Approval requested',
): Promise<{ reply: string; sessionId: string; slug: string; adoption?: SessionForkTargetIdentity }> {
  const res = await postNewSession(payload, files, signal);
  const observed: {
    result: { reply: string; sessionId: string; slug: string } | null;
    adoption: SessionForkTargetIdentity | null;
  } = { result: null, adoption: null };
  let stopped = false;
  let stoppedSession: StrandedSessionIdentity | undefined;
  await readNdjson(res, (msg) => {
    if (msg.type === 'stopped') {
      // User stopped the first turn before it produced a `done`. Not an error —
      // signal the caller so it keeps the partial transcript instead of failing.
      stopped = true;
      stoppedSession = strandedSessionIdentity(msg);
      onStream?.(msg);
    } else if (isSessionForkAdoptedStreamEvent(msg)) {
      observed.adoption = applySessionForkAdoptedStreamEvent(observed.adoption, msg);
    } else if (msg.type === 'approval') {
      const questions = msg.kind === 'question'
        ? parseAskUserQuestions({ questions: msg.questions }) ?? undefined
        : undefined;
      onApproval?.({
        id: String(msg.id || ''),
        url: '/api/session/new',
        kind: msg.kind === 'question' && questions ? 'question' : msg.kind === 'file' ? 'file' : msg.kind === 'tool' ? 'tool' : msg.kind === 'plan' ? 'plan' : 'command',
        title: String(msg.title || approvalTitle),
        command: typeof msg.command === 'string' ? msg.command : undefined,
        cwd: typeof msg.cwd === 'string' ? msg.cwd : undefined,
        reason: typeof msg.reason === 'string' ? msg.reason : undefined,
        body: typeof msg.body === 'string' ? msg.body : undefined,
        questions,
        availableDecisions: Array.isArray(msg.availableDecisions)
          ? msg.availableDecisions.filter((decision: unknown): decision is ApprovalUiDecision => (
            decision === 'allow' || decision === 'allow_always' || decision === 'approve_all' || decision === 'allow_session_injections'
            || decision === 'deny' || decision === 'reply_in_chat'
          ))
          : undefined,
      });
    } else if (msg.type === 'done') {
      // The final `done` is authoritative for the ids, but the loop can emit
      // several (one per turn) — keep the latest so a /goal run resolves to its
      // final session id.
      const reply = String(msg.reply || '');
      observed.result = {
        reply,
        sessionId: String(msg.sessionId || ''),
        slug: String(msg.slug || ''),
      };
      onStream?.({ type: 'done', reply, model: normalizeTurnModel(msg.model), sessionId: msg.sessionId, slug: msg.slug });
    } else if (msg.type === 'error') {
      throw Object.assign(new Error(msg.error || 'Send failed'), {
        code: typeof msg.code === 'string' ? msg.code : undefined,
        diagnosticContext: msg.diagnosticContext,
        strandedSession: strandedSessionIdentity(msg),
      });
    } else if (msg.type === 'auth_required') {
      throw Object.assign(new Error(msg.error || 'CLI login required'), {
        code: typeof msg.code === 'string' ? msg.code : undefined,
        loginCommand: typeof msg.loginCommand === 'string' ? msg.loginCommand : undefined,
      });
    } else {
      onStream?.(msg);
    }
  });
  const result = observed.result;
  const adoption = observed.adoption;
  if (!result) {
    if (stopped) throw Object.assign(new Error('Stopped by user'), { stopped: true, strandedSession: stoppedSession });
    throw new Error('Session creation ended without a result');
  }
  if (adoption && (adoption.sessionId !== result.sessionId || adoption.slug !== result.slug)) {
    throw new Error('The fork adoption identity does not match the completed session.');
  }
  return { ...result, ...(adoption ? { adoption } : {}) };
}
