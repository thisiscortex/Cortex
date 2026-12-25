import fs from 'fs';
import path from 'path';
import { createHash } from 'crypto';
import { BRAIN_SELECTION_HISTORY_DIR, SESSION_SETTINGS_FILE } from './paths';
import { loadSettings } from './settings';
import { DEFAULT_POINTER_CONTEXT_MODE, isPointerContextMode, normalizePointerContextMode, type PointerContextMode } from './pointer-context/settings';
import {
  DEFAULT_VOICE_FILTER_PRESET,
  DEFAULT_VOICE_MODE_PREFERENCE,
  normalizeVoiceFilterPreset,
  normalizeVoiceModePreference,
  normalizeVoiceNarrationVerbosity,
  type VoiceFilterPreset,
  type VoiceModePreference,
  type VoiceNarrationVerbosity,
} from './voice/types';
import { DEFAULT_REALTIME_PERSONA, normalizeRealtimePersona, type RealtimePersonaId } from './voice/persona';
import { ENGINE_KINDS, type EngineKind, type PermissionMode } from './engines/types';
import { isPermissionMode } from './permission-mode';
import { DEFAULT_COMPUTER_BACKEND, isComputerBackend, normalizeComputerBackend, type ComputerBackend } from './computer-backend';
import { DEFAULT_PONYTAIL_MODE, normalizePonytailMode, type PonytailMode } from './ponytail';
import { normalizeChromeDevToolsTarget, type ChromeDevToolsTarget } from './chrome-devtools-target';
import type { ResponseStyleRef, ResponseStyleSessionOverride } from './response-style/types';
import { isPerspectiveRef, type PerspectiveRef, type PerspectiveSelectionEvent } from './perspectives/types';

export interface SessionSettings {
  permissionMode: PermissionMode;
  ponytailMode: PonytailMode;
  computerControl: boolean;
  /** Backend for this session's Computer opt-in; only read while computerControl is on. */
  computerBackend: ComputerBackend;
  obsidian: boolean;
  /** Enables the installed REA MCP only for this provider session. */
  rea: boolean;
  /** Attaches the signed CapForge package's session MCP. Mutations still need
   *  the host's mandatory per-call approval. */
  capforge: boolean;
  /** Attaches the cortex_builder MCP (and its push policy) outside Builder's
   *  Develop workspace. That workspace is automatic; unrelated projects remain
   *  opt-in because the accompanying prompt forbids `git push`. */
  cortexBuilder: boolean;
  /** pointer_context tool: "auto" follows Cortex Builder (on in a Builder session). */
  pointerContext: PointerContextMode;
  /** Selects the browser owner for the optional Chrome DevTools capability.
   * The isolated upstream browser remains the safe legacy default. */
  chromeDevToolsTarget: ChromeDevToolsTarget;
  voiceNarration: VoiceNarrationVerbosity;
  voiceMode: VoiceModePreference;
  voiceName: string | null;
  voiceFilter: VoiceFilterPreset;
  voicePersona: RealtimePersonaId;
  /** Conversation-level response-style opt-out; legacy rows inherit the global default. */
  responseStyleOverride: ResponseStyleSessionOverride;
  /** Evidence-backed problem-solving lens selected for this conversation. */
  perspectiveRef: PerspectiveRef | null;
  /** Bounded selection history used only to render the avatar that owned each turn. */
  perspectiveTimeline: PerspectiveSelectionEvent[];
  updatedAt?: string;
}

const VOICE_FILTER_SETTINGS_VERSION = 1;
const VOICE_FILTER_SETTINGS_VERSION_KEY = '_voiceFilterVersion';
const SESSION_SETTINGS_VERSION = 7;
const SESSION_SETTINGS_VERSION_KEY = '_settingsVersion';

interface PersistedSessionSettings extends SessionSettings {
  /** Private commit receipt for the Brain history journal. */
  _brainOperationId?: string;
  [VOICE_FILTER_SETTINGS_VERSION_KEY]: typeof VOICE_FILTER_SETTINGS_VERSION;
  [SESSION_SETTINGS_VERSION_KEY]: typeof SESSION_SETTINGS_VERSION;
}

type SessionSettingsMap = Record<string, PersistedSessionSettings>;

const SCOPED_SESSION_SETTINGS_PREFIX = 'fork-scope-v1';

/**
 * A provider-owned session can share an ID with another provider or home.
 * Fork-only settings therefore use this complete identity instead of an
 * unqualified renderer/session ID.
 */
export interface SessionSettingsIdentity {
  readonly provider: EngineKind;
  readonly providerHomeKey: string;
  readonly sessionId: string;
}

export class SessionSettingsScopeError extends Error {
  constructor(readonly code: 'invalid_identity' | 'legacy_ambiguous', message: string) {
    super(message);
    this.name = 'SessionSettingsScopeError';
  }
}

interface SessionSettingsCache {
  filePath: string;
  signature: string;
  value: SessionSettingsMap;
  explicitPermissionModeIds: Set<string>;
}

