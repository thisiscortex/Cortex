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
}

export interface CrucixFieldGroup {
  id: string;
  title: string;
  /** One-line description of what the group unlocks. */
  blurb?: string;
  fields: CrucixField[];
}

export const CRUCIX_FIELD_GROUPS: CrucixFieldGroup[] = [
  {
    id: 'server',
    title: 'Server',
    blurb: 'Where Crucix listens and how often it sweeps its sources.',
    fields: [
      {
        key: 'PORT',
        label: 'Port',
        type: 'number',
        placeholder: '3117',
        help: 'Loopback only — Cortex never exposes Crucix beyond 127.0.0.1.',
      },
      {
        key: 'REFRESH_INTERVAL_MINUTES',
        label: 'Sweep interval (minutes)',
        type: 'number',
        placeholder: '15',
        help: 'Each sweep queries all 27 sources. Shorter intervals risk rate limits on the keyed sources.',
      },
    ],
  },
  {
    id: 'sources',
    title: 'Source API keys',
    blurb: 'All optional — a source without its key degrades gracefully and is simply skipped.',
    fields: [
      { key: 'FRED_API_KEY', label: 'FRED API key', type: 'secret', help: 'Federal Reserve economic data — free at fred.stlouisfed.org/docs/api.' },
      { key: 'FIRMS_MAP_KEY', label: 'NASA FIRMS map key', type: 'secret', help: 'Fire and thermal-anomaly detections — free at firms.modaps.eosdis.nasa.gov/api.' },
      { key: 'EIA_API_KEY', label: 'EIA API key', type: 'secret', help: 'US energy statistics — free at api.eia.gov/register.' },
      { key: 'AISSTREAM_API_KEY', label: 'AISStream API key', type: 'secret', help: 'Maritime AIS vessel traffic — aisstream.io.' },
      { key: 'ACLED_EMAIL', label: 'ACLED account email', type: 'text', help: 'Armed Conflict Location & Event Data — register at acleddata.com.' },
      { key: 'ACLED_PASSWORD', label: 'ACLED password', type: 'secret', help: 'ACLED moved to an OAuth2 password grant; API keys were deprecated in Sept 2025.' },
      { key: 'CLOUDFLARE_API_TOKEN', label: 'Cloudflare API token', type: 'secret', help: 'Internet outage and traffic anomalies. Needs only the Account Analytics Read permission.' },
    ],
  },
  {
    id: 'llm',
    title: 'LLM layer',
    blurb: 'Optional. Lets Crucix enrich its own signals before Cortex ever sees them — independent of the model your conversation runs on.',
    fields: [
      {
        key: 'LLM_PROVIDER',
        label: 'Provider',
        type: 'text',
        placeholder: 'anthropic',
        help: 'One of: anthropic, openai, gemini, codex, openrouter, minimax, mistral, ollama, grok. Leave blank to disable.',
      },
      { key: 'LLM_API_KEY', label: 'API key', type: 'secret', help: 'Not needed for codex (reads ~/.codex/auth.json) or ollama (local).' },
      { key: 'LLM_MODEL', label: 'Model override', type: 'text', help: 'Optional — each provider has a sensible default.' },
      { key: 'OLLAMA_BASE_URL', label: 'Ollama base URL', type: 'text', placeholder: 'http://localhost:11434', help: 'Only when running Ollama somewhere other than the default.' },
    ],
  },
  {
    id: 'telegram',
    title: 'Telegram alerts',
    blurb: 'Optional and independent of Cortex. Crucix can also push its own alerts to a Telegram chat.',
    fields: [
      { key: 'TELEGRAM_BOT_TOKEN', label: 'Bot token', type: 'secret', help: 'Create a bot with @BotFather.' },
      { key: 'TELEGRAM_CHAT_ID', label: 'Chat ID', type: 'text', help: 'Get yours from @userinfobot.' },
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
