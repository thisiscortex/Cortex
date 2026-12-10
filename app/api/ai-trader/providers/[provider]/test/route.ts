import { testAiTraderProvider } from '@/lib/ai-trader-inference';
import { AI_TRADER_PROVIDER_KINDS } from '@/lib/ai-trader-inference/types';
import { jsonNoStore, readBoundedAiTraderJson, requireAiTraderInternalRequest } from '@/lib/ai-trader-internal-auth';
import type { EngineKind } from '@/lib/engines/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const cooldowns = new Map<EngineKind, number>();

export async function POST(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const denied = requireAiTraderInternalRequest(req);
  if (denied) return denied;
  const { provider: rawProvider } = await params;
  const provider = rawProvider as EngineKind;
  if (!AI_TRADER_PROVIDER_KINDS.includes(provider as any) || provider === 'antigravity') {
    return jsonNoStore({ error: 'This provider cannot run strict AI Trader inference.', code: 'AI_TRADER_PROVIDER_UNSUPPORTED' }, 422);
  }
  const parsed = await readBoundedAiTraderJson(req, 4_096);
  if (!parsed.ok) return parsed.response;
  const body = parsed.value as Record<string, unknown>;
  if (!body || typeof body !== 'object' || Object.keys(body).some((key) => key !== 'model') || typeof body.model !== 'string' || !body.model || body.model.length > 200) {
    return jsonNoStore({ error: 'A bounded model value is required.', code: 'AI_TRADER_MODEL_INVALID' }, 400);
  }
  const last = cooldowns.get(provider) || 0;
  if (Date.now() - last < 30_000) return jsonNoStore({ error: 'Wait before testing this provider again.', code: 'AI_TRADER_TEST_COOLDOWN' }, 429);
  cooldowns.set(provider, Date.now());
  const controller = new AbortController();
  const abortFromClient = () => controller.abort(req.signal.reason);
  if (req.signal.aborted) abortFromClient();
  else req.signal.addEventListener('abort', abortFromClient, { once: true });
  const timer = setTimeout(() => controller.abort(), 180_000);
  try {
    return jsonNoStore(await testAiTraderProvider(provider, body.model, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
    req.signal.removeEventListener('abort', abortFromClient);
  }
}
