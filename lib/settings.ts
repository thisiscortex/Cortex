import { normalizeVoiceProviderChoice, type VoiceCallProvider } from './voice/claude-native/provider';
import { isComputerBackend, type ComputerBackend } from './computer-backend';
import { normalizeBlacklist, normalizeReplyMode, type ReplyMode } from './messengers/contacts';
import { DEFAULT_MAX_REPLIES, DEFAULT_REPLY_WINDOW_MINUTES, normalizeReplyLimit } from './messengers/reply-limit';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { SETTINGS_FILE } from './paths';
import {
  DEFAULT_AGENT_MODEL_BY_PROVIDER,
  DEFAULT_AGENT_REASONING_BY_PROVIDER,
  normalizeAgentModel,
  normalizeReasoning,
} from './agent-config';
import { ENGINE_KINDS, type EngineKind, type PermissionMode, type ReasoningLevel } from './engines/types';
import { isPermissionMode } from './permission-mode';
import {
  defaultLocalLlmSettings,
  sanitizeLocalLlmSettings,
  type LocalLlmSettings,
} from './local-llm';
import type { AiTraderInferenceSettings } from './ai-trader-inference/types';
import type { CouncilSettings } from './council/types';
import {
  DEFAULT_REALTIME_PERSONA,
  normalizeCortexVoicePrompt,
  normalizeRealtimePersona,
  type RealtimePersonaId,
} from './voice/persona';
import type { ResponseStyleRef } from './response-style/types';
import { DEFAULT_LOCALE, normalizeLocale, type SupportedLocale } from './i18n/config';
import { WHATSAPP_AGENT_PROVIDERS } from './messengers/providers';

/** Default WhatsApp auto-reply persona, used until the user configures their own. */
export const DEFAULT_WHATSAPP_SYSTEM_PROMPT =
  'You are a friendly and helpful support assistant responding to WhatsApp messages on behalf of the account owner. Be concise, warm, and professional. Reply in the same language the user writes in.';

/** Default Telegram auto-reply persona, used until the user configures their own. */
export const DEFAULT_TELEGRAM_SYSTEM_PROMPT =
  'You are a friendly and helpful assistant responding to Telegram messages on behalf of the account owner. Be concise, warm, and professional. Reply in the same language the user writes in.';

/**
 * How the per-conversation knowledge graph extracts entities:
 *  - `local`: the deterministic offline heuristic parser — instant, free.
 *  - `llm`: re-reads the transcript through the conversation's own provider
 *    CLI — richer, but costs a real call per (re)build.
 * Applies both to the "Build graph" button and the background sync that keeps
 * an already-built conversation graph current. See lib/knowledge-graph/conversation-graph.ts.
 */
export type ConversationGraphExtractor = 'local' | 'llm';
export type VoiceExecutorModelPreference = 'balanced' | 'session';

