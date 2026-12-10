import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  requireLocalConciergeInboundRendererRequest,
  requireNoLocalConciergeRendererQuery,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeInboundRendererRequest(request, { mutation: true });
    requireNoLocalConciergeRendererQuery(url);
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    return localConciergeRendererResponse({ inbound: await localConciergeRuntime().inbound.disarm() });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