const DEFAULT_SESSION_SETTINGS: SessionSettings = {
  permissionMode: 'default',
  ponytailMode: DEFAULT_PONYTAIL_MODE,
  computerControl: false,
  computerBackend: DEFAULT_COMPUTER_BACKEND,
  obsidian: false,
  rea: false,
  capforge: false,
  cortexBuilder: false,
  pointerContext: DEFAULT_POINTER_CONTEXT_MODE,
  chromeDevToolsTarget: 'isolated',
  voiceNarration: 'normal',
  // Existing local sessions prefer realtime when the Codex speech capability
  // is available. The renderer can still use local voice when discovery or
  // connection startup fails; supported providers can mint a fresh realtime draft.
  voiceMode: DEFAULT_VOICE_MODE_PREFERENCE,
  voiceName: null,
  voiceFilter: DEFAULT_VOICE_FILTER_PRESET,
  voicePersona: DEFAULT_REALTIME_PERSONA,
  responseStyleOverride: 'inherit',
  perspectiveRef: null,
  perspectiveTimeline: [],
};

const SESSION_SETTINGS_CACHE_KEY = '__cortexSessionSettingsCache';

function sharedCache(): SessionSettingsCache | null {
  const root = globalThis as typeof globalThis & {
    [SESSION_SETTINGS_CACHE_KEY]?: SessionSettingsCache;
  };
  return root[SESSION_SETTINGS_CACHE_KEY] || null;
}

function updateSharedCache(
  value: SessionSettingsMap,
  signature: string,
  explicitPermissionModeIds: Set<string>,
): void {
  const root = globalThis as typeof globalThis & {
    [SESSION_SETTINGS_CACHE_KEY]?: SessionSettingsCache;
  };
  root[SESSION_SETTINGS_CACHE_KEY] = {
    filePath: SESSION_SETTINGS_FILE,
    signature,
    value,
    explicitPermissionModeIds: new Set([...explicitPermissionModeIds].filter((sessionId) => sessionId in value)),
  };
}

function explicitPermissionModeIdsFromSource(source: Record<string, unknown>): Set<string> {
  const explicit = new Set<string>();
  for (const [sessionId, value] of Object.entries(source)) {
    if (!sessionId || !value || typeof value !== 'object') continue;
    if (isPermissionMode((value as Record<string, unknown>).permissionMode)) explicit.add(sessionId);
  }
  return explicit;
}

function currentExplicitPermissionModeIds(): Set<string> {
  const cache = sharedCache();
  if (!cache || cache.filePath !== SESSION_SETTINGS_FILE) return new Set();
  return new Set(cache.explicitPermissionModeIds);
}

/**
 * Settings for a provider session when the caller knows only provider + id (an
 * MCP spawn has no provider-home key). Uses the scoped row when exactly one
 * exists, else the legacy id-only row; several scoped rows for the same id
 * (the same provider session id under different homes) fail closed to defaults.
 */
export function findSessionSettings(provider: EngineKind, sessionId: string): SessionSettings {
  if (!sessionId) return publicSessionSettings(undefined);
  const all = loadAllSessionSettings();
  const scoped = Object.keys(all).filter((key) => scopedKeyForSessionId(key, sessionId) && key.split(':')[1] === provider);
  if (scoped.length === 1) return publicSessionSettings(all[scoped[0]]);
  if (scoped.length > 1) return publicSessionSettings(undefined);
  return publicSessionSettings(all[sessionId]);
}

export function getSessionSettings(sessionId: string): SessionSettings {
  if (!sessionId) return publicSessionSettings(undefined);
  const raw = loadAllSessionSettings()[sessionId];
  return publicSessionSettings(raw);
}

/**
 * The stored backend value before default-filling, or undefined when the
 * row never chose one. Priority logic uses this to tell an explicit CUA
 * choice (which always sticks) from the untouched default (which the
 * Skyreverse priority lane may upgrade).
 */
export function findRawSessionBackend(provider: EngineKind, sessionId: string): ComputerBackend | undefined {
  if (!sessionId) return undefined;
  const shared = loadSettings().computerBackend;
  if (shared) return shared;
  const all = loadAllSessionSettings();
  const scoped = Object.keys(all).filter((key) => scopedKeyForSessionId(key, sessionId) && key.split(':')[1] === provider);
  const row = scoped.length === 1 ? all[scoped[0]] : scoped.length > 1 ? undefined : all[sessionId];
  const backend = row && typeof row === 'object' ? (row as unknown as Record<string, unknown>).computerBackend : undefined;
  return isComputerBackend(backend) ? backend : undefined;
}

