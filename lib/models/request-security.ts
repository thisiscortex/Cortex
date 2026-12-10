/**
 * Mutation boundary for the model store routes: only the local Cortex renderer
 * may delete models. Same shape as `lib/response-style/request-security.ts` —
 * an explicit intent header a cross-site form cannot set, a loopback Host, and
 * a matching same-origin Origin.
 */
export const MODELS_INTENT_HEADER = 'x-cortex-models';

function loopbackOrigin(host: string | null): string | null {
  const value = host?.trim().toLowerCase() || '';
  if (!/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(value) && !/^\[::1\](?::\d{1,5})?$/.test(value)) return null;
  try { return new URL(`http://${value}`).origin; } catch { return null; }
}

export function isTrustedModelsMutation(request: Request): boolean {
  if (request.headers.get(MODELS_INTENT_HEADER) !== '1') return false;
  const expectedOrigin = loopbackOrigin(request.headers.get('host'));
  if (!expectedOrigin) return false;
  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).origin === expectedOrigin; } catch { return false; }
}
