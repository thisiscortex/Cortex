import { sessionCacheByteBudget } from './cache-limits';

export interface SessionResponseRepresentation {
  revision: string;
  title: string | null;
  cwd: string | null;
  messageCount: number;
  activeTurn: boolean;
  settings: unknown;
  limit: number | null;
  before: number | null;
}

interface ResponseEntry {
  etag: string;
  sourceVersion: string;
  representation: SessionResponseRepresentation;
  body: Buffer<ArrayBuffer>;
  cost: number;
}

/** One representation per identity; the logical key is identity + exact ETag. */
export class SessionResponseCache {
  private readonly entries = new Map<string, ResponseEntry>();
  private bytes = 0;

  constructor(readonly maxBytes: number, readonly maxEntries = 256,
    readonly maxEntryBytes = 4 * 1024 * 1024) {}

  get stats() {
    return { entries: this.entries.size, bytes: this.bytes, maxBytes: this.maxBytes };
  }

  peek(identity: string, sourceVersion: string | null): ResponseEntry | null {
    const entry = this.entries.get(identity);
    if (!entry) return null;
    if (sourceVersion === null || entry.sourceVersion !== sourceVersion) {
      this.invalidate(identity);
      return null;
    }
    return entry;
  }

  get(identity: string, sourceVersion: string, etag: string): ResponseEntry | null {
    const entry = this.peek(identity, sourceVersion);
    if (!entry) return null;
    if (entry.etag !== etag) {
      this.invalidate(identity);
      return null;
    }
    this.entries.delete(identity);
    this.entries.set(identity, entry);
    return entry;
  }

  put(identity: string, sourceVersion: string, etag: string,
    representation: SessionResponseRepresentation, rawBody: Buffer<ArrayBuffer>): ResponseEntry | null {
    this.invalidate(identity);
    // Large bodies bypass admission before metadata work or unrelated eviction.
    if (representation.activeTurn || this.maxEntries < 1 || this.maxBytes < 1
      || rawBody.byteLength > this.maxEntryBytes) return null;
    // Exact retained Buffer bytes plus a conservative metadata/map allowance.
    const metadata = JSON.stringify({ identity, sourceVersion, etag, representation });
    const cost = rawBody.byteLength + 2 * Buffer.byteLength(metadata, 'utf8') + 512;
    if (cost > this.maxBytes) return null;
    const entry = { etag, sourceVersion, representation: structuredClone(representation), body: rawBody, cost };
    this.entries.set(identity, entry);
    this.bytes += cost;
    while (this.entries.size > this.maxEntries || this.bytes > this.maxBytes) {
      this.invalidate(this.entries.keys().next().value!);
    }
    return entry;
  }

  invalidate(identity: string): void {
    const entry = this.entries.get(identity);
    if (!entry) return;
    this.bytes -= entry.cost;
    this.entries.delete(identity);
  }
}

declare global {
  // Next bundles modules per route; the response budget must span those bundles.
  // eslint-disable-next-line no-var
  var __cortexSessionResponseCache: SessionResponseCache | undefined;
}

export function sessionResponseCache(): SessionResponseCache {
  return globalThis.__cortexSessionResponseCache ??= new SessionResponseCache(
    sessionCacheByteBudget(process.env.CORTEX_SESSION_RESPONSE_CACHE_MB, 64),
    256,
    sessionCacheByteBudget(process.env.CORTEX_SESSION_RESPONSE_ENTRY_MB, 4),
  );
}

export function sessionResponseIdentity(provider: string, home: string, slug: string, sessionId: string): string {
  return JSON.stringify([provider, home, slug, sessionId]);
}
