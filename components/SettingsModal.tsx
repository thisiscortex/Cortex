'use client';

import NotificationSettingsSection from './task-notifications/NotificationSettingsSection';
import DotsSettingsSection from './dots/DotsSettingsSection';
import SweetWalletSettingsSection from './sweet-onboarding/SweetWalletSettingsSection';
import KeepAwakeSettingsSection from './keep-awake/KeepAwakeSettingsSection';
import PromptSuggestionsSettingsSection from './prompt-suggestions/PromptSuggestionsSettingsSection';
import ErrorReportingSettings from './observability/ErrorReportingSettings';
import RemoteControlSettingsSection from './claude-remote-control/RemoteControlSettingsSection';
import CodexRemoteControlSettingsSection from './codex-remote-control/CodexRemoteControlSettingsSection';
import GoogleAccountSection from './google-account/GoogleAccountSection';
import ProviderCredentialsSection from './provider-auth/ProviderCredentialsSection';
import ProviderSignOutSection from './provider-signout/ProviderSignOutSection';
import AppUninstallSection from './app-uninstall/AppUninstallSection';
import InstalledAppsSection from './installed-apps/InstalledAppsSection';
import Link from 'next/link';

import AppearanceSection from './settings/AppearanceSection';
import StorageSection from './settings/storage/StorageSection';
import LicenseSection from './settings/license/LicenseSection';
import SettingsShell, { type SettingsCategoryGroup } from './settings/SettingsShell';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Bell,
  AppWindow,
  Brain,
  Check,
  HardDrive,
  KeyRound,
  Lock,
  LoaderCircle,
  Mic,
  Monitor,
  Palette,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  UserRound,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { EngineKind, PermissionMode } from '@/lib/engines/types';
import { permissionModeLabel } from '@/lib/permission-mode';
import {
  getDesktopPetMainBridge,
  PET_SIZES,
  type DesktopPetSettings,
  type DesktopPetStatus,
  type PetSize,
} from '@/lib/pets/types';
import type { VoiceExecutorModelPreference } from '@/lib/settings';
import type { VoiceFilterPreset, VoiceModePreference } from '@/lib/voice/types';
import WindowsInboundCallAssistantSettings from './local-concierge/WindowsInboundCallAssistantSettings';
import {
  CORTEX_REALTIME_PERSONALITY_PROMPT,
  MAX_CORTEX_VOICE_PROMPT_CHARS,
  voiceFilterForRealtimePersona,
  type RealtimePersonaId,
} from '@/lib/voice/persona';

type VoiceTtsProviderChoice = 'auto' | 'local' | 'elevenlabs' | 'openai';
type VoiceTtsConfigSource = 'managed' | 'external-env' | null;
type VoiceTtsKeyProvider = Extract<VoiceTtsProviderChoice, 'elevenlabs' | 'openai'>;

interface VoiceTtsSecretStatus {
  configured: boolean;
  suffix: string;
  source: VoiceTtsConfigSource;
}

interface VoiceTtsConfigData {
  configPath: string;
  provider: VoiceTtsProviderChoice;
  providerSource: VoiceTtsConfigSource;
  openai: VoiceTtsSecretStatus;
  elevenlabs: VoiceTtsSecretStatus;
}

interface RealtimeVoiceSettings {
  provider?: EngineKind;
  slug?: string;
  sessionId?: string;
  cwd?: string;
  mode: VoiceModePreference;
  voiceName: string | null;
  voiceFilter: VoiceFilterPreset;
  voicePersona: RealtimePersonaId;
  onChange: (patch: {
    voiceMode?: VoiceModePreference;
    voiceName?: string | null;
    voiceFilter?: VoiceFilterPreset;
    voicePersona?: RealtimePersonaId;
  }) => Promise<void>;
}

interface RealtimeVoicesData {
  v1: string[];
  defaultV1: string;
}

function normalizeVoiceExecutorPreference(value: unknown): VoiceExecutorModelPreference {
  return value === 'session' ? 'session' : 'balanced';
}