export interface Settings {
  /** Computer control opt-in. One app-wide choice that every session follows. */
  computerControl: boolean;
  /** The Computer backend last picked, shared by every session. Absent until the user picks one. */
  computerBackend?: ComputerBackend;
  autoReplyEnabled: boolean;
  autoReplyProviders: Record<EngineKind, boolean>;
  /** The persona/system prompt the WhatsApp auto-reply bot answers with. */
  whatsappSystemPrompt: string;
  /** Telegram's own auto-reply provider toggles. Deliberately separate from
   *  `autoReplyProviders` so each messenger can run a different provider, or
   *  one and not the other. */
  telegramAutoReplyProviders: Record<EngineKind, boolean>;
  /** The persona/system prompt the Telegram auto-reply bot answers with. */
  telegramSystemPrompt: string;
  /** People the WhatsApp bot never answers (international digits). */
  whatsappBlacklist: string[];
  /** People the Telegram bot never answers (`+phone`, `@username` or `id:<n>`). */
  telegramBlacklist: string[];
  /** Who the WhatsApp bot answers: everyone (default) or only `whatsappAllowlist`. */
  whatsappReplyMode: ReplyMode;
  whatsappAllowlist: string[];
  /** Same for Telegram; entries are `+phone`, `@username` or `id:<n>`. */
  telegramReplyMode: ReplyMode;
  telegramAllowlist: string[];
  /** At most this many WhatsApp auto-replies per contact in each window. */
  whatsappMaxReplies: number;
  whatsappReplyWindowMinutes: number;
  /** Same cap for Telegram. Bounds live in `lib/messengers/reply-limit.ts`. */
  telegramMaxReplies: number;
  telegramReplyWindowMinutes: number;
  resumeSubscriberEnabled: boolean;
  resumeSubscriberProviders: Record<EngineKind, boolean>;
  resumeSubscriberRegistered: boolean;
  defaultProvider: EngineKind;
  permissionMode: PermissionMode;
  /** Check for app updates and offer a banner; installation remains manual. */
  autoUpdateEnabled: boolean;
  /** Show a predicted next message in the composer after a Claude or Codex turn. */
  promptSuggestionsEnabled: boolean;
  agentModelByProvider: Record<EngineKind, string>;
  agentReasoningByProvider: Record<EngineKind, ReasoningLevel>;
  /** App-wide Fast mode preference. Only Claude and Codex can be enabled. */
  agentFastModeByProvider: Record<EngineKind, boolean>;
  localLlm: LocalLlmSettings;
  /** Installed App Store products, keyed by product id. */
  installedProducts: Record<string, boolean>;
  /** Separate, user-controlled consent gate for Skool outbound outreach. */
  skoolOutreachEnabled: boolean;
  /** App-wide font scale multiplier. One of {@link FONT_SCALE_OPTIONS}. */
  fontScale: number;
  /** Whether Knowledge Graph has run its first automatic heuristic build. */
  knowledgeGraphInitialBuildDone: boolean;
  /** The user (or Cortex's first-start default) has picked the WhatsApp
   *  auto-reply provider, so an "off" choice is deliberate and kept. */
  autoReplyProviderChosen: boolean;
  /** Extractor used for per-conversation knowledge graphs. */
  conversationGraphExtractor: ConversationGraphExtractor;
  /** Non-secret, AI Trader-specific one-shot inference preferences. */
  aiTraderInference: AiTraderInferenceSettings;
  /** Council mode roster + chairman (all local providers). */
  council: CouncilSettings;
  /** User-authored speaking-style instructions for Cortex realtime voice. */
  cortexVoicePrompt: string | null;
  /** Personality used by drafts and sessions that have not chosen their own. */
  defaultRealtimeVoicePersona: RealtimePersonaId;
  /** Whether realtime delegated work keeps the low-latency voice model or uses
   * the session model for browser-intent turns. */
  voiceExecutorModel: VoiceExecutorModelPreference;
  /** Which service speaks on a Jarvis call by default. */
  voiceProvider: VoiceCallProvider;
  /** Long-term memory (lib/memory): scored cross-session belief store. */
  memory: MemorySettings;
  /**
   * Explicit, persistent opt-in for the macOS inbound receptionist. This is
   * intentionally separate from Local Concierge's environment gates: a flag
   * only makes the reviewed surface available; it never arms a user's phone.
   */
  inboundCallAssistantArmed: boolean;
  /** One installed response-style add-on selected globally, or Normal output. */
  defaultResponseStyle: ResponseStyleRef | null;
  /** Crash-recovery marker for a first response-style install. */
  pendingResponseStyleActivation: ResponseStyleRef | null;
  /** User-chosen display language for the Cortex UI. */
  locale: SupportedLocale;
}

export interface MemorySettings {
  /** Master switch. When off, nothing is recalled and nothing is written. */
  enabled: boolean;
  /** Extract new beliefs automatically after turns. Off leaves recall + the
   * explicit memory_write tool working, with no background CLI cost at all. */
  autoExtract: boolean;
  /** Upper bound on beliefs injected into any one turn. */
  maxInjected: number;
  /** Days for a belief's retention to halve without being recalled. */
  halfLifeDays: number;
}

export const DEFAULT_MEMORY_SETTINGS: MemorySettings = {
  enabled: true,
  autoExtract: true,
  maxInjected: 10,
  halfLifeDays: 30,
};

export function normalizeMemorySettings(value: unknown): MemorySettings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return {
    enabled: raw.enabled !== false,
    autoExtract: raw.autoExtract !== false,
    maxInjected: clampInt(raw.maxInjected, DEFAULT_MEMORY_SETTINGS.maxInjected, 1, 50),
    halfLifeDays: clampInt(raw.halfLifeDays, DEFAULT_MEMORY_SETTINGS.halfLifeDays, 1, 3650),
  };
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, Math.round(parsed)));
}

