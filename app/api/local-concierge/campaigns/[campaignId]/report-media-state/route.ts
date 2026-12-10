import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import {
  campaignIdFromParam,
  exactRendererObject,
  localConciergeRendererError,
  localConciergeRendererResponse,
  readLocalConciergeRendererJson,
  rendererOwnerFromUrl,
  requireLocalConciergeBusinessRealtimeRendererRequest,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Content-free renderer media lifecycle telemetry for the exact active call.
 * It is transient status only: it cannot release mute, complete a campaign,
 * select a device, or control Phone Link.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ campaignId: string }> },
): Promise<Response> {
  try {
    const url = requireLocalConciergeBusinessRealtimeRendererRequest(request, { mutation: true });
    const owner = rendererOwnerFromUrl(url);
    const body = exactRendererObject(await readLocalConciergeRendererJson(request), ['state']);
    if (body.state !== 'media_connected'
      && body.state !== 'audio_active'
      && body.state !== 'output_energy') {
      throw Object.assign(new Error('Invalid Local Concierge media state.'), {
        code: 'local_concierge_renderer_invalid_input',
      });
    }
    const { campaignId } = await params;
    return localConciergeRendererResponse({
      callAudio: localConciergeRuntime().coordinator.reportBusinessRealtimeMediaState(
        owner,
        campaignIdFromParam(campaignId),
        body.state,
      ),
    });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
