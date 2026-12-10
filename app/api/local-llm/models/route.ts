import { NextResponse } from 'next/server';
import { fetchLocalModels, localModelOptions, pickLocalChatModel } from '@/lib/local-llm';
import { loadSettings, saveSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const settings = loadSettings();
  const local = settings.localLlm;
  if (!local.baseUrl) {
    return NextResponse.json({
      models: [],
      options: [],
      error: 'Local LLM endpoint is not configured',
    }, { status: 400 });
  }

  try {
    const timeoutMs = (local.modelRefreshTimeoutSeconds || 8) * 1000;
    const models = await fetchLocalModels({ baseUrl: local.baseUrl, apiKey: local.apiKey, timeoutMs });
    settings.localLlm = {
      ...settings.localLlm,
      cachedModels: models,
      lastCheckedAt: Date.now(),
    };
    const selectedModel = pickLocalChatModel(models, settings.agentModelByProvider.local);
    if (selectedModel) settings.agentModelByProvider.local = selectedModel;
    saveSettings(settings);
    return NextResponse.json({ models, options: localModelOptions(models) });
  } catch (e: any) {
    return NextResponse.json({
      models: [],
      options: [],
      error: e?.message || 'Could not refresh local models',
    }, { status: 502 });
  }
}
