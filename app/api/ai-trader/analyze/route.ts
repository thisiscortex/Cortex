import { runAiTraderInference } from '@/lib/ai-trader-inference';
import { jsonNoStore, readBoundedAiTraderJson, requireAiTraderInternalRequest } from '@/lib/ai-trader-internal-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const activeKeys = new Set<string>();

export async function POST(req: Request) {
  const denied = requireAiTraderInternalRequest(req);
  if (denied) return denied;
  const parsed = await readBoundedAiTraderJson(req, 16 * 1024 * 1024);
  if (!parsed.ok) return parsed.response;
  const row = parsed.value as any;
  if (row && typeof row === 'object' && ['provider', 'model', 'prompt'].some((key) => Object.prototype.hasOwnProperty.call(row, key))) {
    return jsonNoStore({ error: 'Provider, model, and prompt are server-owned.', code: 'AI_TRADER_OVERRIDE_REJECTED' }, 400);
  }
  const key = JSON.stringify([row?.snapshot?.symbols || [], row?.snapshot?.policy?.riskRevision || '']);
  if (activeKeys.has(key)) return jsonNoStore({ error: 'An identical AI Trader analysis is already running.', code: 'AI_TRADER_ANALYSIS_IN_PROGRESS' }, 409);
  activeKeys.add(key);
  const controller = new AbortController();
  const abortFromClient = () => controller.abort(req.signal.reason);
  if (req.signal.aborted) abortFromClient();
  else req.signal.addEventListener('abort', abortFromClient, { once: true });
  const timer = setTimeout(() => controller.abort(), 185_000);
  try {
    return jsonNoStore(await runAiTraderInference(parsed.value, { signal: controller.signal }));
  } catch {
    return jsonNoStore({ error: 'AI Trader analysis failed safely.', code: 'AI_TRADER_ANALYSIS_FAILED' }, 502);
  } finally {
    clearTimeout(timer);
    req.signal.removeEventListener('abort', abortFromClient);
    activeKeys.delete(key);
  }
}
