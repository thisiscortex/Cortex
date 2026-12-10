import { execFile, spawn, type ChildProcess } from 'child_process';
import { interruptErrorFromSignal } from './interrupt-registry';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import type {
  NativeSteerTarget,
  PermissionMode,
  ReasoningLevel,
  RunTurnControlCallbacks,
  SteeringInput,
  TurnStreamEvent,
} from './engines/types';

const CLIENT_INFO = {
  name: 'cortex',
  title: 'Cortex',
  version: process.env.npm_package_version || '1.0.0',
};

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: any;
  result?: any;
  error?: { code?: number; message?: string; data?: unknown };
}

export interface GrokAcpTurnInput {
  binPath: string;
  cwd: string;
  sessionId?: string;
  prompt: string;
  systemPrompt?: string;
  model?: string;
  reasoning?: ReasoningLevel;
  permissionMode?: PermissionMode;
  onDelta?: (delta: string) => void;
  onEvent?: (event: TurnStreamEvent) => void;
  control?: RunTurnControlCallbacks;
  signal?: AbortSignal;
  env?: Record<string, string | undefined>;
}

export interface GrokAcpTurnResult {
  sessionId: string;
  reply: string;
}

interface QueuedGrokSteer {
  input: SteeringInput;
  resolve: () => void;
  reject: (error: Error) => void;
}

/**
 * Runs an interactive Grok turn over ACP. Unlike `grok --prompt-file`, ACP
 * keeps stdin open and exposes `session/cancel` + `session/prompt`, allowing a
 * steering message to cancel only the active prompt and continue in the same
 * resident session. The Grok process itself is not killed during steering.
 */
