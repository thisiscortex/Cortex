import type { AgentModelOption } from '@/lib/agent-config';

export interface LocalLlmSettings {
  baseUrl: string;
  apiKey?: string;
  label?: string;
  cachedModels: string[];
  supportsTools: boolean | null;
  lastCheckedAt?: number;
  modelRefreshTimeoutSeconds?: number;
  runtimeId?: LocalLlmRuntime;
  discoveredAt?: number;
  binaryPath?: string;
  appPath?: string;
  modelDir?: string;
  autoStart?: boolean;
}

export type LocalLlmRuntime = 'ollama' | 'lmstudio' | 'llamacpp' | 'openai-compatible';

export interface LocalLlmProbeResult {
  baseUrl: string;
  label?: string;
  reachable: boolean;
  models: string[];
  error?: string;
  runtime?: LocalLlmRuntime;
}

interface ProbeOptions {
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
}

const DEFAULT_CONTEXT_WINDOW = 16_384;
const SHORT_PROBE_TIMEOUT_MS = 1_500;
const MANUAL_PROBE_TIMEOUT_MS = 8_000;

const DEFAULT_CANDIDATES: Array<{ baseUrl: string; label: string }> = [
  { baseUrl: 'http://127.0.0.1:11434/v1', label: 'Ollama' },
  { baseUrl: 'http://localhost:11434/v1', label: 'Ollama' },
  { baseUrl: 'http://127.0.0.1:1234/v1', label: 'LM Studio' },
  { baseUrl: 'http://localhost:1234/v1', label: 'LM Studio' },
  { baseUrl: 'http://127.0.0.1:8080/v1', label: 'llama.cpp' },
  { baseUrl: 'http://localhost:8080/v1', label: 'llama.cpp' },
  { baseUrl: 'http://127.0.0.1:8000/v1', label: 'OpenAI-compatible server' },
  { baseUrl: 'http://localhost:8000/v1', label: 'OpenAI-compatible server' },
];

export function defaultLocalLlmSettings(): LocalLlmSettings {
  return {
    baseUrl: '',
    cachedModels: [],
    supportsTools: null,
    modelRefreshTimeoutSeconds: Math.round(MANUAL_PROBE_TIMEOUT_MS / 1000),
  };
}

export function sanitizeLocalLlmSettings(value: unknown): LocalLlmSettings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const baseUrl = typeof raw.baseUrl === 'string' && raw.baseUrl.trim()
    ? normalizeLocalBaseUrl(raw.baseUrl)
    : '';
  const cachedModels = Array.isArray(raw.cachedModels)
    ? [...new Set(raw.cachedModels.filter((item): item is string => typeof item === 'string' && !!item.trim()).map((item) => item.trim()))]
    : [];
  const supportsTools = typeof raw.supportsTools === 'boolean' ? raw.supportsTools : null;
  const timeout = typeof raw.modelRefreshTimeoutSeconds === 'number' && Number.isFinite(raw.modelRefreshTimeoutSeconds)
    ? Math.min(120, Math.max(1, Math.round(raw.modelRefreshTimeoutSeconds)))
    : Math.round(MANUAL_PROBE_TIMEOUT_MS / 1000);

  return {
    baseUrl,
    apiKey: typeof raw.apiKey === 'string' && raw.apiKey ? raw.apiKey : undefined,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 80) : undefined,
    cachedModels,
    supportsTools,
    lastCheckedAt: typeof raw.lastCheckedAt === 'number' && Number.isFinite(raw.lastCheckedAt)
      ? raw.lastCheckedAt
      : undefined,
    modelRefreshTimeoutSeconds: timeout,
    runtimeId: normalizeLocalRuntime(raw.runtimeId),
    discoveredAt: typeof raw.discoveredAt === 'number' && Number.isFinite(raw.discoveredAt)
      ? raw.discoveredAt
      : undefined,
    binaryPath: stringSetting(raw.binaryPath, 1_000),
    appPath: stringSetting(raw.appPath, 1_000),
    modelDir: stringSetting(raw.modelDir, 1_000),
    autoStart: raw.autoStart === true,
  };
}

