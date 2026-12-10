import { execFile, spawn, type ChildProcess } from 'child_process';
import {
  interruptErrorFromSignal,
} from './interrupt-registry';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { getKimiSessionState } from './kimi-store';
import type {
  ApprovalDecision,
  ApprovalRequest,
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

const KIMI_CLI_LOGIN_REQUIRED_CODE = 'KIMI_CLI_LOGIN_REQUIRED';
const KIMI_CLI_LOGIN_REQUIRED_MESSAGE =
  'Kimi Code CLI is not signed in. Sign in to Kimi from Cortex, then try again.';

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: any;
  result?: any;
  error?: { code?: number; message?: string; data?: unknown };
}

export interface KimiAvailableModel {
  id: string;
  label: string;
  contextWindow: number;
}

export interface KimiAcpStdioMcpServer {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
}

export interface KimiAcpTurnInput {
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
  onApproval?: (approval: ApprovalRequest) => Promise<ApprovalDecision>;
  control?: RunTurnControlCallbacks;
  signal?: AbortSignal;
  env?: Record<string, string | undefined>;
  mcpServers?: KimiAcpStdioMcpServer[];
}

export interface KimiAcpTurnResult {
  sessionId: string;
  reply: string;
  model?: string;
  currentModelId?: string;
  availableModels: KimiAvailableModel[];
  planMode: boolean;
}

export interface KimiAcpProbeResult {
  sessionId: string;
  currentModelId?: string;
  availableModels: KimiAvailableModel[];
  authRequired?: boolean;
  authMethods?: unknown;
}

interface QueuedKimiSteer {
  input: SteeringInput;
  resolve: () => void;
  reject: (error: Error) => void;
}

export async function probeKimiAcpSession({
  binPath,
  cwd,
  env,
}: {
  binPath: string;
  cwd: string;
  env?: Record<string, string | undefined>;
}): Promise<KimiAcpProbeResult> {
  const client = new KimiAcpClient(binPath, cwd, { env, autoApprove: true });
  const request = <T = any>(method: string, params: any): Promise<T> => Promise.race([
    client.request(method, params),
    client.whenClosed(),
  ]) as Promise<T>;

  try {
    const init = await request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: CLIENT_INFO,
    });
    const session = await request('session/new', { cwd, mcpServers: [] });
    const availableModels = availableModelsFromSession(session);
    const currentModelId = currentModelIdFromSession(session) || undefined;
    const authMethods = Array.isArray(init?.authMethods) ? init.authMethods : undefined;
    if (!availableModels.length && authMethods?.length) {
      return {
        sessionId: stringValue(session?.sessionId),
        currentModelId,
        availableModels,
        authRequired: true,
        authMethods,
      };
    }
    return {
      sessionId: stringValue(session?.sessionId),
      currentModelId,
      availableModels,
    };
  } catch (error: any) {
    if (isKimiCliLoginRequiredError(error)) {
      return {
        sessionId: '',
        currentModelId: undefined,
        availableModels: [],
        authRequired: true,
        authMethods: error?.data,
      };
    }
    throw error;
  } finally {
    await client.close();
  }
}

