import { localConciergeRuntime } from '@/lib/local-concierge/runtime';
import { consumeInboundClaudeCallRecovery, stopClaudeBusinessCall } from '@/lib/local-concierge/claude-call';
import {
  consumeInboundCallRecovery,
  stopRealtimeSession,
} from '@/lib/voice/codex-realtime-session';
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

/** Media failure carries no model-authored outcome; the server writes its bounded fallback. */
export async function POST(request: Request): Promise<Response> {
  try {
    const url = requireLocalConciergeInboundRendererRequest(request, { mutation: true });
    requireNoLocalConciergeRendererQuery(url);
    const body = exactRendererObject(await readLocalConciergeRendererJson(request), ['sessionId']);
    if (typeof body.sessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(body.sessionId)) {
      throw Object.assign(new Error('local_concierge_inbound_busy'), { code: 'local_concierge_inbound_busy' });
    }
    const recovered = consumeInboundClaudeCallRecovery(body.sessionId) ?? consumeInboundCallRecovery(body.sessionId);
    const inbound = recovered
      ? await localConciergeRuntime().inbound.complete({ sessionId: body.sessionId, ...recovered })
      : await localConciergeRuntime().inbound.abort(body.sessionId);
    stopClaudeBusinessCall(body.sessionId);
    await stopRealtimeSession(body.sessionId, { cancelPendingStarts: false });
    return localConciergeRendererResponse({ inbound });
  } catch (error) {
    return localConciergeRendererError(error);
  }
}
