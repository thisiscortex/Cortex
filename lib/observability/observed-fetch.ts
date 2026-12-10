'use client';

import { exceptionEvent, routeTemplate } from '@/electron/observability/policy';
import { reportingBridge } from './types';

export interface ObservedClientErrorMetadata {
  operation?: string;
  route?: string;
  method?: string;
  status?: number;
  category?: 'operational' | 'defect';
  provider?: string;
  surface?: string;
  code?: string;
}

/** Browser-safe handled-error path that uses the same filtered host transport
 * without importing the full Next/Sentry SDK into standalone renderer bundles. */
export function reportObservedClientError(error: unknown, metadata: ObservedClientErrorMetadata = {}): void {
  const bridge = reportingBridge();
  if (!bridge) return;
  void bridge.submit(exceptionEvent(error, { runtime: 'renderer', ...metadata })).catch(() => {});
}

/** Native Response transport with handled same-origin transport reporting. */
export async function observedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
    if (typeof window !== 'undefined' && !signal?.aborted) {
      const raw = input instanceof Request ? input.url : String(input);
      try {
        const url = new URL(raw, window.location.origin);
        const route = routeTemplate(url.pathname);
        if (url.origin === window.location.origin && route) reportObservedClientError(error, {
          operation: 'request', route, method: init?.method ?? (input instanceof Request ? input.method : 'GET'),
        });
      } catch { /* Preserve the original transport failure. */ }
    }
    throw error;
  }
}
