import { randomBytes } from 'crypto';
import type { ComputerUsePreviewRef } from './computer-use-presentation';

export const COMPUTER_USE_PREVIEW_MAX_BYTES = Math.floor(1.5 * 1024 * 1024);
export const COMPUTER_USE_PREVIEW_MAX_TOTAL_BYTES = 24 * 1024 * 1024;
export const COMPUTER_USE_PREVIEW_MAX_ENTRIES = 24;
export const COMPUTER_USE_PREVIEW_TTL_MS = 6 * 60 * 1000;

export type ComputerUsePreviewMimeType = ComputerUsePreviewRef['mimeType'];

interface PreviewEntry extends ComputerUsePreviewRef {
  bytes: Buffer;
}

interface CacheOptions {
  now?: () => number;
  randomId?: () => string;
  maxBytes?: number;
  maxTotalBytes?: number;
  maxEntries?: number;
  ttlMs?: number;
}

const MIME_TYPES = new Set<ComputerUsePreviewMimeType>(['image/png', 'image/jpeg', 'image/webp']);

function strictBase64(value: string, maxBytes: number): Buffer | null {
  const maxChars = Math.ceil(maxBytes / 3) * 4;
  if (!value || value.length > maxChars || value.length % 4 !== 0) return null;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64') !== value) return null;
  return bytes;
}

function magicMatches(bytes: Buffer, mimeType: ComputerUsePreviewMimeType): boolean {
  if (mimeType === 'image/png') {
    return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (mimeType === 'image/jpeg') {
    return bytes.length >= 4
      && bytes[0] === 0xff && bytes[1] === 0xd8
      && bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;
  }
  if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return false;
  return bytes.readUInt32LE(4) + 8 === bytes.length;
}

export class ComputerUsePreviewCache {
  private readonly entries = new Map<string, PreviewEntry>();
  private readonly now: () => number;
  private readonly randomId: () => string;
  private readonly maxBytes: number;
  private readonly maxTotalBytes: number;
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private totalBytes = 0;

  constructor(options: CacheOptions = {}) {
    this.now = options.now ?? Date.now;
    this.randomId = options.randomId ?? (() => randomBytes(16).toString('base64url'));
    this.maxBytes = options.maxBytes ?? COMPUTER_USE_PREVIEW_MAX_BYTES;
    this.maxTotalBytes = options.maxTotalBytes ?? COMPUTER_USE_PREVIEW_MAX_TOTAL_BYTES;
    this.maxEntries = options.maxEntries ?? COMPUTER_USE_PREVIEW_MAX_ENTRIES;
    this.ttlMs = options.ttlMs ?? COMPUTER_USE_PREVIEW_TTL_MS;
  }

  put(data: string, mimeType: string): ComputerUsePreviewRef | null {
    if (!MIME_TYPES.has(mimeType as ComputerUsePreviewMimeType)) return null;
    const typedMime = mimeType as ComputerUsePreviewMimeType;
    const bytes = strictBase64(data, this.maxBytes);
    if (!bytes || !magicMatches(bytes, typedMime)) return null;
    this.evictExpired();

    let id = this.randomId();
    while (!/^[A-Za-z0-9_-]{16,64}$/.test(id) || this.entries.has(id)) id = this.randomId();
    const createdAt = this.now();
    const entry: PreviewEntry = {
      id,
      mimeType: typedMime,
      byteLength: bytes.length,
      createdAt,
      expiresAt: createdAt + this.ttlMs,
      bytes,
    };
    this.entries.set(id, entry);
    this.totalBytes += bytes.length;
    this.enforceBounds();
    return this.entries.has(id) ? this.reference(entry) : null;
  }

  get(id: string): PreviewEntry | null {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return null;
    this.evictExpired();
    const entry = this.entries.get(id);
    if (!entry) return null;
    this.entries.delete(id);
    this.entries.set(id, entry);
    return entry;
  }

  stats(): { entries: number; bytes: number } {
    this.evictExpired();
    return { entries: this.entries.size, bytes: this.totalBytes };
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  private reference(entry: PreviewEntry): ComputerUsePreviewRef {
    return {
      id: entry.id,
      mimeType: entry.mimeType,
      byteLength: entry.byteLength,
      createdAt: entry.createdAt,
      expiresAt: entry.expiresAt,
    };
  }

  private evictExpired(): void {
    const now = this.now();
    for (const [id, entry] of this.entries) {
      if (entry.expiresAt <= now) this.remove(id, entry);
    }
  }

  private enforceBounds(): void {
    while (this.entries.size > this.maxEntries || this.totalBytes > this.maxTotalBytes) {
      const oldest = this.entries.entries().next().value as [string, PreviewEntry] | undefined;
      if (!oldest) break;
      this.remove(oldest[0], oldest[1]);
    }
  }

  private remove(id: string, entry: PreviewEntry): void {
    if (!this.entries.delete(id)) return;
    this.totalBytes -= entry.byteLength;
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexComputerUsePreviewCache: ComputerUsePreviewCache | undefined;
}

function sharedCache(): ComputerUsePreviewCache {
  return globalThis.__cortexComputerUsePreviewCache ??= new ComputerUsePreviewCache();
}

export function cacheComputerUsePreview(data: string, mimeType: string): ComputerUsePreviewRef | null {
  return sharedCache().put(data, mimeType);
}

export function readComputerUsePreview(id: string): PreviewEntry | null {
  return sharedCache().get(id);
}

export function computerUsePreviewCacheStats(): { entries: number; bytes: number } {
  return sharedCache().stats();
}
