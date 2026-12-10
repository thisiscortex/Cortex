import type { EngineKind, ReasoningLevel } from '@/lib/engines/types';

export interface AgentFastModeCapability {
  /** Provider-authored, user-facing speed/cost summary. */
  description: string;
  /** Exact provider service-tier id. Claude uses its CLI settings flag instead. */
  serviceTier?: string;
}

export interface AgentModelOption {
  value: string;
  label: string;
  contextWindow: number;
  reasoningLevels: ReasoningLevel[];
  defaultReasoning: ReasoningLevel;
  disabled?: boolean;
  /** Set on a disabled option the account's plan cannot use; the picker links here instead of selecting it. */
  upgradeUrl?: string;
  description?: string;
  /** Present only after Cortex verifies Fast against the live provider/account. */
  fastMode?: AgentFastModeCapability;
}

const FAST_MODE_DESCRIPTION_MAX_LENGTH = 240;
const FAST_MODE_SERVICE_TIER_MAX_LENGTH = 64;

function boundedCapabilityString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized && normalized.length <= maxLength ? normalized : undefined;
}

/** Fail-closed boundary for provider/catalog data before it reaches renderer state. */
export function sanitizeAgentFastModeCapability(value: unknown): AgentFastModeCapability | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const candidate = value as Record<string, unknown>;
  const description = boundedCapabilityString(candidate.description, FAST_MODE_DESCRIPTION_MAX_LENGTH);
  if (!description) return undefined;
  if (candidate.serviceTier === undefined) return { description };
  const serviceTier = boundedCapabilityString(candidate.serviceTier, FAST_MODE_SERVICE_TIER_MAX_LENGTH);
  return serviceTier && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(serviceTier)
    ? { description, serviceTier }
    : undefined;
}

/** Renderer-safe provider projection: Claude has no tier id; Codex requires one. */
export function sanitizeProviderFastModeCapability(
  provider: EngineKind,
  value: unknown,
): AgentFastModeCapability | undefined {
  const capability = sanitizeAgentFastModeCapability(value);
  if (provider === 'claude' && capability) return { description: capability.description };
  if (provider === 'codex' && capability?.serviceTier) return capability;
  return undefined;
}

export const CLAUDE_UPGRADE_URL = 'https://claude.ai/upgrade';