/** Supported app-wide font scales: 1× plus two larger steps. Large (1.08×) is the default. */
export const FONT_SCALE_OPTIONS = [1, 1.08, 1.3] as const;

const DEFAULT_SETTINGS: Settings = {
  computerControl: false,
  autoReplyEnabled: false,
  autoReplyProviders: { claude: false, codex: false, meta: false, local: false, antigravity: false, grok: false, kimi: false },
  whatsappSystemPrompt: DEFAULT_WHATSAPP_SYSTEM_PROMPT,
  telegramAutoReplyProviders: { claude: false, codex: false, meta: false, local: false, antigravity: false, grok: false, kimi: false },
  telegramSystemPrompt: DEFAULT_TELEGRAM_SYSTEM_PROMPT,
  whatsappBlacklist: [],
  telegramBlacklist: [],
  whatsappReplyMode: 'all',
  whatsappAllowlist: [],
  telegramReplyMode: 'all',
  telegramAllowlist: [],
  whatsappMaxReplies: DEFAULT_MAX_REPLIES,
  whatsappReplyWindowMinutes: DEFAULT_REPLY_WINDOW_MINUTES,
  telegramMaxReplies: DEFAULT_MAX_REPLIES,
  telegramReplyWindowMinutes: DEFAULT_REPLY_WINDOW_MINUTES,
  resumeSubscriberEnabled: false,
  resumeSubscriberProviders: { claude: false, codex: false, meta: false, local: false, antigravity: false, grok: false, kimi: false },
  resumeSubscriberRegistered: false,
  defaultProvider: 'claude',
  permissionMode: 'default',
  autoUpdateEnabled: true,
  promptSuggestionsEnabled: true,
  agentModelByProvider: DEFAULT_AGENT_MODEL_BY_PROVIDER,
  agentReasoningByProvider: DEFAULT_AGENT_REASONING_BY_PROVIDER,
  agentFastModeByProvider: { claude: false, codex: false, meta: false, local: false, antigravity: false, grok: false, kimi: false },
  localLlm: defaultLocalLlmSettings(),
  installedProducts: {},
  skoolOutreachEnabled: false,
  fontScale: 1.08,
  knowledgeGraphInitialBuildDone: false,
  autoReplyProviderChosen: false,
  conversationGraphExtractor: 'llm',
  aiTraderInference: defaultAiTraderInferenceSettings(),
  council: defaultCouncilSettings(),
  cortexVoicePrompt: null,
  defaultRealtimeVoicePersona: DEFAULT_REALTIME_PERSONA,
  voiceExecutorModel: 'balanced',
  voiceProvider: 'codex',
  memory: DEFAULT_MEMORY_SETTINGS,
  inboundCallAssistantArmed: false,
  defaultResponseStyle: null,
  pendingResponseStyleActivation: null,
  locale: DEFAULT_LOCALE,
};

export function defaultCouncilSettings(): CouncilSettings {
  // Empty roster + null chairman means "derive from enabled providers and the
  // default provider" at run time — see lib/council/config.ts.
  return { members: [], chairman: null };
}

export function normalizeCouncilSettings(value: unknown): CouncilSettings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const membersRaw = Array.isArray(raw.members) ? raw.members : [];
  const members: EngineKind[] = [];
  for (const kind of ENGINE_KINDS) {
    if (membersRaw.includes(kind) && !members.includes(kind)) members.push(kind);
  }
  const chairman = normalizeProvider(raw.chairman);
  return { members, chairman };
}

export function defaultAiTraderInferenceSettings(): AiTraderInferenceSettings {
  return {
    inferenceSource: 'api_key',
    provider: null,
    modelByProvider: {},
    reasoningByProvider: {},
    timeoutMs: 90_000,
    includeCharts: true,
    includeOhlcv: false,
    ohlcvSource: 'hyperliquid',
    executionMode: 'analysis_only',
    providerDisclosureAcceptedAt: null,
    providerDisclosureVersion: 1,
  };
}

declare global {
  // eslint-disable-next-line no-var
  var __cortexSettingsLastGood: Settings | undefined;
}

/**
 * The last settings this process read or wrote successfully. Kept on
 * `globalThis` because Next bundles a separate copy of this module per route,
 * and every copy must share one answer.
 */
function rememberSettings(settings: Settings): void {
  globalThis.__cortexSettingsLastGood = structuredClone(settings);
}