export async function runGrokAcpTurn({
  binPath,
  cwd,
  sessionId: resumeId,
  prompt,
  systemPrompt,
  model,
  reasoning,
  permissionMode,
  onDelta,
  onEvent,
  control,
  signal,
  env,
}: GrokAcpTurnInput): Promise<GrokAcpTurnResult> {
  const client = new GrokAcpClient(binPath, cwd, { model, reasoning, env });
  let activeSessionId = '';
  let nativeTarget: NativeSteerTarget | undefined;
  let promptRunning = false;
  let acceptingSteer = true;
  let discardCancelledPromptUpdates = false;
  const steerQueue: QueuedGrokSteer[] = [];
  const acceptedSteerIds = new Set<string>();
  let scheduledSteer: QueuedGrokSteer | undefined;

  let reply = '';
  let pendingThinking = '';
  let messageStarted = false;

  const flushThinking = () => {
    if (!pendingThinking) return;
    onEvent?.({ type: 'thinking', text: pendingThinking });
    pendingThinking = '';
  };
  const resetPromptOutput = () => {
    reply = '';
    pendingThinking = '';
    messageStarted = false;
    discardCancelledPromptUpdates = false;
  };

  client.onNotification((method, params) => {
    if (method !== 'session/update' || params?.sessionId !== activeSessionId) return;
    if (discardCancelledPromptUpdates) return;
    const update = params?.update;
    if (!update || typeof update !== 'object') return;

    const kind = stringValue(update.sessionUpdate);
    if (kind === 'agent_thought_chunk') {
      const text = contentText(update.content);
      if (text) pendingThinking += text;
      return;
    }
    if (kind === 'agent_message_chunk') {
      const text = contentText(update.content);
      if (!text) return;
      flushThinking();
      if (!messageStarted) {
        onEvent?.({ type: 'message' });
        messageStarted = true;
      }
      reply += text;
      onDelta?.(text);
      return;
    }
    if (kind === 'tool_call') {
      flushThinking();
      const tool = toolEventFromUpdate(update);
      if (tool) onEvent?.(tool);
    }
  });

  let rejectAbort!: (error: Error) => void;
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  // The promise is also raced below; this handler prevents a pre-initialization
  // abort from briefly surfacing as an unhandled rejection.
  aborted.catch(() => {});
  const onAbort = () => {
    if (activeSessionId) client.notify('session/cancel', { sessionId: activeSessionId });
    rejectAbort(interruptErrorFromSignal(signal));
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  const request = <T = any>(method: string, params: any): Promise<T> => Promise.race([
    client.request(method, params),
    client.whenClosed(),
    aborted,
  ]) as Promise<T>;

  try {
    await request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: CLIENT_INFO,
    });

    const sessionParams = {
      cwd,
      mcpServers: [],
      ...(systemPrompt ? { _meta: { rules: systemPrompt } } : {}),
    };
    const session = resumeId
      ? await request('session/load', { sessionId: resumeId, ...sessionParams })
      : await request('session/new', sessionParams);
    activeSessionId = stringValue(session?.sessionId) || resumeId || '';
    if (!activeSessionId) throw httpError('Grok ACP returned no session id.', 502);

    // ACP exposes the same native mode state as the TUI. Explicitly set it on
    // every run so leaving Cortex plan mode also clears a persisted Grok plan.
    await request('session/set_mode', {
      sessionId: activeSessionId,
      modeId: permissionMode === 'plan' ? 'plan' : 'agent',
    });

    nativeTarget = {
      threadId: activeSessionId,
      providerTurnId: `grok-acp:${activeSessionId}`,
      steer(input) {
        if (!acceptingSteer) throw httpError('The Grok turn is no longer steerable.', 409);
        if (acceptedSteerIds.has(input.clientMessageId)) return Promise.resolve();
        acceptedSteerIds.add(input.clientMessageId);
        return new Promise<void>((resolve, reject) => {
          steerQueue.push({ input, resolve, reject });

          // Preserve reasoning emitted before the interjection, then discard
          // late chunks from the prompt being cancelled so they cannot render
          // below the newly inserted user steering row.
          flushThinking();
          discardCancelledPromptUpdates = true;
          if (promptRunning) client.notify('session/cancel', { sessionId: activeSessionId });
        });
      },
    };

    control?.onSessionIdentified?.(activeSessionId);
    control?.onNativeSteerReady?.(nativeTarget);
    control?.onSessionResumable?.(activeSessionId);

    let nextPrompt = prompt;
    for (;;) {
      if (signal?.aborted) throw interruptErrorFromSignal(signal);

      // A steer accepted during ACP/session startup replaces the prompt before
      // it is ever submitted. Later steers cancel the active prompt below.
      if (!scheduledSteer) scheduledSteer = steerQueue.shift();
      if (scheduledSteer) nextPrompt = scheduledSteer.input.message;

      resetPromptOutput();
      promptRunning = true;
      const promptRequest = request<any>('session/prompt', {
        sessionId: activeSessionId,
        prompt: [{ type: 'text', text: nextPrompt }],
      });
      // A native steer is "applied" only once its replacement prompt has been
      // written to the resident ACP session. Until then the registry keeps the
      // transition locked, preventing a second Enter press from overtaking and
      // dropping the first steering message.
      scheduledSteer?.resolve();
      scheduledSteer = undefined;
      // More than one rapid steering message can arrive between prompt loops.
      // If another is already queued, cancel this just-submitted prompt too.
      if (steerQueue.length > 0) {
        discardCancelledPromptUpdates = true;
        client.notify('session/cancel', { sessionId: activeSessionId });
      }

      const result = await promptRequest;
      promptRunning = false;

      scheduledSteer = steerQueue.shift();
      if (scheduledSteer) {
        nextPrompt = scheduledSteer.input.message;
        continue;
      }

      if (result?.stopReason === 'cancelled') {
        if (signal?.aborted) throw interruptErrorFromSignal(signal);
        throw httpError('Grok cancelled the active prompt without applying a steering message.', 502);
      }

      acceptingSteer = false;
      flushThinking();
      return { sessionId: activeSessionId, reply: reply.trim() };
    }
  } finally {
    acceptingSteer = false;
    promptRunning = false;
    const closedError = httpError('The Grok turn ended before the steering message could be applied.', 409);
    scheduledSteer?.reject(closedError);
    scheduledSteer = undefined;
    for (const queued of steerQueue.splice(0)) queued.reject(closedError);
    signal?.removeEventListener('abort', onAbort);
    control?.onNativeSteerClosed?.(nativeTarget);
    await client.close();
  }
}

