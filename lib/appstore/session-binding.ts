import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { EngineKind } from '../engines/types';
import { atomicWriteJson, readJsonFile } from './fs';
import { APPS_ROOT } from './paths';

/**
 * API 1.12 session bindings: the only way an installed app can name a Cortex
 * session it may later resume through `session.startTurn`.
 *
 * Cortex mints one per turn into the app MCP's env (`CORTEX_APP_SESSION_BINDING`)
 * for apps holding `session:write`. The app stores it opaquely and hands it back.
 * It can therefore only ever resume a session its own MCP was actually running
 * in — it cannot invent a session id, and a binding minted for one app is
 * refused for every other.
 *
 * Unlike the per-turn CUA key, a binding must outlive a Cortex restart (an app
 * subscribes today and fires tomorrow), so the HMAC key is persisted with 0600
 * under the App Store root rather than kept in process env.
 *
 * The first turn of a new chat has no provider session id yet; its binding
 * carries `draft:<turnId>`, and the new-session route records the real id once
 * it is known (`adoptAppSessionDraft`). A Realtime voice executor that mints a
 * new session carries a `draft-voice:<call>` slug instead, and the voice relay
 * records the real slug and id once the provider confirms them
 * (`adoptAppSessionVoiceDraft`).
 */

const VERSION = 'b1';
const MAX_ID = 512;
const DRAFT_PREFIX = 'draft:';
/** Slug a Realtime voice executor turn carries before its minted session is known. */
export const VOICE_DRAFT_SLUG_PREFIX = 'draft-voice:';
const MAX_DRAFTS = 500;
const PROVIDERS: readonly EngineKind[] = ['claude', 'codex', 'local', 'antigravity', 'grok', 'kimi'];

export interface AppSessionIdentity {
  provider: EngineKind;
  slug: string;
  sessionId: string;
}

interface BindingClaims extends AppSessionIdentity {
  appId: string;
  iat: number;
  /** Draft ids this session had before it was saved. Informational only: lets
   * an app see that a first-turn binding and a later one name one session. */
  aliases?: string[];
}

export class AppSessionBindingError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'AppSessionBindingError';
  }
}

function keyFile(): string {
  return path.join(APPS_ROOT, '.session-binding.key');
}

function draftsFile(): string {
  return path.join(APPS_ROOT, '.session-drafts.json');
}

let cachedKey: Buffer | null = null;

function bindingKey(): Buffer {
  if (cachedKey) return cachedKey;
  const file = keyFile();
  try {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 43) {
      cachedKey = Buffer.from(existing, 'base64url');
      return cachedKey;
    }
  } catch { /* first use: mint below */ }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const fresh = randomBytes(32).toString('base64url');
  try {
    // `wx` so two processes racing on first use agree on one key.
    fs.writeFileSync(file, `${fresh}\n`, { mode: 0o600, flag: 'wx' });
    cachedKey = Buffer.from(fresh, 'base64url');
  } catch {
    cachedKey = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64url');
  }
  return cachedKey;
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID && /^[\x21-\x7e]+$/.test(value);
}

function sign(encoded: string): string {
  return createHmac('sha256', bindingKey()).update(`${VERSION}.${encoded}`).digest('base64url');
}

function invalid(): never {
  throw new AppSessionBindingError('The session binding is invalid.', 'session_binding_invalid');
}

