import { windowsInboundRuntime } from '@/lib/local-concierge/inbound/windows/runtime';
import { exactRendererObject, localConciergeRendererError, localConciergeRendererResponse, readLocalConciergeRendererJson, requireWindowsInboundRendererRequest } from '@/lib/local-concierge/renderer-route';
export const runtime = 'nodejs';
export async function POST(request: Request): Promise<Response> {
  try {
    requireWindowsInboundRendererRequest(request, { mutation: true });
    const body = exactRendererObject(await readLocalConciergeRendererJson(request), ['sessionId']);
    if (typeof body.sessionId !== 'string') throw Object.assign(new Error('invalid'), { code: 'local_concierge_renderer_invalid_input' });
    return localConciergeRendererResponse(await windowsInboundRuntime().end(body.sessionId));
  } catch (error) { return localConciergeRendererError(error); }
}
