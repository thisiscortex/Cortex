// Operations an agent started that wait for the user's approval or take long:
// the tool returns an id at once and reads the outcome later, so an approval
// card or a native build never holds an MCP request open.

import crypto from 'node:crypto';

export type MiniAppOperationState = 'awaiting_approval' | 'running' | 'succeeded' | 'failed';

export interface MiniAppOperation {
  id: string;
  action: string;
  /** The chat that asked: only it may read the outcome. */
  sessionId: string;
  state: MiniAppOperationState;
  result: unknown;
  error: { code: string; message: string } | null;
  createdAt: number;
  updatedAt: number;
}

const KEEP_MS = 60 * 60_000;

declare global {
  // eslint-disable-next-line no-var
  var __cortexMiniAppOperations: Map<string, MiniAppOperation> | undefined;
}

const operations = () => (globalThis.__cortexMiniAppOperations ||= new Map<string, MiniAppOperation>());

export function createOperation(action: string, sessionId: string): MiniAppOperation {
  const now = Date.now();
  for (const [id, old] of operations()) if (now - old.updatedAt > KEEP_MS) operations().delete(id);
  const operation: MiniAppOperation = { id: crypto.randomUUID(), action, sessionId, state: 'awaiting_approval', result: null, error: null, createdAt: now, updatedAt: now };
  operations().set(operation.id, operation);
  return operation;
}

export function updateOperation(operation: MiniAppOperation, patch: Partial<Pick<MiniAppOperation, 'state' | 'result' | 'error'>>): void {
  Object.assign(operation, patch, { updatedAt: Date.now() });
}

export async function readOperation(id: string, sessionId: string, waitMs = 0): Promise<MiniAppOperation | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    const operation = operations().get(id);
    if (!operation || operation.sessionId !== sessionId) return null;
    if (operation.state === 'succeeded' || operation.state === 'failed' || Date.now() >= deadline) return { ...operation };
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
