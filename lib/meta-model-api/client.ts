import { markMetaApiKeyValidated, metaModelApiCredentialStatus, readMetaApiCredential } from './config';
import { ensureMetaCredentialProxy } from './proxy';
import { META_MODEL_API_SUPPORTED_MODEL_IDS } from '@/lib/agent-config';
import { metaAccessMode } from './access-mode';
import { museCodeModels } from './muse-code-host';

export interface MetaModelApiModel {
  id: string;
  label: string;
  contextWindow?: number;
}

export interface MetaModelApiProbe {
  models: MetaModelApiModel[];
}

export async function probeMetaModelApi(): Promise<MetaModelApiProbe> {
  if (metaAccessMode() === 'subscription') {
    const models = await museCodeModels();
    if (!models.length) {
      throw Object.assign(new Error('Muse Code did not offer a supported Muse model.'), { status: 503, code: 'meta_no_models' });
    }
    return { models };
  }
  if (!readMetaApiCredential()) {
    throw Object.assign(new Error('Add your Meta API key, then check the connection again.'), { status: 400, code: 'meta_key_required' });
  }
  const proxy = await ensureMetaCredentialProxy();
  let response: Response;
  try {
    response = await fetch(`${proxy.origin}/v1/models`, {
      headers: { authorization: `Bearer ${proxy.capability}`, accept: 'application/json' },
      cache: 'no-store',
    });
  } catch {
    throw Object.assign(new Error('Cortex could not connect to Meta. Please try again.'), { status: 503, code: 'meta_proxy_unavailable' });
  }
  const body = await readJson(response);
  if (!response.ok) throw metaApiError(response.status, body);
  const models = supportedModels(normalizeModels(body));
  if (!models.length) {
    throw Object.assign(new Error('No supported Muse models are available for this account yet.'), { status: 503, code: 'meta_no_models' });
  }
  markMetaApiKeyValidated(models[0].id);
  return { models };
}

export function metaModelApiStatus() {
  return metaModelApiCredentialStatus();
}

function normalizeModels(value: unknown): MetaModelApiModel[] {
  const raw = value && typeof value === 'object' && Array.isArray((value as any).data)
    ? (value as any).data
    : Array.isArray(value) ? value : [];
  const seen = new Set<string>();
  const models: MetaModelApiModel[] = [];
  for (const entry of raw) {
    const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
    if (!id || id.length > 256 || seen.has(id)) continue;
    seen.add(id);
    const label = typeof entry?.display_name === 'string' && entry.display_name.trim()
      ? entry.display_name.trim().slice(0, 256)
      : id;
    const contextWindow = numberValue(entry?.context_window) || numberValue(entry?.contextWindow);
    models.push({ id, label, ...(contextWindow ? { contextWindow } : {}) });
  }
  return models.sort((a, b) => a.id.localeCompare(b.id));
}

function supportedModels(models: MetaModelApiModel[]): MetaModelApiModel[] {
  const byId = new Map(models.map((model) => [model.id, model]));
  // Keep provider discovery deterministic and honest: unknown ids are not
  // assigned guessed context, reasoning, privacy, or pricing capabilities.
  return META_MODEL_API_SUPPORTED_MODEL_IDS.flatMap((id) => {
    const model = byId.get(id);
    return model ? [model] : [];
  });
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > 512 * 1024) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function metaApiError(status: number, body: unknown): Error {
  const code = status === 401 || status === 403
    ? 'meta_key_invalid'
    : status === 404
      ? 'meta_model_unavailable'
      : status === 429
        ? 'meta_rate_limited'
        : status >= 500
          ? 'meta_service_unavailable'
          : 'meta_request_failed';
  // Upstream error bodies can contain request-derived content; deliberately do
  // not surface them through Cortex APIs or transcript events.
  const message = code === 'meta_key_invalid'
    ? 'Meta did not accept this API key. Check the key, save it again, then try the connection check.'
    : code === 'meta_rate_limited'
      ? 'Meta is busy right now. Wait a moment, then try again.'
      : code === 'meta_service_unavailable'
        ? 'Meta is temporarily unavailable. Please try again shortly.'
        : 'Meta could not complete this request. Please try again.';
  return Object.assign(new Error(message), { status: status >= 400 && status < 600 ? status : 502, code, upstreamStatus: status });
}

function numberValue(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}
