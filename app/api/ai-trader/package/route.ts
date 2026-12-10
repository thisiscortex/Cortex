import { jsonNoStore, readBoundedAiTraderJson, requireAiTraderInternalRequest } from '@/lib/ai-trader-internal-auth';
import { AI_TRADER_PACKAGE_ACTIONS, runAiTraderPackageAction, type AiTraderPackageAction } from '@/lib/ai-trader-package';

export async function POST(request: Request) {
  const denied = requireAiTraderInternalRequest(request);
  if (denied) return denied;
  const parsed = await readBoundedAiTraderJson(request, 1024);
  if (!parsed.ok) return parsed.response;
  const body = parsed.value as Record<string, unknown>;
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1
    || !AI_TRADER_PACKAGE_ACTIONS.includes(body.action as AiTraderPackageAction)) {
    return jsonNoStore({ error: 'Invalid native package operation.', code: 'AI_TRADER_PACKAGE_REQUEST_INVALID' }, 400);
  }
  try {
    const state = await runAiTraderPackageAction(body.action as AiTraderPackageAction);
    return jsonNoStore({ installed: state.status === 'installed', version: state.version });
  } catch (error) {
    const status = (error as { status?: number }).status || 502;
    return jsonNoStore({ error: 'The AI Trader package operation failed. Retry from the native App Store controls.', code: 'AI_TRADER_PACKAGE_OPERATION_FAILED' }, status);
  }
}
