import fs from 'fs';
import os from 'os';
import path from 'path';
import { CORTEX_CONFIG_FILE } from '@/lib/paths';

export const VOICE_TTS_CONFIG_FILE = CORTEX_CONFIG_FILE;

export type VoiceTtsProviderChoice = 'auto' | 'local' | 'elevenlabs' | 'openai';
export type VoiceTtsConfigSource = 'managed' | 'external-env' | null;

export interface VoiceTtsSecretStatus {
  configured: boolean;
  suffix: string;
  source: VoiceTtsConfigSource;
}

export interface VoiceTtsConfigView {
  configPath: string;
  provider: VoiceTtsProviderChoice;
  providerSource: VoiceTtsConfigSource;
  openai: VoiceTtsSecretStatus;
  elevenlabs: VoiceTtsSecretStatus;
}

export class VoiceTtsConfigValidationError extends Error {}

type ManagedEnvKey =
  | 'CORTEX_OPENAI_API_KEY'
  | 'CORTEX_ELEVENLABS_API_KEY'
  | 'CORTEX_VOICE_TTS_PROVIDER'
  | 'CORTEX_STT_PROFILE';

const ENV_LINE_RE = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/;
const MANAGED_ENV_KEYS = new Set<ManagedEnvKey>([
  'CORTEX_OPENAI_API_KEY',
  'CORTEX_ELEVENLABS_API_KEY',
  'CORTEX_VOICE_TTS_PROVIDER',
  'CORTEX_STT_PROFILE',
]);
const READ_ENV_KEYS = [
  'CORTEX_OPENAI_API_KEY',
  'OPENAI_API_KEY',
  'CORTEX_ELEVENLABS_API_KEY',
  'ELEVENLABS_API_KEY',
  'CORTEX_VOICE_TTS_PROVIDER',
] as const;
const PROVIDERS: VoiceTtsProviderChoice[] = ['auto', 'local', 'elevenlabs', 'openai'];
const EXPLICIT_PROVIDERS: Array<Exclude<VoiceTtsProviderChoice, 'auto'>> = ['local', 'elevenlabs', 'openai'];
const MAX_SECRET_LENGTH = 4096;

interface EnvReadResult {
  raw: string;
  values: Record<string, string>;
}

function readEnvFile(file = VOICE_TTS_CONFIG_FILE): EnvReadResult {
  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return { raw: '', values: {} };
  }

  const values: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const match = line.match(ENV_LINE_RE);
    if (!match) continue;
    values[match[1]] = stripMatchingQuotes(match[2].trim());
  }
  return { raw, values };
}

function stripMatchingQuotes(value: string): string {
  if (value.length < 2) return value;
  const first = value[0];
  return (first === '"' || first === "'") && value[value.length - 1] === first
    ? value.slice(1, -1)
    : value;
}

function syncReadableEnv(values: Record<string, string>): void {
  for (const key of READ_ENV_KEYS) {
    if (process.env[key] === undefined && values[key]) process.env[key] = values[key];
  }
}

function normalizeProvider(value: unknown): VoiceTtsProviderChoice {
  if (typeof value !== 'string') return 'auto';
  const normalized = value.trim().toLowerCase();
  return PROVIDERS.includes(normalized as VoiceTtsProviderChoice)
    ? normalized as VoiceTtsProviderChoice
    : 'auto';
}

function effectiveProvider(values: Record<string, string>): {
  provider: VoiceTtsProviderChoice;
  source: VoiceTtsConfigSource;
} {
  const raw = process.env.CORTEX_VOICE_TTS_PROVIDER || values.CORTEX_VOICE_TTS_PROVIDER || '';
  const provider = normalizeProvider(raw);
  if (provider === 'auto') return { provider, source: null };
  const managed = values.CORTEX_VOICE_TTS_PROVIDER === provider
    && process.env.CORTEX_VOICE_TTS_PROVIDER === provider;
  return { provider, source: managed ? 'managed' : 'external-env' };
}

function secretStatus(
  values: Record<string, string>,
  managedKey: 'CORTEX_OPENAI_API_KEY' | 'CORTEX_ELEVENLABS_API_KEY',
  aliasKey: 'OPENAI_API_KEY' | 'ELEVENLABS_API_KEY',
): VoiceTtsSecretStatus {
  const managedFileValue = values[managedKey] || '';
  const managedProcessValue = process.env[managedKey] || '';
  const aliasValue = process.env[aliasKey] || values[aliasKey] || '';
  const effective = managedProcessValue || aliasValue || managedFileValue;
  if (!effective) return { configured: false, suffix: '', source: null };
  const source = managedFileValue && managedProcessValue === managedFileValue ? 'managed' : 'external-env';
  return { configured: true, suffix: effective.slice(-4), source };
}

export function readVoiceTtsConfig(file = VOICE_TTS_CONFIG_FILE): VoiceTtsConfigView {
  const { values } = readEnvFile(file);
  syncReadableEnv(values);
  const provider = effectiveProvider(values);
  return {
    configPath: file,
    provider: provider.provider,
    providerSource: provider.source,
    openai: secretStatus(values, 'CORTEX_OPENAI_API_KEY', 'OPENAI_API_KEY'),
    elevenlabs: secretStatus(values, 'CORTEX_ELEVENLABS_API_KEY', 'ELEVENLABS_API_KEY'),
  };
}

