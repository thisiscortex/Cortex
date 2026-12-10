import { timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';

const MONITOR_SESSION_COOKIE = 'cortex_ai_trader_monitor';

export function requireAiTraderMonitorSession(req: Request): NextResponse | null {
  const expected = process.env.ELECTRON_AI_TRADER_MONITOR_TOKEN || '';
  return validMonitorRequest(req, expected, cookie(req.headers.get('cookie'), MONITOR_SESSION_COOKIE)) ? null : forbidden();
}

function validMonitorRequest(req: Request, expected: string, supplied: string): boolean {
  let url: URL;
  try { url = new URL(req.url); } catch { return false; }
  const rawAuthority = loopbackAuthority(req.headers.get('host') || '');
  const forwarded = req.headers.get('x-forwarded-host');
  const forwardedAuthority = forwarded ? loopbackAuthority(forwarded) : rawAuthority;
  if (!expected || !isLoopback(url.hostname) || !rawAuthority || rawAuthority !== forwardedAuthority) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(supplied);
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

function forbidden(): NextResponse {
  return NextResponse.json(
    { error: 'AI Trader account monitoring is available only through the native Cortex app.', code: 'AI_TRADER_MONITOR_FORBIDDEN' },
    { status: 403, headers: { 'Cache-Control': 'no-store' } },
  );
}

function cookie(header: string | null, name: string): string {
  for (const part of String(header || '').split(';')) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) return value.join('=');
  }
  return '';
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
