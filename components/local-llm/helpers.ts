'use client';

import type { useTranslations } from 'next-intl';
import { InstallableLocalRuntimeId } from '@/lib/local-llm-model-catalog';
import type {
  LocalLlmStatus,
  LocalModelInstallProgress,
  LocalProviderChoice,
  LocalRuntimeDiscovery,
  LocalRuntimeId,
  LocalRuntimeInstallProgress,
} from './types';

export const LOCAL_RUNTIME_INSTALL_URLS: Partial<Record<LocalRuntimeId, { default: string; darwin?: string; win32?: string; linux?: string }>> = {
  ollama: {
    default: 'https://ollama.com/download',
    darwin: 'https://ollama.com/download/mac',
    win32: 'https://ollama.com/download/windows',
    linux: 'https://ollama.com/download',
  },
  lmstudio: {
    default: 'https://lmstudio.ai/download',
  },
  llamacpp: {
    default: 'https://github.com/ggml-org/llama.cpp/releases',
  },
};

export function localRuntimeInstallUrl(runtime: LocalRuntimeDiscovery): string | undefined {
  if (runtime.canStart) return undefined;
  if (runtime.runtimeId === 'llamacpp' && runtime.installed && !runtime.modelFiles?.length) return undefined;
  const urls = LOCAL_RUNTIME_INSTALL_URLS[runtime.runtimeId];
  if (!urls) return undefined;
  const platform = runtime.platform || clientPlatform();
  return (platform && urls[platform as keyof typeof urls]) || urls.default;
}


export function clientPlatform(): string | undefined {
  if (typeof navigator === 'undefined') return undefined;
  const value = `${navigator.userAgent || ''} ${navigator.platform || ''}`.toLowerCase();
  if (value.includes('mac')) return 'darwin';
  if (value.includes('win')) return 'win32';
  if (value.includes('linux')) return 'linux';
  return undefined;
}


export function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

type LocalLabels = ReturnType<typeof useTranslations<'localLlm'>>;

function downloadLabel(progress: LocalRuntimeInstallProgress | LocalModelInstallProgress, t: LocalLabels) {
  const bytes = localRuntimeInstallBytesLabel(progress);
  return bytes ? t('downloadProgress', { percent: Math.round(progress.percent), bytes }) : null;
}

export function localRuntimeInstallProgressLabel(progress: LocalRuntimeInstallProgress, t: LocalLabels): string {
  if (progress.phase === 'download') return downloadLabel(progress, t) ?? t('downloadingRuntime');
  if (progress.message) return progress.message;
  if (progress.phase === 'install') return t('installingRuntime');
  if (progress.phase === 'complete') return t('installedRuntime');
  if (progress.phase === 'error') return t('failedRuntime');
  return t('preparingRuntime');
}

export function localModelInstallProgressLabel(progress: LocalModelInstallProgress, t: LocalLabels): string {
  const model = progress.model;
  if (progress.phase === 'download') return downloadLabel(progress, t) ?? t('downloadingModel', { model });
  if (progress.message) return progress.message;
  if (progress.phase === 'install') return t('installingModel', { model });
  if (progress.phase === 'load') return t('loadingModel', { model });
  if (progress.phase === 'complete') return t('installedModel', { model });
  if (progress.phase === 'error') return t('failedModel', { model });
  return t('preparingModel', { model });
}

export function localRuntimeInstallBytesLabel(progress: { downloadedBytes?: number; totalBytes?: number }): string | null {
  if (typeof progress.downloadedBytes !== 'number' || progress.downloadedBytes < 0) return null;
  const downloaded = formatLocalRuntimeBytes(progress.downloadedBytes);
  if (typeof progress.totalBytes === 'number' && progress.totalBytes > 0) {
    return `${downloaded} / ${formatLocalRuntimeBytes(progress.totalBytes)}`;
  }
  return downloaded;
}

