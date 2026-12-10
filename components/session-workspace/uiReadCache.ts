/** Small renderer cache for the two shared opening resources. Writers/focus
 * invalidate explicitly; externally written program heartbeats expire in 10 s. */
type Entry = { value?: unknown; loadedAt: number; revision: number; pendingRevision?: number; pending?: Promise<unknown> };
const entries = new Map<string, Entry>();
export function invalidateUiRead(url: string): void {
  const entry = entries.get(url);
  if (entry) { entry.loadedAt = -Infinity; entry.revision++; }
}
export async function readUiResource<T>(url: string, maxAgeMs: number): Promise<T> {
  let entry = entries.get(url);
  if (!entry) { entry = { loadedAt: -Infinity, revision: 0 }; entries.set(url, entry); }
  if (entry.pending) {
    if (entry.pendingRevision !== entry.revision) {
      await entry.pending;
      return readUiResource<T>(url, maxAgeMs);
    }
    return entry.pending as Promise<T>;
  }
  if (entry.value !== undefined && performance.now() - entry.loadedAt < maxAgeMs) return entry.value as T;
  const revision = entry.revision;
  const startedAt = performance.now();
  entry.pendingRevision = revision;
  entry.pending = (async () => {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Read failed: ${response.status}`);
    const next = await response.json();
    if (entry.value !== undefined && JSON.stringify(entry.value) === JSON.stringify(next)) {
      if (revision === entry.revision) entry.loadedAt = startedAt;
      return entry.value;
    }
    entry.value = next;
    if (revision === entry.revision) entry.loadedAt = startedAt;
    return next;
  })().finally(() => { entry.pending = undefined; });
  return entry.pending as Promise<T>;
}
