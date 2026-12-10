const CHECK_HEADER = 'x-cortex-cli-anything-check';
const MUTATION_HEADER = 'x-cortex-cli-anything';

function loopbackOriginFromHost(host: string | null): string | null {
  if (!host || !/^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$|^\[::1\](?::\d{1,5})?$/.test(host.trim().toLowerCase())) return null;
  return `http://${host.trim().toLowerCase()}`;
}

function isLoopbackUrl(url: URL): boolean {
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname.toLowerCase());
}

export function isTrustedCliAnythingRequest(request: Request, mutation = false): boolean {
  if (request.headers.get(mutation ? MUTATION_HEADER : CHECK_HEADER) !== '1') return false;
  const hostOrigin = loopbackOriginFromHost(request.headers.get('host'));
  if (!hostOrigin) return false;
  let route: URL;
  try { route = new URL(request.url); } catch { return false; }
  if (!isLoopbackUrl(route)) return false;
  const origin = request.headers.get('origin');
  if (!origin) return !mutation;
  try {
    const parsed = new URL(origin);
    return isLoopbackUrl(parsed) && parsed.origin === hostOrigin;
  } catch {
    return false;
  }
}

export async function readCliAnythingJson(request: Request, maximumBytes = 16 * 1024): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) {
    throw Object.assign(new Error('CLI-Anything requests must use application/json.'), { status: 415 });
  }
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maximumBytes) {
    throw Object.assign(new Error('CLI-Anything request is too large.'), { status: 413 });
  }
  const text = await request.text();
  if (Buffer.byteLength(text) > maximumBytes) throw Object.assign(new Error('CLI-Anything request is too large.'), { status: 413 });
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw Object.assign(new Error('Invalid JSON body.'), { status: 400 }); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Object.assign(new Error('Invalid JSON body.'), { status: 400 });
  return parsed as Record<string, unknown>;
}
