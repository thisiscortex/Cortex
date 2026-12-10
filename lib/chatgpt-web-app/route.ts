import { chatGptWebAppInstalled, controlRequest, ensureChatGptWebControl, runningChatGptWebControl, type ChatGptWebControlChannel } from './control-client';
import { chatGptWebError } from './errors';

/** One routed model row from GPT x Codex `GET /cortex/models` (daemon H-08 shape). */
export interface ChatGptWebModelRow {
  slug: string;
  display_name: string;
  description?: string;
  context_window: number;
  auto_compact_token_limit: number;
  default_reasoning_level: string;
  requires_pro?: boolean;
}

interface RuntimeAnswer {
  state: 'ready' | 'starting' | 'login_required' | 'smoke_required' | 'failed';
  message?: string;
  daemonOrigin?: string;
}

export interface ChatGptWebRoute {
  daemonOrigin: string;
  model: ChatGptWebModelRow;
  /** `codex app-server -c` overrides for exactly this process. */
  extraConfig: string[];
}

const LOOPBACK_ORIGIN = /^http:\/\/127\.0\.0\.1:\d{2,5}$/;
const MODELS_TTL_MS = 30_000;
// Codex realtime voice must keep using ChatGPT's own endpoint even inside a routed process.
const REALTIME_CALL_BASE_URL = 'https://chatgpt.com/backend-api/codex';
let modelsCache: { at: number; origin: string; rows: ChatGptWebModelRow[] } | null = null;

function validRow(value: unknown): value is ChatGptWebModelRow {
  const row = value as ChatGptWebModelRow;
  return Boolean(row)
    && typeof row.slug === 'string' && row.slug.startsWith('chatgpt-web/')
    && typeof row.display_name === 'string'
    && Number.isSafeInteger(row.context_window) && row.context_window > 0
    && Number.isSafeInteger(row.auto_compact_token_limit) && row.auto_compact_token_limit > 0;
}

export async function fetchChatGptWebModels(channel: ChatGptWebControlChannel): Promise<ChatGptWebModelRow[]> {
  if (modelsCache && modelsCache.origin === channel.origin && Date.now() - modelsCache.at < MODELS_TTL_MS) return modelsCache.rows;
  const answer = await controlRequest<{ models?: unknown[] }>(channel, '/cortex/models', { timeoutMs: 5_000 });
  const rows = (answer.models ?? []).filter(validRow);
  modelsCache = { at: Date.now(), origin: channel.origin, rows };
  return rows;
}

/**
 * Models for the picker. Starts only the lightweight control service when the app is installed —
 * never the launcher; the service answers from its last known rows while the browser is stopped.
 * Returns [] when GPT x Codex is not installed or has never been signed in.
 */
export async function availableChatGptWebModels(): Promise<ChatGptWebModelRow[]> {
  if (!chatGptWebAppInstalled()) return [];
  try {
    return await fetchChatGptWebModels(runningChatGptWebControl() ?? await ensureChatGptWebControl());
  } catch {
    return modelsCache?.rows ?? [];
  }
}

export function chatGptWebExtraConfig(daemonOrigin: string, model: ChatGptWebModelRow): string[] {
  return [
    `openai_base_url=${JSON.stringify(`${daemonOrigin}/v1`)}`,
    `experimental_realtime_webrtc_call_base_url=${JSON.stringify(REALTIME_CALL_BASE_URL)}`,
    // Without these Codex assumes its fallback window for an unknown slug, far above what the
    // ChatGPT Web route accepts, and compacts too late.
    `model_context_window=${model.context_window}`,
    `model_auto_compact_token_limit=${model.auto_compact_token_limit}`,
  ];
}

/**
 * Make GPT x Codex ready for one Codex turn on `model` and return its per-process route.
 * Starts the launcher hidden when needed; a session that needs the user returns a coded error.
 */
export async function prepareChatGptWebRoute(input: { model: string; signal?: AbortSignal }): Promise<ChatGptWebRoute> {
  const channel = await ensureChatGptWebControl();
  const runtime = await controlRequest<RuntimeAnswer>(channel, '/cortex/runtime', {
    method: 'POST',
    body: { waitMs: 45_000 },
    timeoutMs: 60_000,
    signal: input.signal,
  });
  if (runtime.state === 'login_required') throw chatGptWebError('CHATGPT_WEB_LOGIN_REQUIRED');
  if (runtime.state === 'smoke_required') throw chatGptWebError('CHATGPT_WEB_SMOKE_REQUIRED');
  if (runtime.state === 'starting') throw chatGptWebError('CHATGPT_WEB_STARTING_TIMEOUT');
  if (runtime.state !== 'ready') throw chatGptWebError('CHATGPT_WEB_RUNTIME_FAILED', runtime.message);
  if (!runtime.daemonOrigin || !LOOPBACK_ORIGIN.test(runtime.daemonOrigin)) {
    throw chatGptWebError('CHATGPT_WEB_APP_BROKEN', 'invalid runtime origin');
  }
  const rows = await fetchChatGptWebModels(channel);
  const model = rows.find((row) => row.slug === input.model);
  if (!model) throw chatGptWebError('CHATGPT_WEB_MODEL_UNAVAILABLE', input.model);
  return { daemonOrigin: runtime.daemonOrigin, model, extraConfig: chatGptWebExtraConfig(runtime.daemonOrigin, model) };
}

/**
 * Stop the browser turn behind a stopped Codex turn. Codex closing its HTTP stream does not end the
 * ChatGPT generation, so this is required for Stop to be real. Best effort and never throws.
 */
export async function interruptChatGptWebTurn(ids: { threadId: string; turnId: string }): Promise<void> {
  const channel = runningChatGptWebControl();
  if (!channel) return;
  await controlRequest(channel, '/cortex/interrupt', { method: 'POST', body: ids, timeoutMs: 3_000 }).catch(() => {});
}

/** Test hook. */
export function resetChatGptWebModelsCache(): void {
  modelsCache = null;
}
