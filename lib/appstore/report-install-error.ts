const REPEAT_WINDOW_MS = 5_000;
const recent = new Map<string, number>();

/**
 * Put an error the Store showed into the app's install log.
 *
 * Some failures happen only in the renderer and never reach an installer:
 * Docker Desktop not starting within the wait, a poll deadline, a dropped
 * connection. The server cannot log what it never saw, so the place every Store
 * error ends up reports it. Controls mount on both the card and its detail
 * dialog, so the same message arriving twice at once is one error.
 */
export function reportInstallErrorToLog(productId: string, message: string): void {
  const key = `${productId}\n${message}`;
  const now = Date.now();
  if (now - (recent.get(key) ?? 0) < REPEAT_WINDOW_MS) return;
  recent.set(key, now);
  void fetch('/api/appstore/install-log', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ productId, message }),
  }).catch(() => undefined);
}
