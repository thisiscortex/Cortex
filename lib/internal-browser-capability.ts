import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

interface BrowserCapability {
  token: string;
  sessionId: string;
  workspaceOwner: string;
  origin: string;
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexBrowserCapabilities: Map<string, BrowserCapability> | undefined;
}

const capabilities = globalThis.__cortexBrowserCapabilities || new Map<string, BrowserCapability>();
globalThis.__cortexBrowserCapabilities = capabilities;

const CAPABILITY_VERSION = 'v1';
const CAPABILITY_SECRET_ENV = 'CORTEX_BROWSER_CAPABILITY_SECRET';
const REVOKED_CAPABILITIES_ENV = 'CORTEX_BROWSER_REVOKED_CAPABILITIES';
const MAX_REVOKED_CAPABILITIES = 512;

function canonicalCapabilityOrigin(value: string): string | null {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase();
    if (
      url.username
      || url.password
      || url.protocol !== 'http:'
      || !['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname)
    ) {
      return null;
    }
    // Next development can rewrite an inbound 127.0.0.1 request URL to
    // localhost while retaining the same loopback listener and port.
    return `http://localhost${url.port ? `:${url.port}` : ''}`;
  } catch {
    return null;
  }
}

function signingSecret(): string {
  // Electron development and packaged launches seed this before Next starts,
  // so separately bundled route modules share one launch-only signer. Plain
  // Next development falls back to a process-scoped value.
  process.env[CAPABILITY_SECRET_ENV] ||= randomBytes(32).toString('base64url');
  return process.env[CAPABILITY_SECRET_ENV]!;
}

function signedToken(sessionId: string, workspaceOwner: string, origin: string): string {
  const canonicalOrigin = canonicalCapabilityOrigin(origin);
  if (!canonicalOrigin) throw new Error('Cortex browser capability requires a loopback HTTP origin.');
  const claims = Buffer.from(JSON.stringify({
    sessionId,
    workspaceOwner,
    origin: canonicalOrigin,
    nonce: randomBytes(16).toString('base64url'),
  }), 'utf8').toString('base64url');
  const signature = createHmac('sha256', signingSecret()).update(`${CAPABILITY_VERSION}.${claims}`).digest('base64url');
  return `${CAPABILITY_VERSION}.${claims}.${signature}`;
}

function tokenDigest(token: string): string {
  return createHmac('sha256', signingSecret()).update(`revoked:${token}`).digest('base64url');
}

function revokedCapabilityDigests(): string[] {
  return (process.env[REVOKED_CAPABILITIES_ENV] || '').split(',').filter(Boolean);
}

function isRevoked(token: string): boolean {
  return revokedCapabilityDigests().includes(tokenDigest(token));
}

function rememberRevoked(token: string): void {
  const digests = revokedCapabilityDigests();
  const digest = tokenDigest(token);
  if (!digests.includes(digest)) digests.push(digest);
  process.env[REVOKED_CAPABILITIES_ENV] = digests.slice(-MAX_REVOKED_CAPABILITIES).join(',');
}

function validatesSignedToken(token: string, origin: string): boolean {
  const canonicalOrigin = canonicalCapabilityOrigin(origin);
  if (!canonicalOrigin) return false;
  const [version, claims, suppliedSignature, extra] = token.split('.');
  if (version !== CAPABILITY_VERSION || !claims || !suppliedSignature || extra !== undefined) return false;
  const expectedSignature = createHmac('sha256', signingSecret()).update(`${version}.${claims}`).digest('base64url');
  const left = Buffer.from(suppliedSignature);
  const right = Buffer.from(expectedSignature);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return false;
  try {
    const decoded = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) as Record<string, unknown>;
    return typeof decoded.sessionId === 'string'
      && decoded.sessionId.length > 0
      && typeof decoded.workspaceOwner === 'string'
      && decoded.workspaceOwner.length > 0
      && decoded.workspaceOwner.length <= 512
      && !/[\s\x00-\x1f\x7f]/.test(decoded.workspaceOwner)
      && typeof decoded.origin === 'string'
      && canonicalCapabilityOrigin(decoded.origin) === canonicalOrigin;
  } catch {
    return false;
  }
}

