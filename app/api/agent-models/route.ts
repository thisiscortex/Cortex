import { NextResponse } from 'next/server';
import { getSelectableAgentModelCatalog } from '@/lib/agent-models';
import { normalizeAgentModel, normalizeReasoning } from '@/lib/agent-config';
import { normalizeEngineKind } from '@/lib/engines';
import { loadSettings } from '@/lib/settings';
import { isTrustedMetaModelApiRequest } from '@/lib/meta-model-api/request-security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const settings = loadSettings();
  const provider = normalizeEngineKind(new URL(req.url).searchParams.get('provider')) || settings.defaultProvider;
  // Meta catalog refresh spends third-party quota. Keep established provider
  // reads backward-compatible, but require Cortex's loopback intent boundary
  // before this generic route can reach Meta.
  if (provider === 'meta' && !isTrustedMetaModelApiRequest(req)) {
    return NextResponse.json({
      provider: 'meta',
      code: 'meta_request_forbidden',
      error: 'Meta models must be requested from Cortex.',
    }, { status: 403 });
  }
  const catalog = await getSelectableAgentModelCatalog(provider);
  const selectedModel = normalizeAgentModel(
    provider,
    settings.agentModelByProvider[provider],
    catalog.models,
    catalog.activeModel,
  );
  const selectedReasoning = normalizeReasoning(
    provider,
    selectedModel,
    settings.agentReasoningByProvider[provider] || catalog.activeReasoning,
    catalog.models,
  );

  return NextResponse.json({
    ...catalog,
    selectedModel,
    selectedReasoning,
  });
}
