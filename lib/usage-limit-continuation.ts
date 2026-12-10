import type { EngineKind } from './engines/types';
import { InterruptError, triggerInterrupt } from './interrupt-registry';
import { sessionTurnOwner } from './session-turn-gate';
import { activeTurnSnapshot } from './turn-control-registry';
import { liveUsageLimitResetAt } from './usage/quota';

const SUPPORTED_PROVIDERS = new Set<EngineKind>(['claude', 'codex']);
const MAX_AUTOMATIC_WAITS = 3;
const RESET_SETTLE_MS = 5_000;
const MAX_TIMER_SLICE_MS = 60_000;

export const USAGE_LIMIT_CONTINUATION_PROMPT =
  'The provider usage limit interrupted the previous turn. Continue from the exact point where it stopped. Do not repeat completed work or re-run completed side effects; first inspect the current session and workspace state.';

export interface UsageLimitStatusEvent {
  type: 'usage_limit';
  status: 'waiting' | 'retrying';
  provider: 'claude' | 'codex';
  resetsAt: number;
  attempt: number;
  message: string;
}

export interface UsageLimitWaitSnapshot extends UsageLimitStatusEvent {
  sessionId: string;
  turnId: string;
}

type UsageLimitWaitRegistry = Map<string, UsageLimitWaitSnapshot>;

const runtimeGlobal = globalThis as typeof globalThis & {
  __cortexUsageLimitWaitRegistry?: UsageLimitWaitRegistry;
};

function usageLimitWaitRegistry(): UsageLimitWaitRegistry {
  if (!runtimeGlobal.__cortexUsageLimitWaitRegistry) {
    runtimeGlobal.__cortexUsageLimitWaitRegistry = new Map();
  }
  return runtimeGlobal.__cortexUsageLimitWaitRegistry;
}

function usageLimitWaitKey(provider: 'claude' | 'codex', sessionId: string): string {
  return `${provider}:${sessionId}`;
}

function clearUsageLimitWait(provider: 'claude' | 'codex', sessionId: string, turnId: string): void {
  const registry = usageLimitWaitRegistry();
  const key = usageLimitWaitKey(provider, sessionId);
  if (registry.get(key)?.turnId === turnId) registry.delete(key);
}

export function usageLimitWaitForSession(
  provider: EngineKind,
  sessionId: string,
): UsageLimitWaitSnapshot | null {
  if (!SUPPORTED_PROVIDERS.has(provider)) return null;
  const supportedProvider = provider as 'claude' | 'codex';
  const registry = usageLimitWaitRegistry();
  const key = usageLimitWaitKey(supportedProvider, sessionId);
  const snapshot = registry.get(key);
  if (!snapshot) return null;
  // A normal wait clears itself in `finally`. This bound only prevents a stale
  // dev hot-reload/crash entry from being presented as a live future action.
  if (snapshot.resetsAt * 1000 + 10 * 60_000 <= Date.now()) {
    registry.delete(key);
    return null;
  }
  return { ...snapshot };
}

/**
 * A usage-limit wait is "parked": the provider is not working and the user
 * sees the turn as done, while the route keeps the wait alive to continue
 * automatically after the reset. A new message from the user supersedes it:
 * stop the parked turn and give its session lease back before the new turn
 * claims the session. Resolves once the lease is free or `timeoutMs` passes.
 */
