import { EventEmitter } from 'events';
import os from 'os';
import path from 'path';
import { PassThrough } from 'stream';
import WebSocket from 'ws';

/**
 * The Codex app-server daemon's control socket. It is a Unix socket that
 * speaks WebSocket framing, one JSON-RPC message per frame (raw JSON lines get
 * no reply). Verified against codex-cli 0.162/0.163.
 */

const CONNECT_TIMEOUT_MS = 3_000;
const CALL_TIMEOUT_MS = 8_000;

/** Fallback when `codex app-server daemon version` has not reported one yet. */
export function defaultDaemonSocketPath(): string {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return path.join(codexHome, 'app-server-control', 'app-server-control.sock');
}

function openSocket(socketPath: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws+unix://${socketPath}:/`, { handshakeTimeout: CONNECT_TIMEOUT_MS });
    const onError = (error: Error) => { ws.removeAllListeners(); reject(error); };
    ws.once('error', onError);
    ws.once('open', () => { ws.off('error', onError); resolve(ws); });
  });
}

type NotificationHandler = (method: string, params: unknown) => void;

/** A short-lived JSON-RPC connection for status, pairing and device queries. */
export class DaemonRpc {
  private nextId = 1;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private onNotification: NotificationHandler | null = null;

  private constructor(private readonly ws: WebSocket) {
    ws.on('message', (raw) => this.dispatch(String(raw)));
    ws.on('close', () => this.failAll(new Error('Codex daemon connection closed')));
    ws.on('error', (error) => this.failAll(error));
  }

  static async connect(socketPath: string, onNotification?: NotificationHandler): Promise<DaemonRpc> {
    const rpc = new DaemonRpc(await openSocket(socketPath));
    rpc.onNotification = onNotification ?? null;
    try {
      // remoteControl/* methods are gated behind the experimental API.
      await rpc.call('initialize', { clientInfo: { name: 'cortex-remote-control', title: 'Cortex', version: '1' }, capabilities: { experimentalApi: true } });
      rpc.ws.send(JSON.stringify({ jsonrpc: '2.0', method: 'initialized' }));
      return rpc;
    } catch (error) {
      rpc.close();
      throw error;
    }
  }

  call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Codex daemon did not answer ${method}`));
      }, CALL_TIMEOUT_MS);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value as T); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    });
  }

  close(): void {
    try { this.ws.close(); } catch { /* already closed */ }
  }

  private dispatch(raw: string): void {
    let message: { id?: number; method?: string; params?: unknown; result?: unknown; error?: { message?: string } };
    try { message = JSON.parse(raw); } catch { return; }
    if (message.id !== undefined && message.method === undefined) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message || 'Codex daemon request failed'));
      else entry.resolve(message.result);
      return;
    }
    // This client never registers turn handlers, so server requests cannot target it.
    if (message.method && message.id === undefined) this.onNotification?.(message.method, message.params);
  }

  private failAll(error: Error): void {
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
  }
}

/** One RPC on a fresh connection, closed afterwards. */
export async function daemonCall<T = unknown>(socketPath: string, method: string, params: Record<string, unknown> = {}): Promise<T> {
  const rpc = await DaemonRpc.connect(socketPath);
  try {
    return await rpc.call<T>(method, params);
  } finally {
    rpc.close();
  }
}

/**
 * Presents a daemon connection as the child-process surface `AppServerClient`
 * drives (newline-delimited JSON on stdin/stdout), so a turn routed through
 * the daemon reuses the exact JSON-RPC, approval and tool handling of a
 * spawned app-server.
 *
 * `kill()` only closes this connection. It never stops the daemon or its
 * threads; callers must interrupt a turn explicitly before closing.
 */
export interface DaemonProcessAdapter extends EventEmitter {
  readonly stdin: PassThrough;
  readonly stdout: PassThrough;
  readonly stderr: PassThrough;
  readonly pid: undefined;
  killed: boolean;
  exitCode: number | null;
  kill(signal?: NodeJS.Signals | number): boolean;
}

export async function connectDaemonProcess(socketPath: string): Promise<DaemonProcessAdapter> {
  const ws = await openSocket(socketPath);
  const proc = new EventEmitter() as DaemonProcessAdapter;
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  Object.assign(proc, { stdin, stdout, stderr, pid: undefined, killed: false, exitCode: null });

  let pendingInput = '';
  stdin.on('data', (chunk: Buffer) => {
    pendingInput += chunk.toString();
    let index: number;
    while ((index = pendingInput.indexOf('\n')) !== -1) {
      const line = pendingInput.slice(0, index);
      pendingInput = pendingInput.slice(index + 1);
      if (line.trim() && ws.readyState === WebSocket.OPEN) ws.send(line);
    }
  });
  ws.on('message', (raw) => { stdout.write(`${String(raw)}\n`); });
  ws.on('error', (error) => { stderr.write(`${error.message}\n`); });
  ws.once('close', () => {
    proc.exitCode = 0;
    // Let queued stdout frames reach the reader before the close is reported.
    setImmediate(() => proc.emit('close', 0));
  });
  proc.kill = () => {
    proc.killed = true;
    try { ws.close(); } catch { /* already closed */ }
    return true;
  };
  return proc;
}