function lastGoodSettings(): Settings | null {
  const cached = globalThis.__cortexSettingsLastGood;
  return cached ? structuredClone(cached) : null;
}

function isMissingFile(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

/** Read and parse the file, retrying once so a momentary failure does not count. */
function readSettingsFile(): { raw: unknown } | { missing: true } {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return { raw: JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) };
    } catch (error) {
      if (isMissingFile(error)) return { missing: true };
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * Move an unparseable file aside instead of letting the next save replace it,
 * so the user's previous settings stay recoverable.
 */
function quarantineCorruptSettings(): string | null {
  const target = `${SETTINGS_FILE}.corrupt-${Date.now()}`;
  try {
    fs.renameSync(SETTINGS_FILE, target);
    return target;
  } catch {
    return null;
  }
}

/**
 * Read settings without ever handing back defaults for an existing file.
 *
 * A missing file means a first run, so defaults are correct. Every other
 * failure used to return defaults too, and the next read-modify-write then
 * saved those defaults, wiping `installedProducts` and every preference. That
 * happened in long-running apps (e.g. EMFILE once descriptors run low) and is
 * why an unrelated uninstall could hide the WhatsApp auto-reply panel. Now a
 * transient failure answers with the last settings this process saw, and only
 * a file that really is not JSON is moved aside before defaults apply.
 */
export function loadSettings(): Settings {
  let read: { raw: unknown } | { missing: true };
  try {
    read = readSettingsFile();
  } catch (error) {
    const cached = lastGoodSettings();
    if (error instanceof SyntaxError && !cached) {
      const quarantined = quarantineCorruptSettings();
      console.error('[settings] settings.json is not valid JSON; starting from defaults', {
        event: 'settings_corrupt',
        quarantined,
      });
      return { ...DEFAULT_SETTINGS };
    }
    if (cached) {
      console.warn('[settings] could not read settings.json; using the last settings read', {
        event: 'settings_read_failed',
        code: (error as NodeJS.ErrnoException)?.code ?? (error instanceof SyntaxError ? 'EPARSE' : 'unknown'),
      });
      return cached;
    }
    // Nothing safe to answer with: failing this request beats a caller saving
    // defaults over a file that is still intact on disk.
    throw error;
  }
  if ('missing' in read) return { ...DEFAULT_SETTINGS };
  const settings = normalizeStoredSettings(read.raw);
  rememberSettings(settings);
  return settings;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function normalizeStoredSettings(raw: any): Settings {
  if (!raw || typeof raw !== 'object') raw = {};
  const legacyAutoReply = raw.autoReplyEnabled === true;
  const defaultProvider = normalizeProvider(raw.defaultProvider) || 'claude';
  const agentModelByProvider = normalizeAgentModelByProvider(raw.agentModelByProvider);
  const autoReplyProviders = normalizeAutoReplyProviders({
    ...DEFAULT_SETTINGS,
    defaultProvider,
    autoReplyProviders: providerBoolRecord(raw.autoReplyProviders, legacyAutoReply),
  });
  return {
    computerControl: raw.computerControl === true,
    ...(isComputerBackend(raw.computerBackend) ? { computerBackend: raw.computerBackend } : {}),
    autoReplyEnabled: ENGINE_KINDS.some((provider) => autoReplyProviders[provider]),
    autoReplyProviders,
    whatsappSystemPrompt: normalizeWhatsappSystemPrompt(raw.whatsappSystemPrompt),
    telegramAutoReplyProviders: normalizeMessengerProviders(
      providerBoolRecord(raw.telegramAutoReplyProviders, false),
      defaultProvider,
    ),
    telegramSystemPrompt: normalizeMessengerSystemPrompt(raw.telegramSystemPrompt, DEFAULT_TELEGRAM_SYSTEM_PROMPT),
    whatsappBlacklist: normalizeBlacklist('whatsapp', raw.whatsappBlacklist),
    telegramBlacklist: normalizeBlacklist('telegram', raw.telegramBlacklist),
    whatsappReplyMode: normalizeReplyMode(raw.whatsappReplyMode),
    whatsappAllowlist: normalizeBlacklist('whatsapp', raw.whatsappAllowlist),
    telegramReplyMode: normalizeReplyMode(raw.telegramReplyMode),
    telegramAllowlist: normalizeBlacklist('telegram', raw.telegramAllowlist),
    whatsappMaxReplies: normalizeReplyLimit('maxReplies', raw.whatsappMaxReplies),
    whatsappReplyWindowMinutes: normalizeReplyLimit('windowMinutes', raw.whatsappReplyWindowMinutes),
    telegramMaxReplies: normalizeReplyLimit('maxReplies', raw.telegramMaxReplies),
    telegramReplyWindowMinutes: normalizeReplyLimit('windowMinutes', raw.telegramReplyWindowMinutes),
    resumeSubscriberEnabled: raw.resumeSubscriberEnabled === true,
    resumeSubscriberProviders: providerBoolRecord(raw.resumeSubscriberProviders, false, {
      claude: raw.resumeSubscriberEnabled === true,
    }),
    resumeSubscriberRegistered: raw.resumeSubscriberRegistered === true,
    defaultProvider,
    permissionMode: normalizePermissionMode(raw.permissionMode, raw.skipPermissionsByDefault),
    autoUpdateEnabled: raw.autoUpdateEnabled !== false,
    promptSuggestionsEnabled: raw.promptSuggestionsEnabled !== false,
    agentModelByProvider,
    agentReasoningByProvider: normalizeAgentReasoningByProvider(
      raw.agentReasoningByProvider,
      agentModelByProvider,
    ),
    agentFastModeByProvider: normalizeAgentFastModeByProvider(raw.agentFastModeByProvider),
    localLlm: sanitizeLocalLlmSettings(raw.localLlm),
    installedProducts: normalizeInstalledProducts(raw.installedProducts),
    skoolOutreachEnabled: raw.skoolOutreachEnabled === true,
    fontScale: normalizeFontScale(raw.fontScale),
    knowledgeGraphInitialBuildDone: raw.knowledgeGraphInitialBuildDone === true,
    autoReplyProviderChosen: raw.autoReplyProviderChosen === true,
    conversationGraphExtractor: normalizeConversationGraphExtractor(raw.conversationGraphExtractor),
    aiTraderInference: normalizeAiTraderInferenceSettings(raw.aiTraderInference),
    council: normalizeCouncilSettings(raw.council),
    cortexVoicePrompt: normalizeCortexVoicePrompt(raw.cortexVoicePrompt),
    defaultRealtimeVoicePersona: normalizeRealtimePersona(raw.defaultRealtimeVoicePersona),
    voiceExecutorModel: normalizeVoiceExecutorModel(raw.voiceExecutorModel),
    voiceProvider: normalizeVoiceProviderChoice(raw.voiceProvider),
    memory: normalizeMemorySettings(raw.memory),
    inboundCallAssistantArmed: raw.inboundCallAssistantArmed === true,
    defaultResponseStyle: normalizeDefaultResponseStyle(raw.defaultResponseStyle),
    pendingResponseStyleActivation: normalizeDefaultResponseStyle(raw.pendingResponseStyleActivation),
    locale: normalizeLocale(raw.locale),
  };
}

export function saveSettings(settings: Settings): Settings {
  const autoReplyProviders = normalizeAutoReplyProviders(settings);
  const resumeSubscriberProviders = providerBoolRecord(settings.resumeSubscriberProviders, false);
  const agentModelByProvider = normalizeAgentModelByProvider(settings.agentModelByProvider);
  const next: Settings = {
    computerControl: settings.computerControl === true,
    ...(isComputerBackend(settings.computerBackend) ? { computerBackend: settings.computerBackend } : {}),
    autoReplyProviders,
    autoReplyEnabled: ENGINE_KINDS.some((provider) => autoReplyProviders[provider]),
    whatsappSystemPrompt: normalizeWhatsappSystemPrompt(settings.whatsappSystemPrompt),
    telegramAutoReplyProviders: normalizeMessengerProviders(
      providerBoolRecord(settings.telegramAutoReplyProviders, false),
      normalizeProvider(settings.defaultProvider) || 'claude',
    ),
    telegramSystemPrompt: normalizeMessengerSystemPrompt(settings.telegramSystemPrompt, DEFAULT_TELEGRAM_SYSTEM_PROMPT),
    whatsappBlacklist: normalizeBlacklist('whatsapp', settings.whatsappBlacklist),
    telegramBlacklist: normalizeBlacklist('telegram', settings.telegramBlacklist),
    whatsappReplyMode: normalizeReplyMode(settings.whatsappReplyMode),
    whatsappAllowlist: normalizeBlacklist('whatsapp', settings.whatsappAllowlist),
    telegramReplyMode: normalizeReplyMode(settings.telegramReplyMode),
    telegramAllowlist: normalizeBlacklist('telegram', settings.telegramAllowlist),
    whatsappMaxReplies: normalizeReplyLimit('maxReplies', settings.whatsappMaxReplies),
    whatsappReplyWindowMinutes: normalizeReplyLimit('windowMinutes', settings.whatsappReplyWindowMinutes),
    telegramMaxReplies: normalizeReplyLimit('maxReplies', settings.telegramMaxReplies),
    telegramReplyWindowMinutes: normalizeReplyLimit('windowMinutes', settings.telegramReplyWindowMinutes),
    resumeSubscriberProviders,
    resumeSubscriberEnabled: ENGINE_KINDS.some((provider) => resumeSubscriberProviders[provider]),
    resumeSubscriberRegistered: settings.resumeSubscriberRegistered === true,
    defaultProvider: normalizeProvider(settings.defaultProvider) || 'claude',
    permissionMode: normalizePermissionMode(settings.permissionMode),
    autoUpdateEnabled: settings.autoUpdateEnabled === true,
    promptSuggestionsEnabled: settings.promptSuggestionsEnabled !== false,
    agentModelByProvider,
    agentReasoningByProvider: normalizeAgentReasoningByProvider(
      settings.agentReasoningByProvider,
      agentModelByProvider,
    ),
    agentFastModeByProvider: normalizeAgentFastModeByProvider(settings.agentFastModeByProvider),
    localLlm: sanitizeLocalLlmSettings(settings.localLlm),
    installedProducts: normalizeInstalledProducts(settings.installedProducts),
    skoolOutreachEnabled: settings.skoolOutreachEnabled === true,
    fontScale: normalizeFontScale(settings.fontScale),
    knowledgeGraphInitialBuildDone: settings.knowledgeGraphInitialBuildDone === true,
    autoReplyProviderChosen: settings.autoReplyProviderChosen === true,
    conversationGraphExtractor: normalizeConversationGraphExtractor(settings.conversationGraphExtractor),
    aiTraderInference: normalizeAiTraderInferenceSettings(settings.aiTraderInference),
    council: normalizeCouncilSettings(settings.council),
    cortexVoicePrompt: normalizeCortexVoicePrompt(settings.cortexVoicePrompt),
    defaultRealtimeVoicePersona: normalizeRealtimePersona(settings.defaultRealtimeVoicePersona),
    voiceExecutorModel: normalizeVoiceExecutorModel(settings.voiceExecutorModel),
    voiceProvider: normalizeVoiceProviderChoice(settings.voiceProvider),
    memory: normalizeMemorySettings(settings.memory),
    inboundCallAssistantArmed: settings.inboundCallAssistantArmed === true,
    defaultResponseStyle: normalizeDefaultResponseStyle(settings.defaultResponseStyle),
    pendingResponseStyleActivation: normalizeDefaultResponseStyle(settings.pendingResponseStyleActivation),
    locale: normalizeLocale(settings.locale),
  };
  writeSettingsFileAtomically(JSON.stringify(next, null, 2));
  rememberSettings(next);
  return next;
}

/**
 * Write a sibling temp file and rename it over settings.json, so a reader in
 * any process sees either the old or the new file and never a truncated one.
 * Keeps the existing file's permissions.
 */
function writeSettingsFileAtomically(payload: string): void {
  // First-run callers can race before any other subsystem has created the
  // product state root. Recursive mkdir is idempotent across processes and
  // keeps the temp file and final rename on the same filesystem.
  fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
  let mode = 0o600;
  // Owner read/write is always kept, so a rewrite can never leave this process
  // unable to read its own settings back.
  try { mode = (fs.statSync(SETTINGS_FILE).mode & 0o777) | 0o600; } catch { /* first write */ }
  const temporary = path.join(
    path.dirname(SETTINGS_FILE),
    `.${path.basename(SETTINGS_FILE)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`,
  );
  try {
    fs.writeFileSync(temporary, payload, { mode });
    renameWithRetry(temporary, SETTINGS_FILE);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
    throw error;
  }
}

/** Windows can briefly refuse a rename while another process holds the target open. */
function renameWithRetry(from: string, to: string): void {
  const retryable = new Set(['EPERM', 'EACCES', 'EBUSY']);
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (process.platform !== 'win32' || !retryable.has(code) || attempt >= 4) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
    }
  }
}

