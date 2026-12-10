const crypto = require('crypto');
const fs = require('fs');

const PROVIDERS = ['claude', 'codex', 'grok', 'antigravity', 'meta', 'local'];

// Per-contact reply cap. Mirrors lib/messengers/reply-limit.ts (the UI and the
// settings route validate with it); a missing or out-of-range value means the
// default, never "no limit".
const REPLY_LIMIT = {
  maxReplies: { min: 1, max: 100, fallback: 12 },
  windowMinutes: { min: 1, max: 1440, fallback: 10 },
};
function readReplyLimitValue(field, value) {
  const { min, max, fallback } = REPLY_LIMIT[field];
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}
function readReplyLimit(settings, maxRepliesKey, replyWindowKey) {
  return {
    max: readReplyLimitValue('maxReplies', maxRepliesKey ? settings[maxRepliesKey] : undefined),
    windowMs: readReplyLimitValue('windowMinutes', replyWindowKey ? settings[replyWindowKey] : undefined) * 60 * 1000,
  };
}

// Exactly one auto-reply provider may be enabled at a time. When a settings file
// somehow carries several (an older build, a hand edit), prefer the configured
// default and drop the rest rather than letting two engines answer one contact.
function normalizeAutoReplyProviders({ defaultProvider, autoReplyProviders }) {
  const providers = {
    claude: autoReplyProviders?.claude === true,
    codex: autoReplyProviders?.codex === true,
    grok: autoReplyProviders?.grok === true,
    antigravity: autoReplyProviders?.antigravity === true,
    meta: autoReplyProviders?.meta === true,
    local: autoReplyProviders?.local === true,
  };
  const enabled = PROVIDERS.filter((p) => providers[p]);
  if (enabled.length <= 1) return providers;
  const preferred = providers[defaultProvider] ? defaultProvider : enabled[0];
  return {
    claude: preferred === 'claude',
    codex: preferred === 'codex',
    grok: preferred === 'grok',
    antigravity: preferred === 'antigravity',
    meta: preferred === 'meta',
    local: preferred === 'local',
  };
}

// Handle both legacy string entries and { sessionId, name, provider, slug } objects.
function getSessionId(entry) {
  if (!entry) return null;
  return typeof entry === 'string' ? entry : entry.sessionId;
}

function getSessionProvider(entry, fallback) {
  if (!entry || typeof entry === 'string') return fallback;
  return PROVIDERS.includes(entry.provider) ? entry.provider : 'claude';
}

function getSessionSlug(entry) {
  if (!entry || typeof entry === 'string') return null;
  return typeof entry.slug === 'string' && entry.slug ? entry.slug : null;
}

// `sessions.json` is shared by every sidecar. WhatsApp keys entries by the raw
// `<number>@c.us` id it has always used, so those keys must not move. Every
// other platform is namespaced, because a bare Telegram user id could otherwise
// collide with an unrelated contact and silently hand one person's conversation
// to another.
function sendSessionUpdate(key, entry, expectedSessionId) {
  if (typeof process.send !== 'function' || !process.connected) return;
  process.send({
    type: 'messenger-session-update',
    requestId: crypto.randomUUID(),
    key,
    entry,
    expectedSessionId: expectedSessionId ?? null,
  });
}

function contactKey(platform, id, accountId = 'legacy-default') {
  if (platform !== 'whatsapp') return `${platform}:${id}`;
  return accountId === 'legacy-default' ? String(id) : `whatsapp:${accountId}:${id}`;
}

