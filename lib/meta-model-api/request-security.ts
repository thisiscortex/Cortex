export const META_MODEL_API_INTENT_HEADER = 'x-cortex-meta-model-api';
export const META_MODEL_API_INTENT_VALUE = '1';

const MAX_CONFIG_BODY_BYTES = 8 * 1024;
export const MAX_COUNCIL_BODY_BYTES = 256 * 1024;

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === 'localhost'
    || normalized === '127.0.0.1'
    || normalized === '::1'
    || normalized === '[::1]';
}

function isLoopbackHostHeader(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/.test(normalized)
    || /^\[::1\](?::\d{1,5})?$/.test(normalized);
}

/**
 * Meta setup and probe routes spend provider quota or mutate a saved secret.
 * The intent header makes them non-simple browser requests, while the loopback
 * and Origin checks prevent a public site or DNS-rebinding host from reaching
 * the Cortex server on behalf of the user.
 */
export function isTrustedMetaModelApiRequest(request: Request): boolean {
  return isTrustedLoopbackIntentRequest(request, META_MODEL_API_INTENT_HEADER, META_MODEL_API_INTENT_VALUE);
}

export function isTrustedLoopbackIntentRequest(request: Request, header: string, value: string): boolean {
  if (request.headers.get(header) !== value) return false;

  let routeUrl: URL;
  try {
    routeUrl = new URL(request.url);
  } catch {
    return false;
  }
  if (routeUrl.protocol !== 'http:' || !isLoopbackHostname(routeUrl.hostname)) return false;

  const host = request.headers.get('host');
  if (host && !isLoopbackHostHeader(host)) return false;

  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') return false;

  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    if (originUrl.protocol !== 'http:' || !isLoopbackHostname(originUrl.hostname)) return false;
    if (host) return originUrl.host.toLowerCase() === host.trim().toLowerCase();
    return originUrl.origin === routeUrl.origin;
  } catch {
    return false;
  }
}

export async function readMetaModelApiConfigBody(request: Request): Promise<Record<string, unknown>> {
  return readBoundedJsonObject(request, MAX_CONFIG_BODY_BYTES, 'Meta setup');
}

export async function readBoundedJsonObject(
  request: Request,
  maximumBytes: number,
  label = 'Request',
): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw Object.assign(new Error(`${label} requests must use application/json.`), { status: 415 });
  }
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maximumBytes) {
    throw Object.assign(new Error(`The ${label.toLowerCase()} request is too large.`), { status: 413 });
  }
  const text = await request.text();
  if (Buffer.byteLength(text) > maximumBytes) {
    throw Object.assign(new Error(`The ${label.toLowerCase()} request is too large.`), { status: 413 });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('Invalid JSON body.'), { status: 400 });
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw Object.assign(new Error('Invalid JSON body.'), { status: 400 });
  }
  return parsed as Record<string, unknown>;
}