export function normalizeVoiceExecutorModel(value: unknown): VoiceExecutorModelPreference {
  return value === 'session' ? 'session' : 'balanced';
}

function normalizeDefaultResponseStyle(value: unknown): ResponseStyleRef | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.appId !== 'string'
    || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(raw.appId)
    || typeof raw.styleId !== 'string'
    || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(raw.styleId)
  ) return null;
  return { appId: raw.appId, styleId: raw.styleId };
}

function normalizeAgentModelByProvider(value: unknown): Record<EngineKind, string> {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const out = {} as Record<EngineKind, string>;
  for (const provider of ENGINE_KINDS) {
    const model = raw[provider];
    // Claude, Codex, and Meta model lists are discovered at runtime. A model can
    // therefore be valid even when it is newer than our static fallback list
    // (for example Claude's `fable` alias). The settings API validates picker
    // changes against the live catalog before they reach this persistence
    // layer, so preserve non-empty dynamic values here instead of silently
    // replacing them with the first fallback model.
    if ((provider === 'claude' || provider === 'codex' || provider === 'meta') && typeof model === 'string' && model) {
      out[provider] = model;
    } else {
      out[provider] = normalizeAgentModel(provider, model);
    }
  }
  return out;
}

export function normalizeAgentFastModeByProvider(value: unknown): Record<EngineKind, boolean> {
  const raw = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return ENGINE_KINDS.reduce((out, provider) => {
    out[provider] = (provider === 'claude' || provider === 'codex') && raw[provider] === true;
    return out;
  }, {} as Record<EngineKind, boolean>);
}

