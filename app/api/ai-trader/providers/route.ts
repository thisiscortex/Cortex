import { listAiTraderProviders } from '@/lib/ai-trader-inference';
import { jsonNoStore, requireAiTraderInternalRequest } from '@/lib/ai-trader-internal-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const denied = requireAiTraderInternalRequest(req);
  if (denied) return denied;
  try {
    const force = new URL(req.url).searchParams.get('force') === '1';
    return jsonNoStore(await listAiTraderProviders({ force }));
  } catch {
    return jsonNoStore({ error: 'Could not inspect AI Trader providers.', code: 'AI_TRADER_PROVIDER_PROBE_FAILED' }, 502);
  }
}
