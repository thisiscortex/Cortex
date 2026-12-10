import { requestActiveTurnStop } from './turn-control-registry';

// Explicit, user-initiated turn interruption — distinct from the passive
// `req.signal` fetch-abort a session switch triggers. A session switch closes
// the response stream but deliberately lets the backend turn run to completion
// in the background (so it persists and is there when you return). "Stop",
// instead, must actually halt generation: kill the engine's subprocess and break
// any /goal continuation loop.
//
// Each in-flight turn registers an AbortController here keyed by its turnId. The
// route hands the controller's signal to `engine.runTurn`, which kills its child
// process when the signal aborts. A separate POST to the interrupt endpoint calls
// `triggerInterrupt(turnId)` to fire it. The registry lives on `globalThis` so it
// survives Next.js module reloads in dev, mirroring the approval registry.

declare global {
  // eslint-disable-next-line no-var
  var __cortexTurnInterrupts: Map<string, AbortController> | undefined;
}

const interrupts = globalThis.__cortexTurnInterrupts || new Map<string, AbortController>();
globalThis.__cortexTurnInterrupts = interrupts;

// Thrown by an engine when its turn is aborted via the interrupt signal, so the
// route (and the /goal loop above it) can distinguish a deliberate stop from a
// real failure and unwind quietly instead of surfacing an error.
export class InterruptError extends Error {
  constructor(
    public readonly reason: 'stop' | 'steer' = 'stop',
    public readonly clientMessageId?: string,
  ) {
    super(reason === 'steer' ? 'Turn redirected by user' : 'Turn stopped by user');
    this.name = 'InterruptError';
  }
}

export function isInterruptError(value: unknown): boolean {
  return value instanceof InterruptError || (value as { name?: unknown } | null)?.name === 'InterruptError';
}

export function isStopInterruptError(value: unknown): boolean {
  return isInterruptError(value) && (value as { reason?: unknown }).reason !== 'steer';
}

export function isSteerInterruptError(value: unknown): boolean {
  return isInterruptError(value) && (value as { reason?: unknown }).reason === 'steer';
}

export function interruptErrorFromSignal(signal?: AbortSignal): InterruptError {
  const value = signal?.reason as { type?: unknown; reason?: unknown; clientMessageId?: unknown } | undefined;
  if (value?.type === 'cortex-turn-interrupt' && value.reason === 'steer') {
    return new InterruptError('steer', typeof value.clientMessageId === 'string' ? value.clientMessageId : undefined);
  }
  return new InterruptError('stop');
}

// Registers an interrupt controller for a turn and returns its signal. If a stale
// controller lingers under the same id (it shouldn't — turnIds are unique per
// turn), it is replaced.
export function registerInterrupt(turnId: string): AbortSignal {
  const controller = new AbortController();
  interrupts.set(turnId, controller);
  return controller.signal;
}

// Fires the interrupt for a turn. Returns false when no such turn is registered
// (already finished, or an unknown id) so the caller can report a no-op.
export function triggerInterrupt(turnId: string): boolean {
  if (requestActiveTurnStop(turnId)) return true;
  const controller = interrupts.get(turnId);
  if (!controller) return false;
  controller.abort();
  return true;
}

export function unregisterInterrupt(turnId: string): void {
  interrupts.delete(turnId);
}
