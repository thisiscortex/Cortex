import { windowsInboundRuntime } from '@/lib/local-concierge/inbound/windows/runtime';
import { localConciergeRendererError, localConciergeRendererResponse, requireNoLocalConciergeRendererQuery, requireWindowsInboundRendererRequest } from '@/lib/local-concierge/renderer-route';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export async function GET(request: Request): Promise<Response> {
  try {
    const url = requireWindowsInboundRendererRequest(request, { mutation: false });
    requireNoLocalConciergeRendererQuery(url);
    return localConciergeRendererResponse({ pending: await windowsInboundRuntime().pending() });
  } catch (error) { return localConciergeRendererError(error); }
}
