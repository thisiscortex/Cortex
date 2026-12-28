import { listOutboundCallHistory } from '@/lib/local-concierge/outbound-history';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeRendererRequest,
  requireNoLocalConciergeRendererQuery,
} from '@/lib/local-concierge/renderer-route';
import { localConciergeRuntime } from '@/lib/local-concierge/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    return localConciergeRendererResponse({ calls: listOutboundCallHistory(localConciergeRuntime().store) });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
