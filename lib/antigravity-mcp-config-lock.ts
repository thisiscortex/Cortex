type LockState = { queue: Promise<void>; pendingTurns: number; overlay?: { read(): string; mutate<T>(operation: () => T): T } };
// Next route bundles/hot reload can load separate copies of this module.
// Keep one host-process lock across the session and user-MCP routes.
const host = globalThis as typeof globalThis & { __cortexAntigravityMcpConfigLock?: LockState };
const state = host.__cortexAntigravityMcpConfigLock ??= { queue: Promise.resolve(), pendingTurns: 0 };

// Shared by temporary turn injection and host-side user MCP mutations.
export async function acquireAntigravityMcpConfig(): Promise<() => void> {
  state.pendingTurns++;
  const previous = state.queue;
  let release!: () => void;
  state.queue = new Promise<void>((resolve) => { release = resolve; });
  await previous;
  return () => { state.pendingTurns--; release(); };
}

export function assertAntigravityMcpConfigIdle(): void {
  if (state.pendingTurns) throw new Error('Antigravity is using its MCP configuration. Finish or stop the active turn, then retry.');
}

export function setAntigravityPersistentConfigOverlay(overlay: LockState['overlay']): void { state.overlay = overlay; }
export function antigravityPersistentConfigText(): string | null { return state.overlay?.read() ?? null; }
export function mutateAntigravityPersistentConfig<T>(operation: () => T): T {
  if (state.overlay) return state.overlay.mutate(operation);
  assertAntigravityMcpConfigIdle();
  return operation();
}
