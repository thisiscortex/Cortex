import { NextResponse } from 'next/server';
import {
  localModelOptions,
  pickLocalChatModel,
  publicLocalLlmSettings,
  sanitizeLocalLlmSettings,
  type LocalLlmRuntime,
} from '@/lib/local-llm';
import { discoverLocalRuntimes, startLocalRuntime } from '@/lib/local-llm-runtime';
import { loadSettings, saveSettings } from '@/lib/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const runtimeId = normalizeRuntimeId(body.runtimeId);
  if (!runtimeId) {
    return NextResponse.json({
      error: 'runtimeId must be ollama, lmstudio, or llamacpp',
    }, { status: 400 });
  }

  const result = await startLocalRuntime(runtimeId);
  let settings = loadSettings();
  const selectedModel = pickLocalChatModel(result.runtime.models, settings.agentModelByProvider.local);
  if (result.runtime.reachable && selectedModel) {
    settings.localLlm = sanitizeLocalLlmSettings({
      ...settings.localLlm,
      baseUrl: result.runtime.baseUrl,
      label: result.runtime.label,
      cachedModels: result.runtime.models,
      runtimeId: result.runtime.runtimeId,
      binaryPath: result.runtime.binaryPaths[0],
      appPath: result.runtime.appPaths[0],
      modelDir: result.runtime.modelPaths[0],
      discoveredAt: Date.now(),
      lastCheckedAt: Date.now(),
    });
    settings.agentModelByProvider.local = selectedModel;
    settings = saveSettings(settings);
  }

  const status = result.runtime.reachable ? 200 : result.started ? 202 : 409;
  return NextResponse.json({
    ...result,
    settings: publicLocalLlmSettings(settings.localLlm),
    options: result.runtime.reachable ? localModelOptions(result.runtime.models) : [],
    runtimes: await discoverLocalRuntimes(),
  }, { status });
}

function normalizeRuntimeId(value: unknown): Exclude<LocalLlmRuntime, 'openai-compatible'> | null {
  return value === 'ollama' || value === 'lmstudio' || value === 'llamacpp' ? value : null;
}
