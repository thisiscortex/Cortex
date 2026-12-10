import { NextResponse } from 'next/server';
import { getStrictAgentModelCatalog } from '@/lib/agent-models';
import { requireActiveAppStoreSubscription } from '@/lib/appstore-subscription';
import { AiTraderInferenceError } from '@/lib/ai-trader-inference/errors';
import {
  getCompCrmConfigView,
  isCompCrmProvider,
  loadCompCrmConfig,
  saveCompCrmConfig,
} from '@/lib/comp-crm/config';
import {
  ensureCompCrmRunning,
  getCompCrmRuntimeStatus,
  stopCompCrmRuntime,
} from '@/lib/comp-crm/runtime';
import { testCompCrmModel } from '@/lib/comp-crm/model-test';
import { COMP_CRM_DEFAULT_MODEL_PROVIDER } from '@/lib/comp-crm/model-defaults';
import {
  abortCompCrmLifecycle,
  completeCompCrmLifecycle,
  CompCrmElectronLifecycleError,
  prepareCompCrmLifecycle,
  withCompCrmLifecycle,
} from '@/lib/comp-crm/electron-lifecycle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const MAX_CONFIG_BYTES = 64 * 1024;

async function readConfigBody(request: Request): Promise<any> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) throw new Error('Content-Type must be application/json.');
  const declared = Number(request.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > MAX_CONFIG_BYTES) throw new Error('CRM configuration request is too large.');
  const text = await request.text();
  if (Buffer.byteLength(text) > MAX_CONFIG_BYTES) throw new Error('CRM configuration request is too large.');
  try { return JSON.parse(text); } catch { throw new Error('Invalid JSON body.'); }
}

function cortexOrigin(request: Request): string {
  const url = new URL(request.url);
  if (!['localhost', '127.0.0.1', '::1'].includes(url.hostname)) throw new Error('CRM runtime may only use the loopback Cortex origin.');
  return url.origin;
}

async function modelCatalog(provider: unknown) {
  if (typeof provider !== 'string' || !isCompCrmProvider(provider as any)) return null;
  try { return await getStrictAgentModelCatalog(provider as 'claude' | 'codex' | 'grok'); } catch (cause) {
    return { provider, source: 'unavailable', models: [], error: cause instanceof Error ? cause.message : String(cause) };
  }
}

export async function GET(request: Request) {
  const view = getCompCrmConfigView();
  const runtimeStatus = await getCompCrmRuntimeStatus();
  const includeCatalog = new URL(request.url).searchParams.get('catalog') === '1';
  const requestedProvider = new URL(request.url).searchParams.get('provider');
  return NextResponse.json({
    config: view,
    runtime: runtimeStatus,
    modelCatalog: includeCatalog
      ? await modelCatalog(requestedProvider || (view.modelConfigured ? view.provider : COMP_CRM_DEFAULT_MODEL_PROVIDER))
      : null,
  });
}

export async function PUT(request: Request) {
  try {
    const body = await readConfigBody(request);
    const previous = loadCompCrmConfig();
    if (body && typeof body === 'object' && (body.provider !== undefined || body.model !== undefined)) {
      const provider = body.provider ?? previous.provider;
      const model = typeof body.model === 'string' ? body.model.trim() : previous.model;
      if (!isCompCrmProvider(provider)) throw new Error('Choose a supported CRM provider.');
      // OAuth onboarding is deliberately saveable before the user chooses an
      // agent model. Starting CRM remains gated by modelConfigured/modelReady
      // below; only a non-empty model selection needs the live-catalog check.
      if (model) {
        const catalog = await getStrictAgentModelCatalog(provider);
        const selected = catalog.models.find((entry) => entry.value === model && !entry.disabled);
        if (!selected) throw new Error('The selected CRM model is not present in the provider live catalog.');
        const reasoning = body.reasoning ?? previous.reasoning;
        if (!selected.reasoningLevels.includes(reasoning)) throw new Error('The selected reasoning level is not supported by this CRM model.');
        body.contextWindowTokens = selected.contextWindow;
      }
    }
    const config = saveCompCrmConfig(body);
    const next = loadCompCrmConfig();
    const restartRequired = JSON.stringify(previous) !== JSON.stringify(next);
    return NextResponse.json({ config, runtime: await getCompCrmRuntimeStatus(), restartRequired });
  } catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : 'Could not save CRM configuration.' }, { status: 400 });
  }
}

export async function POST(request: Request) {
  let body: any;
  try { body = await readConfigBody(request); } catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : 'Invalid JSON body.' }, { status: 400 });
  }
  const action = body?.action;
  if (!['start', 'restart', 'stop', 'test-model'].includes(action)) return NextResponse.json({ error: 'Unsupported CRM runtime action.' }, { status: 400 });
  try {
    if (action === 'stop') {
      return await withCompCrmLifecycle('stop', async () => {
        await stopCompCrmRuntime();
        return NextResponse.json({ runtime: await getCompCrmRuntimeStatus() });
      });
    }
    await requireActiveAppStoreSubscription();
    if (action === 'test-model') {
      const modelTest = await testCompCrmModel(request.signal);
      return NextResponse.json({ modelTest, config: modelTest.config, runtime: await getCompCrmRuntimeStatus() });
    }
    const run = async () => {
      if (action === 'restart') await stopCompCrmRuntime();
      const runtimeStatus = await ensureCompCrmRunning(cortexOrigin(request));
      const running = runtimeStatus.state === 'running'
        && runtimeStatus.appReady
        && runtimeStatus.apiReady
        && runtimeStatus.agentReady
        && runtimeStatus.postgresReady;
      const response = NextResponse.json({
        ...(running ? {} : { error: runtimeStatus.error || 'Could not start Comp AI CRM.' }),
        runtime: runtimeStatus,
        openUrl: runtimeStatus.openUrl,
      }, { status: running ? 200 : 503 });
      return { response, running };
    };
    if (action !== 'restart') return (await run()).response;
    const transaction = await prepareCompCrmLifecycle('restart');
    try {
      const result = await run();
      if (result.running) await completeCompCrmLifecycle(transaction);
      else await abortCompCrmLifecycle(transaction);
      return result.response;
    } catch (error) {
      await abortCompCrmLifecycle(transaction).catch(() => undefined);
      throw error;
    }
  } catch (cause) {
    const coded = cause as Error & { code?: string };
    const inference = cause instanceof AiTraderInferenceError ? cause : null;
    const status = cause instanceof CompCrmElectronLifecycleError ? cause.status
      : coded.code?.includes('subscription') ? 402
      : inference?.kind === 'signed_out' ? 401
        : inference?.kind === 'quota_exhausted' ? 429
          : inference?.kind === 'timeout' || inference?.kind === 'cancelled' ? 504
            : inference ? 502 : 500;
    return NextResponse.json({
      error: coded.message,
      code: inference ? `crm_model_${inference.kind}` : coded.code || 'crm_runtime_failed',
    }, { status });
  }
}
