const MAX_ACTIVE = 2;
const MAX_QUEUED = 16;
const REGISTRY_KEY = '__cortexCompCrmLlmGate';

interface Waiter {
  resolve: (release: () => void) => void;
  reject: (error: Error) => void;
  signal: AbortSignal;
  abort: () => void;
}

interface GateState { active: number; queue: Waiter[] }

function state(): GateState {
  const root = globalThis as any;
  root[REGISTRY_KEY] ||= { active: 0, queue: [] } satisfies GateState;
  return root[REGISTRY_KEY];
}

function coded(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function releaseSlot(): void {
  const current = state();
  const next = current.queue.shift();
  if (next) {
    next.signal.removeEventListener('abort', next.abort);
    next.resolve(onceRelease());
    return;
  }
  current.active = Math.max(0, current.active - 1);
}

function onceRelease(): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseSlot();
  };
}

export function acquireCompCrmLlmSlot(signal: AbortSignal): Promise<() => void> {
  if (signal.aborted) return Promise.reject(coded('CRM LLM request was cancelled.', 'crm_llm_cancelled'));
  const current = state();
  if (current.active < MAX_ACTIVE) {
    current.active += 1;
    return Promise.resolve(onceRelease());
  }
  if (current.queue.length >= MAX_QUEUED) {
    return Promise.reject(coded('CRM LLM is busy. Retry after an in-flight model step completes.', 'crm_llm_busy'));
  }
  return new Promise((resolve, reject) => {
    const waiter: Waiter = {
      resolve,
      reject,
      signal,
      abort: () => {
        const index = current.queue.indexOf(waiter);
        if (index >= 0) current.queue.splice(index, 1);
        reject(coded('CRM LLM request was cancelled.', 'crm_llm_cancelled'));
      },
    };
    current.queue.push(waiter);
    signal.addEventListener('abort', waiter.abort, { once: true });
  });
}

export function getCompCrmLlmGateStatus(): { active: number; queued: number; capacity: number; queueLimit: number } {
  const current = state();
  return { active: current.active, queued: current.queue.length, capacity: MAX_ACTIVE, queueLimit: MAX_QUEUED };
}
