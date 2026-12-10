const RESPONSE_STYLE_INTENT_HEADER = 'x-cortex-response-style';

function loopbackOrigin(host: string | null): string | null {
  const value = host?.trim().toLowerCase() || '';
  if (!/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(value) && !/^\[::1\](?::\d{1,5})?$/.test(value)) return null;
  try { return new URL(`http://${value}`).origin; } catch { return null; }
}

/** Mutation-only UI intent boundary for the local Cortex renderer. */
export function isTrustedResponseStyleMutation(request: Request): boolean {
  if (request.headers.get(RESPONSE_STYLE_INTENT_HEADER) !== '1') return false;
  const expectedOrigin = loopbackOrigin(request.headers.get('host'));
  if (!expectedOrigin) return false;
  let route: URL;
  try { route = new URL(request.url); } catch { return false; }
  if (!/^https?:$/.test(route.protocol) || !['localhost', '127.0.0.1', '::1', '[::1]'].includes(route.hostname)) return false;
  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try { return new URL(origin).origin === expectedOrigin; } catch { return false; }
}

export { RESPONSE_STYLE_INTENT_HEADER };
