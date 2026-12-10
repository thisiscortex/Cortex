import {
  localConciergeRendererError,
  localConciergeRendererReadiness,
  localConciergeRendererResponse,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';
import { localConciergeRuntime } from '@/lib/local-concierge/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Returns only configuration readiness. Exact Phone/Accessibility/audio and
 * idle-state checks remain native and run immediately before each call; no
 * device label or native diagnostic is exposed here.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalConciergeRendererRequest(request, { mutation: false });
    return localConciergeRendererResponse({
      readiness: localConciergeRendererReadiness({
        businessRealtimeAvailable: localConciergeRuntime().businessRealtimeAvailable,
      }),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
