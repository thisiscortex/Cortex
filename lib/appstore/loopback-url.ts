/**
 * What counts as a URL an app is allowed to hand back to the host.
 *
 * Hoisted verbatim out of `app/api/appstore/apps/[id]/surface/route.ts` when a
 * second route needed the same check. The property worth protecting is the one
 * that is easy to reimplement wrongly: `localhost` is REJECTED. It resolves
 * through the system resolver, so it can be pointed somewhere else, and an
 * "obvious" widening to accept it would quietly undo the guard in whichever
 * copy forgot. One definition, two callers.
 */
export function isLoopbackHttp(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' && (url.hostname === '127.0.0.1' || url.hostname === '[::1]');
  } catch {
    return false;
  }
}

/**
 * Loopback AND the port Cortex itself recorded for that managed service.
 *
 * Loopback alone is not enough once the answer becomes a window's origin: an
 * app that returned a different loopback port would put the preview window on
 * some other local server's origin — possibly another app's — and the
 * `will-navigate` lock would then be holding the window to the wrong place.
 */
export function isExpectedServiceOrigin(raw: string, port: number): boolean {
  if (!isLoopbackHttp(raw)) return false;
  try {
    return new URL(raw).port === String(port);
  } catch {
    return false;
  }
}
