import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeBusinessRealtimeRendererRequest,
  requireNoLocalConciergeRendererQuery,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Process-local discovery for the single app-level renderer supervisor.
 * The coordinator indexes only live private direct-call briefs, so this route
 * never enumerates durable/history campaigns or manual Phone handoffs.
 */
export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeBusinessRealtimeRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    return localConciergeRendererResponse({
      pending: localConciergeRuntime().coordinator.listAutomaticBusinessRealtimePending(),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
