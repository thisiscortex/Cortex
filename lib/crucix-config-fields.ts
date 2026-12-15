// The configuration surface Crucix reads from its `.env`. Mirrors upstream's
// .env.example exactly — every key here is one upstream actually reads, and no
// key upstream reads is omitted. That completeness matters twice over:
//
//  1. It is the allowlist for what Cortex will write into the checkout.
//  2. It is the strip-list the supervisor applies to the inherited environment.
//     Upstream's loader (apis/utils/env.mjs) only fills keys that are UNSET
//     (`if (!process.env[key])`), so an inherited variable silently outranks the
//     saved `.env`. Stripping every managed key is what makes the value a user
//     saves in Cortex the value Crucix actually uses.
//
// No node imports — safe to import from client components as well as server code.

export type CrucixFieldType = 'text' | 'secret' | 'number';

export interface CrucixField {
  key: string;
  label: string;
  type: CrucixFieldType;
  help?: string;
  placeholder?: string;
  /** i18n keys in the `appstore` namespace; English literals above are the fallback. */
  labelKey?: string;
  helpKey?: string;
}

export interface CrucixFieldGroup {
  id: string;
  title: string;
  /** One-line description of what the group unlocks. */
  blurb?: string;
  /** i18n keys in the `appstore` namespace; English literals above are the fallback. */
  titleKey?: string;
  blurbKey?: string;
  fields: CrucixField[];
}

export const CRUCIX_FIELD_GROUPS: CrucixFieldGroup[] = [
  {
    id: 'server',
    title: 'Server',
    titleKey: 'cruGServer',
    blurb: 'Where Crucix listens and how often it sweeps its sources.',
    blurbKey: 'cruGServerBlurb',
    fields: [
      {
        key: 'PORT',
        label: 'Port',
        labelKey: 'cruFPort',
        type: 'number',
        placeholder: '3117',
        help: 'Loopback only — Cortex never exposes Crucix beyond 127.0.0.1.',
        helpKey: 'cruFPortHelp',
      },
      {
        key: 'REFRESH_INTERVAL_MINUTES',
        label: 'Sweep interval (minutes)',
        labelKey: 'cruFInterval',
        type: 'number',
        placeholder: '15',
        help: 'Each sweep queries all 27 sources. Shorter intervals risk rate limits on the keyed sources.',
        helpKey: 'cruFIntervalHelp',
      },
    ],
  },
  {
    id: 'sources',
    title: 'Source API keys',
    titleKey: 'cruGSourceKeys',
    blurb: 'All optional — a source without its key degrades gracefully and is simply skipped.',
    blurbKey: 'cruGSourceKeysBlurb',
    fields: [
      { key: 'FRED_API_KEY', label: 'FRED API key', labelKey: 'cruFFred', type: 'secret', help: 'Federal Reserve economic data — free at fred.stlouisfed.org/docs/api.', helpKey: 'cruFFredHelp' },
      { key: 'FIRMS_MAP_KEY', label: 'NASA FIRMS map key', labelKey: 'cruFFirms', type: 'secret', help: 'Fire and thermal-anomaly detections — free at firms.modaps.eosdis.nasa.gov/api.', helpKey: 'cruFFirmsHelp' },
      { key: 'EIA_API_KEY', label: 'EIA API key', labelKey: 'cruFEia', type: 'secret', help: 'US energy statistics — free at api.eia.gov/register.', helpKey: 'cruFEiaHelp' },
      { key: 'AISSTREAM_API_KEY', label: 'AISStream API key', labelKey: 'cruFAis', type: 'secret', help: 'Maritime AIS vessel traffic — aisstream.io.', helpKey: 'cruFAisHelp' },
      { key: 'ACLED_EMAIL', label: 'ACLED account email', labelKey: 'cruFAcledEmail', type: 'text', help: 'Armed Conflict Location & Event Data — register at acleddata.com.', helpKey: 'cruFAcledEmailHelp' },
      { key: 'ACLED_PASSWORD', label: 'ACLED password', labelKey: 'cruFAcledPw', type: 'secret', help: 'ACLED moved to an OAuth2 password grant; API keys were deprecated in Sept 2025.', helpKey: 'cruFAcledPwHelp' },
      { key: 'CLOUDFLARE_API_TOKEN', label: 'Cloudflare API token', labelKey: 'cruFCf', type: 'secret', help: 'Internet outage and traffic anomalies. Needs only the Account Analytics Read permission.', helpKey: 'cruFCfHelp' },
    ],
  },
  {
    id: 'llm',
    title: 'LLM layer',
    titleKey: 'cruGLlm',
    blurb: 'Optional. Lets Crucix enrich its own signals before Cortex ever sees them — independent of the model your conversation runs on.',
    blurbKey: 'cruGLlmBlurb',
    fields: [
      {
        key: 'LLM_PROVIDER',
        label: 'Provider',
        labelKey: 'crmProvider',
        type: 'text',
        placeholder: 'anthropic',
        help: 'One of: anthropic, openai, gemini, codex, openrouter, minimax, mistral, ollama, grok. Leave blank to disable.',
        helpKey: 'cruFLlmProviderHelp',
      },
      { key: 'LLM_API_KEY', label: 'API key', labelKey: 'cruFLlmKey', type: 'secret', help: 'Not needed for codex (reads ~/.codex/auth.json) or ollama (local).', helpKey: 'cruFLlmKeyHelp' },
      { key: 'LLM_MODEL', label: 'Model override', labelKey: 'cruFLlmModel', type: 'text', help: 'Optional — each provider has a sensible default.', helpKey: 'cruFLlmModelHelp' },
      { key: 'OLLAMA_BASE_URL', label: 'Ollama base URL', type: 'text', placeholder: 'http://localhost:11434', help: 'Only when running Ollama somewhere other than the default.', helpKey: 'cruFOllamaHelp' },
    ],
  },
  {
    id: 'telegram',
    title: 'Telegram alerts',
    titleKey: 'cruGTelegram',
    blurb: 'Optional and independent of Cortex. Crucix can also push its own alerts to a Telegram chat.',
    blurbKey: 'cruGTelegramBlurb',
    fields: [
      { key: 'TELEGRAM_BOT_TOKEN', label: 'Bot token', labelKey: 'cruFTgToken', type: 'secret', help: 'Create a bot with @BotFather.', helpKey: 'cruFTgTokenHelp' },
      { key: 'TELEGRAM_CHAT_ID', label: 'Chat ID', type: 'text', help: 'Get yours from @userinfobot.', helpKey: 'cruFTgChatHelp' },
    ],
  },
];

/** Every key Cortex manages inside the Crucix `.env`. */
export const CRUCIX_MANAGED_KEYS: string[] = CRUCIX_FIELD_GROUPS.flatMap((group) =>
  group.fields.map((field) => field.key),
);

/** Keys whose value must never leave the server. */
export const CRUCIX_SECRET_KEYS = new Set(
  CRUCIX_FIELD_GROUPS.flatMap((group) =>
    group.fields.filter((field) => field.type === 'secret').map((field) => field.key),
  ),
);

export function findCrucixField(key: string): CrucixField | undefined {
  for (const group of CRUCIX_FIELD_GROUPS) {
    const field = group.fields.find((f) => f.key === key);
    if (field) return field;
  }
  return undefined;
}