function normalizeAgentReasoningByProvider(
  value: unknown,
  models: Record<EngineKind, string>,
): Record<EngineKind, ReasoningLevel> {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const out = {} as Record<EngineKind, ReasoningLevel>;
  for (const provider of ENGINE_KINDS) {
    out[provider] = isReasoningLevel(raw[provider])
      ? raw[provider]
      : normalizeReasoning(provider, models[provider], raw[provider]);
  }
  return out;
}

function isReasoningLevel(value: unknown): value is ReasoningLevel {
  return value === 'none' || value === 'low' || value === 'medium' || value === 'high' || value === 'xhigh' || value === 'max';
}

/** Reads the new tri-state field, falling back to the legacy on/off boolean. */
function normalizePermissionMode(value: unknown, legacySkip?: unknown): PermissionMode {
  if (isPermissionMode(value)) return value;
  return legacySkip === true ? 'full' : 'default';
}

/** Cap so a runaway config can't blow up CLI argv or the AGENTS.md file the bot writes. */
const WHATSAPP_SYSTEM_PROMPT_MAX_LENGTH = 4000;

function normalizeWhatsappSystemPrompt(value: unknown): string {
  return normalizeMessengerSystemPrompt(value, DEFAULT_WHATSAPP_SYSTEM_PROMPT);
}

