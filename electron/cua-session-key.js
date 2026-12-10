// Verify-only mirror of lib/cua/mcp-authorization.ts's requireCuaSessionKey
// (D2: independent copy, not a shared module -- that file is TypeScript
// consumed by the Next server; this file is plain CommonJS consumed by
// Electron's main process). Both sides read the same CORTEX_CUA_MCP_SECRET
// env var, minted once in electron/main.js before the Next child is spawned
// (which inherits it via env passthrough), so a token minted by
// lib/computer-control.ts verifies here with the identical secret. Electron
// never mints a session key itself -- only Next does, for a spawned provider
// process's own env.

'use strict';

const crypto = require('node:crypto');

const SECRET_ENV = 'CORTEX_CUA_MCP_SECRET';
const VERSION = 'v1';
const MAX_ID = 512;
const PROVIDERS = new Set(['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi']);

class CuaSessionKeyError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'CuaSessionKeyError';
    this.code = code;
  }
}

function invalid() {
  throw new CuaSessionKeyError('The computer-use session capability is invalid or expired.', 'cua_session_invalid');
}

function validField(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID && /^[\x21-\x7e]+$/.test(value);
}

function requireCuaSessionKey(token, now) {
  const nowMs = now === undefined ? Date.now() : now;
  const secret = process.env[SECRET_ENV];
  if (typeof token !== 'string' || !secret) return invalid();
  const parts = token.split('.');
  if (parts.length !== 3) return invalid();
  const [version, encoded, signature] = parts;
  if (version !== VERSION || !encoded || !signature) return invalid();
  const expected = crypto.createHmac('sha256', secret).update(`${version}.${encoded}`).digest('base64url');
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return invalid();
  let claims;
  try {
    claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return invalid();
  }
  if (
    !claims
    || !PROVIDERS.has(claims.provider)
    || !validField(claims.slug)
    || !validField(claims.sessionId)
    || !validField(claims.nonce)
    || !Number.isSafeInteger(claims.exp)
    || claims.exp <= nowMs
  ) {
    return invalid();
  }
  return { provider: claims.provider, slug: claims.slug, sessionId: claims.sessionId };
}

module.exports = { requireCuaSessionKey, CuaSessionKeyError };