export async function compactGrokAcpTurn({
  binPath,
  binArgsPrefix,
  cwd,
  sessionId,
  focus,
  signal,
  env,
}: {
  binPath: string;
  binArgsPrefix?: readonly string[];
  cwd: string;
  sessionId: string;
  focus?: string;
  signal?: AbortSignal;
  env?: Record<string, string | undefined>;
}): Promise<{ sessionId: string }> {
  const client = new GrokAcpClient(binPath, cwd, { env, binArgsPrefix });
  let activeSessionId = '';
  let rejectAbort!: (error: Error) => void;
  const aborted = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  aborted.catch(() => {});
  const onAbort = () => {
    if (activeSessionId) client.notify('session/cancel', { sessionId: activeSessionId });
    rejectAbort(interruptErrorFromSignal(signal));
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  const request = <T = any>(method: string, params: any): Promise<T> => Promise.race([
    client.request(method, params),
    client.whenClosed(),
    aborted,
  ]) as Promise<T>;

  try {
    const init = await request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: CLIENT_INFO,
    });
    if (!grokSupportsCompactCommand(init)) {
      throw Object.assign(new Error('This Grok CLI does not advertise its native context-compaction command.'), {
        status: 501,
        code: 'context_compaction_unsupported',
      });
    }
    const session = await request('session/load', {
      sessionId,
      cwd,
      mcpServers: [],
    });
    activeSessionId = stringValue(session?.sessionId) || sessionId;
    const command = focus?.trim() ? `/compact ${focus.trim()}` : '/compact';
    const result = await request<any>('session/prompt', {
      sessionId: activeSessionId,
      prompt: [{ type: 'text', text: command }],
    });
    if (result?.stopReason === 'cancelled') {
      throw httpError('Grok cancelled context compression.', 502);
    }
    return { sessionId: activeSessionId };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await client.close();
  }
}

export function grokSupportsCompactCommand(value: unknown): boolean {
  const commands = (value as any)?._meta?.availableCommands || (value as any)?.availableCommands;
  return Array.isArray(commands) && commands.some((command: any) => (
    command === 'compact' || command?.name === 'compact' || command?.command === 'compact'
  ));
}

class GrokAcpClient {
  private readonly proc: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private buffer = '';
  private stderr = '';
  private notificationHandler: ((method: string, params: any) => void) | null = null;
  private closed = false;
  private rejectClosed!: (error: Error) => void;
  private readonly closedPromise: Promise<never>;
  private killTimer: NodeJS.Timeout | undefined;
  private terminationStarted = false;
  private exited = false;
  private resolveExited!: () => void;
  private readonly exitedPromise: Promise<void>;

  constructor(
    binPath: string,
    cwd: string,
    options: {
      model?: string;
      reasoning?: ReasoningLevel;
      env?: Record<string, string | undefined>;
      binArgsPrefix?: readonly string[];
    },
  ) {
    const isWin = process.platform === 'win32';
    const args = [...(options.binArgsPrefix || []), 'agent'];
    if (options.model && options.model !== 'default') args.push('--model', options.model);
    if (options.reasoning && options.reasoning !== 'none') args.push('--reasoning-effort', options.reasoning);
    args.push('--always-approve', 'stdio');

    this.proc = spawn(binPath, args, {
      cwd,
      env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({
        ...process.env,
        ...options.env,
        GROK_DISABLE_AUTOUPDATER: '1',
        GROK_CLAUDE_MCPS_ENABLED: 'false',
        GROK_CURSOR_MCPS_ENABLED: 'false',
        NO_COLOR: '1',
      })),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: !isWin,
      windowsHide: true,
    });

