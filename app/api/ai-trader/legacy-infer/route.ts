import { classifyProviderFailure } from '@/lib/ai-trader-inference/errors';
import { runAiTraderLegacyInference } from '@/lib/ai-trader-inference/legacy';
import { jsonNoStore, readBoundedAiTraderJson, requireAiTraderInternalRequest } from '@/lib/ai-trader-internal-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

let active = false;

export async function POST(req: Request) {
  const denied = requireAiTraderInternalRequest(req);
  if (denied) return denied;
  const parsed = await readBoundedAiTraderJson(req, 13 * 1024 * 1024);
  if (!parsed.ok) return parsed.response;
  if (active) {
    return jsonNoStore({ error: 'Another AI Trader CLI request is already running.', code: 'AI_TRADER_LEGACY_INFERENCE_BUSY' }, 409);
  }
  active = true;
  const controller = new AbortController();
  const onAbort = () => controller.abort(req.signal.reason);
  if (req.signal.aborted) onAbort();
  else req.signal.addEventListener('abort', onAbort, { once: true });
  try {
    return jsonNoStore(await runAiTraderLegacyInference(parsed.value, { signal: controller.signal }));
  } catch (error) {
    const failure = classifyProviderFailure(error);
    const status = failure.kind === 'schema_unsupported' ? 400
      : failure.kind === 'unsupported_model' ? 422
        : failure.kind === 'quota_exhausted' ? 429
          : failure.kind === 'timeout' ? 504
            : failure.kind === 'cancelled' ? 499
              : failure.kind === 'missing' || failure.kind === 'signed_out' ? 503
                : 502;
    return jsonNoStore({ error: failure.message, code: `AI_TRADER_${failure.kind.toUpperCase()}` }, status);
  } finally {
    req.signal.removeEventListener('abort', onAbort);
    active = false;
  }
}
