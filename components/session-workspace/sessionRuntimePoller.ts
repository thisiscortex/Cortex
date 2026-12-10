import type { SessionStreamEvent } from '@/lib/session-stream-events';
import { attentionPollDelay } from '@/lib/poll-attention';

export interface SessionRuntimeState extends Record<string, unknown> {
  activeTurn?: boolean; activeTurnId?: string | null; pendingApproval?: SessionStreamEvent | null; usageLimit?: unknown;
}
type Delivery = (data: SessionRuntimeState) => void;
interface Consumer { cadence: number; capture: () => Delivery; seen: string | null; notifyOnValidation: boolean }
interface Resource {
  url: string; consumers: Set<Consumer>; data: SessionRuntimeState | null; etag: string | null;
  revision: string | null; readAt: number; pending: Promise<SessionRuntimeState> | null;
  controller: AbortController | null; timer: ReturnType<typeof setTimeout> | null; readers: number;
}
const resources = new Map<string, Resource>();

function resourceFor(input: string): Resource {
  const url = new URL(input, 'http://cortex.local');
  url.searchParams.set('runtime', '1'); url.searchParams.sort();
  const key = url.pathname + url.search;
  let value = resources.get(key);
  if (!value) {
    value = { url: key, consumers: new Set(), data: null, etag: null, revision: null, readAt: 0,
      pending: null, controller: null, timer: null, readers: 0 };
    resources.set(key, value);
  }
  return value;
}
function cadence(resource: Resource) { return Math.min(...[...resource.consumers].map(consumer => consumer.cadence)); }
function release(resource: Resource) {
  if (resource.consumers.size || resource.readers) return;
  if (resource.timer) clearTimeout(resource.timer);
  resource.controller?.abort();
  if (resources.get(resource.url) === resource) resources.delete(resource.url);
}
function schedule(resource: Resource) {
  if (resource.timer) clearTimeout(resource.timer);
  resource.timer = null;
  if (!resource.consumers.size) { release(resource); return; }
  // Consumers state their focused cadence; an unfocused or hidden window
  // stretches it, and the focus/visibility listeners refresh on return.
  const delay = Math.max(0, attentionPollDelay(cadence(resource)) - (performance.now() - resource.readAt));
  resource.timer = setTimeout(() => { resource.timer = null; void refresh(resource).catch(() => undefined); }, delay);
}
function refresh(resource: Resource): Promise<SessionRuntimeState> {
  if (resource.pending) return resource.pending;
  if (resource.timer) clearTimeout(resource.timer);
  resource.timer = null;
  resource.readAt = performance.now();
  const captured = new Map([...resource.consumers].map(consumer => [consumer, consumer.capture()]));
  const controller = new AbortController(); resource.controller = controller;
  const pending = (async () => {
    const response = await fetch(resource.url, { cache: 'no-store', signal: controller.signal,
      ...(resource.etag ? { headers: { 'If-None-Match': resource.etag } } : {}) });
    let data = resource.data;
    if (response.status !== 304) {
      if (!response.ok) throw new Error(`Runtime read failed (${response.status})`);
      const value: unknown = await response.json();
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid runtime state');
      data = value as SessionRuntimeState;
      resource.etag = response.headers.get('etag');
      resource.revision = resource.etag ?? JSON.stringify(data);
      resource.data = data;
    }
    if (!data || controller.signal.aborted) throw new DOMException('Runtime observation cancelled', 'AbortError');
    for (const [consumer, deliver] of captured) {
      if (resource.consumers.has(consumer) && (consumer.notifyOnValidation || consumer.seen !== resource.revision)) {
        consumer.seen = resource.revision; deliver(data);
      }
    }
    return data;
  })().finally(() => {
    if (resource.pending === pending) resource.pending = null;
    if (resource.controller === controller) resource.controller = null;
    schedule(resource);
  });
  resource.pending = pending;
  return pending;
}

/** One poll owner per canonical URL; capture preserves each observer's stream race guard. */
export function subscribeSessionRuntime(url: string, cadenceMs: number, capture: () => Delivery,
  options: { notifyOnValidation?: boolean } = {}): () => void {
  const resource = resourceFor(url);
  const consumer: Consumer = { cadence: cadenceMs, capture, seen: null, notifyOnValidation: options.notifyOnValidation === true };
  resource.consumers.add(consumer);
  const deliver = capture();
  // Joining an in-flight read must not create another GET; a 304 still supplies
  // the validated snapshot to this newly joined consumer.
  const read = resource.pending ?? (resource.data && performance.now() - resource.readAt < cadence(resource)
    ? Promise.resolve(resource.data) : refresh(resource));
  void read.then(data => {
    if (resource.consumers.has(consumer) && consumer.seen !== resource.revision) {
      consumer.seen = resource.revision; deliver(data);
    }
  }).catch(() => undefined);
  schedule(resource);
  const focus = () => { void refresh(resource).catch(() => undefined); };
  const visibility = () => { if (document.visibilityState === 'visible') focus(); };
  window.addEventListener('focus', focus);
  document.addEventListener('visibilitychange', visibility);
  return () => {
    resource.consumers.delete(consumer);
    window.removeEventListener('focus', focus);
    document.removeEventListener('visibilitychange', visibility);
    schedule(resource); release(resource);
  };
}

/** Opening readback shares the active observer snapshot/in-flight read. */
export function readSessionRuntime(url: string, signal?: AbortSignal): Promise<SessionRuntimeState> {
  if (signal?.aborted) return Promise.reject(new DOMException('Runtime observation cancelled', 'AbortError'));
  const resource = resourceFor(url); resource.readers++;
  const read = resource.pending ?? (resource.consumers.size && resource.data && performance.now() - resource.readAt < cadence(resource)
    ? Promise.resolve(resource.data) : refresh(resource));
  return new Promise((resolve, reject) => {
    let finished = false;
    const done = () => { if (finished) return false; finished = true; signal?.removeEventListener('abort', cancel); resource.readers--; release(resource); return true; };
    const cancel = () => { if (done()) reject(new DOMException('Runtime observation cancelled', 'AbortError')); };
    signal?.addEventListener('abort', cancel, { once: true });
    read.then(data => { if (done()) resolve(data); }, error => { if (done()) reject(error); });
  });
}