export function publicLocalLlmSettings(settings: LocalLlmSettings): Omit<LocalLlmSettings, 'apiKey'> & { hasApiKey: boolean } {
  const { apiKey: _apiKey, ...rest } = settings;
  return { ...rest, hasApiKey: !!settings.apiKey };
}

export function normalizeLocalBaseUrl(input: string): string {
  let value = input.trim();
  if (!value) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;

  const url = new URL(value);
  url.hash = '';
  url.search = '';

  let pathname = url.pathname.replace(/\/+$/g, '');
  const lower = pathname.toLowerCase();
  const suffixes = [
    '/v1/chat/completions',
    '/v1/completions',
    '/v1/models',
    '/chat/completions',
    '/completions',
    '/models',
    '/api/chat',
    '/api/generate',
    '/api/tags',
    '/api/version',
  ];
  for (const suffix of suffixes) {
    if (lower.endsWith(suffix)) {
      pathname = pathname.slice(0, pathname.length - suffix.length).replace(/\/+$/g, '');
      break;
    }
  }

  if (!pathname || pathname === '/' || pathname === '/api') pathname = '/v1';
  url.pathname = pathname;
  return url.toString().replace(/\/+$/g, '');
}

export function rootUrlForLocalBase(baseUrl: string): string {
  const url = new URL(normalizeLocalBaseUrl(baseUrl));
  const lower = url.pathname.toLowerCase();
  if (lower.endsWith('/v1')) {
    url.pathname = url.pathname.slice(0, -3) || '/';
  }
  return url.toString().replace(/\/+$/g, '');
}

export function localModelsUrl(baseUrl: string): string {
  return `${normalizeLocalBaseUrl(baseUrl)}/models`;
}

export function localChatCompletionsUrl(baseUrl: string): string {
  return `${normalizeLocalBaseUrl(baseUrl)}/chat/completions`;
}

export function localRequestHeaders(apiKey?: string, json = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers['Content-Type'] = 'application/json';
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

export function parseLocalModelIds(payload: unknown): string[] {
  const ids = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) ids.add(value.trim());
  };
  const readItem = (item: unknown) => {
    if (typeof item === 'string') {
      add(item);
      return;
    }
    if (!item || typeof item !== 'object') return;
    const obj = item as Record<string, unknown>;
    add(obj.id);
    add(obj.name);
    add(obj.model);
  };

  if (Array.isArray(payload)) {
    payload.forEach(readItem);
  } else if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    if (Array.isArray(obj.data)) obj.data.forEach(readItem);
    if (Array.isArray(obj.models)) obj.models.forEach(readItem);
  }
  return [...ids];
}

export async function fetchLocalModels({ baseUrl, apiKey, timeoutMs = MANUAL_PROBE_TIMEOUT_MS }: ProbeOptions): Promise<string[]> {
  const normalized = normalizeLocalBaseUrl(baseUrl);
  const primary = await fetchJson(localModelsUrl(normalized), apiKey, timeoutMs).catch((error) => ({ error }));
  if (!isFetchJsonError(primary)) {
    const models = parseLocalModelIds(primary);
    if (models.length) return models;
  }

  const root = rootUrlForLocalBase(normalized);
  const ollama = await fetchJson(`${root}/api/tags`, apiKey, timeoutMs).catch(() => null);
  const fallback = parseLocalModelIds(ollama);
  if (fallback.length) return fallback;

  if (isFetchJsonError(primary)) throw primary.error;
  return [];
}

export async function probeLocalEndpoint({
  baseUrl,
  apiKey,
  timeoutMs = SHORT_PROBE_TIMEOUT_MS,
}: ProbeOptions): Promise<LocalLlmProbeResult> {
  const normalized = normalizeLocalBaseUrl(baseUrl);
  try {
    const [models, fingerprint] = await Promise.all([
      fetchLocalModels({ baseUrl: normalized, apiKey, timeoutMs }),
      fingerprintLocalRuntime(normalized, apiKey, timeoutMs).catch(() => undefined),
    ]);
    return {
      baseUrl: normalized,
      label: runtimeLabel(fingerprint),
      reachable: true,
      models,
      runtime: fingerprint || 'openai-compatible',
    };
  } catch (e: any) {
    return {
      baseUrl: normalized,
      reachable: false,
      models: [],
      error: e?.message || 'Local LLM endpoint is not reachable',
    };
  }
}

