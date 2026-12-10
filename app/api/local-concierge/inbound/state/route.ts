import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import { callAssistantInstalled } from '@/lib/call-assistant/grant';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeInboundRendererRequest,
  requireNoLocalConciergeRendererQuery,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeInboundRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    return localConciergeRendererResponse({
      inbound: {
        ...localConciergeRuntime().inbound.state(),
        // An operator can set development flags manually. The visible inbound
        // surface remains a Call Assistant product capability in every mode.
        installed: callAssistantInstalled(),
      },
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