function RealtimeVoiceSection({ settings }: { settings: RealtimeVoiceSettings }) {
  const t = useTranslations('settings');
  const [voices, setVoices] = useState<RealtimeVoicesData | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [cortexPrompt, setCortexPrompt] = useState(CORTEX_REALTIME_PERSONALITY_PROMPT);
  const [savedCortexPrompt, setSavedCortexPrompt] = useState<string | null>(null);
  const [promptLoading, setPromptLoading] = useState(true);
  const [promptSaving, setPromptSaving] = useState(false);
  const [promptSaved, setPromptSaved] = useState(false);
  const [voiceExecutorModel, setVoiceExecutorModel] = useState<VoiceExecutorModelPreference>('balanced');
  const [error, setError] = useState<string | null>(null);
  const sessionScoped = !!(settings.provider && settings.slug && settings.sessionId && settings.cwd);

  useEffect(() => {
    if (!sessionScoped) {
      setVoices(null);
      setLoading(false);
      setError(null);
      return;
    }
    if (settings.mode === 'stt-tts') {
      setVoices(null);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setVoices(null);
    const provider = settings.provider!;
    const slug = settings.slug!;
    const sessionId = settings.sessionId!;
    const cwd = settings.cwd!;
    const capabilityParams = new URLSearchParams({
      engine: provider,
      slug,
      sessionId,
      cwd,
    });
    fetch(`/api/voice/capability?${capabilityParams}`, { cache: 'no-store', signal: controller.signal })
      .then(async (capabilityResponse) => {
        const capability = await capabilityResponse.json().catch(() => ({}));
        if (!capabilityResponse.ok || capability.mode !== 'codex-realtime') {
          throw new Error(t('errorVoiceUnavailableSession'));
        }
        const response = await fetch(`/api/voice/realtime/voices?cwd=${encodeURIComponent(cwd)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !Array.isArray(data.v1) || typeof data.defaultV1 !== 'string') {
          throw new Error(data.error || t('errorVoiceSelectionUnavailable'));
        }
        if (!controller.signal.aborted) setVoices({ v1: data.v1, defaultV1: data.defaultV1 });
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(t('errorVoiceSelectionUnavailable'));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [sessionScoped, settings.cwd, settings.mode, settings.provider, settings.sessionId, settings.slug]);

  useEffect(() => {
    let active = true;
    fetch('/api/settings', { cache: 'no-store' })
      .then(async (response) => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || t('errorLoadPersonality'));
        if (!active) return;
        const custom = typeof data.cortexVoicePrompt === 'string' && data.cortexVoicePrompt.trim()
          ? data.cortexVoicePrompt.trim()
          : null;
        setSavedCortexPrompt(custom);
        setCortexPrompt(custom || CORTEX_REALTIME_PERSONALITY_PROMPT);
        setVoiceExecutorModel(normalizeVoiceExecutorPreference(data.voiceExecutorModel));
      })
      .catch(() => {
        if (active) setError(t('errorLoadPersonality'));
      })
      .finally(() => {
        if (active) setPromptLoading(false);
      });
    return () => { active = false; };
  }, []);

  const save = async (patch: {
    voiceMode?: VoiceModePreference;
    voiceName?: string | null;
    voiceFilter?: VoiceFilterPreset;
    voicePersona?: RealtimePersonaId;
  }) => {
    setSaving(true);
    setError(null);
    try {
      await settings.onChange(patch);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errorSaveVoiceSettings'));
    } finally {
      setSaving(false);
    }
  };

  const saveVoiceExecutorModel = async (value: VoiceExecutorModelPreference) => {
    const previous = voiceExecutorModel;
    setVoiceExecutorModel(value);
    setError(null);
    try {
      const response = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voiceExecutorModel: value }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || t('errorSaveExecutorModel'));
      setVoiceExecutorModel(normalizeVoiceExecutorPreference(data.voiceExecutorModel));
    } catch (cause) {
      setVoiceExecutorModel(previous);
      setError(cause instanceof Error ? cause.message : t('errorSaveExecutorModel'));
    }
  };

  const saveCortexPrompt = async (reset = false) => {
    if (promptSaving) return;
    const next = reset ? null : cortexPrompt.trim();
    if (!reset && !next) {
      setError(t('errorEmptyPrompt'));
      return;
    }
    setPromptSaving(true);
    setPromptSaved(false);
    setError(null);
    try {
      const response = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cortexVoicePrompt: !next || next === CORTEX_REALTIME_PERSONALITY_PROMPT ? null : next,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save Cortex personality');
      const saved = typeof data.cortexVoicePrompt === 'string' && data.cortexVoicePrompt.trim()
        ? data.cortexVoicePrompt.trim()
        : null;
      setSavedCortexPrompt(saved);
      setCortexPrompt(saved || CORTEX_REALTIME_PERSONALITY_PROMPT);
      setPromptSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errorSavePersonality'));
    } finally {
      setPromptSaving(false);
    }
  };

  const promptDirty = cortexPrompt.trim() !== (savedCortexPrompt || CORTEX_REALTIME_PERSONALITY_PROMPT);
  const personalityVoiceFilter = voiceFilterForRealtimePersona(settings.voicePersona, settings.voiceFilter);

  return (
    <section className="about-voice-section" aria-label={t('voiceSectionLabel')}>
      <div className="about-voice-head">
        <div>
          <div className="about-voice-title">{t('liveVoiceTitle')}</div>
          <div className="about-voice-note">{sessionScoped
            ? t('liveVoiceNoteScoped')
            : t('liveVoiceNoteGlobal')}</div>
        </div>
        {(loading || saving) && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
      </div>

      <div className="about-voice-personality">
        <div className="about-voice-field-label">{t('personalityLabel')}</div>
        <div className="about-personality-options" role="radiogroup" aria-label={t('personalityAriaLabel')}>
          {(['cortex', 'jarvis'] as const).map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={settings.voicePersona === id}
              className={`about-personality-btn${settings.voicePersona === id ? ' active' : ''}`}
              disabled={saving}
              onClick={() => void save({ voicePersona: id })}
            >
              <span>{id === 'cortex' ? 'Cortex' : 'Jarvis'}</span>
              <small>{id === 'cortex' ? t('cortexDesc') : t('jarvisDesc')}</small>
            </button>
          ))}
        </div>
      </div>

      {settings.voicePersona === 'cortex' && (
        <div className="about-cortex-prompt">
          <label htmlFor="cortex-voice-personality-prompt">{t('cortexPromptLabel')}</label>
          <textarea
            id="cortex-voice-personality-prompt"
            value={cortexPrompt}
            maxLength={MAX_CORTEX_VOICE_PROMPT_CHARS}
            disabled={promptLoading || promptSaving}
            onChange={(event) => {
              setCortexPrompt(event.target.value);
              setPromptSaved(false);
            }}
            spellCheck
          />
          <div className="about-cortex-prompt-meta">
            <span>{t('cortexPromptNote')}</span>
            <span>{cortexPrompt.length} / {MAX_CORTEX_VOICE_PROMPT_CHARS}</span>
          </div>
          <div className="about-cortex-prompt-actions">
            <button
              type="button"
              className="about-voice-remove"
              disabled={promptLoading || promptSaving || (!savedCortexPrompt && cortexPrompt === CORTEX_REALTIME_PERSONALITY_PROMPT)}
              onClick={() => void saveCortexPrompt(true)}
            >
              {t('resetDefault')}
            </button>
            <div className="about-cortex-prompt-save">
              {promptSaved && <span className="about-voice-saved"><Check size={12} aria-hidden="true" /> {t('saved')}</span>}
              <button
                type="button"
                className="about-voice-get-key primary"
                disabled={promptLoading || promptSaving || !promptDirty || !cortexPrompt.trim()}
                onClick={() => void saveCortexPrompt(false)}
              >
                {promptSaving && <LoaderCircle className="spin" size={12} aria-hidden="true" />}
                {t('save')}
              </button>
            </div>
          </div>
          <div className="about-voice-note">{t('cortexPromptAppliesNote')}</div>
        </div>
      )}

      {sessionScoped && <div className="about-voice-field">
        <label>
          <span>{t('voiceModeLabel')}</span>
          <select
            value={settings.mode}
            disabled={saving}
            onChange={(event) => void save({ voiceMode: event.target.value as VoiceModePreference })}
          >
            <option value="auto">{t('modeAuto')}</option>
            <option value="codex-realtime">{t('modeStrict')}</option>
            <option value="stt-tts">{t('modeLocal')}</option>
          </select>
        </label>
      </div>}

      {sessionScoped && settings.mode !== 'stt-tts' && voices && (
        <div className="about-voice-field">
          <label>
            <span>{t('realtimeVoiceLabel')}</span>
            <select
              value={settings.voiceName || ''}
              disabled={saving}
              onChange={(event) => void save({ voiceName: event.target.value || null })}
            >
              <option value="">{t('realtimeDefault', { default: voices.defaultV1 })}</option>
              {voices.v1.map((voice) => <option value={voice} key={voice}>{voice}</option>)}
            </select>
          </label>
        </div>
      )}
      <div className="about-voice-field">
        <label>
          <span>{t('executorModelLabel')}</span>
          <select
            value={voiceExecutorModel}
            disabled={promptLoading}
            onChange={(event) => void saveVoiceExecutorModel(event.target.value as VoiceExecutorModelPreference)}
          >
            <option value="balanced">{t('executorModelBalanced')}</option>
            <option value="session">{t('executorModelSession')}</option>
          </select>
        </label>
        <span className="about-voice-note">{t('executorModelNote')}</span>
      </div>
      <div className="about-voice-field">
        <div>
          <span className="about-voice-field-label">{t('outputTreatmentLabel')}</span>
          <div className="about-voice-field-value">{personalityVoiceFilter === 'off'
            ? t('treatmentOff')
            : personalityVoiceFilter === 'voice-conversion'
              ? t('treatmentJarvisConv')
              : t('treatmentJarvisDSP')}</div>
        </div>
        <span className="about-voice-note">{t('outputTreatmentNote')}</span>
      </div>
      {error && <div className="about-update-err">{error}</div>}
    </section>
  );
}

function GlobalPermissionSection({
  t,
  mode,
  onChange,
}: {
  t: any;
  mode: PermissionMode;
  onChange: (mode: PermissionMode) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = async (next: PermissionMode) => {
    setSaving(true);
    setError(null);
    try {
      await onChange(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('errorSavePermissionMode'));
    } finally {
      setSaving(false);
    }
  };
  return (
    <section className="about-voice-section" aria-label={t('permissionsSectionLabel')}>
      <div className="about-voice-head">
        <div>
          <div className="about-voice-title">{t('permissionsTitle')}</div>
          <div className="about-voice-note">{t('permissionsNote')}</div>
        </div>
        {saving && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
      </div>
      <div className="about-voice-field">
        <label>
          <span>{t('newConversationsLabel')}</span>
          <select value={mode} disabled={saving} onChange={(event) => void change(event.target.value as PermissionMode)}>
            {(['default', 'plan', 'approve-all', 'full'] as const).map((value) => (
              <option key={value} value={value}>{permissionModeLabel(value)}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="about-voice-note">
        {t('permissionsDesc')}
      </div>
      {error && <div className="about-update-err">{error}</div>}
    </section>
  );
}

/**
 * One API-key row: label on its own line, then the input and its actions on a
 * shared line so both providers' controls align on the same grid.
 */
function VoiceKeyField({
  t,
  id,
  label,
  value,
  placeholder,
  disabled,
  onChange,
  onConnect,
  onRemove,
}: {
  t: any;
  id: string;
  label: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  onChange: (next: string) => void;
  onConnect: () => void;
  onRemove?: () => void;
}) {
  return (
    <div className="about-voice-field about-voice-field-key">
      <span className="about-voice-field-label" id={`${id}-label`}>{label}</span>
      <div className="about-voice-input-row">
        <input
          type="password"
          aria-labelledby={`${id}-label`}
          value={value}
          placeholder={placeholder}
          autoComplete="new-password"
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
        />
        <div className="about-voice-key-actions">
          <button type="button" className="about-voice-get-key" onClick={onConnect} disabled={disabled}>
            <Sparkles size={13} aria-hidden="true" />
            {t('connect')}
          </button>
          {onRemove && (
            <button
              type="button"
              className="about-voice-remove"
              onClick={onRemove}
              disabled={disabled}
              title={t('removeLabel', { label })}
              aria-label={t('removeLabel', { label })}
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function VoiceTtsConfigSection({
  t,
  voiceFilter,
  onStartAutoKeySetup,
}: {
  t: any;
  voiceFilter: VoiceFilterPreset;
  onStartAutoKeySetup: (provider: VoiceTtsKeyProvider) => Promise<void>;
}) {
  const [config, setConfig] = useState<VoiceTtsConfigData | null>(null);
  const [provider, setProvider] = useState<VoiceTtsProviderChoice>('auto');
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [elevenLabsApiKey, setElevenLabsApiKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const applyConfig = (data: VoiceTtsConfigData) => {
    setConfig(data);
    setProvider(data.provider);
    setOpenaiApiKey('');
    setElevenLabsApiKey('');
    setSaved(false);
  };

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch('/api/voice/tts-config')
      .then(async (res) => {
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not load voice keys');
        return res.json();
      })
      .then((data: VoiceTtsConfigData) => applyConfig(data))
      .catch((e) => setError(e instanceof Error ? e.message : t('errorLoadVoiceKeys')))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (clear?: 'openai' | 'elevenlabs') => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const body: Record<string, unknown> = { provider };
      const openai = openaiApiKey.trim();
      const elevenlabs = elevenLabsApiKey.trim();
      if (openai) body.openaiApiKey = openai;
      if (elevenlabs) body.elevenLabsApiKey = elevenlabs;
      if (clear === 'openai') body.clearOpenaiApiKey = true;
      if (clear === 'elevenlabs') body.clearElevenLabsApiKey = true;

      const res = await fetch('/api/voice/tts-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save voice keys');
      const data: VoiceTtsConfigData = await res.json();
      applyConfig(data);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errorSaveVoiceKeys'));
    } finally {
      setSaving(false);
    }
  };

  const beginKeySetup = async (keyProvider: VoiceTtsKeyProvider) => {
    setError(null);
    setSaved(false);
    try {
      await onStartAutoKeySetup(keyProvider);
    } catch (e) {
      const label = keyProvider === 'openai' ? 'OpenAI' : 'ElevenLabs';
      setError(e instanceof Error ? e.message : t('errorOpenKeyPage', { label }));
    }
  };

  const keyMeta = (status?: VoiceTtsSecretStatus) => {
    if (!status?.configured) return t('notConfigured');
    const suffix = status.suffix ? t('endsIn', { suffix: status.suffix }) : '';
    return status.source === 'managed' ? t('savedWithSuffix', { suffix }) : t('configuredOutside', { suffix });
  };
  const dirty = !!config && (
    provider !== config.provider
    || openaiApiKey.trim() !== ''
    || elevenLabsApiKey.trim() !== ''
  );

  return (
    <section className="about-voice-section" aria-label={t('voiceSettingsLabel')}>
      <div className="about-voice-head">
        <div>
          <div className="about-voice-title">{t('voiceProvidersTitle')}</div>
          <div className="about-voice-note">{t('voiceSettingsNote')}</div>
        </div>
        {loading && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
      </div>

      <div className="about-voice-field">
        <label>
          <span>{t('providerLabel')}</span>
          <select
            value={provider}
            onChange={(e) => {
              setProvider(e.target.value as VoiceTtsProviderChoice);
              setSaved(false);
            }}
            disabled={loading || saving}
          >
            <option value="auto">{t('providerAuto')}</option>
            <option value="local">{t('providerLocal')}</option>
            <option value="elevenlabs">{t('providerElevenLabs')}</option>
            <option value="openai">{t('providerOpenAI')}</option>
          </select>
        </label>
      </div>

      <div className="about-voice-field">
        <div>
          <span className="about-voice-field-label">{t('transcriptionLabel')}</span>
          <div className="about-voice-field-value">{t('transcriptionValue')}</div>
        </div>
        <span className="about-voice-note">{t('transcriptionNote')}</span>
      </div>

      <div className="about-voice-field about-voice-filter-row">
        <div>
          <span className="about-voice-field-label">{t('outputTreatmentLabel')}</span>
          <div className="about-voice-field-value">{voiceFilter === 'off' ? t('filterOff') : t('filterOn')}</div>
        </div>
        <span className="about-voice-note">{t('filterNote')}</span>
      </div>

      <VoiceKeyField t={t}
        id="voice-openai-key"
        label={t('openaiKey')}
        value={openaiApiKey}
        placeholder={keyMeta(config?.openai)}
        disabled={loading || saving}
        onChange={(next) => {
          setOpenaiApiKey(next);
          setSaved(false);
        }}
        onConnect={() => void beginKeySetup('openai')}
        onRemove={config?.openai.source === 'managed' ? () => void save('openai') : undefined}
      />

      <VoiceKeyField t={t}
        id="voice-elevenlabs-key"
        label={t('elevenlabsKey')}
        value={elevenLabsApiKey}
        placeholder={keyMeta(config?.elevenlabs)}
        disabled={loading || saving}
        onChange={(next) => {
          setElevenLabsApiKey(next);
          setSaved(false);
        }}
        onConnect={() => void beginKeySetup('elevenlabs')}
        onRemove={config?.elevenlabs.source === 'managed' ? () => void save('elevenlabs') : undefined}
      />

      {error && <div className="about-update-err">{error}</div>}
      <div className="about-voice-actions">
        {saved && <span className="about-voice-saved">{t('saved')}</span>}
        <button
          type="button"
          className="about-update-btn primary"
          onClick={() => save()}
          disabled={loading || saving || !dirty}
        >
          {saving ? <LoaderCircle className="spin" size={13} aria-hidden="true" /> : <Check size={13} aria-hidden="true" />}
          {t('save')}
        </button>
      </div>
    </section>
  );
}

type ConversationGraphExtractor = 'local' | 'llm';

/**
 * Which extractor builds a conversation's knowledge graph — both for the
 * "Build graph" button and for the background sync that keeps an already-built
 * graph current after each new message. Saves immediately (no Save button):
 * it's a single enum, and the next build picks up whatever is stored.
 */
function ConversationGraphSection({ t }: { t: any }) {
  const [extractor, setExtractor] = useState<ConversationGraphExtractor | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/settings')
      .then((res) => res.json())
      .then((data) => {
        if (active) setExtractor(data?.conversationGraphExtractor === 'local' ? 'local' : 'llm');
      })
      .catch(() => {
        if (active) setError(t('errorLoadGraphSettings'));
      });
    return () => { active = false; };
  }, []);

  const choose = async (next: ConversationGraphExtractor) => {
    if (next === extractor || saving) return;
    const previous = extractor;
    setExtractor(next); // optimistic — reverted below if the write fails
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationGraphExtractor: next }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save');
    } catch (e) {
      setExtractor(previous);
      setError(e instanceof Error ? e.message : t('errorSaveGraphSettings'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="about-voice-section" aria-label={t('graphSectionLabel')}>
      <div className="about-voice-head">
        <div>
          <div className="about-voice-title">{t('graphTitle')}</div>
          <div className="about-voice-note">
            {t('graphNote')}
          </div>
        </div>
        {saving && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
      </div>

      <div className="about-voice-field">
        <label>
          <span>{t('extractorLabel')}</span>
          <select
            value={extractor ?? 'llm'}
            onChange={(e) => choose(e.target.value as ConversationGraphExtractor)}
            disabled={extractor === null || saving}
          >
            <option value="local">{t('extractorLocal')}</option>
            <option value="llm">{t('extractorLLM')}</option>
          </select>
        </label>
      </div>
      {error && <div className="about-update-err">{error}</div>}
    </section>
  );
}

interface MemoryPrefs {
  enabled: boolean;
  autoExtract: boolean;
  maxInjected: number;
}

/**
 * Long-term memory controls. Two switches, because they fail in different
 * directions: turning recall off stops beliefs reaching the model at all, while
 * turning only extraction off keeps everything already learned working with
 * zero further background CLI cost.
 */
function LongTermMemorySection({ t, onOpenMemory }: { t: any; onOpenMemory: () => void }) {
  const [prefs, setPrefs] = useState<MemoryPrefs | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/settings')
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        const memory = data?.memory;
        setPrefs({
          enabled: memory?.enabled !== false,
          autoExtract: memory?.autoExtract !== false,
          maxInjected: typeof memory?.maxInjected === 'number' ? memory.maxInjected : 10,
        });
      })
      .catch(() => {
        if (active) setError(t('errorLoadMemory'));
      });
    return () => { active = false; };
  }, []);

  const patch = async (changes: Partial<MemoryPrefs>) => {
    if (!prefs || saving) return;
    const previous = prefs;
    setPrefs({ ...prefs, ...changes }); // optimistic — reverted below if the write fails
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memory: changes }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Could not save');
    } catch (e) {
      setPrefs(previous);
      setError(e instanceof Error ? e.message : t('errorSaveMemory'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="about-voice-section" aria-label={t('memorySectionLabel')}>
      <div className="about-voice-head">
        <div>
          <div className="about-voice-title">{t('memoryTitle')}</div>
          <div className="about-voice-note">
            {t.rich('memoryNote', {
              link: (chunks: ReactNode) => (
                <Link className="about-update-link" href="/memory" onClick={onOpenMemory}>{chunks}</Link>
              ),
            })}
          </div>
        </div>
        {saving && <LoaderCircle className="spin" size={14} aria-hidden="true" />}
      </div>

      <div className="about-voice-field">
        <label>
          <span>{t('recallLabel')}</span>
          <input
            type="checkbox"
            checked={prefs?.enabled ?? true}
            disabled={!prefs || saving}
            onChange={(e) => patch({ enabled: e.target.checked })}
          />
        </label>
      </div>

      <div className="about-voice-field">
        <label>
          <span>{t('autoExtractLabel')}</span>
          <input
            type="checkbox"
            checked={prefs?.autoExtract ?? true}
            disabled={!prefs || !prefs.enabled || saving}
            onChange={(e) => patch({ autoExtract: e.target.checked })}
          />
        </label>
      </div>

      <div className="about-voice-field">
        <label>
          <span>{t('maxBeliefsLabel')}</span>
          <select
            value={String(prefs?.maxInjected ?? 10)}
            disabled={!prefs || !prefs.enabled || saving}
            onChange={(e) => patch({ maxInjected: Number(e.target.value) })}
          >
            {[5, 10, 15, 25].map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>
      </div>
      {error && <div className="about-update-err">{error}</div>}
    </section>
  );
}

const PET_SIZE_LABELS: Record<PetSize, string> = {
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
};

function DesktopPetSection({ t }: { t: any }) {
  const [status, setStatus] = useState<DesktopPetStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const bridge = getDesktopPetMainBridge();
    if (!bridge) return;
    let mounted = true;
    void bridge.status().then((next) => {
      if (mounted) setStatus(next);
    }).catch((reason) => {
      if (mounted) setError(reason instanceof Error ? reason.message : t('errorLoadPetSettings'));
    });
    const unsubscribe = bridge.onChanged((next) => {
      if (mounted) setStatus(next);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const patch = useCallback(async (next: Partial<DesktopPetSettings>) => {
    const bridge = getDesktopPetMainBridge();
    if (!bridge) return;
    setSaving(true);
    setError(null);
    try {
      setStatus(await bridge.updateSettings(next));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('errorUpdatePet'));
    } finally {
      setSaving(false);
    }
  }, []);

  const resetPosition = useCallback(async () => {
    const bridge = getDesktopPetMainBridge();
    if (!bridge) return;
    setSaving(true);
    setError(null);
    try {
      setStatus(await bridge.resetPosition());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('errorResetPet'));
    } finally {
      setSaving(false);
    }
  }, []);

  const bridge = getDesktopPetMainBridge();
  const settings = status?.settings;
  return (
    <section className="about-voice-section" aria-label={t('petSectionLabel')}>
      <div className="about-voice-head">
        <div>
          <div className="about-voice-title">{t('petTitle')}</div>
          <div className="about-voice-note">{t('petNoteFloat')}</div>
        </div>
      </div>

      <DotsSettingsSection />

      {!bridge ? <div className="about-voice-note">{t('petNoteApp')}</div> : <>
        <div className="about-fontscale" role="group" aria-label={t('petVisibilityLabel')}>
          <span className="about-fontscale-label">{t('visibilityLabel')}</span>
          <div className="about-fontscale-options">
            <button
              type="button"
              className={`about-fontscale-btn${settings?.enabled ? ' active' : ''}`}
              aria-pressed={settings?.enabled === true}
              disabled={!settings || saving}
              onClick={() => patch({ enabled: !settings?.enabled })}
            >
              {settings?.enabled ? t('on') : t('off')}
            </button>
          </div>
        </div>

        <div className="about-fontscale" role="group" aria-label={t('petSizeLabel')}>
          <span className="about-fontscale-label">{t('sizeLabel')}</span>
          <div className="about-fontscale-options">
            {PET_SIZES.map((size) => (
              <button
                key={size}
                type="button"
                className={`about-fontscale-btn${settings?.size === size ? ' active' : ''}`}
                aria-pressed={settings?.size === size}
                disabled={!settings || !settings.enabled || saving}
                onClick={() => patch({ size })}
              >
                {t(`petSize_${size}`)}
              </button>
            ))}
          </div>
        </div>

        <div className="about-fontscale" role="group" aria-label={t('petPointerLabel')}>
          <span className="about-fontscale-label">{t('followPointerLabel')}</span>
          <div className="about-fontscale-options">
            <button
              type="button"
              className={`about-fontscale-btn${settings?.followPointer ? ' active' : ''}`}
              aria-pressed={settings?.followPointer === true}
              disabled={!settings || !settings.enabled || saving}
              onClick={() => patch({ followPointer: !settings?.followPointer })}
            >
              {settings?.followPointer ? t('on') : t('off')}
            </button>
            <button
              type="button"
              className="about-fontscale-btn"
              disabled={!settings || !settings.enabled || saving}
              onClick={resetPosition}
            >
              {t('resetPosition')}
            </button>
          </div>
        </div>
      </>}

      {error && <div className="about-update-err">{error}</div>}
    </section>
  );
}

/**
 * App preferences (voice keys, appearance). Kept separate from the About modal
 * so About stays a read-only build-info panel. This component only declares
 * which sections belong to which category; SettingsShell owns the dialog.
 */
export default function SettingsModal({
  initialCategoryId,
  onClose,
  fontScale,
  onChangeFontScale,
  onStartAutoKeySetup,
  voiceFilter,
  realtimeVoiceSettings,
  permissionMode,
  onChangePermissionMode,
  onOpenGoogleConsent,
}: {
  /** Category to open on; the first category when omitted. */
  initialCategoryId?: string;
  onClose: () => void;
  fontScale: number;
  onChangeFontScale: (next: number) => void;
  onStartAutoKeySetup: (provider: VoiceTtsKeyProvider) => Promise<void>;
  voiceFilter: VoiceFilterPreset;
  realtimeVoiceSettings: RealtimeVoiceSettings;
  permissionMode: PermissionMode;
  onChangePermissionMode: (mode: PermissionMode) => Promise<void>;
  onOpenGoogleConsent: (url: string) => Promise<void>;
}) {
  const ui = useTranslations('interfaceLabels');
  const t = useTranslations('settings');
  const google = useTranslations('googleAccount');

  const groups: SettingsCategoryGroup[] = [
    {
      id: 'app',
      categories: [
        {
          id: 'appearance',
          label: t('appearanceTitle'),
          icon: Palette,
          content: <AppearanceSection fontScale={fontScale} onChangeFontScale={onChangeFontScale} />,
        },
        {
          id: 'notifications',
          label: t('navNotifications'),
          icon: Bell,
          content: <NotificationSettingsSection />,
        },
        {
          id: 'storage',
          label: t('navStorage'),
          icon: HardDrive,
          content: <StorageSection />,
        },
        {
          id: 'license',
          label: t('navLicense'),
          icon: KeyRound,
          content: <LicenseSection />,
        },
        {
          id: 'installed-apps',
          label: ui('installedApps'),
          icon: AppWindow,
          content: <InstalledAppsSection onConversationOpened={onClose} />,
        },
        {
          id: 'desktop',
          label: t('groupDesktop'),
          icon: Monitor,
          content: (
            <>
              <WindowsInboundCallAssistantSettings />
              <DesktopPetSection t={t} />
              <KeepAwakeSettingsSection />
              <SweetWalletSettingsSection />
            </>
          ),
        },
      ],
    },
    {
      id: 'agent',
      categories: [
        { id: 'google-account', label: google('title'), icon: UserRound, content: <GoogleAccountSection onOpenInternalBrowser={onOpenGoogleConsent} /> },
        {
          id: 'permissions',
          label: t('navPermissions'),
          icon: ShieldCheck,
          content: (
            <>
              <GlobalPermissionSection t={t} mode={permissionMode} onChange={onChangePermissionMode} />
              <PromptSuggestionsSettingsSection />
            </>
          ),
        },
        {
          id: 'accounts',
          label: t('navAccounts'),
          icon: UserRound,
          content: (
            <>
              <ProviderCredentialsSection />
              <ProviderSignOutSection />
            </>
          ),
        },
        {
          id: 'remote-control',
          label: t('navRemoteControl'),
          icon: Smartphone,
          content: (
            <>
              <RemoteControlSettingsSection />
              <CodexRemoteControlSettingsSection />
            </>
          ),
        },
      ],
    },
    {
      id: 'capabilities',
      categories: [
        {
          id: 'voice',
          label: t('groupVoice'),
          icon: Mic,
          content: (
            <>
              <VoiceTtsConfigSection t={t}
                voiceFilter={voiceFilter}
                onStartAutoKeySetup={async (provider) => {
                  await onStartAutoKeySetup(provider);
                  // The native browser must not remain behind this modal during login.
                  onClose();
                }}
              />
              <RealtimeVoiceSection settings={realtimeVoiceSettings} />
            </>
          ),
        },
        {
          id: 'knowledge',
          label: t('groupKnowledge'),
          icon: Brain,
          content: (
            <>
              <ConversationGraphSection t={t} />
              <LongTermMemorySection t={t} onOpenMemory={onClose} />
            </>
          ),
        },
      ],
    },
    {
      id: 'system',
      categories: [
        {
          id: 'privacy',
          label: t('navPrivacy'),
          icon: Lock,
          content: <ErrorReportingSettings />,
        },
        {
          id: 'uninstall',
          label: t('groupUninstall'),
          icon: Trash2,
          content: <AppUninstallSection />,
        },
      ],
    },
  ];

  return <SettingsShell groups={groups} initialCategoryId={initialCategoryId} onClose={onClose} />;
}
