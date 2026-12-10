import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';

export const AI_TRADER_UI_TOKEN_HEADER = 'x-cortex-ai-trader-ui-token';

export function requireAiTraderInternalRequest(req: Request): NextResponse | null {
  const expected = process.env.ELECTRON_AI_TRADER_UI_TOKEN || '';
  const supplied = req.headers.get(AI_TRADER_UI_TOKEN_HEADER) || '';
  let url: URL;
  try { url = new URL(req.url); } catch { return forbidden(); }
  const rawHost = req.headers.get('host') || '';
  const forwardedHost = req.headers.get('x-forwarded-host');
  const rawAuthority = loopbackAuthority(rawHost);
  const forwardedAuthority = forwardedHost ? loopbackAuthority(forwardedHost) : rawAuthority;
  if (
    !expected
    || !isLoopback(url.hostname)
    || !rawAuthority
    || !forwardedAuthority
    || forwardedAuthority !== rawAuthority
  ) return forbidden();
  const left = Buffer.from(expected);
  const right = Buffer.from(supplied);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return forbidden();
  return null;
}

export async function readBoundedAiTraderJson(
  req: Request,
  maxBytes: number,
): Promise<{ ok: true; value: unknown } | { ok: false; response: NextResponse }> {
  const contentType = req.headers.get('content-type') || '';
  if (!/^application\/json(?:;|$)/i.test(contentType)) {
    return { ok: false, response: jsonNoStore({ error: 'Content-Type must be application/json.', code: 'AI_TRADER_CONTENT_TYPE' }, 415) };
  }
  const declared = Number(req.headers.get('content-length') || 0);
  if (declared > maxBytes) return { ok: false, response: jsonNoStore({ error: 'Request body is too large.', code: 'AI_TRADER_BODY_TOO_LARGE' }, 413) };
  const text = await req.text();
  if (Buffer.byteLength(text) > maxBytes) return { ok: false, response: jsonNoStore({ error: 'Request body is too large.', code: 'AI_TRADER_BODY_TOO_LARGE' }, 413) };
  try {
    return { ok: true, value: text.trim() ? JSON.parse(text) : {} };
  } catch {
    return { ok: false, response: jsonNoStore({ error: 'Invalid JSON body.', code: 'AI_TRADER_INVALID_JSON' }, 400) };
  }
}

export function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function forbidden(): NextResponse {
  return jsonNoStore({ error: 'AI Trader is available only through the native Cortex app.', code: 'AI_TRADER_UI_FORBIDDEN' }, 403);
}

function isLoopback(value: string): boolean {
  const host = value.replace(/^\[|]$/g, '').toLowerCase();
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

function loopbackAuthority(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  const bracketed = normalized.match(/^\[([^\]]+)](?::(\d+))?$/);
  const plain = normalized.match(/^([^:]+)(?::(\d+))?$/);
  const host = bracketed?.[1] || plain?.[1] || '';
  const port = bracketed?.[2] || plain?.[2] || '';
  if (!isLoopback(host)) return null;
  if (port && (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65_535)) return null;
  return `${host}|${port}`;
}
