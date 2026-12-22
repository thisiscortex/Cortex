'use strict';

const ENGINE_KINDS = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'];
const MAX_IDENTITY_LENGTH = 512;

function isEngineKind(value) {
  return typeof value === 'string' && ENGINE_KINDS.includes(value);
}

function isBoundedNonEmptyString(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_IDENTITY_LENGTH;
}

/**
 * Builds the same-origin chat-hud window URL. No cwd, prompt, approval body,
 * browser context, or token ever enters this URL — only a non-secret window
 * marker plus either a canonical provider/slug/sessionId identity or the
 * provider-only `draft=1` marker for a brand-new unsaved session
 * (plans/cortex-chat-hud/03-target-architecture.md §4 "URL").
 */
function buildChatHudUrl(appUrl, identity) {
  // The Jarvis HUD is its own surface: no provider, session or chat view.
  if (identity?.jarvis === true) {
    const jarvis = new URL(appUrl);
    jarvis.searchParams.set('cortexWindow', 'chat-hud');
    jarvis.searchParams.set('mode', 'jarvis');
    return jarvis.toString();
  }
  if (!identity || !isEngineKind(identity.provider)) {
    throw new Error('chat-hud-url: provider must be a canonical EngineKind value');
  }
  const url = new URL(appUrl);
  url.searchParams.set('cortexWindow', 'chat-hud');
  url.searchParams.set('provider', identity.provider);
  if (identity.draft === true) {
    url.searchParams.set('draft', '1');
    return url.toString();
  }
  if (!isBoundedNonEmptyString(identity.slug) || !isBoundedNonEmptyString(identity.sessionId)) {
    throw new Error('chat-hud-url: slug and sessionId must be non-empty bounded strings');
  }
  url.searchParams.set('slug', identity.slug);
  url.searchParams.set('sessionId', identity.sessionId);
  return url.toString();
}

/**
 * Parses a chat-hud window URL back into its identity, used both by the
 * renderer bootstrap and by controller tests. Returns `null` rather than
 * throwing on anything malformed — a bad/foreign URL should fail closed to
 * "not a chat-hud target," not crash the caller.
 */
function parseChatHudUrl(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.searchParams.get('cortexWindow') !== 'chat-hud') return null;
  if (url.searchParams.get('mode') === 'jarvis') return { jarvis: true };
  const provider = url.searchParams.get('provider');
  if (!isEngineKind(provider)) return null;
  if (url.searchParams.get('draft') === '1') return { provider, draft: true };
  const slug = url.searchParams.get('slug');
  const sessionId = url.searchParams.get('sessionId');
  if (!isBoundedNonEmptyString(slug) || !isBoundedNonEmptyString(sessionId)) return null;
  return { provider, slug, sessionId };
}

/**
 * True only when `targetUrl` resolves to the same origin as `appUrl` — the
 * one navigation confinement the HUD's restricted preload/BrowserWindow
 * relies on (§4 "Validation": "The HUD may navigate only inside
 * getAppUrl().origin").
 */
function isSameOriginAsApp(appUrl, targetUrl) {
  try {
    return new URL(targetUrl).origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

/** Two identities are the "same provider" retarget only when provider matches; slug/session may differ. */
function isSameProvider(a, b) {
  return !!a && !!b && !a.jarvis && !b.jarvis && a.provider === b.provider;
}

module.exports = {
  ENGINE_KINDS,
  isEngineKind,
  isBoundedNonEmptyString,
  buildChatHudUrl,
  parseChatHudUrl,
  isSameOriginAsApp,
  isSameProvider,
};
