const PERSPECTIVE_INTENT_HEADER = 'x-cortex-perspective';

function loopbackOrigin(host: string | null): string | null {
  const value = host?.trim().toLowerCase() || '';
  if (!/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(value) && !/^\[::1\](?::\d{1,5})?$/.test(value)) return null;
  try { return new URL(`http://${value}`).origin; } catch { return null; }
}

export function isTrustedPerspectiveMutation(request: Request): boolean {
  if (request.headers.get(PERSPECTIVE_INTENT_HEADER) !== '1') return false;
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

export { PERSPECTIVE_INTENT_HEADER };
