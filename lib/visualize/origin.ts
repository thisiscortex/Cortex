/**
 * Same-origin check for the visualize routes.
 *
 * The packaged app loads `http://127.0.0.1:<port>`, but the standalone Next
 * server reports `req.url` as `http://localhost:<port>`, so a strict origin
 * comparison refused every registration from the real app window. Loopback
 * spellings of the same protocol and port are treated as one origin, matching
 * the Read Aloud route (`app/api/voice/read-aloud/route.ts`).
 */
function isLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

/** True when the request has no Origin header or comes from this server. */
export function visualizeRequestAllowed(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    const supplied = new URL(origin);
    const target = new URL(req.url);
    return supplied.origin === target.origin || (
      supplied.protocol === target.protocol
      && supplied.port === target.port
      && isLoopback(supplied.hostname)
      && isLoopback(target.hostname)
    );
  } catch {
    return false;
  }
}
