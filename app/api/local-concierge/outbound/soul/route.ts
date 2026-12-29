import { CALL_SOUL_MAX_CHARS, callSoul, setCallSoul } from '@/lib/voice/call-soul-setting';
import {
  localConciergeRendererError,
  localConciergeRendererResponse,
  requireLocalConciergeRendererRequest,
} from '@/lib/local-concierge/renderer-route';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  try {
    requireLocalConciergeRendererRequest(request, { mutation: false });
    return localConciergeRendererResponse({ soul: callSoul() });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    requireLocalConciergeRendererRequest(request, { mutation: true });
    const body = await request.json().catch(() => null) as { soul?: unknown } | null;
    if (typeof body?.soul !== 'string' || body.soul.length > CALL_SOUL_MAX_CHARS) {
      return new Response(null, { status: 400 });
    }
    return localConciergeRendererResponse({ soul: setCallSoul(body.soul) });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