export function mintAppSessionBinding(appId: string, identity: AppSessionIdentity, now = Date.now()): string | null {
  if (!validId(appId) || !validId(identity.slug) || !validId(identity.sessionId)) return null;
  if (!PROVIDERS.includes(identity.provider)) return null;
  const aliases = draftAliasesFor(identity);
  const claims: BindingClaims = { appId, ...identity, iat: now, ...(aliases.length ? { aliases } : {}) };
  const encoded = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${VERSION}.${encoded}.${sign(encoded)}`;
}

/** Verify a binding for the calling app. `appId` comes from the host grant, never the app. */
export function verifyAppSessionBinding(token: unknown, appId: string): AppSessionIdentity {
  if (typeof token !== 'string' || token.length > 4096) return invalid();
  const [version, encoded, signature, extra] = token.split('.');
  if (version !== VERSION || !encoded || !signature || extra !== undefined) return invalid();
  const left = Buffer.from(signature);
  const right = Buffer.from(sign(encoded));
  if (left.length !== right.length || !timingSafeEqual(left, right)) return invalid();
  let claims: Partial<BindingClaims>;
  try { claims = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')); } catch { return invalid(); }
  if (!claims || claims.appId !== appId) return invalid();
  if (!PROVIDERS.includes(claims.provider as EngineKind) || !validId(claims.slug) || !validId(claims.sessionId)) return invalid();
  return { provider: claims.provider as EngineKind, slug: claims.slug, sessionId: claims.sessionId };
}

/** `slug` is set only for voice placeholders, whose slug is not the real one. */
type DraftMap = Record<string, { sessionId: string; slug?: string; at: number }>;

function draftKey(identity: AppSessionIdentity): string {
  return `${identity.provider}|${identity.slug}|${identity.sessionId}`;
}

function isPlaceholder(identity: AppSessionIdentity): boolean {
  return identity.sessionId.startsWith(DRAFT_PREFIX) || identity.slug.startsWith(VOICE_DRAFT_SLUG_PREFIX);
}

function recordDraft(key: string, adopted: { sessionId: string; slug?: string }): void {
  try {
    const drafts = readJsonFile<DraftMap>(draftsFile()) ?? {};
    const current = drafts[key];
    if (current?.sessionId === adopted.sessionId && current.slug === adopted.slug) return;
    drafts[key] = { ...adopted, at: Date.now() };
    const entries = Object.entries(drafts).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_DRAFTS);
    atomicWriteJson(draftsFile(), Object.fromEntries(entries));
  } catch {
    // Best effort: an unadopted draft only means that first-turn binding
    // cannot resume, which startTurn reports as `session_binding_unresolved`.
  }
}

/** Record the durable id a `draft:<turnId>` identity became. */
export function adoptAppSessionDraft(turnId: string, identity: AppSessionIdentity): void {
  if (!validId(turnId) || !validId(identity.sessionId)) return;
  recordDraft(draftKey({ ...identity, sessionId: `${DRAFT_PREFIX}${turnId}` }), { sessionId: identity.sessionId });
}

/** Record the durable session a Realtime voice executor's placeholder identity became. */
export function adoptAppSessionVoiceDraft(placeholder: AppSessionIdentity, identity: AppSessionIdentity): void {
  if (!placeholder.slug.startsWith(VOICE_DRAFT_SLUG_PREFIX) || placeholder.provider !== identity.provider) return;
  if (!validId(placeholder.sessionId) || !validId(identity.sessionId) || !validId(identity.slug)) return;
  if (isPlaceholder(identity)) return;
  recordDraft(draftKey(placeholder), { sessionId: identity.sessionId, slug: identity.slug });
}

/** The `draft:<turnId>` ids that were adopted as this durable session. */
function draftAliasesFor(identity: AppSessionIdentity): string[] {
  if (identity.sessionId.startsWith(DRAFT_PREFIX)) return [];
  const prefix = `${identity.provider}|${identity.slug}|`;
  try {
    const drafts = readJsonFile<DraftMap>(draftsFile()) ?? {};
    return Object.entries(drafts)
      .filter(([key, value]) => key.startsWith(prefix) && value.sessionId === identity.sessionId)
      .map(([key]) => key.slice(prefix.length))
      .slice(0, 5);
  } catch {
    return [];
  }
}

/** Resolve a draft identity to its durable session, or null while still unknown. */
export function resolveAppSessionIdentity(identity: AppSessionIdentity): AppSessionIdentity | null {
  if (!isPlaceholder(identity)) return identity;
  const drafts = readJsonFile<DraftMap>(draftsFile()) ?? {};
  const adopted = drafts[draftKey(identity)];
  if (!adopted || !validId(adopted.sessionId)) return null;
  return { ...identity, slug: validId(adopted.slug) ? adopted.slug : identity.slug, sessionId: adopted.sessionId };
}

// Where to POST resumed turns. Recorded from the origin each real turn was
// served on (the same reason Crucix refuses to guess from PORT: with autoPort
// the server rarely sits on a predictable port, and a guess can reach a
// different Cortex instance).
declare global {
  // eslint-disable-next-line no-var
  var __cortexAppSessionOrigin: string | undefined;
}

export function rememberCortexOrigin(origin: string | undefined): void {
  if (!origin) return;
  try {
    const url = new URL(origin);
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost' && url.hostname !== '[::1]') return;
    global.__cortexAppSessionOrigin = url.origin;
  } catch { /* ignore malformed */ }
}

export function cortexOrigin(): string | null {
  return global.__cortexAppSessionOrigin || process.env.CORTEX_APP_URL?.replace(/\/$/, '') || null;
}
