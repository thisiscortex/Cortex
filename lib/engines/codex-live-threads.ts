/**
 * Which Cortex-owned Codex app-server connection currently holds each thread.
 *
 * Codex keeps a thread's background terminals (unified exec processes that
 * outlived their first yield) inside the app-server process running it, and
 * only that connection can list or terminate them
 * (`thread/backgroundTerminals/*`) or receive their output
 * (`item/commandExecution/outputDelta`, which keeps streaming after the turn
 * ends). The registry also keeps a bounded output tail per command item.
 */

export interface LiveCodexThreadConnection {
  isAlive(): boolean;
  request(method: string, params: any): Promise<any>;
  addNotificationTap(tap: (method: string, params: any) => void): () => void;
  whenExited(): Promise<void>;
}

interface LiveThreadEntry {
  connection: LiveCodexThreadConnection;
  /** Output tail by command item id, oldest item first. */
  outputs: Map<string, string>;
  untap: () => void;
}

declare global {
  // Next route bundles load separate module copies; keep one process-wide map.
  // eslint-disable-next-line no-var
  var __cortexCodexLiveThreads: Map<string, LiveThreadEntry> | undefined;
}

const OUTPUT_TAIL_CHARS = 16 * 1024;
const MAX_OUTPUT_ITEMS = 32;
const liveThreads = globalThis.__cortexCodexLiveThreads ??= new Map<string, LiveThreadEntry>();

function forget(threadId: string, entry: LiveThreadEntry): void {
  if (liveThreads.get(threadId) !== entry) return;
  entry.untap();
  liveThreads.delete(threadId);
}

function appendOutput(entry: LiveThreadEntry, threadId: string, params: any): void {
  if (params?.threadId !== threadId || typeof params?.itemId !== 'string' || typeof params?.delta !== 'string') return;
  const previous = entry.outputs.get(params.itemId) ?? '';
  entry.outputs.delete(params.itemId);
  entry.outputs.set(params.itemId, (previous + params.delta).slice(-OUTPUT_TAIL_CHARS));
  while (entry.outputs.size > MAX_OUTPUT_ITEMS) entry.outputs.delete(entry.outputs.keys().next().value!);
}

/** Record that `connection` runs `threadId`; forgotten when it exits or another connection takes the thread. */
export function trackLiveCodexThread(threadId: string, connection: LiveCodexThreadConnection): void {
  const current = liveThreads.get(threadId);
  if (current?.connection === connection) return;
  if (current) forget(threadId, current);
  const entry: LiveThreadEntry = { connection, outputs: new Map(), untap: () => {} };
  entry.untap = connection.addNotificationTap((method, params) => {
    if (method === 'item/commandExecution/outputDelta') appendOutput(entry, threadId, params);
  });
  liveThreads.set(threadId, entry);
  connection.whenExited().catch(() => {}).finally(() => forget(threadId, entry));
}

/** The live connection holding `threadId`, or null when no Cortex-owned app-server has it. */
export function liveCodexThreadConnection(threadId: string): LiveCodexThreadConnection | null {
  const entry = liveThreads.get(threadId);
  if (!entry) return null;
  if (entry.connection.isAlive()) return entry.connection;
  forget(threadId, entry);
  return null;
}

/** Output streamed for one command item since this connection took the thread. */
export function liveCodexCommandOutput(threadId: string, itemId: string): string | undefined {
  const entry = liveThreads.get(threadId);
  return entry?.connection.isAlive() ? entry.outputs.get(itemId) : undefined;
}