export function setSessionSettings(sessionId: string, patch: Partial<SessionSettings>): SessionSettings {
  if (!sessionId) throw new Error('sessionId is required');
  const all = { ...loadAllSessionSettings() };
  const explicitPermissionModeIds = currentExplicitPermissionModeIds();
  const current = publicSessionSettings(all[sessionId]);
  const next: SessionSettings = {
    ...current,
    ...(patch.permissionMode !== undefined && isPermissionMode(patch.permissionMode) ? { permissionMode: patch.permissionMode } : {}),
    ...(patch.ponytailMode !== undefined ? { ponytailMode: normalizePonytailMode(patch.ponytailMode) } : {}),
    ...(typeof patch.computerControl === 'boolean' ? { computerControl: patch.computerControl } : {}),
    ...(isComputerBackend(patch.computerBackend) ? { computerBackend: patch.computerBackend } : {}),
    ...(typeof patch.obsidian === 'boolean' ? { obsidian: patch.obsidian } : {}),
    ...(typeof patch.rea === 'boolean' ? { rea: patch.rea } : {}),
    ...(typeof patch.capforge === 'boolean' ? { capforge: patch.capforge } : {}),
    ...(typeof patch.cortexBuilder === 'boolean' ? { cortexBuilder: patch.cortexBuilder } : {}),
    ...(isPointerContextMode(patch.pointerContext) ? { pointerContext: patch.pointerContext } : {}),
    ...(patch.chromeDevToolsTarget !== undefined ? { chromeDevToolsTarget: normalizeChromeDevToolsTarget(patch.chromeDevToolsTarget) } : {}),
    ...(patch.voiceNarration !== undefined ? { voiceNarration: normalizeVoiceNarrationVerbosity(patch.voiceNarration) } : {}),
    ...(patch.voiceMode !== undefined ? { voiceMode: normalizeVoiceModePreference(patch.voiceMode) } : {}),
    ...(patch.voiceName !== undefined ? { voiceName: normalizeVoiceName(patch.voiceName) } : {}),
    ...(patch.voiceFilter !== undefined ? { voiceFilter: normalizeVoiceFilterPreset(patch.voiceFilter) } : {}),
    ...(patch.voicePersona !== undefined ? { voicePersona: normalizeRealtimePersona(patch.voicePersona) } : {}),
    ...(patch.responseStyleOverride !== undefined ? { responseStyleOverride: normalizeResponseStyleOverride(patch.responseStyleOverride) } : {}),
    ...(patch.perspectiveRef !== undefined ? { perspectiveRef: isPerspectiveRef(patch.perspectiveRef) ? patch.perspectiveRef : null } : {}),
    ...(patch.perspectiveTimeline !== undefined ? { perspectiveTimeline: normalizePerspectiveTimeline(patch.perspectiveTimeline) } : {}),
    updatedAt: new Date().toISOString(),
  };
  all[sessionId] = withoutUnexplicitBackend({
    ...next,
    [VOICE_FILTER_SETTINGS_VERSION_KEY]: VOICE_FILTER_SETTINGS_VERSION,
    [SESSION_SETTINGS_VERSION_KEY]: SESSION_SETTINGS_VERSION,
  }, all[sessionId], patch);
  const modeWasExplicit = explicitPermissionModeIds.has(sessionId)
    || (patch.permissionMode !== undefined && isPermissionMode(patch.permissionMode));
  if (modeWasExplicit) explicitPermissionModeIds.add(sessionId);
  else explicitPermissionModeIds.delete(sessionId);
  const pruned = pruneSessionSettings(all, explicitPermissionModeIds);
  writeSessionSettings(pruned, explicitPermissionModeIds);
  updateSharedCache(pruned, fileSignature(), explicitPermissionModeIds);
  return next;
}

function normalizeSettingsIdentity(input: SessionSettingsIdentity): SessionSettingsIdentity {
  if (!input
    || !ENGINE_KINDS.includes(input.provider)
    || typeof input.providerHomeKey !== 'string'
    || !input.providerHomeKey.trim()
    || input.providerHomeKey.length > 512
    || typeof input.sessionId !== 'string'
    || !input.sessionId.trim()
    || input.sessionId.length > 512) {
    throw new SessionSettingsScopeError('invalid_identity', 'The scoped session settings identity is invalid.');
  }
  return Object.freeze({
    provider: input.provider,
    providerHomeKey: input.providerHomeKey.trim(),
    sessionId: input.sessionId.trim(),
  });
}

/** Stable, path-private persisted key for a provider/home/session settings row. */
export function scopedSessionSettingsKey(input: SessionSettingsIdentity): string {
  const identity = normalizeSettingsIdentity(input);
  const homeDigest = createHash('sha256').update(identity.providerHomeKey, 'utf8').digest('hex');
  const sessionId = Buffer.from(identity.sessionId, 'utf8').toString('base64url');
  return `${SCOPED_SESSION_SETTINGS_PREFIX}:${identity.provider}:${homeDigest}:${sessionId}`;
}

function scopedKeyForSessionId(key: string, sessionId: string): boolean {
  const prefix = `${SCOPED_SESSION_SETTINGS_PREFIX}:`;
  if (!key.startsWith(prefix)) return false;
  const parts = key.split(':');
  if (parts.length !== 4 || !ENGINE_KINDS.includes(parts[1] as EngineKind) || !/^[a-f0-9]{64}$/.test(parts[2])) return false;
  try {
    return Buffer.from(parts[3], 'base64url').toString('utf8') === sessionId;
  } catch {
    return false;
  }
}

