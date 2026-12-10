import { apiFetch } from '@/lib/api-client';
import { recordDiagnosticReadFailure } from '@/lib/self-debug/client';

interface SharedRead {
  controller: AbortController;
  promise: Promise<Response>;
  readers: Set<object>;
  settled: boolean;
}

const reads = new Map<string, SharedRead>();

/** Share only an in-flight GET. No completed response/settings/lifecycle cache. */
export function fetchWorkerPage(url: string, signal: AbortSignal, etag?: string | null): Promise<Response> {
  const aborted = () => new DOMException('Session navigation cancelled', 'AbortError');
  if (signal.aborted) return Promise.reject(aborted());
  const key = JSON.stringify([url, etag ?? null]);
  let read = reads.get(key);
  if (!read) {
    const controller = new AbortController();
    const created: SharedRead = { controller, readers: new Set(), settled: false, promise: Promise.resolve(null as unknown as Response) };
    created.promise = apiFetch(url, { signal: controller.signal, cache: 'no-store', ...(etag ? { headers: { 'If-None-Match': etag } } : {}) }).then(async response => {
      // Keep cancellation ownership through the body read, not merely headers.
      let bytes: ArrayBuffer;
      try { bytes = await response.arrayBuffer(); }
      catch (error) {
        recordDiagnosticReadFailure(response, 'body_read', error instanceof Error && error.name === 'AbortError' ? 'request_cancelled' : undefined);
        throw error;
      }
      return new Response([204, 205, 304].includes(response.status) ? null : bytes, {
        status: response.status, statusText: response.statusText, headers: response.headers,
      });
    }).finally(() => {
      created.settled = true;
      if (reads.get(key) === created) reads.delete(key);
    });
    read = created;
    reads.set(key, read);
  }
  const shared = read;
  return new Promise((resolve, reject) => {
    const owner = {};
    let finished = false;
    const release = () => {
      signal.removeEventListener('abort', cancel);
      shared.readers.delete(owner);
      if (!shared.settled && !shared.readers.size) {
        if (reads.get(key) === shared) reads.delete(key);
        shared.controller.abort();
      }
    };
    const cancel = () => {
      if (finished) return;
      finished = true;
      release();
      reject(aborted());
    };
    shared.readers.add(owner);
    signal.addEventListener('abort', cancel, { once: true });
    shared.promise.then(response => {
      if (finished) return;
      finished = true;
      release();
      resolve(response.clone());
    }, error => {
      if (finished) return;
      finished = true;
      release();
      reject(error);
    });
    if (signal.aborted) cancel();
  });
}
