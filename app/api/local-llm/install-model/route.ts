import { NextResponse } from 'next/server';
import {
  localModelOptions,
  pickLocalChatModel,
  publicLocalLlmSettings,
  sanitizeLocalLlmSettings,
  type LocalLlmRuntime,
} from '@/lib/local-llm';
import {
  discoverLocalRuntimes,
  installLlamaCppModel,
  installLmStudioModel,
  installOllamaModel,
  normalizeLlamaCppModelName,
  normalizeLmStudioModelName,
  normalizeOllamaModelName,
} from '@/lib/local-llm-runtime';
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

  const model = runtimeId === 'lmstudio'
    ? normalizeLmStudioModelName(body.model)
    : runtimeId === 'llamacpp'
      ? normalizeLlamaCppModelName(body.model)
      : normalizeOllamaModelName(body.model);
  if (!model) {
    return NextResponse.json({
      error: runtimeId === 'lmstudio'
        ? 'model must be an LM Studio model name like qwen/qwen3.5-4b'
        : runtimeId === 'llamacpp'
          ? 'model must be a default llama.cpp model or a direct Hugging Face .gguf URL'
        : 'model must be an Ollama model name like qwen2.5-coder:7b',
    }, { status: 400 });
  }

  const result = runtimeId === 'lmstudio'
    ? await installLmStudioModel(model)
    : runtimeId === 'llamacpp'
      ? await installLlamaCppModel(model)
    : await installOllamaModel(model);
  let settings = loadSettings();
  const selectedModel = pickLocalChatModel(result.runtime.models, model);
  if (result.installed && result.runtime.reachable && selectedModel) {
    settings.localLlm = sanitizeLocalLlmSettings({
      ...settings.localLlm,
      baseUrl: result.runtime.baseUrl,
      label: result.runtime.label,
      cachedModels: result.runtime.models,
      runtimeId: result.runtime.runtimeId,
      binaryPath: result.runtime.binaryPaths[0],
      appPath: result.runtime.appPaths[0],
      modelDir: result.runtime.modelPaths[0],
      supportsTools: null,
      discoveredAt: Date.now(),
      lastCheckedAt: Date.now(),
    });
    settings.agentModelByProvider.local = selectedModel;
    settings = saveSettings(settings);
  }

  const status = result.installed ? 200 : 409;
  return NextResponse.json({
    ...result,
    settings: publicLocalLlmSettings(settings.localLlm),
    options: localModelOptions(result.runtime.models),
    runtimes: await discoverLocalRuntimes(),
  }, { status });
}

function normalizeRuntimeId(value: unknown): Exclude<LocalLlmRuntime, 'openai-compatible'> | null {
  return value === 'ollama' || value === 'lmstudio' || value === 'llamacpp' ? value : null;
}