export async function supersedeUsageLimitWait(
  provider: EngineKind,
  sessionId: string,
  { timeoutMs = 10_000 }: { timeoutMs?: number } = {},
): Promise<boolean> {
  const wait = usageLimitWaitForSession(provider, sessionId);
  if (!wait) return false;
  triggerInterrupt(wait.turnId);
  const deadline = Date.now() + timeoutMs;
  // The existing-session route also holds a session lease; the first-turn
  // route only has its active-turn entry. Wait for whichever it holds.
  const heldByWait = () => activeTurnSnapshot(wait.turnId) !== null
    || sessionTurnOwner(provider, sessionId)?.ownerId.endsWith(wait.turnId) === true;
  while (heldByWait() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return true;
}

export function isUsageLimitError(provider: EngineKind, error: unknown): boolean {
  if (!SUPPORTED_PROVIDERS.has(provider)) return false;
  const code = typeof (error as { code?: unknown })?.code === 'string'
    ? String((error as { code: string }).code).toLowerCase()
    : '';
  if (code === 'usage_limit' || code === 'usage_limited' || code === 'provider_usage_limit') return true;
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /(?:you(?:'ve| have) (?:hit|reached) (?:your )?(?:weekly |monthly |daily |session |plan )?(?:usage )?limit|out of (?:extra )?usage(?: credits)?|usage credits? (?:are )?(?:exhausted|required)|try again at \d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?))/i.test(message);
}

/** Parse the clock-only reset wording emitted by the current Claude/Codex apps. */
export function resetAtFromUsageLimitMessage(message: string, now = new Date()): number | null {
  const explicitEpoch = message.match(/\b(?:resetsAt|resets_at)\D{0,8}(\d{10,13})\b/i)?.[1];
  if (explicitEpoch) {
    const numeric = Number(explicitEpoch);
    return numeric > 1e12 ? Math.round(numeric / 1000) : numeric;
  }

  const clock = message.match(/(?:resets?|try again)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)/i);
  if (!clock) return null;
  let hour = Number(clock[1]) % 12;
  if (/p/i.test(clock[3])) hour += 12;
  const minute = Number(clock[2] || 0);
  const candidate = new Date(now);
  candidate.setHours(hour, minute, 0, 0);
  if (candidate.getTime() <= now.getTime()) candidate.setDate(candidate.getDate() + 1);
  return Math.floor(candidate.getTime() / 1000);
}

export async function resolveUsageLimitResetAt(
  provider: 'claude' | 'codex',
  error: unknown,
): Promise<number | null> {
  try {
    const live = await liveUsageLimitResetAt(provider);
    if (live && live * 1000 > Date.now()) return live;
  } catch {
    // The authenticated usage endpoint is best evidence, but its failure must
    // not hide a reset time already present in the provider's terminal error.
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return resetAtFromUsageLimitMessage(message);
}

async function waitUntil(epochSeconds: number, signal?: AbortSignal): Promise<void> {
  const targetMs = epochSeconds * 1000 + RESET_SETTLE_MS;
  while (Date.now() < targetMs) {
    if (signal?.aborted) throw new InterruptError('stop');
    const delay = Math.min(MAX_TIMER_SLICE_MS, targetMs - Date.now());
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => signal?.removeEventListener('abort', onAbort);
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, delay);
      const onAbort = () => {
        clearTimeout(timer);
        cleanup();
        reject(new InterruptError('stop'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
  }
}

export async function runWithUsageLimitAutoContinue<T>({
  provider,
  initialPrompt,
  signal,
  send,
  runAttempt,
  waitScope,
  resolveResetAt = resolveUsageLimitResetAt,
  waitForReset = waitUntil,
}: {
  provider: EngineKind;
  initialPrompt: string;
  signal?: AbortSignal;
  send: (event: UsageLimitStatusEvent) => void;
  runAttempt: (prompt: string, markActivity: () => void) => Promise<T>;
  waitScope?: {
    turnId: string;
    getSessionId: () => string | null | undefined;
  };
  /** Test seams; production callers use authenticated provider quota + timer. */
  resolveResetAt?: (provider: 'claude' | 'codex', error: unknown) => Promise<number | null>;
  waitForReset?: (epochSeconds: number, signal?: AbortSignal) => Promise<void>;
}): Promise<T> {
  if (!SUPPORTED_PROVIDERS.has(provider)) return runAttempt(initialPrompt, () => {});
  const supportedProvider = provider as 'claude' | 'codex';
  let prompt = initialPrompt;
  let registeredSessionId: string | null = null;

  try {
    for (let attempt = 1; ; attempt += 1) {
      let hadActivity = false;
      try {
        return await runAttempt(prompt, () => { hadActivity = true; });
      } catch (error) {
        if (!isUsageLimitError(provider, error) || attempt > MAX_AUTOMATIC_WAITS) throw error;
        const resetsAt = await resolveResetAt(supportedProvider, error);
        if (!resetsAt || resetsAt * 1000 <= Date.now()) throw error;
        const message = error instanceof Error ? error.message : String(error ?? 'Usage limit reached');
        const event: UsageLimitStatusEvent = {
          type: 'usage_limit',
          status: 'waiting',
          provider: supportedProvider,
          resetsAt,
          attempt,
          message,
        };
        const sessionId = waitScope?.getSessionId()?.trim() || null;
        if (registeredSessionId && registeredSessionId !== sessionId && waitScope) {
          clearUsageLimitWait(supportedProvider, registeredSessionId, waitScope.turnId);
          registeredSessionId = null;
        }
        if (sessionId && waitScope) {
          usageLimitWaitRegistry().set(usageLimitWaitKey(supportedProvider, sessionId), {
            ...event,
            sessionId,
            turnId: waitScope.turnId,
          });
          registeredSessionId = sessionId;
        }
        send(event);
        await waitForReset(resetsAt, signal);
        if (registeredSessionId && waitScope) {
          clearUsageLimitWait(supportedProvider, registeredSessionId, waitScope.turnId);
          registeredSessionId = null;
        }
        send({ ...event, status: 'retrying' });
        if (hadActivity) prompt = USAGE_LIMIT_CONTINUATION_PROMPT;
      }
    }
  } finally {
    if (registeredSessionId && waitScope) {
      clearUsageLimitWait(supportedProvider, registeredSessionId, waitScope.turnId);
    }
  }
}
