import { createHash } from 'node:crypto';
import type { EngineKind } from '@/lib/engines/types';
import { normalizeEngineKind } from '@/lib/engines';
import { sessionCatalogHomeIdentity } from '@/lib/session-catalog/service';
import { assertCanonicalResponseStyleSession } from '@/lib/response-style/session';
import type { BrainBuildAuthority } from './jobs';

export function brainJobOwnerKey(provider: EngineKind, sessionId: string) {
  return createHash('sha256').update(JSON.stringify([provider, sessionCatalogHomeIdentity(provider), sessionId])).digest('hex');
}

/** UI ownership lasts for this server process/deadline, independently of an agent turn. */
export function brainUiBuildAuthority(providerInput: unknown, slug: string, sessionId: string): BrainBuildAuthority {
  const provider = normalizeEngineKind(typeof providerInput === 'string' ? providerInput : null);
  if (!provider || !slug || !sessionId) throw Object.assign(new Error('A canonical provider session is required.'), { status: 400 });
  assertCanonicalResponseStyleSession(provider, slug, sessionId);
  const ownerKey = brainJobOwnerKey(provider, sessionId);
  return { sessionId, turnId: 'ui', ownerKey, source: 'ui', isActive: () => brainJobOwnerKey(provider, sessionId) === ownerKey };
}

/** Bound source input before parsing; the UI uses the same 2 MiB build ceiling as MCP. */
export async function readBrainJobRequest(request: Request): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new Error('Content-Type must be application/json.');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('A JSON body is required.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) { await reader.cancel(); throw Object.assign(new Error('Brain build request is too large.'), { status: 413 }); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  let body: unknown;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new Error('Invalid Brain build JSON.'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid Brain build request.');
  return body as Record<string, unknown>;
}
