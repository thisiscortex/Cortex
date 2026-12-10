import { getStrictAgentModelCatalog } from '@/lib/ai-trader-inference';
import { AI_TRADER_PROVIDER_KINDS } from '@/lib/ai-trader-inference/types';
import { jsonNoStore, requireAiTraderInternalRequest } from '@/lib/ai-trader-internal-auth';
import type { EngineKind } from '@/lib/engines/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const denied = requireAiTraderInternalRequest(req);
  if (denied) return denied;
  const { provider: rawProvider } = await params;
  const provider = rawProvider as EngineKind;
  if (!AI_TRADER_PROVIDER_KINDS.includes(provider as any)) {
    return jsonNoStore({ error: 'Unsupported AI Trader provider.', code: 'AI_TRADER_PROVIDER_INVALID' }, 400);
  }
  try {
    const force = new URL(req.url).searchParams.get('force') === '1';
    return jsonNoStore(await getStrictAgentModelCatalog(provider, { force }));
  } catch {
    return jsonNoStore({ error: 'The provider did not return a live model catalog.', code: 'AI_TRADER_CATALOG_UNAVAILABLE', state: 'catalog_unavailable' }, 503);
  }
}
