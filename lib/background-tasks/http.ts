import { NextResponse } from 'next/server';

/** Map a service or chat-lock error to its status; never echo internals. */
export function backgroundTaskErrorResponse(error: unknown) {
  const status = error && typeof error === 'object' && 'status' in error && Number.isInteger(Number(error.status))
    ? Number(error.status)
    : 500;
  const message = status < 500 || status === 501 || status === 503
    ? (error instanceof Error ? error.message : 'Request failed.')
    : 'Could not read background tasks.';
  return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
}
