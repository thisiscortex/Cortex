import { NextResponse } from 'next/server';
import {
  normalizeLocalBaseUrl,
  pickLocalChatModel,
  probeLocalEndpoint,
  publicLocalLlmSettings,
  sanitizeLocalLlmSettings,
} from '@/lib/local-llm';
import { loadSettings, saveSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(publicLocalLlmSettings(loadSettings().localLlm));
}

export async function POST(req: Request) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (typeof body.baseUrl !== 'string' || !body.baseUrl.trim()) {
    return NextResponse.json({ error: 'baseUrl is required' }, { status: 400 });
  }

  let baseUrl: string;
  try {
    baseUrl = normalizeLocalBaseUrl(body.baseUrl);
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'Invalid baseUrl' }, { status: 400 });
  }

  const current = loadSettings();
  const apiKey = body.apiKey === undefined
    ? current.localLlm.apiKey
    : typeof body.apiKey === 'string' && body.apiKey
      ? body.apiKey
      : undefined;
  const timeoutSeconds = typeof body.modelRefreshTimeoutSeconds === 'number'
    ? Math.min(120, Math.max(1, Math.round(body.modelRefreshTimeoutSeconds)))
    : current.localLlm.modelRefreshTimeoutSeconds || 8;

  const probe = await probeLocalEndpoint({
    baseUrl,
    apiKey,
    timeoutMs: timeoutSeconds * 1000,
  });
  if (!probe.reachable) {
    return NextResponse.json({
      error: probe.error || 'Local LLM endpoint is not reachable',
      probe,
    }, { status: 400 });
  }
  if (!probe.models.length) {
    return NextResponse.json({
      error: 'Local LLM endpoint is reachable but did not report any models',
      probe,
    }, { status: 400 });
  }
  const selectedModel = pickLocalChatModel(probe.models, current.agentModelByProvider.local);
  if (!selectedModel) {
    return NextResponse.json({
      error: 'Local LLM endpoint is reachable, but it only reported embedding or rerank models. Install a chat model first.',
      probe,
    }, { status: 400 });
  }

  current.localLlm = sanitizeLocalLlmSettings({
    ...current.localLlm,
    baseUrl,
    apiKey,
    label: typeof body.label === 'string' && body.label.trim() ? body.label.trim() : probe.label,
    cachedModels: probe.models,
    supportsTools: typeof body.supportsTools === 'boolean' ? body.supportsTools : current.localLlm.supportsTools,
    lastCheckedAt: Date.now(),
    modelRefreshTimeoutSeconds: timeoutSeconds,
    runtimeId: normalizeRuntimeId(body.runtimeId) || probe.runtime || current.localLlm.runtimeId,
    discoveredAt: Date.now(),
    binaryPath: typeof body.binaryPath === 'string' ? body.binaryPath : current.localLlm.binaryPath,
    appPath: typeof body.appPath === 'string' ? body.appPath : current.localLlm.appPath,
    modelDir: typeof body.modelDir === 'string' ? body.modelDir : current.localLlm.modelDir,
  });
  current.agentModelByProvider.local = selectedModel;
  const saved = saveSettings(current);

  return NextResponse.json({
    settings: publicLocalLlmSettings(saved.localLlm),
    probe,
  });
}

function normalizeRuntimeId(value: unknown) {
  return value === 'ollama' || value === 'lmstudio' || value === 'llamacpp' || value === 'openai-compatible'
    ? value
    : undefined;
}