/**
 * The backend a stored row explicitly chose, or undefined when the row never
 * picked one. Reads the raw persisted row, never the default-filled public
 * view: persisting that filled default is what used to pin every touched row
 * to CUA and defeat the Skyreverse priority lane.
 */
function storedExplicitBackend(value: unknown): ComputerBackend | undefined {
  const backend = value && typeof value === 'object' ? (value as Record<string, unknown>).computerBackend : undefined;
  return isComputerBackend(backend) ? backend : undefined;
}

/**
 * Drop a default-filled backend from the row about to be persisted unless the
 * patch or the already-stored row explicitly chose one. Public reads still
 * see CUA for untouched rows; findRawSessionBackend keeps returning undefined
 * so the priority lane can upgrade them at spawn time.
 */
function withoutUnexplicitBackend(persisted: PersistedSessionSettings, storedRaw: unknown, patch: Partial<SessionSettings>): PersistedSessionSettings {
  if (!isComputerBackend(patch.computerBackend) && storedExplicitBackend(storedRaw) === undefined) {
    delete (persisted as { computerBackend?: ComputerBackend }).computerBackend;
  }
  return persisted;
}

function applySessionSettingsPatch(current: SessionSettings, patch: Partial<SessionSettings>): SessionSettings {
  return {
    ...current,
    ...(patch.permissionMode !== undefined && isPermissionMode(patch.permissionMode) ? { permissionMode: patch.permissionMode } : {}),
    ...(patch.ponytailMode !== undefined ? { ponytailMode: normalizePonytailMode(patch.ponytailMode) } : {}),
    ...(typeof patch.computerControl === 'boolean' ? { computerControl: patch.computerControl } : {}),
    ...(isComputerBackend(patch.computerBackend) ? { computerBackend: patch.computerBackend } : {}),
    ...(typeof patch.obsidian === 'boolean' ? { obsidian: patch.obsidian } : {}),
    ...(typeof patch.rea === 'boolean' ? { rea: patch.rea } : {}),
    ...(typeof patch.capforge === 'boolean' ? { capforge: patch.capforge } : {}),
    ...(typeof patch.cortexBuilder === 'boolean' ? { cortexBuilder: patch.cortexBuilder } : {}),
    ...(isPointerContextMode(patch.pointerContext) ? { pointerContext: patch.pointerContext } : {}),
    ...(patch.chromeDevToolsTarget !== undefined ? { chromeDevToolsTarget: normalizeChromeDevToolsTarget(patch.chromeDevToolsTarget) } : {}),
    ...(patch.voiceNarration !== undefined ? { voiceNarration: normalizeVoiceNarrationVerbosity(patch.voiceNarration) } : {}),
    ...(patch.voiceMode !== undefined ? { voiceMode: normalizeVoiceModePreference(patch.voiceMode) } : {}),
    ...(patch.voiceName !== undefined ? { voiceName: normalizeVoiceName(patch.voiceName) } : {}),
    ...(patch.voiceFilter !== undefined ? { voiceFilter: normalizeVoiceFilterPreset(patch.voiceFilter) } : {}),
    ...(patch.voicePersona !== undefined ? { voicePersona: normalizeRealtimePersona(patch.voicePersona) } : {}),
    ...(patch.responseStyleOverride !== undefined ? { responseStyleOverride: normalizeResponseStyleOverride(patch.responseStyleOverride) } : {}),
    ...(patch.perspectiveRef !== undefined ? { perspectiveRef: isPerspectiveRef(patch.perspectiveRef) ? patch.perspectiveRef : null } : {}),
    ...(patch.perspectiveTimeline !== undefined ? { perspectiveTimeline: normalizePerspectiveTimeline(patch.perspectiveTimeline) } : {}),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Read a fork child row by complete provider/home/session identity. A legacy
 * ID-only row is a compatible fallback only while no other scoped identity
 * claims that same provider session ID; collisions fail closed.
 */
export function getScopedSessionSettings(input: SessionSettingsIdentity): SessionSettings {
  const identity = normalizeSettingsIdentity(input);
  const key = scopedSessionSettingsKey(identity);
  const all = loadAllSessionSettings();
  if (all[key]) return publicSessionSettings(all[key]);
  const legacy = all[identity.sessionId];
  if (!legacy) return publicSessionSettings(undefined);
  if (Object.keys(all).some((candidate) => candidate !== key && scopedKeyForSessionId(candidate, identity.sessionId))) {
    throw new SessionSettingsScopeError('legacy_ambiguous', 'The legacy session settings row is ambiguous across provider identities.');
  }
  return publicSessionSettings(legacy);
}

/** Apply the global default only when neither scoped nor compatible legacy row explicitly chose a permission mode. */
export function materializeScopedSessionPermissionMode(
  input: SessionSettingsIdentity,
  defaultMode: PermissionMode,
): SessionSettings {
  const identity = normalizeSettingsIdentity(input);
  const key = scopedSessionSettingsKey(identity);
  const all = loadAllSessionSettings();
  const explicit = currentExplicitPermissionModeIds();
  const settings = getScopedSessionSettings(identity);
  const explicitKey = all[key] ? key : identity.sessionId;
  return explicit.has(explicitKey) ? settings : { ...settings, permissionMode: defaultMode };
}

/**
 * Write only this exact scoped row. Unlike the read fallback, it never copies
 * a legacy row: creating a fork child must begin from new-session defaults.
 */
export function setScopedSessionSettings(input: SessionSettingsIdentity, patch: Partial<SessionSettings>, brainOperationId?: string): SessionSettings {
  const identity = normalizeSettingsIdentity(input);
  const key = scopedSessionSettingsKey(identity);
  const all = { ...loadAllSessionSettings() };
  const explicitPermissionModeIds = currentExplicitPermissionModeIds();
  const next = applySessionSettingsPatch(publicSessionSettings(all[key]), patch);
  all[key] = withoutUnexplicitBackend({
    ...next,
    ...(brainOperationId || all[key]?._brainOperationId ? { _brainOperationId: brainOperationId || all[key]._brainOperationId } : {}),
    [VOICE_FILTER_SETTINGS_VERSION_KEY]: VOICE_FILTER_SETTINGS_VERSION,
    [SESSION_SETTINGS_VERSION_KEY]: SESSION_SETTINGS_VERSION,
  }, all[key], patch);
  const modeWasExplicit = explicitPermissionModeIds.has(key)
    || (patch.permissionMode !== undefined && isPermissionMode(patch.permissionMode));
  if (modeWasExplicit) explicitPermissionModeIds.add(key);
  else explicitPermissionModeIds.delete(key);
  const pruned = pruneSessionSettings(all, explicitPermissionModeIds);
  writeSessionSettings(pruned, explicitPermissionModeIds);
  updateSharedCache(pruned, fileSignature(), explicitPermissionModeIds);
  return next;
}

/** Internal journal receipt; never included in public session settings. */
export function getScopedBrainOperationId(input: SessionSettingsIdentity): string | undefined {
  return loadAllSessionSettings()[scopedSessionSettingsKey(input)]?._brainOperationId;
}

/** Initialize a portable fork child from explicit new-session values, never its parent. */
export function initializeSessionForkChildSettings(
  identity: SessionSettingsIdentity,
  settings: Partial<SessionSettings> = {},
): SessionSettings {
  return setScopedSessionSettings(identity, settings);
}

/**
 * Move only an exact temporary scoped row onto a canonical provider identity.
 * Explicit draft choices win over supplied new-session defaults. Neither an
 * ID-only row nor another provider/home row is read, changed, or removed.
 */
export function adoptScopedSessionSettings(
  fromIdentity: SessionSettingsIdentity,
  toIdentity: SessionSettingsIdentity,
  defaults: Partial<SessionSettings> = {},
): SessionSettings {
  const sourceIdentity = normalizeSettingsIdentity(fromIdentity);
  const targetIdentity = normalizeSettingsIdentity(toIdentity);
  const sourceKey = scopedSessionSettingsKey(sourceIdentity);
  const targetKey = scopedSessionSettingsKey(targetIdentity);
  if (sourceKey === targetKey) return setScopedSessionSettings(targetIdentity, defaults);

  const all = { ...loadAllSessionSettings() };
  const explicitPermissionModeIds = currentExplicitPermissionModeIds();
  const source = all[sourceKey];
  let next = applySessionSettingsPatch(publicSessionSettings(all[targetKey]), defaults);
  if (source) next = applySessionSettingsPatch(next, source);
  all[targetKey] = withoutUnexplicitBackend({
    ...next,
    [VOICE_FILTER_SETTINGS_VERSION_KEY]: VOICE_FILTER_SETTINGS_VERSION,
    [SESSION_SETTINGS_VERSION_KEY]: SESSION_SETTINGS_VERSION,
  }, all[targetKey], { ...defaults, ...source });
  delete all[sourceKey];

  const targetModeWasExplicit = explicitPermissionModeIds.has(targetKey)
    || explicitPermissionModeIds.has(sourceKey)
    || (defaults.permissionMode !== undefined && isPermissionMode(defaults.permissionMode));
  explicitPermissionModeIds.delete(sourceKey);
  if (targetModeWasExplicit) explicitPermissionModeIds.add(targetKey);
  else explicitPermissionModeIds.delete(targetKey);

  const pruned = pruneSessionSettings(all, explicitPermissionModeIds);
  writeSessionSettings(pruned, explicitPermissionModeIds);
  updateSharedCache(pruned, fileSignature(), explicitPermissionModeIds);
  return publicSessionSettings(pruned[targetKey]);
}

export function deleteScopedSessionSettings(input: SessionSettingsIdentity): void {
  const key = scopedSessionSettingsKey(input);
  const all = { ...loadAllSessionSettings() };
  if (!(key in all)) return;
  const explicitPermissionModeIds = currentExplicitPermissionModeIds();
  delete all[key];
  explicitPermissionModeIds.delete(key);
  const pruned = pruneSessionSettings(all, explicitPermissionModeIds);
  writeSessionSettings(pruned, explicitPermissionModeIds);
  updateSharedCache(pruned, fileSignature(), explicitPermissionModeIds);
}

/** Delete one exact scoped row and a compatible legacy row only when no other
 * provider/home scope claims the same session id. Ambiguous legacy state is
 * deliberately retained rather than deleting another provider's settings. */
export function deleteSessionSettingsForIdentity(input: SessionSettingsIdentity): void {
  const identity = normalizeSettingsIdentity(input);
  const key = scopedSessionSettingsKey(identity);
  const all = { ...loadAllSessionSettings() };
  const explicitPermissionModeIds = currentExplicitPermissionModeIds();
  const hasOtherScope = Object.keys(all).some((candidate) => (
    candidate !== key && scopedKeyForSessionId(candidate, identity.sessionId)
  ));
  let changed = false;
  if (key in all) {
    delete all[key];
    explicitPermissionModeIds.delete(key);
    changed = true;
  }
  if (!hasOtherScope && identity.sessionId in all) {
    delete all[identity.sessionId];
    explicitPermissionModeIds.delete(identity.sessionId);
    changed = true;
  }
  if (!changed) return;
  const pruned = pruneSessionSettings(all, explicitPermissionModeIds);
  writeSessionSettings(pruned, explicitPermissionModeIds);
  updateSharedCache(pruned, fileSignature(), explicitPermissionModeIds);
}

export function adoptSessionSettings(fromSessionId: string, toSessionId: string): SessionSettings {
  if (!fromSessionId || !toSessionId || fromSessionId === toSessionId) return getSessionSettings(toSessionId);
  const all = { ...loadAllSessionSettings() };
  const explicitPermissionModeIds = currentExplicitPermissionModeIds();
  const source = all[fromSessionId];
  if (!source) return getSessionSettings(toSessionId);
  const target = all[toSessionId];
  all[toSessionId] = {
    ...normalizePersistedSessionSettings(target),
    ...normalizePersistedSessionSettings(source),
    updatedAt: new Date().toISOString(),
  };
  delete all[fromSessionId];
  const targetModeWasExplicit = explicitPermissionModeIds.has(fromSessionId)
    || explicitPermissionModeIds.has(toSessionId);
  explicitPermissionModeIds.delete(fromSessionId);
  if (targetModeWasExplicit) explicitPermissionModeIds.add(toSessionId);
  else explicitPermissionModeIds.delete(toSessionId);
  const pruned = pruneSessionSettings(all, explicitPermissionModeIds);
  writeSessionSettings(pruned, explicitPermissionModeIds);
  updateSharedCache(pruned, fileSignature(), explicitPermissionModeIds);
  return publicSessionSettings(pruned[toSessionId]);
}

export function deleteSessionSettings(sessionId: string): void {
  if (!sessionId) return;
  const all = { ...loadAllSessionSettings() };
  const explicitPermissionModeIds = currentExplicitPermissionModeIds();
  if (!(sessionId in all)) return;
  delete all[sessionId];
  explicitPermissionModeIds.delete(sessionId);
  const pruned = pruneSessionSettings(all, explicitPermissionModeIds);
  writeSessionSettings(pruned, explicitPermissionModeIds);
  updateSharedCache(pruned, fileSignature(), explicitPermissionModeIds);
}

/** Removes an uninstalled app's explicit response-style references while retaining Normal/off. */
export function clearSessionResponseStyleReferences(appId: string): void {
  const all = { ...loadAllSessionSettings() };
  const explicitPermissionModeIds = currentExplicitPermissionModeIds();
  let changed = false;
  for (const [sessionId, value] of Object.entries(all)) {
    const normalized = normalizePersistedSessionSettings(value);
    if (typeof normalized.responseStyleOverride === 'object' && normalized.responseStyleOverride.appId === appId) {
      all[sessionId] = { ...normalized, responseStyleOverride: 'inherit', updatedAt: new Date().toISOString() };
      changed = true;
    }
  }
  if (!changed) return;
  const pruned = pruneSessionSettings(all, explicitPermissionModeIds);
  writeSessionSettings(pruned, explicitPermissionModeIds);
  updateSharedCache(pruned, fileSignature(), explicitPermissionModeIds);
}

/** Persist the global default exactly once for a legacy conversation row. */
export function materializeSessionPermissionMode(sessionId: string, defaultMode: PermissionMode): SessionSettings {
  if (!sessionId) return getSessionSettings(sessionId);
  const all = loadAllSessionSettings();
  if (currentExplicitPermissionModeIds().has(sessionId)) return publicSessionSettings(all[sessionId]);
  return setSessionSettings(sessionId, { permissionMode: defaultMode });
}

function loadAllSessionSettings(): SessionSettingsMap {
  const signature = fileSignature();
  const cache = sharedCache();
  if (cache?.filePath === SESSION_SETTINGS_FILE && cache.signature === signature) return cache.value;
  try {
    const raw = JSON.parse(fs.readFileSync(SESSION_SETTINGS_FILE, 'utf8'));
    const source = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
    const explicitPermissionModeIds = explicitPermissionModeIdsFromSource(source);
    const value = pruneSessionSettings(source, explicitPermissionModeIds);
    if (needsVoiceFilterMigration(source)) {
      // Persist the marker during the compatibility read. This distinguishes
      // a legacy `off` value from an explicit opt-out saved after cinematic
      // became the default, without exposing migration state to API callers.
      writeSessionSettings(value, explicitPermissionModeIds);
      updateSharedCache(value, fileSignature(), explicitPermissionModeIds);
    } else {
      updateSharedCache(value, signature, explicitPermissionModeIds);
    }
    return value;
  } catch {
    const value = {};
    updateSharedCache(value, signature, new Set());
    return value;
  }
}

function fileSignature(): string {
  try {
    const stat = fs.statSync(SESSION_SETTINGS_FILE);
    // Atomic writes replace the inode. Include identity and timestamps so
    // separate Next route bundles, or an external settings edit, invalidate a
    // stale process-global snapshot even when the JSON happens to keep its size.
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
  } catch {
    return 'missing';
  }
}

function normalizePersistedSessionSettings(value: unknown): PersistedSessionSettings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const hasCurrentVoiceFilterVersion = raw[VOICE_FILTER_SETTINGS_VERSION_KEY] === VOICE_FILTER_SETTINGS_VERSION;
  return {
    permissionMode: isPermissionMode(raw.permissionMode) ? raw.permissionMode : 'default',
    ponytailMode: normalizePonytailMode(raw.ponytailMode),
    computerControl: raw.computerControl === true,
    computerBackend: normalizeComputerBackend(raw.computerBackend),
    obsidian: raw.obsidian === true,
    rea: raw.rea === true,
    capforge: raw.capforge === true,
    cortexBuilder: raw.cortexBuilder === true,
    pointerContext: normalizePointerContextMode(raw.pointerContext),
    chromeDevToolsTarget: normalizeChromeDevToolsTarget(raw.chromeDevToolsTarget),
    voiceNarration: normalizeVoiceNarrationVerbosity(raw.voiceNarration),
    voiceMode: normalizeVoiceModePreference(raw.voiceMode, DEFAULT_VOICE_MODE_PREFERENCE),
    voiceName: normalizeVoiceName(raw.voiceName),
    // Before version 1, `off` was the default and cannot be distinguished from
    // an explicit user choice. Migrate all unmarked rows to the new cinematic
    // default once; subsequent writes carry the version and preserve `off`.
    voiceFilter: hasCurrentVoiceFilterVersion
      ? normalizeVoiceFilterPreset(raw.voiceFilter)
      : DEFAULT_VOICE_FILTER_PRESET,
    voicePersona: normalizeRealtimePersona(raw.voicePersona),
    responseStyleOverride: normalizeResponseStyleOverride(raw.responseStyleOverride),
    perspectiveRef: isPerspectiveRef(raw.perspectiveRef) ? raw.perspectiveRef : null,
    perspectiveTimeline: normalizePerspectiveTimeline(raw.perspectiveTimeline),
    ...(typeof raw._brainOperationId === 'string' && /^[a-f0-9-]{36}$/.test(raw._brainOperationId) ? { _brainOperationId: raw._brainOperationId } : {}),
    [VOICE_FILTER_SETTINGS_VERSION_KEY]: VOICE_FILTER_SETTINGS_VERSION,
    [SESSION_SETTINGS_VERSION_KEY]: SESSION_SETTINGS_VERSION,
    ...(typeof raw.updatedAt === 'string' ? { updatedAt: raw.updatedAt } : {}),
  };
}

function publicSessionSettings(value: unknown): SessionSettings {
  const normalized = normalizePersistedSessionSettings(value);
  const {
    [VOICE_FILTER_SETTINGS_VERSION_KEY]: _filterVersion,
    [SESSION_SETTINGS_VERSION_KEY]: _settingsVersion,
    _brainOperationId: _brainOperationId,
    ...settings
  } = normalized;
  // Computer control and its backend are app-wide: whatever a row once stored, the one preference wins.
  const { computerControl, computerBackend } = loadSettings();
  return { ...settings, computerControl: computerControl === true, ...(computerBackend ? { computerBackend } : {}) };
}

function needsVoiceFilterMigration(all: Record<string, unknown>): boolean {
  return Object.entries(all).some(([sessionId, value]) => (
    sessionId.length > 0
    && value !== null
    && typeof value === 'object'
    && (
      (value as Record<string, unknown>)[VOICE_FILTER_SETTINGS_VERSION_KEY] !== VOICE_FILTER_SETTINGS_VERSION
    )
  ));
}

function pruneSessionSettings(all: Record<string, unknown>, explicitPermissionModeIds: Set<string>): SessionSettingsMap {
  const entries = Object.entries(all)
    .filter(([sessionId]) => typeof sessionId === 'string' && sessionId.length > 0)
    .map(([sessionId, value]) => {
      const normalized = normalizePersistedSessionSettings(value);
      // The normalizer fills the read default; a row that never chose a
      // backend must not carry it to disk, or every prune would re-pin the
      // row to CUA and defeat the Skyreverse priority lane.
      if (storedExplicitBackend(value) === undefined) {
        delete (normalized as { computerBackend?: ComputerBackend }).computerBackend;
      }
      return [sessionId, normalized] as const;
    })
    .filter(([sessionId, value]) => (
      value.computerControl
      || ((value as { computerBackend?: ComputerBackend }).computerBackend ?? DEFAULT_COMPUTER_BACKEND) !== DEFAULT_COMPUTER_BACKEND
      || value.permissionMode !== 'default'
      || explicitPermissionModeIds.has(sessionId)
      || value.ponytailMode !== DEFAULT_PONYTAIL_MODE
      || value.obsidian
      || value.rea
      || value.capforge
      || value.cortexBuilder
      || value.pointerContext !== DEFAULT_POINTER_CONTEXT_MODE
      || value.chromeDevToolsTarget !== 'isolated'
      || value.voiceNarration !== 'normal'
      || value.voiceMode !== DEFAULT_VOICE_MODE_PREFERENCE
      || value.voiceName !== null
      || value.voiceFilter !== DEFAULT_VOICE_FILTER_PRESET
      || value.voicePersona !== DEFAULT_REALTIME_PERSONA
      || value.responseStyleOverride !== 'inherit'
      || value.perspectiveRef !== null
      || value.perspectiveTimeline.length > 0
      || value.updatedAt
    ));

  // Keep the file bounded even if old local sessions are deleted outside Cortex.
  entries.sort((a, b) => Date.parse(b[1].updatedAt || '') - Date.parse(a[1].updatedAt || ''));
  // A prepared Brain operation must retain its atomic settings receipt until
  // history recovery commits it. Ordinary settings rows keep the existing cap.
  const retained = new Map(entries.slice(0, 1000));
  for (const [key, value] of entries) {
    if (value._brainOperationId && fs.existsSync(path.join(BRAIN_SELECTION_HISTORY_DIR,
      createHash('sha256').update(key).digest('hex'), 'pending.json'))) retained.set(key, value);
  }
  return Object.fromEntries(retained);
}

function normalizePerspectiveTimeline(value: unknown): PerspectiveSelectionEvent[] {
  if (!Array.isArray(value)) return [];
  const normalized = value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return [];
    const row = entry as Record<string, unknown>;
    const selectedAt = Number(row.selectedAt);
    const ref = row.ref === null ? null : isPerspectiveRef(row.ref) ? row.ref : undefined;
    return Number.isFinite(selectedAt) && selectedAt > 0 && ref !== undefined ? [{ selectedAt, ref }] : [];
  }).sort((left, right) => left.selectedAt - right.selectedAt).slice(-100);
  return normalized.filter((entry, index) => index === 0
    || JSON.stringify(entry.ref) !== JSON.stringify(normalized[index - 1].ref));
}

