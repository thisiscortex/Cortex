import type { EngineKind } from './engines/types';
import { contextOperationKey } from './context-compaction';

declare global {
  // eslint-disable-next-line no-var
  var __cortexContextCompactions: Set<string> | undefined;
}

const activeCompactions = globalThis.__cortexContextCompactions || new Set<string>();
globalThis.__cortexContextCompactions = activeCompactions;

export function isContextCompactionActive(provider: EngineKind, sessionId: string): boolean {
  return activeCompactions.has(contextOperationKey(provider, sessionId));
}

export function acquireContextCompaction(provider: EngineKind, sessionId: string): () => void {
  const key = contextOperationKey(provider, sessionId);
  if (activeCompactions.has(key)) {
    throw Object.assign(new Error('Context compression is already running for this session.'), {
      status: 409,
      code: 'context_compaction_in_progress',
    });
  }
  activeCompactions.add(key);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeCompactions.delete(key);
  };
}