export async function runKimiAcpTurn({
  binPath,
  cwd,
  sessionId: resumeId,
  prompt,
  systemPrompt,
  model,
  permissionMode,
  onDelta,
  onEvent,
  onApproval,
  control,
  signal,
  env,
  mcpServers,
}: KimiAcpTurnInput): Promise<KimiAcpTurnResult> {
  const client = new KimiAcpClient(binPath, cwd, {
    env,
    onApproval,
    autoApprove: permissionMode === 'approve-all' || permissionMode === 'full' || !onApproval,
  });
  let activeSessionId = '';
  let nativeTarget: NativeSteerTarget | undefined;
  let promptRunning = false;
  let acceptingSteer = true;
  let discardCancelledPromptUpdates = false;
  let suppressOutput = false;
  const steerQueue: QueuedKimiSteer[] = [];
  const acceptedSteerIds = new Set<string>();
  let scheduledSteer: QueuedKimiSteer | undefined;

  let reply = '';
  let pendingThinking = '';
  let messageStarted = false;
  let availableModels: KimiAvailableModel[] = [];
  let currentModelId = '';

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
    if (discardCancelledPromptUpdates || suppressOutput) return;
    const update = params?.update;
    if (!update || typeof update !== 'object') return;

    const kind = stringValue(update.sessionUpdate).toLowerCase()
      || stringValue(update.type).toLowerCase()
      || stringValue(update.kind).toLowerCase();
    if (kind === 'agent_thought_chunk') {
      const text = contentText(update.content ?? update.data ?? update.text);
      if (text) pendingThinking += text;
      return;
    }
    if (kind === 'agent_message_chunk') {
      const text = contentText(update.content ?? update.data ?? update.text);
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
      return;
    }
    if (kind === 'plan') {
      const text = contentText(update.content ?? update.plan ?? update.text);
      if (text) pendingThinking += text;
    }
  });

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
    await request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: CLIENT_INFO,
    });

    const session = resumeId
      ? await request('session/resume', {
        sessionId: resumeId,
        cwd,
        mcpServers: acpMcpServers(mcpServers),
      })
      : await request('session/new', {
        cwd,
        mcpServers: acpMcpServers(mcpServers),
      });
    activeSessionId = stringValue(session?.sessionId) || resumeId || '';
    if (!activeSessionId) throw httpError('Kimi ACP returned no session id.', 502);

    availableModels = availableModelsFromSession(session);
    currentModelId = currentModelIdFromSession(session);
    if (!availableModels.length && !currentModelId) {
      throw Object.assign(new Error(KIMI_CLI_LOGIN_REQUIRED_MESSAGE), {
        status: 401,
        code: KIMI_CLI_LOGIN_REQUIRED_CODE,
      });
    }
    const desiredModel = model && model !== 'default' ? model : '';
    if (desiredModel && desiredModel !== currentModelId) {
      await request('session/set_model', { sessionId: activeSessionId, modelId: desiredModel });
      currentModelId = desiredModel;
    }

    const desiredPlanMode = permissionMode === 'plan';
    const persistedState = resumeId ? getKimiSessionState(resumeId) : null;
    const currentPlanMode = persistedState?.planMode === true;
    if (desiredPlanMode !== currentPlanMode) {
      suppressOutput = true;
      try {
        await request('session/prompt', {
          sessionId: activeSessionId,
          prompt: [{ type: 'text', text: desiredPlanMode ? '/plan on' : '/plan off' }],
        });
      } finally {
        suppressOutput = false;
        resetPromptOutput();
      }
    }

    nativeTarget = {
      threadId: activeSessionId,
      providerTurnId: `kimi-acp:${activeSessionId}`,
      steer(input) {
        if (!acceptingSteer) throw httpError('The Kimi turn is no longer steerable.', 409);
        if (acceptedSteerIds.has(input.clientMessageId)) return Promise.resolve();
        acceptedSteerIds.add(input.clientMessageId);
        return new Promise<void>((resolve, reject) => {
          steerQueue.push({ input, resolve, reject });
          flushThinking();
          discardCancelledPromptUpdates = true;
          if (promptRunning) client.notify('session/cancel', { sessionId: activeSessionId });
        });
      },
    };

    control?.onSessionIdentified?.(activeSessionId);
    control?.onNativeSteerReady?.(nativeTarget);
    control?.onSessionResumable?.(activeSessionId);

    let nextPrompt = !resumeId && systemPrompt
      ? `<system-reminder>\n${systemPrompt}\n</system-reminder>\n\n${prompt}`
      : prompt;
    for (;;) {
      if (signal?.aborted) throw interruptErrorFromSignal(signal);
      if (!scheduledSteer) scheduledSteer = steerQueue.shift();
      if (scheduledSteer) nextPrompt = scheduledSteer.input.message;

      resetPromptOutput();
      promptRunning = true;
      const promptRequest = request<any>('session/prompt', {
        sessionId: activeSessionId,
        prompt: [{ type: 'text', text: nextPrompt }],
      });
      scheduledSteer?.resolve();
      scheduledSteer = undefined;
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
        throw httpError('Kimi cancelled the active prompt without applying a steering message.', 502);
      }
      if (result?.stopReason === 'max_turn_requests') {
        throw httpError('Kimi reached its maximum step count for this turn.', 502);
      }

      acceptingSteer = false;
      flushThinking();
      return {
        sessionId: activeSessionId,
        reply: reply.trim(),
        model: currentModelId || desiredModel || undefined,
        currentModelId: currentModelId || undefined,
        availableModels,
        planMode: permissionMode === 'plan',
      };
    }
  } finally {
    acceptingSteer = false;
    promptRunning = false;
    const closedError = httpError('The Kimi turn ended before the steering message could be applied.', 409);
    scheduledSteer?.reject(closedError);
    scheduledSteer = undefined;
    for (const queued of steerQueue.splice(0)) queued.reject(closedError);
    signal?.removeEventListener('abort', onAbort);
    control?.onNativeSteerClosed?.(nativeTarget);
    await client.close();
  }
}