export const FALLBACK_AGENT_MODEL_OPTIONS: Record<EngineKind, AgentModelOption[]> = {
  claude: [
    {
      value: 'sonnet',
      label: 'Sonnet',
      contextWindow: 200_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
    },
    {
      value: 'opus',
      label: 'Opus',
      contextWindow: 1_000_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'high',
    },
    {
      value: 'claude-opus-5-5',
      label: 'Opus 5.5',
      contextWindow: 1_000_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
      description: 'Pinned Claude Opus 5.5 model through Claude Code.',
    },
    {
      value: 'haiku',
      label: 'Haiku',
      contextWindow: 200_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
    },
    {
      value: 'claude-haiku-5-5',
      label: 'Haiku 5.5',
      contextWindow: 200_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'low',
      description: 'Pinned Claude Haiku 5.5 model through Claude Code; avoids alias promotion in Plan mode.',
    },
    {
      value: 'best',
      label: 'Best',
      contextWindow: 200_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
    },
    {
      value: 'opusplan',
      label: 'Opus Plan',
      contextWindow: 1_000_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'high',
    },
  ],
  // Shown only when `codex debug models` cannot be read. Mirrors the live
  // ChatGPT-account catalog (2026-11-28); dropped slugs (gpt-5.5, gpt-5.4*,
  // gpt-5.3-codex-spark) fail at turn start, so they must not appear here.
  codex: [
    {
      value: 'gpt-6.2-sol',
      label: 'GPT-6.2-Sol',
      contextWindow: 500_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'low',
      description: 'Fast, go-to model for coding and everyday work.',
    },
    {
      value: 'gpt-6.2-astra',
      label: 'GPT-6.2-Astra',
      contextWindow: 272_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'low',
      description: 'Most capable model for complex coding and professional work.',
    },
    {
      value: 'gpt-6.1-terra',
      label: 'GPT-6.1 Terra',
      contextWindow: 500_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'low',
      description: 'Efficient model for visual understanding and computer use.',
    },
    {
      value: 'gpt-6.1-sol',
      label: 'GPT-6.1-Sol',
      contextWindow: 500_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'low',
      description: 'Previous generation model for coding and everyday work.',
    },
    {
      value: 'gpt-6-astra',
      label: 'GPT-6-Astra',
      contextWindow: 272_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'low',
      description: 'Previous generation model for complex coding and professional work.',
    },
    {
      value: 'gpt-6-sol',
      label: 'GPT-6-Sol',
      contextWindow: 272_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
      description: 'Legacy model for coding and everyday work.',
    },
    {
      value: 'gpt-6-luna',
      label: 'GPT-6-Luna',
      contextWindow: 272_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
      description: 'Fast and affordable model for easier tasks.',
    },
    {
      value: 'gpt-5.6-sol',
      label: 'GPT-5.6-Sol',
      contextWindow: 272_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'low',
      description: 'Legacy model for coding and everyday work.',
    },
    {
      value: 'gpt-5.6-terra',
      label: 'GPT-5.6-Terra',
      contextWindow: 272_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
      description: 'Legacy balanced model for agentic coding.',
    },
    {
      value: 'gpt-5.6-luna',
      label: 'GPT-5.6-Luna',
      contextWindow: 272_000,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
      description: 'Legacy fast model for simpler tasks.',
    },
  ],
  meta: [
    {
      value: 'muse-spark-1.3',
      label: 'Muse Spark 1.3',
      contextWindow: 1_048_576,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
      description: 'Meta’s latest Muse Spark model for coding and agentic work.',
    },
    {
      value: 'muse-spark-1.3-contributor',
      label: 'Muse Spark 1.3 Contributor',
      contextWindow: 1_048_576,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      defaultReasoning: 'medium',
      description: 'Lower price and rate limited; prompts and replies may be used to improve Meta’s AI.',
    },
    {
      value: 'muse-spark-1.2',
      label: 'Muse Spark 1.2',
      contextWindow: 1_048_576,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh'],
      defaultReasoning: 'medium',
      description: 'A strong default for coding, debugging, and working across a large project.',
    },
    {
      value: 'muse-spark-1.2-contributor',
      label: 'Muse Spark 1.2 Contributor',
      contextWindow: 1_048_576,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh'],
      defaultReasoning: 'medium',
      description: 'Lower price and rate limited. What you send—including prompts, attached files, and relevant tool results—and the model’s replies are used to train and improve Meta’s AI. Available only in select countries and accounts.',
    },
    {
      value: 'muse-spark-1.1',
      label: 'Muse Spark 1.1',
      contextWindow: 1_048_576,
      reasoningLevels: ['low', 'medium', 'high', 'xhigh'],
      defaultReasoning: 'medium',
      description: 'Built for coding, computer use, and longer multi-step tasks.',
    },
  ],
  local: [],
  // Values are the exact display names the `agy` CLI accepts via `--model`
  // (see `agy models`); the reasoning tier is embedded in the name.
  antigravity: [
    {
      value: 'Gemini 3.5 Flash (Medium)',
      label: 'Gemini 3.5 Flash',
      contextWindow: 1_000_000,
      reasoningLevels: [],
      defaultReasoning: 'medium',
      description: 'Fast Gemini model via the Antigravity CLI on your account subscription.',
    },
    {
      value: 'Gemini 3.5 Flash (High)',
      label: 'Gemini 3.5 Flash (High)',
      contextWindow: 1_000_000,
      reasoningLevels: [],
      defaultReasoning: 'medium',
      description: 'Gemini 3.5 Flash with higher reasoning effort.',
    },
    {
      value: 'Gemini 3.1 Pro (High)',
      label: 'Gemini 3.1 Pro',
      contextWindow: 1_000_000,
      reasoningLevels: [],
      defaultReasoning: 'medium',
      description: 'Most capable Gemini model via your Antigravity subscription.',
    },
    {
      value: 'Claude Sonnet 4.6 (Thinking)',
      label: 'Claude Sonnet 4.6',
      contextWindow: 200_000,
      reasoningLevels: [],
      defaultReasoning: 'medium',
      description: 'Claude Sonnet 4.6 via your Antigravity subscription.',
    },
    {
      value: 'Claude Opus 4.6 (Thinking)',
      label: 'Claude Opus 4.6',
      contextWindow: 200_000,
      reasoningLevels: [],
      defaultReasoning: 'medium',
      description: 'Claude Opus 4.6 via your Antigravity subscription.',
    },
  ],
  grok: [
    {
      value: 'grok-4.5',
      label: 'Grok 4.5',
      contextWindow: 500_000,
      reasoningLevels: ['low', 'medium', 'high'],
      defaultReasoning: 'high',
      description: 'xAI coding agent via your Grok subscription.',
    },
  ],
  kimi: [
    {
      value: 'kimi-for-coding',
      label: 'Kimi for Coding',
      contextWindow: 262_144,
      reasoningLevels: [],
      defaultReasoning: 'medium',
      description: 'Kimi Code CLI on your Kimi account subscription.',
    },
    {
      value: 'kimi-for-coding,thinking',
      label: 'Kimi for Coding (thinking)',
      contextWindow: 262_144,
      reasoningLevels: [],
      defaultReasoning: 'medium',
    },
  ],
};

