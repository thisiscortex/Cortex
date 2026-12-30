import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import { stopClaudeBusinessCall } from '@/lib/local-concierge/claude-call';
import { stopRealtimeSession } from '@/lib/voice/codex-realtime-session';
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

/**
 * The only fallback for a caller-initiated end without a public macOS call
 * lifecycle event. This route is reached from a visible, confirmed renderer
 * action and releases the exact retained route; it never asks Phone to hang up.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeInboundRendererRequest(request, { mutation: true });
    requireNoLocalConciergeRendererQuery(url);
    const body = exactRendererObject(await readLocalConciergeRendererJson(request), ['sessionId']);
    if (typeof body.sessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(body.sessionId)) {
      throw Object.assign(new Error('local_concierge_inbound_busy'), { code: 'local_concierge_inbound_busy' });
    }
    const inbound = await localConciergeRuntime().inbound.confirmCallerEnded(body.sessionId);
    stopClaudeBusinessCall(body.sessionId);
    await stopRealtimeSession(body.sessionId, { cancelPendingStarts: false });
    return localConciergeRendererResponse({ inbound });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