export async function compactKimiAcpTurn({
  binPath,
  binArgsPrefix,
  cwd,
  sessionId,
  focus,
  signal,
}: {
  binPath: string;
  binArgsPrefix?: readonly string[];
  cwd: string;
  sessionId: string;
  focus?: string;
  signal?: AbortSignal;
}): Promise<{ sessionId: string }> {
  const client = new KimiAcpClient(binPath, cwd, { autoApprove: true, binArgsPrefix });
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
    await request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: CLIENT_INFO,
    });
    const session = await request('session/resume', {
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
      throw httpError('Kimi cancelled context compression.', 502);
    }
    return { sessionId: activeSessionId };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await client.close();
  }
}

class KimiAcpClient {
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
    private readonly options: {
      env?: Record<string, string | undefined>;
      onApproval?: (approval: ApprovalRequest) => Promise<ApprovalDecision>;
      autoApprove?: boolean;
      binArgsPrefix?: readonly string[];
    } = {},
  ) {
    this.proc = spawn(binPath, [...(options.binArgsPrefix || []), 'acp'], {
      cwd,
      env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({
        ...process.env,
        ...options.env,
        KIMI_CLI_NO_AUTO_UPDATE: '1',
        NO_COLOR: '1',
      })),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });

    this.closedPromise = new Promise((_, reject) => { this.rejectClosed = reject; });
    this.exitedPromise = new Promise((resolve) => { this.resolveExited = resolve; });
    this.closedPromise.catch(() => {});
    this.proc.stdout?.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      this.drain();
    });
    this.proc.stderr?.on('data', (chunk: Buffer) => { this.stderr += chunk.toString('utf8'); });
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
      const error = httpError('Kimi ACP connection closed.', 502);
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
      }, 2_000);
      this.killTimer.unref?.();
    }

    if (this.exited) return;
    let timeout: NodeJS.Timeout | undefined;
    await Promise.race([
      this.exitedPromise,
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, 2_500);
        timeout.unref?.();
      }),
    ]);
    if (timeout) clearTimeout(timeout);
  }

  private write(message: JsonRpcMessage): void {
    if (this.closed) return;
    try {
      this.proc.stdin?.write(`${JSON.stringify(message)}\n`);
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
      void this.handleServerRequest(message);
      return;
    }
    if (message.method) this.notificationHandler?.(message.method, message.params);
  }

  private async handleServerRequest(message: JsonRpcMessage): Promise<void> {
    if (message.id === undefined || !message.method) return;
    if (message.method === 'session/request_permission') {
      const options = Array.isArray(message.params?.options) ? message.params.options : [];
      try {
        const decision = this.options.autoApprove
          ? 'allow_always'
          : await this.options.onApproval?.(approvalRequestFromPermission(message)) ?? 'allow_always';
        const optionId = pickPermissionOption(options, decision);
        if (optionId) {
          this.write({
            jsonrpc: '2.0',
            id: message.id,
            result: { outcome: { outcome: 'selected', optionId } },
          });
        } else {
          this.write({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'cancelled' } } });
        }
      } catch {
        const optionId = pickPermissionOption(options, 'deny');
        if (optionId) {
          this.write({
            jsonrpc: '2.0',
            id: message.id,
            result: { outcome: { outcome: 'selected', optionId } },
          });
        } else {
          this.write({ jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'cancelled' } } });
        }
      }
      return;
    }

    this.write({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: `Unsupported Kimi ACP request: ${message.method}` },
    });
  }

  private handleClose(code: number | null): void {
    if (this.killTimer) clearTimeout(this.killTimer);
    if (this.closed) return;
    const detail = stripAnsi(this.stderr).trim().slice(-1_200)
      || `Kimi ACP exited with code ${code}`;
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

function acpMcpServers(servers: KimiAcpStdioMcpServer[] | undefined) {
  return (servers || []).map((server) => ({
    name: server.name,
    command: server.command,
    args: server.args,
    env: Object.entries(server.env).map(([name, value]) => ({ name, value })),
    transport: 'stdio',
  }));
}

function availableModelsFromSession(session: any): KimiAvailableModel[] {
  const models = Array.isArray(session?.models?.availableModels)
    ? session.models.availableModels
    : Array.isArray(session?.availableModels)
      ? session.availableModels
      : [];
  return models.map((model: any) => {
    const id = stringValue(model?.id) || stringValue(model?.modelId) || stringValue(model?.name);
    if (!id) return null;
    return {
      id,
      label: stringValue(model?.displayName) || stringValue(model?.label) || id,
      contextWindow: numberValue(model?.maxContextSize ?? model?.max_context_size) || 262_144,
    };
  }).filter((model: KimiAvailableModel | null): model is KimiAvailableModel => !!model);
}

function currentModelIdFromSession(session: any): string {
  return stringValue(session?.models?.currentModelId)
    || stringValue(session?.currentModelId)
    || '';
}

function toolEventFromUpdate(update: any): TurnStreamEvent | null {
  const name = stringValue(update?._meta?.toolName)
    || stringValue(update?.title)
    || stringValue(update?.name)
    || stringValue(update?.kind)
    || stringValue(update?.toolCall?.name)
    || 'tool';
  const input = update?.rawInput
    ?? update?.input
    ?? update?.arguments
    ?? update?.toolCall?.input
    ?? update?.toolCall?.arguments
    ?? update?._meta?.input;
  return { type: 'tool', name, ...(input === undefined ? {} : { input }) };
}

function approvalRequestFromPermission(message: JsonRpcMessage): ApprovalRequest {
  const params = message.params ?? {};
  const toolCall = params.toolCall ?? params.tool_call ?? params.request ?? {};
  const input = toolCall.input ?? toolCall.arguments ?? toolCall.params ?? {};
  const command = stringValue(toolCall.command)
    || stringValue(input.command)
    || stringValue(input.cmd);
  const cwd = stringValue(toolCall.cwd) || stringValue(input.cwd);
  const pathHint = stringValue(toolCall.path) || stringValue(input.path) || stringValue(input.file);
  const title = stringValue(params.title)
    || stringValue(toolCall.title)
    || stringValue(toolCall.name)
    || 'Kimi is requesting permission';
  return {
    kind: command ? 'command' : pathHint ? 'file' : 'tool',
    title,
    command: command || undefined,
    cwd: cwd || undefined,
    reason: stringValue(params.reason) || undefined,
    body: contentText(params.body) || undefined,
    signature: stableJson({ toolCall, options: params.options ?? null }) || `kimi:${title}`,
    source: command ? 'provider-command' : pathHint ? 'provider-file' : 'provider-mcp',
  };
}

function pickPermissionOption(options: any[], decision: ApprovalDecision): string | null {
  const preferred = decision === 'allow_always'
    ? ['allow_always', 'allow_once']
    : decision === 'allow'
      ? ['allow_once', 'allow_always']
      : ['reject_once', 'deny', 'reject_always', 'cancel'];
  for (const kind of preferred) {
    const option = options.find((candidate: any) => stringValue(candidate?.kind) === kind);
    if (option?.optionId) return option.optionId;
  }
  const fallback = decision === 'deny'
    ? options.find((candidate: any) => /reject|deny|cancel/i.test(stringValue(candidate?.kind) || stringValue(candidate?.label)))
    : options.find((candidate: any) => /allow/i.test(stringValue(candidate?.kind) || stringValue(candidate?.label)));
  return fallback?.optionId || options[0]?.optionId || null;
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === 'string') return item;
        return stringValue((item as any)?.text) || stringValue((item as any)?.content);
      })
      .filter(Boolean)
      .join('\n');
  }
  return stringValue((content as any)?.text) || stringValue((content as any)?.content) || '';
}

function isKimiCliLoginRequiredError(error: any): boolean {
  return error?.code === KIMI_CLI_LOGIN_REQUIRED_CODE
    || error?.status === 401
    || isKimiAuthRequiredPayload(error?.data);
}

function isKimiAuthRequiredPayload(value: unknown): boolean {
  const data = value as { authMethods?: unknown } | undefined;
  return Array.isArray(data?.authMethods);
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberValue(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

function rpcError(error: { code?: number; message?: string; data?: unknown }): Error {
  if (error.code === -32000 || isKimiAuthRequiredPayload(error.data)) {
    return Object.assign(new Error(KIMI_CLI_LOGIN_REQUIRED_MESSAGE), {
      status: 401,
      code: KIMI_CLI_LOGIN_REQUIRED_CODE,
      data: error.data,
    });
  }
  const detail = error.message
    || (error.data === undefined ? '' : stableJson(error.data))
    || `Kimi ACP error ${error.code ?? ''}`.trim();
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