export function fallbackModelOption(provider: EngineKind): AgentModelOption {
  return FALLBACK_AGENT_MODEL_OPTIONS[provider][0] || {
    value: '',
    label: 'No models',
    contextWindow: 32_000,
    reasoningLevels: [],
    defaultReasoning: 'medium',
    disabled: true,
  };
}

/** Exact Muse ids Cortex has reviewed for routing, capabilities, and pricing. */
export const META_MODEL_API_SUPPORTED_MODEL_IDS = Object.freeze(
  FALLBACK_AGENT_MODEL_OPTIONS.meta.map((model) => model.value),
);

export function isSupportedMetaModelApiModel(value: unknown): value is string {
  return typeof value === 'string' && META_MODEL_API_SUPPORTED_MODEL_IDS.includes(value);
}

export const DEFAULT_AGENT_MODEL_BY_PROVIDER: Record<EngineKind, string> = {
  claude: FALLBACK_AGENT_MODEL_OPTIONS.claude[0].value,
  codex: '',
  meta: FALLBACK_AGENT_MODEL_OPTIONS.meta[0].value,
  local: '',
  antigravity: FALLBACK_AGENT_MODEL_OPTIONS.antigravity[0].value,
  grok: FALLBACK_AGENT_MODEL_OPTIONS.grok[0].value,
  kimi: FALLBACK_AGENT_MODEL_OPTIONS.kimi[0].value,
};

export const DEFAULT_AGENT_REASONING_BY_PROVIDER: Record<EngineKind, ReasoningLevel> = {
  claude: FALLBACK_AGENT_MODEL_OPTIONS.claude[0].defaultReasoning,
  codex: 'medium',
  meta: FALLBACK_AGENT_MODEL_OPTIONS.meta[0].defaultReasoning,
  local: 'medium',
  antigravity: FALLBACK_AGENT_MODEL_OPTIONS.antigravity[0].defaultReasoning,
  grok: FALLBACK_AGENT_MODEL_OPTIONS.grok[0].defaultReasoning,
  kimi: FALLBACK_AGENT_MODEL_OPTIONS.kimi[0].defaultReasoning,
};

export function normalizeAgentModel(
  provider: EngineKind,
  value: unknown,
  options = FALLBACK_AGENT_MODEL_OPTIONS[provider],
  fallback = DEFAULT_AGENT_MODEL_BY_PROVIDER[provider],
): string {
  const available = options.filter((option) => !option.disabled);
  if (provider === 'local') {
    return typeof value === 'string' && available.some((option) => option.value === value)
      ? value
      : available[0]?.value || '';
  }
  return typeof value === 'string' && available.some((option) => option.value === value)
    ? value
    : available[0]?.value || fallback;
}

export function normalizeReasoning(
  provider: EngineKind,
  model: string,
  value: unknown,
  options = FALLBACK_AGENT_MODEL_OPTIONS[provider],
): ReasoningLevel {
  const option = getAgentModelOption(provider, model, options) || options.find((item) => !item.disabled) || FALLBACK_AGENT_MODEL_OPTIONS[provider][0];
  if (!option) return DEFAULT_AGENT_REASONING_BY_PROVIDER[provider] || 'medium';
  return typeof value === 'string' && option.reasoningLevels.includes(value as ReasoningLevel)
    ? value as ReasoningLevel
    : option.defaultReasoning;
}

export function getAgentModelOption(
  provider: EngineKind,
  model: string,
  options = FALLBACK_AGENT_MODEL_OPTIONS[provider],
): AgentModelOption | null {
  return options.find((option) => option.value === model) || null;
}

export function getAgentContextWindow(
  provider: EngineKind,
  model: string,
  options = FALLBACK_AGENT_MODEL_OPTIONS[provider],
): number {
  return getAgentModelOption(provider, model, options)?.contextWindow
    || options[0]?.contextWindow
    || FALLBACK_AGENT_MODEL_OPTIONS[provider][0]?.contextWindow
    || 32_000;
}

export function formatModelContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    const millions = Math.round(tokens / 100_000) / 10;
    return `${Number.isInteger(millions) ? millions.toFixed(0) : millions}M context`;
  }
  return `${Math.round(tokens / 1_000)}K context`;
}
