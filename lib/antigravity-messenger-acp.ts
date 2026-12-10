import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { interruptErrorFromSignal } from './interrupt-registry';
import { scrubLocalConciergeProviderEnvironment } from './local-concierge/mcp';
import { scrubMetaApiSecrets } from './meta-model-api/config';
import { AGY_NO_AUTO_UPDATE_ENV } from './paths';
import { withRuntimeMemory } from './browser-memory';
import type { WhatsAppProviderTurnScope } from './messengers/provider-adapters';

interface JsonRpcMessage {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: any;
  result?: any;
  error?: { code?: number; message?: string; data?: unknown };
}

export interface AntigravityMessengerTurnInput {
  binPath: string;
  cwd: string;
  readDirs: string[];
  sessionId?: string;
  prompt: string;
  systemPrompt: string;
  scope: WhatsAppProviderTurnScope;
  signal?: AbortSignal;
  argsPrefix?: string[];
  appDataDir?: string;
  geminiDir?: string;
  model?: string;
  clientInfo?: { name: string; title: string; version: string };
}

export interface AntigravityMessengerTurnResult {
  sessionId: string;
  reply: string;
}

function canonical(value: string): string {
  try { return fs.realpathSync(value); } catch {
    const parent = path.dirname(value);
    try { return path.join(fs.realpathSync(parent), path.basename(value)); } catch { return path.resolve(value); }
  }
}

function inside(root: string, target: string): boolean {
  const relative = path.relative(canonical(root), canonical(target));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function collectPathHints(value: unknown, cwd: string, output: string[] = [], depth = 0): string[] {
  if (!value || depth > 5) return output;
  if (Array.isArray(value)) {
    for (const item of value) collectPathHints(item, cwd, output, depth + 1);
    return output;
  }
  if (typeof value !== 'object') return output;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string' && /^(?:path|file|target|file_path|target_file|directory|dir)$/i.test(key)) {
      output.push(path.isAbsolute(item) ? item : path.resolve(cwd, item));
    } else if (typeof item === 'object') collectPathHints(item, cwd, output, depth + 1);
  }
  return output;
}

export function antigravityMessengerPermission(
  scope: WhatsAppProviderTurnScope,
  cwd: string,
  params: unknown,
): 'allow' | 'deny' {
  if (scope !== 'company' || !params || typeof params !== 'object') return 'deny';
  const value = params as Record<string, any>;
  const tool = value.toolCall ?? value.tool_call ?? value.request ?? value;
  const input = tool?.input ?? tool?.arguments ?? tool?.params ?? {};
  const command = stringValue(tool?.command) || stringValue(input?.command) || stringValue(input?.cmd);
  if (command) return 'deny';
  const name = [value.title, tool?.title, tool?.name, tool?.kind]
    .map(stringValue).find(Boolean)?.toLowerCase() || '';
  if (!/(?:read|write|edit|file|grep|glob|search|list)/.test(name)) return 'deny';
  const paths = collectPathHints({ tool, input }, cwd);
  return paths.length > 0 && paths.every((target) => inside(cwd, target)) ? 'allow' : 'deny';
}

function contentText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(contentText).filter(Boolean).join('\n');
  if (!value || typeof value !== 'object') return '';
  const item = value as Record<string, unknown>;
  return stringValue(item.text) || stringValue(item.content);
}

function pickPermissionOption(options: any[], decision: 'allow' | 'deny'): string | null {
  const kinds = decision === 'allow'
    ? ['allow_once', 'allow_always']
    : ['reject_once', 'deny', 'reject_always', 'cancel'];
  for (const kind of kinds) {
    const option = options.find((candidate) => stringValue(candidate?.kind) === kind);
    if (option?.optionId) return option.optionId;
  }
  const fallback = options.find((candidate) => decision === 'allow'
    ? /allow/i.test(stringValue(candidate?.kind) || stringValue(candidate?.label))
    : /reject|deny|cancel/i.test(stringValue(candidate?.kind) || stringValue(candidate?.label)));
  return fallback?.optionId || null;
}

class AcpClient {
  private child: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private buffer = '';
  private stderr = '';
  private closed = false;
  private rejectClosed!: (error: Error) => void;
  private closedPromise: Promise<never>;
  private notification?: (method: string, params: any) => void;

