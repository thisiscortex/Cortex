import {
  CRUCIX_MANAGED_KEYS,
  CRUCIX_SECRET_KEYS,
  findCrucixField,
} from './crucix-config-fields';
import {
  DEFAULT_CRUCIX_PORT,
  DEFAULT_CRUCIX_REFRESH_MINUTES,
  crucixBaseUrl,
  readCrucixEnv,
  writeCrucixEnv,
} from './crucix-env';

// Read/write the Crucix configuration the user edits in the App Store card.
//
// The view returned to the client reports `configured: boolean` for secrets and
// never their value — the same contract lib/dopamine-config.ts uses for the
// Hyperliquid signing key. Non-secret values (port, provider name, ACLED email)
// round-trip in the clear so the form can show what is actually set.

export interface CrucixFieldState {
  key: string;
  /** True when a non-empty value is saved. */
  configured: boolean;
  /** Present only for non-secret fields. */
  value?: string;
}

export interface CrucixConfigView {
  fields: CrucixFieldState[];
  /** Resolved runtime values, for display and for building URLs. */
  port: number;
  refreshIntervalMinutes: number;
  baseUrl: string;
  /** Where secrets live, so the UI can tell the user what it is protecting. */
  storage: 'owner-only-local-file';
}

function coerceInt(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

export function getCrucixConfigView(): CrucixConfigView {
  const env = readCrucixEnv();
  const fields: CrucixFieldState[] = CRUCIX_MANAGED_KEYS.map((key) => {
    const raw = env[key];
    const configured = typeof raw === 'string' && raw.trim() !== '';
    const state: CrucixFieldState = { key, configured };
    if (!CRUCIX_SECRET_KEYS.has(key)) state.value = configured ? raw : '';
    return state;
  });

  const port = coerceInt(env.PORT, DEFAULT_CRUCIX_PORT);
  return {
    fields,
    port: port < 65536 ? port : DEFAULT_CRUCIX_PORT,
    refreshIntervalMinutes: coerceInt(env.REFRESH_INTERVAL_MINUTES, DEFAULT_CRUCIX_REFRESH_MINUTES),
    baseUrl: crucixBaseUrl(),
    storage: 'owner-only-local-file',
  };
}

export interface CrucixConfigInput {
  /** Partial patch: only the keys present are touched. */
  values?: Record<string, unknown>;
  /** Keys to erase from the saved `.env`. */
  clear?: string[];
}

function validate(key: string, raw: string): string {
  const field = findCrucixField(key);
  if (!field) throw new Error(`Unknown Crucix setting: ${key}`);
  const value = raw.trim();

  if (field.type === 'number') {
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0) throw new Error(`${field.label} must be a positive whole number.`);
    if (key === 'PORT' && n >= 65536) throw new Error('Port must be below 65536.');
    // A one-minute sweep would hammer 27 upstream APIs and get the user's keys
    // rate-limited; upstream's own default is 15.
    if (key === 'REFRESH_INTERVAL_MINUTES' && n < 5) {
      throw new Error('Sweep interval must be at least 5 minutes — shorter intervals will get your source API keys rate-limited.');
    }
    return String(n);
  }

  // Upstream parses `KEY=value` line by line, so a newline in a value would
  // corrupt every key after it. Refuse rather than silently mangling.
  if (/[\r\n]/.test(value)) throw new Error(`${field.label} cannot contain line breaks.`);

  if (key === 'LLM_PROVIDER' && value) {
    const providers = ['anthropic', 'openai', 'gemini', 'codex', 'openrouter', 'minimax', 'mistral', 'ollama', 'grok'];
    if (!providers.includes(value)) {
      throw new Error(`LLM provider must be one of: ${providers.join(', ')}.`);
    }
  }
  if (key === 'ACLED_EMAIL' && value && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) {
    throw new Error('ACLED account email must be a valid email address.');
  }
  if (key === 'OLLAMA_BASE_URL' && value && !/^https?:\/\//.test(value)) {
    throw new Error('Ollama base URL must start with http:// or https://.');
  }
  return value;
}

/**
 * Merge a patch into the saved `.env`. Omitted keys retain their existing value
 * (so the form can post only what changed and a blank secret input never wipes a
 * saved key), and `clear` is the explicit way to erase one.
 */
export function saveCrucixConfig(input: CrucixConfigInput): CrucixConfigView {
  const existing = readCrucixEnv();
  const next: Record<string, string> = {};
  // Preserve only keys we manage — anything else in the file was not put there
  // by Cortex and has no business surviving a save.
  for (const key of CRUCIX_MANAGED_KEYS) {
    if (typeof existing[key] === 'string') next[key] = existing[key];
  }

  for (const [key, raw] of Object.entries(input.values || {})) {
    if (!CRUCIX_MANAGED_KEYS.includes(key)) throw new Error(`Unknown Crucix setting: ${key}`);
    if (raw === undefined || raw === null) continue;
    const value = validate(key, String(raw));
    if (value === '') delete next[key];
    else next[key] = value;
  }

  for (const key of input.clear || []) {
    if (!CRUCIX_MANAGED_KEYS.includes(key)) throw new Error(`Unknown Crucix setting: ${key}`);
    delete next[key];
  }

  writeCrucixEnv(next);
  return getCrucixConfigView();
}

/** True when at least one keyed source is configured — used for onboarding hints. */
export function crucixHasAnySourceKey(): boolean {
  const env = readCrucixEnv();
  return ['FRED_API_KEY', 'FIRMS_MAP_KEY', 'EIA_API_KEY', 'AISSTREAM_API_KEY', 'ACLED_EMAIL', 'CLOUDFLARE_API_TOKEN']
    .some((key) => typeof env[key] === 'string' && env[key].trim() !== '');
}
