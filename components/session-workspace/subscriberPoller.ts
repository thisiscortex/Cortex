type SubscriberStatus = Record<string, any>;
const listeners = new Set<(status: SubscriberStatus) => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let pending: Promise<void> | undefined;
let queuedRefresh: Promise<void> | undefined;
let last: SubscriberStatus | undefined;
let epoch = 0;

/** Both UI consumers share one reconciliating GET and the fastest required
 * cadence: three seconds enabled, twenty seconds idle or after failure. */
export function refreshSubscriberNow(afterWrite = false): Promise<void> {
  if (pending) {
    if (!afterWrite) return pending;
    return queuedRefresh ??= pending.then(() => refreshSubscriberNow()).finally(() => { queuedRefresh = undefined; });
  }
  clearTimeout(timer);
  const currentEpoch = epoch;
  let cadence = 20_000;
  pending = (async () => {
    const response = await fetch('/api/subscriber');
    if (!response.ok) throw new Error(`Subscriber read failed: ${response.status}`);
    const data = await response.json() as SubscriberStatus;
    cadence = data.enabled === true || Object.values(data.providers ?? {}).some(value => value === true) ? 3000 : 20_000;
    if (currentEpoch !== epoch) return;
    last = data;
    for (const listener of [...listeners]) listener(data);
  })().catch(() => { /* Keep the last status and retry with idle backoff. */ })
    .finally(() => {
      pending = undefined;
      if (listeners.size) timer = setTimeout(refreshSubscriberNow, currentEpoch === epoch ? cadence : 0);
    });
  return pending;
}

export function subscribeSubscriber(listener: (status: SubscriberStatus) => void): () => void {
  listeners.add(listener);
  if (last) listener(last);
  if (!pending && !timer) void refreshSubscriberNow();
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { clearTimeout(timer); timer = undefined; last = undefined; epoch++; }
  };
}