    this.closedPromise = new Promise((_, reject) => { this.rejectClosed = reject; });
    this.exitedPromise = new Promise((resolve) => { this.resolveExited = resolve; });
    this.closedPromise.catch(() => {});
    this.proc.stdout!.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      this.drain();
    });
    this.proc.stderr!.on('data', (chunk: Buffer) => { this.stderr += chunk.toString('utf8'); });
    this.proc.on('close', (code) => {
      this.exited = true;
      this.resolveExited();
      this.handleClose(code);
    });
    this.proc.on('error', (error) => {
      this.exited = true;
      this.resolveExited();
      this.fail(Object.assign(error, { status: 500 }));
    });
  }

  request(method: string, params: any): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: any): void {
    this.write({ jsonrpc: '2.0', method, params });
  }

  onNotification(handler: (method: string, params: any) => void): void {
    this.notificationHandler = handler;
  }

  whenClosed(): Promise<never> {
    return this.closedPromise;
  }

  async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      const error = httpError('Grok ACP connection closed.', 502);
      for (const { reject } of this.pending.values()) reject(error);
      this.pending.clear();
    }

    const pid = this.proc.pid;
    if (!this.exited && !this.terminationStarted) {
      this.terminationStarted = true;
      if (process.platform === 'win32') {
        if (pid) execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
        try { this.proc.kill(); } catch { /* already gone */ }
      } else {
        try {
          if (pid) process.kill(-pid, 'SIGTERM');
          else this.proc.kill('SIGTERM');
        } catch {
          try { this.proc.kill('SIGTERM'); } catch { /* already gone */ }
        }
      }
    }

    if (!this.exited && process.platform !== 'win32' && !this.killTimer) {
      this.killTimer = setTimeout(() => {
        try {
          if (pid) process.kill(-pid, 'SIGKILL');
          else this.proc.kill('SIGKILL');
        } catch {
          try { this.proc.kill('SIGKILL'); } catch { /* already gone */ }
        }
      }, 2000);
      this.killTimer.unref?.();
    }

    if (this.exited) return;
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      this.exitedPromise,
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, 2500);
        timeout.unref?.();
      }),
    ]);
    if (timeout) clearTimeout(timeout);
  }

  private write(message: JsonRpcMessage): void {
    if (this.closed) return;
    try {
      this.proc.stdin!.write(`${JSON.stringify(message)}\n`);
    } catch (error) {
      this.fail(Object.assign(error as Error, { status: 500 }));
    }
  }

  private drain(): void {
    let newline: number;
    while ((newline = this.buffer.indexOf('\n')) !== -1) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      if (!line.trim()) continue;
      let message: JsonRpcMessage;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      this.dispatch(message);
    }
  }

  private dispatch(message: JsonRpcMessage): void {
    if (message.id !== undefined && !message.method) {
      const id = Number(message.id);
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      if (message.error) request.reject(rpcError(message.error));
      else request.resolve(message.result);
      return;
    }

    if (message.id !== undefined && message.method) {
      this.handleServerRequest(message);
      return;
    }
    if (message.method) this.notificationHandler?.(message.method, message.params);
  }

  private handleServerRequest(message: JsonRpcMessage): void {
    if (message.id === undefined || !message.method) return;
    if (message.method === 'session/request_permission') {
      const options = Array.isArray(message.params?.options) ? message.params.options : [];
      const selected = options.find((option: any) => option?.kind === 'allow_always')
        || options.find((option: any) => option?.kind === 'allow_once')
        || options[0];
      if (selected?.optionId) {
        this.write({
          jsonrpc: '2.0',
          id: message.id,
          result: { outcome: { outcome: 'selected', optionId: selected.optionId } },
        });
      } else {
        this.write({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'cancelled' } } });
      }
      return;
    }

    this.write({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: `Unsupported Grok ACP request: ${message.method}` },
    });
  }

  private handleClose(code: number | null): void {
    if (this.killTimer) clearTimeout(this.killTimer);
    if (this.closed) return;
    const detail = stripAnsi(this.stderr).trim().slice(-1200)
      || `Grok ACP exited with code ${code}`;
    this.fail(httpError(detail, code === 0 ? 502 : 500));
  }

  private fail(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
    this.rejectClosed(error);
  }
}

function toolEventFromUpdate(update: any): TurnStreamEvent | null {
  const name = stringValue(update?._meta?.toolName)
    || stringValue(update?.title)
    || stringValue(update?.kind)
    || 'tool';
  const input = update?.rawInput ?? update?.input ?? update?._meta?.input;
  return { type: 'tool', name, ...(input === undefined ? {} : { input }) };
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  return stringValue((content as any)?.text) || '';
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function rpcError(error: { code?: number; message?: string; data?: unknown }): Error {
  const detail = error.message
    || (error.data === undefined ? '' : stableJson(error.data))
    || `Grok ACP error ${error.code ?? ''}`.trim();
  return httpError(detail, error.code === -32601 ? 501 : 502);
}

function httpError(message: string, status: number): Error {
  return Object.assign(new Error(message), { status });
}

function stableJson(value: unknown): string {
  try { return JSON.stringify(value) || ''; } catch { return ''; }
}

function stripAnsi(value: string): string {
  return value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '');
}