function submittedSecret(record: Record<string, unknown>, key: string): string | null {
  if (!(key in record)) return null;
  const value = record[key];
  if (typeof value !== 'string') {
    throw new VoiceTtsConfigValidationError(`${key} must be a string`);
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_SECRET_LENGTH) {
    throw new VoiceTtsConfigValidationError(`${key} is too long`);
  }
  if (/[\r\n]/.test(trimmed)) {
    throw new VoiceTtsConfigValidationError(`${key} must be a single line`);
  }
  return trimmed;
}

function writeEnvFile(updates: Map<ManagedEnvKey, string | null>, file = VOICE_TTS_CONFIG_FILE): void {
  const { raw } = readEnvFile(file);
  const lines = raw ? raw.split(/\r?\n/) : [];
  const remaining = new Map(updates);
  const out: string[] = [];
  const written = new Set<string>();

  for (const line of lines) {
    const match = line.match(ENV_LINE_RE);
    if (!match || !MANAGED_ENV_KEYS.has(match[1] as ManagedEnvKey) || !updates.has(match[1] as ManagedEnvKey)) {
      out.push(line);
      continue;
    }

    const key = match[1] as ManagedEnvKey;
    const nextValue = updates.get(key) ?? null;
    remaining.delete(key);
    if (nextValue === null) continue;
    if (written.has(key)) continue;
    out.push(`${key}=${nextValue}`);
    written.add(key);
  }

  while (out.length && out[out.length - 1] === '') out.pop();

  const toAppend = [...remaining.entries()].filter(([, value]) => value !== null) as Array<[ManagedEnvKey, string]>;
  if (toAppend.length) {
    if (out.length) out.push('');
    out.push('# Managed by Cortex');
    for (const [key, value] of toAppend) out.push(`${key}=${value}`);
  }

  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, out.join('\n') + '\n', { mode: 0o600 });
  fs.renameSync(tmp, file);
  try { fs.chmodSync(file, 0o600); } catch { /* best effort on filesystems without chmod */ }
}

function applyProcessUpdates(updates: Map<ManagedEnvKey, string | null>, before: Record<string, string>): void {
  for (const [key, value] of updates) {
    if (value === null) {
      const previous = before[key] || '';
      if (!previous || process.env[key] === previous) delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

export function saveVoiceTtsConfig(input: unknown, file = VOICE_TTS_CONFIG_FILE): VoiceTtsConfigView {
  if (!input || typeof input !== 'object') {
    throw new VoiceTtsConfigValidationError('Provide a JSON object');
  }
  const record = input as Record<string, unknown>;
  const { values: before } = readEnvFile(file);
  const updates = new Map<ManagedEnvKey, string | null>();
  // Remove the retired profile setting whenever this managed file is next
  // saved. Realtime STT is fixed to MLX Whisper Small and ignores the variable.
  updates.set('CORTEX_STT_PROFILE', null);

  if ('provider' in record) {
    const provider = normalizeProvider(record.provider);
    if (typeof record.provider !== 'string' || !PROVIDERS.includes(record.provider.trim().toLowerCase() as VoiceTtsProviderChoice)) {
      throw new VoiceTtsConfigValidationError('provider must be auto, local, elevenlabs, or openai');
    }
    updates.set('CORTEX_VOICE_TTS_PROVIDER', provider === 'auto' ? null : provider);
  }

  if ('sttProfile' in record) {
    throw new VoiceTtsConfigValidationError('sttProfile is no longer configurable; Live transcription always uses MLX Whisper Small');
  }

  const openaiKey = submittedSecret(record, 'openaiApiKey');
  const elevenLabsKey = submittedSecret(record, 'elevenLabsApiKey');
  const clearOpenai = record.clearOpenaiApiKey === true;
  const clearElevenLabs = record.clearElevenLabsApiKey === true;

  if (openaiKey && clearOpenai) {
    throw new VoiceTtsConfigValidationError('Replace or remove the OpenAI key in one action, not both');
  }
  if (elevenLabsKey && clearElevenLabs) {
    throw new VoiceTtsConfigValidationError('Replace or remove the ElevenLabs key in one action, not both');
  }

  if (openaiKey) updates.set('CORTEX_OPENAI_API_KEY', openaiKey);
  if (elevenLabsKey) updates.set('CORTEX_ELEVENLABS_API_KEY', elevenLabsKey);
  if (clearOpenai) updates.set('CORTEX_OPENAI_API_KEY', null);
  if (clearElevenLabs) updates.set('CORTEX_ELEVENLABS_API_KEY', null);

  for (const [key, value] of updates) {
    if (key === 'CORTEX_VOICE_TTS_PROVIDER' && value !== null && !EXPLICIT_PROVIDERS.includes(value as Exclude<VoiceTtsProviderChoice, 'auto'>)) {
      throw new VoiceTtsConfigValidationError('provider must be auto, local, elevenlabs, or openai');
    }
  }

  if (updates.size) {
    writeEnvFile(updates, file);
    applyProcessUpdates(updates, before);
  }

  return readVoiceTtsConfig(file);
}