  constructor(private input: AntigravityMessengerTurnInput) {
    const args = [
      ...(input.argsPrefix || []), 'acp', '--stdio', '--sandbox', '--process-per-session',
      '--include-default-customizations=false', '--disable-telemetry',
      ...(input.appDataDir ? ['--app-data-dir', input.appDataDir] : []),
      ...(input.geminiDir ? ['--gemini-dir', input.geminiDir] : []),
      ...input.readDirs.flatMap((dir) => ['--add-dir', dir]),
    ];
    this.child = spawn(input.binPath, args, {
      cwd: input.cwd,
      env: scrubLocalConciergeProviderEnvironment(scrubMetaApiSecrets({
        ...process.env, ...AGY_NO_AUTO_UPDATE_ENV,
        CORTEX_BROWSER_CAPABILITY_SECRET: undefined,
      })),
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    this.closedPromise = new Promise<never>((_resolve, reject) => { this.rejectClosed = reject; });
    this.closedPromise.catch(() => {});
    this.child.stdout?.setEncoding('utf8');
    this.child.stderr?.setEncoding('utf8');
    this.child.stdout?.on('data', (chunk: string) => { this.buffer += chunk; this.drain(); });
    this.child.stderr?.on('data', (chunk: string) => { this.stderr = `${this.stderr}${chunk}`.slice(-8_000); });
    this.child.once('error', (error) => this.fail(error));
    this.child.once('close', (code) => this.fail(Object.assign(new Error(this.stderr.trim() || `Antigravity ACP exited with code ${code}`), { status: 500 })));
  }

  onNotification(handler: (method: string, params: any) => void) { this.notification = handler; }

  request(method: string, params: any): Promise<any> {
    const id = this.nextId++;
    const promise = new Promise<any>((resolve, reject) => this.pending.set(id, { resolve, reject }));
    this.write({ jsonrpc: '2.0', id, method, params });
    return promise;
  }

  notify(method: string, params: any) { this.write({ jsonrpc: '2.0', method, params }); }
  whenClosed() { return this.closedPromise; }

  async close() {
    if (this.closed) return;
    this.closed = true;
    const pid = this.child.pid;
    if (process.platform === 'win32') {
      if (pid) execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => {});
      else this.child.kill();
    } else {
      try { if (pid) process.kill(-pid, 'SIGTERM'); else this.child.kill('SIGTERM'); } catch { /* gone */ }
    }
    await Promise.race([
      new Promise<void>((resolve) => this.child.once('close', () => resolve())),
      new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
    ]);
  }

  sandboxFailure(): boolean { return /sandbox.*(?:failed|not enforced|could not)/i.test(this.stderr); }

  private write(message: object) {
    if (this.closed || !this.child.stdin?.writable) throw new Error('Antigravity ACP is closed.');
    this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private drain() {
    let newline: number;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message: JsonRpcMessage;
      try { message = JSON.parse(line); } catch { continue; }
      void this.dispatch(message);
    }
  }

  private async dispatch(message: JsonRpcMessage) {
    if (message.id !== undefined && !message.method) {
      const id = Number(message.id);
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      if (message.error) pending.reject(Object.assign(new Error(message.error.message || 'Antigravity ACP error'), { data: message.error.data }));
      else pending.resolve(message.result);
      return;
    }
    if (message.id !== undefined && message.method === 'session/request_permission') {
      const options = Array.isArray(message.params?.options) ? message.params.options : [];
      const decision = antigravityMessengerPermission(this.input.scope, this.input.cwd, message.params);
      const optionId = pickPermissionOption(options, decision);
      this.write(optionId
        ? { jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'selected', optionId } } }
        : { jsonrpc: '2.0', id: message.id, result: { outcome: { outcome: 'cancelled' } } });
      return;
    }
    if (message.id !== undefined && message.method) {
      this.write({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Unsupported Antigravity ACP request: ${message.method}` } });
      return;
    }
    if (message.method) this.notification?.(message.method, message.params);
  }

  private fail(error: Error) {
    if (this.closed) return;
    this.closed = true;
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
    this.rejectClosed(error);
  }
}

export async function runAntigravityMessengerTurn(input: AntigravityMessengerTurnInput): Promise<AntigravityMessengerTurnResult> {
  const client = new AcpClient(input);
  let sessionId = '';
  let reply = '';
  client.onNotification((method, params) => {
    if (method !== 'session/update' || (sessionId && params?.sessionId !== sessionId)) return;
    const update = params?.update;
    if (!update || typeof update !== 'object') return;
    if (stringValue(update.sessionUpdate) === 'agent_message_chunk') reply += contentText(update.content);
  });
  const aborted = new Promise<never>((_resolve, reject) => {
    const stop = () => {
      if (sessionId) client.notify('session/cancel', { sessionId });
      reject(interruptErrorFromSignal(input.signal));
    };
    if (!input.signal) return;
    if (input.signal.aborted) stop();
    else input.signal.addEventListener('abort', stop, { once: true });
  });
  aborted.catch(() => {});
  const request = (method: string, params: any) => Promise.race([client.request(method, params), client.whenClosed(), aborted]);
  try {
    await request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: input.clientInfo || { name: 'cortex-whatsapp', title: 'Cortex WhatsApp', version: process.env.npm_package_version || '1.0.0' },
    });
    const sessionParams = { cwd: input.cwd, mcpServers: [], _meta: { rules: input.systemPrompt } };
    const session: any = input.sessionId
      ? await request('session/load', { sessionId: input.sessionId, ...sessionParams })
      : await request('session/new', sessionParams);
    sessionId = stringValue(session?.sessionId) || input.sessionId || '';
    if (!sessionId) throw Object.assign(new Error('Antigravity ACP returned no session id.'), { code: 'provider_turn_failed' });
    if (input.model) await request('session/set_model', { sessionId, modelId: input.model });
    const prompt = input.systemPrompt ? withRuntimeMemory(input.prompt, input.systemPrompt) : input.prompt;
    const result: any = await request('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text: prompt }],
    });
    if (result?.stopReason === 'cancelled') throw Object.assign(new Error('Antigravity cancelled the turn.'), { code: 'provider_turn_failed' });
    if (client.sandboxFailure()) throw Object.assign(new Error('Antigravity messenger sandbox was not enforced.'), { code: 'messenger_isolation_unavailable' });
    if (!reply.trim()) throw Object.assign(new Error('Antigravity returned no reply.'), { code: 'provider_turn_failed' });
    return { sessionId, reply: reply.trim() };
  } finally {
    await client.close();
  }
}
