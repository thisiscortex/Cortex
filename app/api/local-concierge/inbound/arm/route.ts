import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  requireLocalConciergeInboundRendererRequest,
  requireNoLocalConciergeRendererQuery,
  localConciergeRendererOrigin,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** A body is required so a cross-origin form cannot arm a persistent caller-facing feature. */
export async function POST(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeInboundRendererRequest(request, { mutation: true });
    requireNoLocalConciergeRendererQuery(url);
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    return localConciergeRendererResponse({ inbound: await localConciergeRuntime().inbound.arm(localConciergeRendererOrigin(request)) });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