export async function detectLocalEndpoints(timeoutMs = SHORT_PROBE_TIMEOUT_MS): Promise<LocalLlmProbeResult[]> {
  const results = await Promise.all(
    DEFAULT_CANDIDATES.map(async (candidate) => {
      const result = await probeLocalEndpoint({ baseUrl: candidate.baseUrl, timeoutMs });
      return { ...result, label: result.label || candidate.label };
    }),
  );
  return results.filter((result) => result.reachable || result.models.length > 0);
}

export function localModelOptions(models: string[]): AgentModelOption[] {
  return [...new Set(models.map((model) => model.trim()).filter(isLocalChatModelId))].map((id) => ({
    value: id,
    label: id,
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    reasoningLevels: [],
    defaultReasoning: 'medium',
  }));
}

export function isLocalChatModelId(model: string): boolean {
  const id = model.trim().toLowerCase();
  if (!id) return false;
  if (
    id.includes('text-embedding')
    || id.includes('nomic-embed')
    || id.includes('embed-text')
    || id.includes('embeddings')
  ) {
    return false;
  }
  return !/(^|[-_/.@:])(?:embed|embedding|rerank|reranker|reranking|bge|e5|gte)([-_/.@: ]|$)/.test(id);
}

export function pickLocalChatModel(models: string[], preferred?: string): string {
  const unique = [...new Set(models.map((model) => model.trim()).filter(isLocalChatModelId))];
  if (preferred && unique.includes(preferred)) return preferred;
  return unique[0] || '';
}

async function fingerprintLocalRuntime(
  baseUrl: string,
  apiKey: string | undefined,
  timeoutMs: number,
): Promise<LocalLlmProbeResult['runtime'] | undefined> {
  const root = rootUrlForLocalBase(baseUrl);
  const [ollama, props, lmStudioModels] = await Promise.all([
    fetchJson(`${root}/api/version`, apiKey, timeoutMs).catch(() => null),
    fetchJson(`${root}/props`, apiKey, timeoutMs).catch(() => null),
    fetchJson(`${root}/api/v1/models`, apiKey, timeoutMs).catch(() => null),
  ]);
  if (ollama && typeof ollama === 'object' && 'version' in ollama) return 'ollama';
  if (props && typeof props === 'object' && (
    'default_generation_settings' in props ||
    'total_slots' in props ||
    'chat_template' in props
  )) {
    return 'llamacpp';
  }
  if (lmStudioModels && typeof lmStudioModels === 'object') {
    const models = parseLocalModelIds(lmStudioModels);
    if (models.length) return 'lmstudio';
  }
  return undefined;
}

function runtimeLabel(runtime: LocalLlmProbeResult['runtime'] | undefined): string | undefined {
  if (runtime === 'ollama') return 'Ollama';
  if (runtime === 'lmstudio') return 'LM Studio';
  if (runtime === 'llamacpp') return 'llama.cpp';
  return undefined;
}

function normalizeLocalRuntime(value: unknown): LocalLlmRuntime | undefined {
  return value === 'ollama' || value === 'lmstudio' || value === 'llamacpp' || value === 'openai-compatible'
    ? value
    : undefined;
}

function stringSetting(value: unknown, maxLength: number): string | undefined {
  return typeof value === 'string' && value.trim()
    ? value.trim().slice(0, maxLength)
    : undefined;
}

async function fetchJson(url: string, apiKey: string | undefined, timeoutMs: number): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: localRequestHeaders(apiKey),
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function isFetchJsonError(value: unknown): value is { error: Error } {
  return !!value && typeof value === 'object' && value instanceof Object && 'error' in value;
}