export function formatLocalRuntimeBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb >= 10 ? Math.round(gb) : gb.toFixed(1)} GB`;
}

export function isActiveLocalRuntimeInstallProgress(progress: LocalRuntimeInstallProgress): boolean {
  if (progress.phase === 'complete' || progress.phase === 'error') return false;
  if (typeof progress.updatedAt !== 'number') return true;
  return Date.now() - progress.updatedAt < 2 * 60 * 60_000;
}

export function isVisibleLocalRuntimeInstallProgress(progress: LocalRuntimeInstallProgress): boolean {
  if (progress.phase !== 'complete' && progress.phase !== 'error') {
    return isActiveLocalRuntimeInstallProgress(progress);
  }
  if (typeof progress.updatedAt !== 'number') return true;
  return Date.now() - progress.updatedAt < 5 * 60_000;
}

export function isActiveLocalModelInstallProgress(progress: LocalModelInstallProgress): boolean {
  if (progress.phase === 'complete' || progress.phase === 'error') return false;
  if (typeof progress.updatedAt !== 'number') return true;
  return Date.now() - progress.updatedAt < 2 * 60 * 60_000;
}

export function localModelProgressMatches(progress: LocalModelInstallProgress, model: string | null | undefined): boolean {
  if (!model) return true;
  const expected = normalizeLocalModelProgressId(model);
  const actual = normalizeLocalModelProgressId(progress.model);
  return actual === expected || actual.startsWith(`${expected}:`) || expected.startsWith(`${actual}:`);
}

export function normalizeLocalModelProgressId(model: string): string {
  return model.trim().toLowerCase().replace(/:latest$/, '').replace(/@.+$/, '');
}

export function localRuntimeStateLabel(runtime: LocalRuntimeDiscovery): string {
  const chatModels = localChatModelIds(runtime.models);
  if (runtime.reachable && chatModels.length) return 'Ready';
  if (runtime.reachable) return runtime.models.length ? 'No chat model' : 'No models';
  if (runtime.running) return 'API off';
  if (runtime.modelFiles?.length) return 'Model found';
  if (runtime.installed) return 'Installed';
  return 'Missing';
}

export function localRuntimeDetail(runtime: LocalRuntimeDiscovery): string {
  const chatModels = localChatModelIds(runtime.models);
  if (runtime.reachable && chatModels.length) {
    return `${chatModels.length} chat model${chatModels.length === 1 ? '' : 's'} at ${runtime.baseUrl}`;
  }
  if (runtime.reachable && runtime.models.length) {
    return `${runtime.models.length} installed model${runtime.models.length === 1 ? '' : 's'}, but none are chat models.`;
  }
  if (runtime.reachable) return `No models installed at ${runtime.baseUrl}`;
  if (runtime.running) return runtime.startHint || 'Runtime process is running, but the local API is not reachable.';
  if (runtime.modelFiles?.length) {
    const first = runtime.modelFiles[0]?.split(/[\\/]/).pop() || 'GGUF model';
    const suffix = runtime.modelFiles.length > 1 ? ` + ${runtime.modelFiles.length - 1} more` : '';
    return `${first}${suffix}. ${runtime.startHint}`;
  }
  if (runtime.runtimeId === 'llamacpp' && runtime.installed) {
    return runtime.startHint;
  }
  if (runtime.installed) {
    const installPath = runtime.appPaths?.[0] || runtime.binaryPaths?.[0] || runtime.modelPaths?.[0];
    return installPath ? `Found at ${installPath}` : runtime.startHint;
  }
  return runtime.startHint;
}

export function isInstallableRuntimeId(runtimeId: LocalRuntimeId): runtimeId is InstallableLocalRuntimeId {
  return runtimeId === 'ollama' || runtimeId === 'lmstudio' || runtimeId === 'llamacpp';
}

export function localChatModelIds(models: string[] = []): string[] {
  return Array.from(new Set(models.map((model) => model.trim()).filter(isLocalChatModelId)));
}

export function isLocalChatModelId(model: string): boolean {
  const id = model.trim().toLowerCase();
  if (!id) return false;
  if (
    id.includes('text-embedding')
    || id.includes('nomic-embed')
    || id.includes('embed-text')
    || id.includes('embeddings')
  ) {
    return false;
  }
  return !/(^|[-_/.@:])(?:embed|embedding|rerank|reranker|reranking|bge|e5|gte)([-_/.@: ]|$)/.test(id);
}

export function localModelInstallCommandLabel(runtimeId: InstallableLocalRuntimeId): string {
  if (runtimeId === 'ollama') return 'ollama pull';
  if (runtimeId === 'lmstudio') return 'lms get';
  return 'download GGUF';
}

export function localModelInstallPlaceholder(runtimeId: InstallableLocalRuntimeId, t: LocalLabels): string {
  if (runtimeId === 'ollama') return t('ollamaTag');
  if (runtimeId === 'lmstudio') return t('studioName');
  return t('ggufUrl');
}

export function localInstalledProviderChoices(
  status: LocalLlmStatus | null | undefined,
  selectedModel: string,
): LocalProviderChoice[] {
  const runtimes = (status?.runtimes || [])
    .filter((runtime) => runtime.runtimeId !== 'openai-compatible')
    .filter((runtime) => runtime.installed || runtime.running || runtime.reachable || Boolean(runtime.modelFiles?.length));
  const configuredBaseUrl = status?.settings?.baseUrl || status?.baseUrl || '';
  const configuredRuntimeId = status?.settings?.runtimeId;

  return runtimes.map((runtime) => {
    const models = localInstalledModelsFromList([
      ...localChatModelIds(runtime.models),
      ...(runtime.modelFiles || []),
    ]);
    const selected = localModelMatchesAny(models, selectedModel)
      || Boolean(configuredBaseUrl && runtime.baseUrl === configuredBaseUrl)
      || Boolean(configuredRuntimeId && runtime.runtimeId === configuredRuntimeId);
    return {
      runtime,
      label: localProviderMenuLabel(runtime.runtimeId),
      tagPrefix: localProviderTagPrefix(runtime.runtimeId),
      models,
      selected,
    };
  });
}

export function localActiveTagLabel(choices: LocalProviderChoice[], selectedModel: string): string {
  const selectedChoice = choices.find((choice) => localModelMatchesAny(choice.models, selectedModel))
    || choices.find((choice) => choice.selected)
    || choices[0];
  const prefix = selectedChoice?.tagPrefix || 'local';
  const modelName = localModelShortTag(selectedModel || selectedChoice?.models[0] || 'model');
  return `${prefix}-${modelName}`;
}

export function localModelMatchesAny(models: string[], selectedModel: string): boolean {
  return models.some((model) => localModelMatches(model, selectedModel));
}

export function localRuntimeHasInstallableModel(runtime: LocalRuntimeDiscovery, model: string): boolean {
  const wanted = model.trim();
  if (!wanted) return false;

  if (runtime.runtimeId === 'llamacpp') {
    const expectedFile = localLlamaCppInstallableModelFile(wanted);
    if (expectedFile) {
      return (runtime.modelFiles || []).some((file) =>
        file.replace(/\\/g, '/').toLowerCase().endsWith(`/${expectedFile}`)
      );
    }
    return false;
  }

  const normalized = normalizeLocalModelProgressId(wanted);
  return (runtime.models || []).some((item) => {
    const installed = normalizeLocalModelProgressId(item);
    if (runtime.runtimeId === 'lmstudio') {
      const withoutQuant = normalized.replace(/@.+$/, '');
      return installed === normalized
        || installed === withoutQuant
        || installed.startsWith(`${withoutQuant}:`)
        || installed.startsWith(`${withoutQuant}/`);
    }
    if (runtime.runtimeId === 'ollama') {
      const withoutLatest = normalized.replace(/:latest$/, '');
      return installed === normalized || installed === withoutLatest || installed.startsWith(`${withoutLatest}:`);
    }
    return localModelMatches(item, wanted);
  });
}

export function localLlamaCppInstallableModelFile(model: string): string | null {
  const normalized = model.trim().toLowerCase();
  if (normalized === 'lmstudio-community/qwen3.5-2b-gguf:q4_k_m') return 'qwen3.5-2b-q4_k_m.gguf';
  if (normalized === 'lmstudio-community/qwen3.5-4b-gguf:q4_k_m') return 'qwen3.5-4b-q4_k_m.gguf';
  if (normalized === 'lmstudio-community/qwen3.5-9b-gguf:q4_k_m') return 'qwen3.5-9b-q4_k_m.gguf';
  if (normalized === 'lmstudio-community/qwen3-4b-instruct-2507-gguf:q4_k_m') return 'qwen3-4b-instruct-2507-q4_k_m.gguf';
  if (normalized === 'lmstudio-community/gemma-3-4b-it-gguf:q4_k_m') return 'gemma-3-4b-it-q4_k_m.gguf';
  if (normalized === 'lmstudio-community/deepseek-r1-distill-qwen-7b-gguf:q4_k_m') return 'deepseek-r1-distill-qwen-7b-q4_k_m.gguf';
  if (normalized === 'lmstudio-community/gemma-4-e4b-it-gguf:q4_k_m') return 'gemma-4-e4b-it-q4_k_m.gguf';
  try {
    const url = new URL(model);
    if (url.protocol !== 'https:' || url.hostname !== 'huggingface.co' || !url.pathname.includes('/resolve/')) return null;
    const fileName = decodeURIComponent(url.pathname.split('/').pop() || '').trim().toLowerCase();
    return /^[a-z0-9][a-z0-9._@+-]*\.gguf$/i.test(fileName) && !fileName.includes('..') ? fileName : null;
  } catch {
    return null;
  }
}

export function localModelMatches(model: string, selectedModel: string): boolean {
  const left = model.trim();
  const right = selectedModel.trim();
  if (!left || !right) return false;
  return left === right || localModelDisplayText(left).toLowerCase() === localModelDisplayText(right).toLowerCase();
}

export function localInstalledModelsFromList(models: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const model of models) {
    const value = model.trim();
    if (!value) continue;
    const key = localModelDisplayText(value).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

export function localModelDisplayText(model: string): string {
  const value = model.trim();
  if (!value) return value;
  return value.split(/[\\/]/).pop() || value;
}

export function localModelShortTag(model: string): string {
  const base = localModelDisplayText(model)
    .replace(/\.gguf$/i, '')
    .replace(/[:_]+/g, '-')
    .toLowerCase();
  const family = base.match(/^(qwen\d+(?:\.\d+)?(?:-[a-z]+)?|llama\d+(?:\.\d+)?|gemma\d+(?:\.\d+)?|mistral(?:-[a-z]+)?|phi\d*(?:\.\d+)?)/);
  if (family?.[1]) return family[1].replace(/-$/, '');
  return base
    .replace(/-(?:\d+(?:\.\d+)?b|q\d.*|gguf).*$/i, '')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 22)
    || 'model';
}

export function localProviderTagPrefix(runtimeId: LocalRuntimeId): string {
  if (runtimeId === 'llamacpp') return 'llmcpp';
  if (runtimeId === 'lmstudio') return 'lmstudio';
  if (runtimeId === 'ollama') return 'ollama';
  return 'local';
}

export function localProviderMenuLabel(runtimeId: LocalRuntimeId): string {
  if (runtimeId === 'llamacpp') return 'llmcpp';
  if (runtimeId === 'lmstudio') return 'lm studio';
  if (runtimeId === 'ollama') return 'ollama';
  return 'local';
}