function normalizeMessengerSystemPrompt(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, WHATSAPP_SYSTEM_PROMPT_MAX_LENGTH);
}

/** At most one provider may answer a given messenger. Shared by every
 *  messenger sidecar's toggles; `normalizeAutoReplyProviders` is WhatsApp's
 *  caller and keeps its own legacy-field handling. */
function normalizeMessengerProviders(
  providers: Record<EngineKind, boolean>,
  defaultProvider: EngineKind,
): Record<EngineKind, boolean> {
  for (const provider of ENGINE_KINDS) {
    if (provider !== 'claude' && provider !== 'codex') providers[provider] = false;
  }
  const enabled = (['claude', 'codex'] as const).filter((provider) => providers[provider]);
  if (enabled.length <= 1) return providers;
  const preferred = defaultProvider === 'codex' && providers.codex ? 'codex' : enabled[0];
  return ENGINE_KINDS.reduce((out, provider) => {
    out[provider] = provider === preferred;
    return out;
  }, {} as Record<EngineKind, boolean>);
}

/** Defaults to the LLM extractor — the behavior the graph button always had. */
export function normalizeConversationGraphExtractor(value: unknown): ConversationGraphExtractor {
  return value === 'local' ? 'local' : 'llm';
}

function normalizeFontScale(value: unknown): number {
  return (FONT_SCALE_OPTIONS as readonly number[]).includes(value as number)
    ? (value as number)
    : 1.08;
}

