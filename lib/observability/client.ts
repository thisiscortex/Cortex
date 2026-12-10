'use client';
import * as Sentry from '@sentry/nextjs';
import { sanitizeEvent, exceptionEvent } from '@/electron/observability/policy';
import { reportingBridge } from './types';

let initialized = false;
export async function initializeClientReporting(): Promise<void> {
  if (initialized) return;
  const bridge = reportingBridge();
  if (!bridge) return;
  initialized = true;
  // Use one browser client. Electron's generic renderer IPC/scope forwarding
  // is disabled: only this fixed, filtered preload API may reach the host.
  Sentry.init({
    dsn: 'https://00000000000000000000000000000000@cortex.invalid/1',
    defaultIntegrations: false,
    integrations: [Sentry.globalHandlersIntegration(), Sentry.browserApiErrorsIntegration(), Sentry.linkedErrorsIntegration()],
    sendClientReports: false, dataCollection: { userInfo: false },
    tracesSampleRate: 0,
    beforeSend: event => sanitizeEvent(event, { runtime: 'renderer' }),
    transport: () => ({
      send: async (envelope: [unknown, Array<[ { type: string }, unknown]>]) => {
        for (const [header, event] of envelope[1]) if (header.type === 'event') await bridge.submit(sanitizeEvent(event, { runtime: 'renderer' }));
        return { statusCode: 202 };
      }, flush: async () => true,
    }),
  });
}

export function reportClientError(error: unknown, metadata: { operation?: string; route?: string; method?: string; status?: number } = {}): void {
  void initializeClientReporting();
  if (error instanceof Error) Sentry.withScope(scope => {
    scope.setTag('runtime', 'renderer');
    for (const [key, value] of Object.entries(metadata)) if (value !== undefined) scope.setTag(key, value);
    Sentry.captureException(error);
  });
  else Sentry.captureEvent(exceptionEvent(error, { runtime: 'renderer', ...metadata }));
}
