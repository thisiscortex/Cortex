import * as Sentry from '@sentry/nextjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { isStopInterruptError, isSteerInterruptError } from '@/lib/interrupt-registry';
import { sanitizeEvent, exceptionEvent } from '@/electron/observability/policy';
import { installErrorObserver } from '@/electron/observability/error-observer';
import { installConsoleErrorBoundary } from '@/electron/observability/boundaries';
import { bridgeConfig } from './bridge';

type Metadata = { operation?: string; category?: string; route?: string; method?: string; provider?: string;
  code?: string; status?: number; exit_code?: number; attempt?: number; recovered?: boolean };
type RequestContext = { route: string; method: string; reported: boolean };
type State = { initialized: boolean; seen: WeakSet<object>; requests: AsyncLocalStorage<RequestContext> };
const KEY = Symbol.for('cortex.observability.server');
const globals = globalThis as typeof globalThis & { [KEY]?: State };
const state = globals[KEY] ??= { initialized: false, seen: new WeakSet(), requests: new AsyncLocalStorage() };

async function submit(event: unknown): Promise<void> {
  const bridge = bridgeConfig();
  if (!bridge) return;
  const clean = sanitizeEvent(event, { runtime: 'next' });
  if (!clean) return;
  try {
    await fetch(`${bridge.url}/event`, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(2000),
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bridge.token}` }, body: JSON.stringify(clean) });
  } catch { /* Reporting must not fail a route, stream, or cleanup. */ }
}

export function initializeServerReporting(): void {
  if (state.initialized) return;
  if (!bridgeConfig()) return;
  state.initialized = true;
  // A private host bridge is the sole egress/consent authority. Next never
  // receives the real DSN, userData path, or source-map upload credential.
  Sentry.init({ dsn: 'https://00000000000000000000000000000000@cortex.invalid/1',
    defaultIntegrations: false,
    integrations: [Sentry.linkedErrorsIntegration()],
    enableOpenTelemetrySetup: false, sendClientReports: false,
    dataCollection: { userInfo: false }, includeLocalVariables: false,
    tracesSampleRate: 0, beforeSend: event => sanitizeEvent(event, { runtime: 'next' }),
    transport: () => ({ send: async (envelope: [unknown, Array<[ { type: string }, unknown]>]) => {
      for (const [header, event] of envelope[1]) if (header.type === 'event') await submit(event);
      return { statusCode: 202 };
    }, flush: async () => true }),
  });
  installErrorObserver((error: unknown) => {
    if (error && typeof error === 'object') {
      if (state.seen.has(error)) return;
      state.seen.add(error);
    }
    const event = exceptionEvent(error, { runtime: 'next', operation: 'exception', handled: false });
    const parentPort = (process as typeof process & { parentPort?: { postMessage(message: unknown): void } }).parentPort;
    if (parentPort) {
      // Electron's utility IPC can hand the event to the surviving main even
      // when this fatal turn cannot wait for an asynchronous SDK flush.
      try { parentPort.postMessage({ type: 'cortex-observability', event }); } catch { /* Parent exit is observed independently. */ }
    } else { void submit(event); }
  });
  installConsoleErrorBoundary((error: unknown) => reportServerError(error, { operation: 'background', category: 'operational' }));
}

export function reportServerError(error: unknown, metadata: Metadata = {}): void {
  if (isStopInterruptError(error) || isSteerInterruptError(error)) return;
  // Same error can propagate through the service, route wrapper and Next hook.
  if (error && typeof error === 'object') {
    if (state.seen.has(error)) return;
    state.seen.add(error);
  }
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (code === 'worker_cancelled') return;
  const context = state.requests.getStore();
  if (context) context.reported = true;
  initializeServerReporting();
  const tags = { runtime: 'next', route: context?.route, method: context?.method, ...metadata };
  if (error instanceof Error) {
    // Allow the SDK to attach artifact Debug IDs before the shared projection
    // removes raw messages, scope, request context and filesystem prefixes.
    Sentry.withScope(scope => {
      for (const [key, value] of Object.entries(tags)) if (value !== undefined) scope.setTag(key, value);
      Sentry.captureException(error);
    });
  } else Sentry.captureEvent(exceptionEvent(error, tags));
}

export function reportRequestError(error: unknown, request: { method: string }, context: { routePath: string }): void {
  reportServerError(error, { operation: 'request', route: context.routePath, method: request.method });
}

export function withObservedRoute<T extends (...args: any[]) => any>(handler: T, route: string, method: string): T {
  return ((...args: Parameters<T>) => state.requests.run({ route, method, reported: false }, async () => {
    try {
      const response = await handler(...args);
      if (response instanceof Response && response.status >= 500 && !state.requests.getStore()?.reported) {
        reportServerError(undefined, { operation: 'request', route, method, status: response.status, category: 'operational' });
      }
      return response;
    } catch (error) {
      reportServerError(error, { operation: 'request', route, method });
      throw error;
    }
  })) as T;
}
