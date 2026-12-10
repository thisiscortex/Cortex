import { hasRealtimeBrowserActionIntent } from './realtime-browser-intent';

export interface NativeBrowserRelayHandoff {
  handoffId: string;
  request: string;
}

/**
 * The native realtime handoff is normally executed by Codex inside the durable
 * thread. Browser work is the exception: route it through the host relay so
 * the executor receives Cortex's browser runtime memory and preflight result.
 */
export function nativeBrowserRelayHandoff(
  item: unknown,
  options: { browserEngaged?: boolean } = {},
): NativeBrowserRelayHandoff | null {
  if (!item || typeof item !== 'object') return null;
  const handoff = item as Record<string, unknown>;
  if (handoff.type !== 'handoff_request') return null;
  const handoffId = typeof handoff.handoff_id === 'string'
    ? handoff.handoff_id
    : typeof handoff.item_id === 'string'
      ? handoff.item_id
      : typeof handoff.id === 'string'
        ? handoff.id
        : '';
  if (!handoffId) return null;
  const request = typeof handoff.input_transcript === 'string'
    ? handoff.input_transcript.trim()
    : Array.isArray(handoff.active_transcript)
      ? handoff.active_transcript
        .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
        .filter((entry) => entry.role === 'user')
        .map((entry) => typeof entry.text === 'string' ? entry.text : '')
        .filter(Boolean)
        .join(' ')
        .trim()
      : '';
  if (!request) return null;
  return routeNativeHandoffToBrowserRelay(request, options.browserEngaged === true)
    ? { handoffId, request }
    : null;
}

/**
 * Follow-up speech rarely names the browser again. Measured on 2026-08-04:
 * "open internal browser and go to CoinMarketCap" routed correctly, then
 * "look at CoinMarketCap and see how much BTC right now" did not — no navigate
 * verb, no "browser" — so Codex answered it natively with `agent.browsers` and
 * `web__run` instead of the Cortex browser the user was looking at.
 *
 * Once a call has actually driven the internal browser, keep subsequent
 * observational requests on the same path. `browserEngaged` is set by a prior
 * successful browser handoff in this call, so this cannot latch on speculation.
 */
const OBSERVE_VERB = /\b(look|see|check|read|show|tell\s+me|what(?:'s|\s+is)|how\s+much|price|value|find)\b/i;

export function routeNativeHandoffToBrowserRelay(request: string, browserEngaged: boolean): boolean {
  if (hasRealtimeBrowserActionIntent(request)) return true;
  // Sticky only, and only for requests that ask to observe something. A plain
  // "thanks" or an unrelated coding request still executes natively.
  return browserEngaged && OBSERVE_VERB.test(request);
}
