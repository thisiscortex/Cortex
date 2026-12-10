import { windowsInboundRuntime } from '@/lib/local-concierge/inbound/windows/runtime';
import type { WindowsInboundMediaState } from '@/lib/local-concierge/native-bridge';
import { exactRendererObject, localConciergeRendererError, localConciergeRendererResponse, readLocalConciergeRendererJson, requireWindowsInboundRendererRequest } from '@/lib/local-concierge/renderer-route';
export const runtime = 'nodejs';
export async function POST(request: Request): Promise<Response> {
  try {
    requireWindowsInboundRendererRequest(request, { mutation: true });
    const body = exactRendererObject(await readLocalConciergeRendererJson(request), ['sessionId', 'state']);
    if (typeof body.sessionId !== 'string' || !['media_connected', 'audio_active', 'output_energy', 'disclosure_complete'].includes(String(body.state))) {
      throw Object.assign(new Error('invalid'), { code: 'local_concierge_renderer_invalid_input' });
    }
    return localConciergeRendererResponse(await windowsInboundRuntime().reportMediaState(body.sessionId, body.state as WindowsInboundMediaState));
  } catch (error) { return localConciergeRendererError(error); }
}
