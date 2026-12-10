import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import type { EngineKind } from '@/lib/engines/types';

declare global { var __cortexForkCapabilityKey: Buffer | undefined; }
const key = globalThis.__cortexForkCapabilityKey || randomBytes(32);
globalThis.__cortexForkCapabilityKey = key;

export interface SessionForkFirstSendCapability { readonly forkId: string; readonly provider: EngineKind; readonly cwd: string; readonly expiresAt: number; }

function sign(payload: string): string { return createHmac('sha256', key).update(payload).digest('base64url'); }

export function mintSessionForkFirstSendCapability(input: Omit<SessionForkFirstSendCapability, 'expiresAt'> & { readonly now?: number; readonly ttlMs?: number }): string {
  if (!input.forkId || input.forkId.length > 128 || !path.isAbsolute(input.cwd) || input.cwd.length > 8 * 1024) {
    throw new Error('The fork first-send capability input is invalid.');
  }
  const expiresAt = (input.now ?? Date.now()) + (input.ttlMs ?? 5 * 60_000);
  const payload = Buffer.from(JSON.stringify({ forkId: input.forkId, provider: input.provider, cwd: input.cwd, expiresAt }), 'utf8').toString('base64url');
  return `sff1.${payload}.${sign(payload)}`;
}

export function verifySessionForkFirstSendCapability(token: string, now = Date.now()): SessionForkFirstSendCapability | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [prefix, payload, signature] = parts;
  if (prefix !== 'sff1' || !payload || !signature) return null;
  const expected = Buffer.from(sign(payload)); const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const value = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SessionForkFirstSendCapability;
    if (!['claude','codex','meta','local','antigravity','grok','kimi'].includes(value.provider)
      || typeof value.forkId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(value.forkId)
      || typeof value.cwd !== 'string' || !path.isAbsolute(value.cwd) || value.cwd.length > 8 * 1024
      || !Number.isSafeInteger(value.expiresAt) || value.expiresAt <= now || value.expiresAt > now + 5 * 60_000) return null;
    return Object.freeze(value);
  } catch { return null; }
}