export function mintInternalBrowserCapability(sessionId: string, origin: string, workspaceOwner = `session:${sessionId}`): string {
  const canonicalOrigin = canonicalCapabilityOrigin(origin);
  if (!canonicalOrigin) throw new Error('Cortex browser capability requires a loopback HTTP origin.');
  if (!sessionId || !workspaceOwner || workspaceOwner.length > 512 || /[\s\x00-\x1f\x7f]/.test(workspaceOwner)) {
    throw new Error('Cortex browser capability requires a bounded session and workspace owner.');
  }
  const key = `${sessionId}:${workspaceOwner}:${canonicalOrigin}`;
  const existing = capabilities.get(key);
  if (existing) return existing.token;
  const token = signedToken(sessionId, workspaceOwner, origin);
  capabilities.set(key, { token, sessionId, workspaceOwner, origin: canonicalOrigin });
  return token;
}

export function validateInternalBrowserCapability(token: string, origin: string): boolean {
  if (!token || isRevoked(token)) return false;
  const canonicalOrigin = canonicalCapabilityOrigin(origin);
  if (!canonicalOrigin) return false;
  for (const capability of capabilities.values()) {
    if (capability.origin !== canonicalOrigin || capability.token.length !== token.length) continue;
    if (timingSafeEqual(Buffer.from(capability.token), Buffer.from(token))) return true;
  }
  // Next can evaluate route handlers in separate module runtimes. The signed
  // launch-scoped form remains verifiable when the in-memory index is not the
  // same object, while still binding authority to this process launch, exact
  // loopback origin, and provider conversation.
  return validatesSignedToken(token, origin);
}

/** Return the signed session claim only after the ordinary capability verifier
 * succeeds. Callers use this to bind a second host registry to the exact
 * provider session without exposing the raw token downstream. */
export function internalBrowserCapabilitySessionId(token: string, origin: string): string | null {
  if (!validateInternalBrowserCapability(token, origin)) return null;
  for (const capability of capabilities.values()) {
    if (capability.origin !== canonicalCapabilityOrigin(origin) || capability.token.length !== token.length) continue;
    if (timingSafeEqual(Buffer.from(capability.token), Buffer.from(token))) return capability.sessionId;
  }
  try {
    const [, claims] = token.split('.');
    const decoded = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) as { sessionId?: unknown };
    return typeof decoded.sessionId === 'string' && decoded.sessionId ? decoded.sessionId : null;
  } catch {
    return null;
  }
}

/** Browser workspace claim, distinct from raw provider session authority used
 * by every other Cortex host tool and the delegated-child gate. */
export function internalBrowserCapabilityWorkspaceOwner(token: string, origin: string): string | null {
  if (!validateInternalBrowserCapability(token, origin)) return null;
  for (const capability of capabilities.values()) {
    if (capability.origin !== canonicalCapabilityOrigin(origin) || capability.token.length !== token.length) continue;
    if (timingSafeEqual(Buffer.from(capability.token), Buffer.from(token))) return capability.workspaceOwner;
  }
  try {
    const [, claims] = token.split('.');
    const decoded = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')) as { workspaceOwner?: unknown };
    return typeof decoded.workspaceOwner === 'string' && decoded.workspaceOwner ? decoded.workspaceOwner : null;
  } catch {
    return null;
  }
}

export function revokeInternalBrowserCapabilities(sessionId: string): void {
  for (const [key, capability] of capabilities) {
    if (capability.sessionId === sessionId || capability.workspaceOwner === sessionId) {
      rememberRevoked(capability.token);
      capabilities.delete(key);
    }
  }
}

export function adoptInternalBrowserCapabilities(fromSessionId: string, toSessionId: string): void {
  if (!fromSessionId || !toSessionId || fromSessionId === toSessionId) return;
  for (const [key, capability] of [...capabilities]) {
    if (capability.sessionId !== fromSessionId) continue;
    capabilities.set(`${toSessionId}:${capability.workspaceOwner}:${capability.origin}`, { ...capability, sessionId: toSessionId });
    capabilities.delete(key);
  }
}
