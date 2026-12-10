import { createHash } from 'node:crypto';

/** Explicit validators with no browser-cache storage and an unchanged JSON shape. */
export function conditionalJsonResponse(request: Request, value: unknown): Response {
  const body = JSON.stringify(value);
  const etag = `"${createHash('sha256').update(body).digest('hex')}"`;
  const headers = new Headers({ 'Cache-Control': 'no-store', ETag: etag });
  if (request.headers.get('if-none-match')?.split(',').some(tag => tag.trim().replace(/^W\//, '') === etag || tag.trim() === '*')) {
    return new Response(null, { status: 304, headers });
  }
  headers.set('Content-Type', 'application/json');
  return new Response(body, { headers });
}