function normalizeInstalledProducts(value: unknown): Record<string, boolean> {
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, boolean> = {};
  for (const [id, installed] of Object.entries(value as Record<string, unknown>)) {
    if (installed === true) out[id] = true;
  }
  return out;
}

export function normalizeAiTraderInferenceSettings(value: unknown): AiTraderInferenceSettings {
  const defaults = defaultAiTraderInferenceSettings();
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const provider = normalizeProvider(raw.provider);
  const modelRaw = raw.modelByProvider && typeof raw.modelByProvider === 'object'
    ? raw.modelByProvider as Record<string, unknown>
    : {};
  const reasoningRaw = raw.reasoningByProvider && typeof raw.reasoningByProvider === 'object'
    ? raw.reasoningByProvider as Record<string, unknown>
    : {};
  const modelByProvider: Partial<Record<EngineKind, string>> = {};
  const reasoningByProvider: Partial<Record<EngineKind, ReasoningLevel>> = {};
  for (const kind of ENGINE_KINDS) {
    const model = modelRaw[kind];
    if (typeof model === 'string' && model.trim()) modelByProvider[kind] = model.trim().slice(0, 200);
    const reasoning = reasoningRaw[kind];
    if (isReasoningLevel(reasoning)) reasoningByProvider[kind] = reasoning;
  }
  const timeout = typeof raw.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs)
    ? Math.round(raw.timeoutMs)
    : defaults.timeoutMs;
  const disclosureAt = typeof raw.providerDisclosureAcceptedAt === 'string'
    && Number.isFinite(Date.parse(raw.providerDisclosureAcceptedAt))
    ? new Date(raw.providerDisclosureAcceptedAt).toISOString()
    : null;
  return {
    inferenceSource: raw.inferenceSource === 'cortex_cli' ? 'cortex_cli' : 'api_key',
    provider,
    modelByProvider,
    reasoningByProvider,
    timeoutMs: Math.max(15_000, Math.min(180_000, timeout)),
    includeCharts: raw.includeCharts !== false,
    includeOhlcv: raw.includeOhlcv === true,
    ohlcvSource: raw.ohlcvSource === 'tradingview_mcp' ? 'tradingview_mcp' : 'hyperliquid',
    executionMode: raw.executionMode === 'confirm_each_trade' ? 'confirm_each_trade' : 'analysis_only',
    providerDisclosureAcceptedAt: disclosureAt,
    providerDisclosureVersion: disclosureAt && raw.providerDisclosureVersion !== 1 ? 0 : 1,
  };
}

function normalizeAutoReplyProviders(settings: Settings): Record<EngineKind, boolean> {
  const providers = providerBoolRecord(settings.autoReplyProviders, false);
  // WhatsApp contacts are untrusted callers. Only providers with an explicit
  // messenger isolation contract may survive normalization. Production routes
  // still refuse newly added providers until their adapters are qualified.
  for (const provider of ENGINE_KINDS) {
    if (!WHATSAPP_AGENT_PROVIDERS.includes(provider as (typeof WHATSAPP_AGENT_PROVIDERS)[number])) providers[provider] = false;
  }
  const enabled = WHATSAPP_AGENT_PROVIDERS.filter((provider) => providers[provider]);
  if (enabled.length <= 1) return providers;
  const preferred = WHATSAPP_AGENT_PROVIDERS.includes(settings.defaultProvider as (typeof WHATSAPP_AGENT_PROVIDERS)[number])
    && providers[settings.defaultProvider] ? settings.defaultProvider : enabled[0];
  return ENGINE_KINDS.reduce((out, provider) => {
    out[provider] = provider === preferred;
    return out;
  }, {} as Record<EngineKind, boolean>);
}

function providerBoolRecord(
  value: unknown,
  fallback = false,
  overrides: Partial<Record<EngineKind, boolean>> = {},
): Record<EngineKind, boolean> {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  return ENGINE_KINDS.reduce((out, provider) => {
    out[provider] = typeof raw[provider] === 'boolean' ? raw[provider] as boolean : overrides[provider] ?? fallback;
    return out;
  }, {} as Record<EngineKind, boolean>);
}

function normalizeProvider(value: unknown): EngineKind | null {
  return ENGINE_KINDS.includes(value as EngineKind) ? value as EngineKind : null;
}