// The settings file is written by the Cortex UI and only read here. Each
// platform stores its persona and provider toggles under its own keys so
// WhatsApp and Telegram can run different providers, or one and not the other.
function createSettingsReader({
  settingsFile,
  sessionsFile,
  promptKey,
  providersKey,
  defaultPrompt,
  blacklistKey,
  replyModeKey,
  allowlistKey,
  maxRepliesKey,
  replyWindowKey,
  fullAccessKey,
}) {
  function loadSettings() {
    try {
      const settings = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      const defaultProvider = PROVIDERS.includes(settings.defaultProvider) ? settings.defaultProvider : 'claude';
      // `autoReplyEnabled` predates per-provider toggles and predates Telegram,
      // so it seeds WhatsApp's keys only.
      const legacyAutoReply = providersKey === 'autoReplyProviders' && settings.autoReplyEnabled === true;
      const stored = settings[providersKey];
      const autoReplyProviders = normalizeAutoReplyProviders({
        defaultProvider,
        autoReplyProviders: {
          claude: typeof stored?.claude === 'boolean' ? stored.claude : legacyAutoReply,
          codex: typeof stored?.codex === 'boolean' ? stored.codex : legacyAutoReply,
          grok: typeof stored?.grok === 'boolean' ? stored.grok : false,
          antigravity: typeof stored?.antigravity === 'boolean' ? stored.antigravity : false,
          meta: typeof stored?.meta === 'boolean' ? stored.meta : false,
          local: typeof stored?.local === 'boolean' ? stored.local : false,
        },
      });
      const systemPrompt = typeof settings[promptKey] === 'string' && settings[promptKey].trim()
        ? settings[promptKey]
        : defaultPrompt;
      // People the owner asked the bot never to answer. Read with the rest of
      // the settings on every message, so a change applies to the next one.
      const blacklist = blacklistKey && Array.isArray(settings[blacklistKey])
        ? settings[blacklistKey].filter((entry) => typeof entry === 'string')
        : [];
      // Default is to answer everyone; "only" restricts replies to the allowlist.
      const replyMode = replyModeKey && settings[replyModeKey] === 'only' ? 'only' : 'all';
      const allowlist = allowlistKey && Array.isArray(settings[allowlistKey])
        ? settings[allowlistKey].filter((entry) => typeof entry === 'string')
        : [];
      const replyLimit = readReplyLimit(settings, maxRepliesKey, replyWindowKey);
      // Auto-reply turns are always isolated. Older full-access keys are
      // deliberately ignored and disappear when Cortex next saves settings.
      const fullAccess = false;
      return { autoReplyProviders, defaultProvider, systemPrompt, blacklist, replyMode, allowlist, replyLimit, fullAccess };
    } catch {
      return {
        autoReplyProviders: { claude: false, codex: false, grok: false, antigravity: false, meta: false, local: false },
        defaultProvider: 'claude',
        systemPrompt: defaultPrompt,
        blacklist: [],
        replyMode: 'all',
        allowlist: [],
        replyLimit: readReplyLimit({}, null, null),
        fullAccess: false,
      };
    }
  }

  function loadSessions() {
    try {
      return JSON.parse(fs.readFileSync(sessionsFile, 'utf8'));
    } catch {
      return {};
    }
  }

  // The host is the single writer of the map shared with other sidecars; a
  // whole-file write here would drop entries they added since our last read.
  function saveSession(key, entry, expectedSessionId) {
    sendSessionUpdate(key, entry, expectedSessionId);
  }

  function providerForContact(key, settings) {
    return getSessionProvider(loadSessions()[key], settings.defaultProvider);
  }

  // Resolve which provider should actually answer this contact. A session is
  // pinned to the provider that created it, but if that provider's auto-reply
  // has since been turned off we fall back to an enabled one (preferring the
  // default) so the conversation keeps flowing instead of silently going
  // unanswered. Returns null only when every provider's auto-reply is disabled.
  function resolveProvider(key, settings, logEvent = () => {}) {
    const pinned = providerForContact(key, settings);
    const enabled = ['claude', 'codex', 'grok', 'antigravity', 'meta'].some((provider) => settings.autoReplyProviders[provider]);
    if (!enabled) return null;
    // A contact mapping is an explicit provider choice and wins over the
    // account default. Never silently move it to another provider.
    if (['claude', 'codex', 'grok', 'antigravity', 'meta'].includes(pinned)) return pinned;
    if (settings.autoReplyProviders[settings.defaultProvider]) return settings.defaultProvider;
    return ['claude', 'codex', 'grok', 'antigravity', 'meta'].find((provider) => settings.autoReplyProviders[provider]) || null;
  }

  return {
    loadSettings,
    loadSessions,
    saveSession,
    providerForContact,
    resolveProvider,
  };
}

module.exports = {
  sendSessionUpdate,
  PROVIDERS,
  normalizeAutoReplyProviders,
  getSessionId,
  getSessionProvider,
  getSessionSlug,
  contactKey,
  readReplyLimit,
  createSettingsReader,
};
