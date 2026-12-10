import { windowsInboundRuntime } from '@/lib/local-concierge/inbound/windows/runtime';
import { exactRendererObject, localConciergeRendererError, localConciergeRendererResponse, readLocalConciergeRendererJson, requireWindowsInboundRendererRequest } from '@/lib/local-concierge/renderer-route';
export const runtime = 'nodejs';
export async function POST(request: Request): Promise<Response> {
  try {
    const url = requireWindowsInboundRendererRequest(request, { mutation: true });
    exactRendererObject(await readLocalConciergeRendererJson(request), []);
    return localConciergeRendererResponse(await windowsInboundRuntime().startMedia(url.origin));
  } catch (error) { return localConciergeRendererError(error); }
}