export function appendPerspectiveSelection(
  timeline: PerspectiveSelectionEvent[],
  ref: PerspectiveRef | null,
  selectedAt = Date.now(),
): PerspectiveSelectionEvent[] {
  return normalizePerspectiveTimeline([...timeline, { selectedAt, ref }]);
}

function writeSessionSettings(value: SessionSettingsMap, explicitPermissionModeIds: Set<string>): void {
  const serializable = Object.fromEntries(Object.entries(value).map(([sessionId, settings]) => {
    const next: Record<string, unknown> = { ...settings };
    if (!explicitPermissionModeIds.has(sessionId)) delete next.permissionMode;
    return [sessionId, next];
  }));
  writeAtomic(SESSION_SETTINGS_FILE, JSON.stringify(serializable, null, 2));
}

function normalizeVoiceName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.trim();
  return clean && clean.length <= 64 ? clean : null;
}

export function normalizeResponseStyleOverride(value: unknown): ResponseStyleSessionOverride {
  if (value === 'normal' || value === 'off') return value;
  if (
    value && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as ResponseStyleRef).appId === 'string'
    && /^[a-z0-9][a-z0-9-]{0,63}$/.test((value as ResponseStyleRef).appId)
    && typeof (value as ResponseStyleRef).styleId === 'string'
    && /^[a-z0-9][a-z0-9-]{0,63}$/.test((value as ResponseStyleRef).styleId)
  ) {
    return { appId: (value as ResponseStyleRef).appId, styleId: (value as ResponseStyleRef).styleId };
  }
  return 'inherit';
}

function writeAtomic(filePath: string, contents: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, contents);
  fs.renameSync(tmp, filePath);
}
