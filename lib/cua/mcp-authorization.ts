import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { EngineKind } from '@/lib/engines/types';

const SECRET_ENV = 'CORTEX_CUA_MCP_SECRET';
const VERSION = 'v1';
const MAX_ID = 512;
const TTL_MS = 2 * 60 * 60_000;

export interface CuaSessionIdentity {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

interface CuaSessionClaims extends CuaSessionIdentity {
  nonce: string;
  exp: number;
}

function secret(): string {
  process.env[SECRET_ENV] ||= randomBytes(32).toString('base64url');
  return process.env[SECRET_ENV]!;
}

function valid(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID && /^[\x21-\x7e]+$/.test(value);
}

function invalid(): never {
  throw Object.assign(new Error('The computer-use session capability is invalid or expired.'), { code: 'cua_session_invalid' });
}

export function mintCuaSessionKey(input: CuaSessionIdentity & { now?: number }): string {
  if (!valid(input.slug) || !valid(input.sessionId)) return invalid();
  const claims: CuaSessionClaims = {
    provider: input.provider,
    slug: input.slug,
    sessionId: input.sessionId,
    nonce: randomBytes(16).toString('base64url'),
    exp: (input.now ?? Date.now()) + TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signature = createHmac('sha256', secret()).update(`${VERSION}.${encoded}`).digest('base64url');
  return `${VERSION}.${encoded}.${signature}`;
}

export function requireCuaSessionKey(token: string, now = Date.now()): CuaSessionIdentity {
  const [version, encoded, signature, extra] = token.split('.');
  if (version !== VERSION || !encoded || !signature || extra) return invalid();
  const expected = createHmac('sha256', secret()).update(`${version}.${encoded}`).digest('base64url');
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return invalid();
  let claims: Partial<CuaSessionClaims>;
  try { claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')); } catch { return invalid(); }
  const exp = claims?.exp;
  if (!claims || !['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'].includes(claims.provider || '') || !valid(claims.slug) || !valid(claims.sessionId) || !valid(claims.nonce) || !Number.isSafeInteger(exp)) return invalid();
  if (typeof exp !== 'number' || exp <= now) return invalid();
  return { provider: claims.provider as EngineKind, slug: claims.slug, sessionId: claims.sessionId };
}
