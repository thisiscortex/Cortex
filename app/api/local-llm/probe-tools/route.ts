import { NextResponse } from 'next/server';
import { pickLocalChatModel } from '@/lib/local-llm';
import { probeLocalLlmTools } from '@/lib/local-llm-tool-probe';
import { loadSettings, saveSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const settings = loadSettings();
  const local = settings.localLlm;
  if (!local.baseUrl) {
    return NextResponse.json({ error: 'Local LLM endpoint is not configured' }, { status: 400 });
  }

  const model = typeof body.model === 'string' && body.model
    ? body.model
    : pickLocalChatModel(local.cachedModels, settings.agentModelByProvider.local);
  if (!model) {
    return NextResponse.json({ error: 'Select or refresh a local model before probing tools' }, { status: 400 });
  }

  const probe = await probeLocalLlmTools({
    baseUrl: local.baseUrl,
    apiKey: local.apiKey,
    model,
  });
  settings.localLlm = { ...settings.localLlm, supportsTools: probe.supportsTools, lastCheckedAt: Date.now() };
  saveSettings(settings);
  return NextResponse.json({
    supportsTools: probe.supportsTools,
    ...(probe.error ? { error: probe.error } : {}),
  }, { status: probe.error ? 502 : 200 });
}
