import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile, execFileSync, spawn } from 'child_process';
import { Readable, Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { ModelDownloadError } from './models/download';
import { unsupportedOnThisMacReason } from './platform-support';
import { ggufSourceFromUrl, provideGgufForLlamaCpp, type GgufOrigin } from './models/gguf-reuse';
import {
  isLocalChatModelId,
  normalizeLocalBaseUrl,
  probeLocalEndpoint,
  type LocalLlmRuntime,
} from '@/lib/local-llm';

export interface LocalRuntimeDiscovery {
  runtimeId: LocalLlmRuntime;
  label: string;
  platform: NodeJS.Platform;
  installed: boolean;
  running: boolean;
  reachable: boolean;
  baseUrl: string;
  endpointCandidates: string[];
  models: string[];
  binaryPaths: string[];
  appPaths: string[];
  modelPaths: string[];
  modelFiles: string[];
  canStart: boolean;
  startKind?: 'open-app' | 'serve' | 'lms-server' | 'llama-server' | 'manual';
  startLabel?: string;
  startHint: string;
  installProgress?: LocalRuntimeInstallProgress;
  modelInstallProgress?: LocalModelInstallProgress;
  error?: string;
}

export interface LocalRuntimeInstallProgress {
  runtimeId: LocalLlmRuntime;
  phase: 'starting' | 'download' | 'install' | 'complete' | 'error';
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
  startedAt: number;
  updatedAt: number;
}

export interface LocalModelInstallProgress {
  runtimeId: Exclude<LocalLlmRuntime, 'openai-compatible'>;
  model: string;
  phase: 'starting' | 'download' | 'install' | 'load' | 'complete' | 'error';
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  message?: string;
  startedAt: number;
  updatedAt: number;
}

export interface LocalRuntimeStartResult {
  runtime: LocalRuntimeDiscovery;
  started: boolean;
  message: string;
}

export interface LocalRuntimeInstallResult {
  runtime: LocalRuntimeDiscovery;
  installStarted: boolean;
  message: string;
  fallbackUrl?: string;
}

export interface LocalModelInstallResult {
  runtime: LocalRuntimeDiscovery;
  model: string;
  installed: boolean;
  message: string;
  log?: string;
}

type RuntimeSpec = {
  runtimeId: LocalLlmRuntime;
  label: string;
  endpoints: string[];
  processNames: string[];
  binaryNames: string[];
  paths(): {
    binaries: string[];
    apps: string[];
    modelDirs: string[];
  };
};

const DEFAULT_TIMEOUT_MS = 1_500;
const START_WAIT_MS = 20_000;
const LLAMA_CPP_START_WAIT_MS = 90_000;
const LLAMA_CPP_GPU_START_WAIT_MS = 45_000;
const LLAMA_CPP_CTX_SIZE = '16384';
const LLAMA_CPP_MIN_FIT_CTX_SIZE = '4096';
const LLAMA_CPP_HELP_TIMEOUT_MS = 3_000;
const LLAMA_CPP_DEVICE_TIMEOUT_MS = 5_000;
const LM_STUDIO_START_WAIT_MS = 120_000;
const LM_STUDIO_WINDOWS_START_WAIT_MS = 45_000;
const INSTALL_PROGRESS_STALE_MS = 2 * 60 * 60_000;
const INSTALL_PROGRESS_DONE_STALE_MS = 5 * 60_000;
const OLLAMA_DOWNLOAD_URLS: Record<string, string> = {
  darwin: 'https://ollama.com/download/mac',
  win32: 'https://ollama.com/download/windows',
  linux: 'https://ollama.com/download',
  default: 'https://ollama.com/download',
};
const OLLAMA_DARWIN_ZIP_URL = 'https://ollama.com/download/Ollama-darwin.zip';
const LM_STUDIO_DOWNLOAD_BASE_URL = 'https://lmstudio.ai/download/latest';
const LM_STUDIO_HEADLESS_INSTALL_SH_URL = 'https://lmstudio.ai/install.sh';
const LM_STUDIO_HEADLESS_INSTALL_PS_URL = 'https://lmstudio.ai/install.ps1';
const LLAMA_CPP_RELEASE_API_URL = 'https://api.github.com/repos/ggml-org/llama.cpp/releases/latest';
const LLAMA_CPP_DEFAULT_MODELS: Record<string, { url: string; fileName: string }> = {
  'lmstudio-community/Qwen3.5-2B-GGUF:Q4_K_M': {
    url: 'https://huggingface.co/lmstudio-community/Qwen3.5-2B-GGUF/resolve/main/Qwen3.5-2B-Q4_K_M.gguf',
    fileName: 'Qwen3.5-2B-Q4_K_M.gguf',
  },
  'lmstudio-community/Qwen3.5-4B-GGUF:Q4_K_M': {
    url: 'https://huggingface.co/lmstudio-community/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf',
    fileName: 'Qwen3.5-4B-Q4_K_M.gguf',
  },
  'lmstudio-community/Qwen3.5-9B-GGUF:Q4_K_M': {
    url: 'https://huggingface.co/lmstudio-community/Qwen3.5-9B-GGUF/resolve/main/Qwen3.5-9B-Q4_K_M.gguf',
    fileName: 'Qwen3.5-9B-Q4_K_M.gguf',
  },
  'lmstudio-community/Qwen3-4B-Instruct-2507-GGUF:Q4_K_M': {
    url: 'https://huggingface.co/lmstudio-community/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
    fileName: 'Qwen3-4B-Instruct-2507-Q4_K_M.gguf',
  },
  'lmstudio-community/gemma-3-4b-it-GGUF:Q4_K_M': {
    url: 'https://huggingface.co/lmstudio-community/gemma-3-4b-it-GGUF/resolve/main/gemma-3-4b-it-Q4_K_M.gguf',
    fileName: 'gemma-3-4b-it-Q4_K_M.gguf',
  },
  'lmstudio-community/DeepSeek-R1-Distill-Qwen-7B-GGUF:Q4_K_M': {
    url: 'https://huggingface.co/lmstudio-community/DeepSeek-R1-Distill-Qwen-7B-GGUF/resolve/main/DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf',
    fileName: 'DeepSeek-R1-Distill-Qwen-7B-Q4_K_M.gguf',
  },
  'lmstudio-community/gemma-4-E4B-it-GGUF:Q4_K_M': {
    url: 'https://huggingface.co/lmstudio-community/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_K_M.gguf',
    fileName: 'gemma-4-E4B-it-Q4_K_M.gguf',
  },
};

const RUNTIME_SPECS: RuntimeSpec[] = [
  {
    runtimeId: 'ollama',
    label: 'Ollama',
    endpoints: ['http://127.0.0.1:11434/v1', 'http://localhost:11434/v1'],
    processNames: ['ollama', 'Ollama.exe', 'Ollama'],
    binaryNames: ['ollama', 'ollama.exe'],
    paths: ollamaPaths,
  },
  {
    runtimeId: 'lmstudio',
    label: 'LM Studio',
    endpoints: ['http://127.0.0.1:1234/v1', 'http://localhost:1234/v1'],
    processNames: ['LM Studio', 'LM Studio.exe', 'lms', 'lms.exe'],
    binaryNames: ['lms', 'lms.exe'],
    paths: lmStudioPaths,
  },
  {
    runtimeId: 'llamacpp',
    label: 'llama.cpp',
    endpoints: ['http://127.0.0.1:8080/v1', 'http://localhost:8080/v1'],
    processNames: [],
    binaryNames: ['llama-server', 'llama-server.exe'],
    paths: llamaCppPaths,
  },
  {
    runtimeId: 'openai-compatible',
    label: 'OpenAI-compatible server',
    endpoints: ['http://127.0.0.1:8000/v1', 'http://localhost:8000/v1'],
    processNames: [],
    binaryNames: [],
    paths: () => ({ binaries: [], apps: [], modelDirs: [] }),
  },
];

export async function discoverLocalRuntimes(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<LocalRuntimeDiscovery[]> {
  const processList = await readProcessList();
  const discoveries = await Promise.all(RUNTIME_SPECS.map((spec) => discoverRuntime(spec, processList, timeoutMs)));
  return discoveries.sort(compareDiscoveries);
}

export async function discoverLocalRuntime(
  runtimeId: LocalLlmRuntime,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<LocalRuntimeDiscovery | null> {
  const processList = await readProcessList();
  const spec = RUNTIME_SPECS.find((item) => item.runtimeId === runtimeId);
  return spec ? discoverRuntime(spec, processList, timeoutMs) : null;
}

export async function startLocalRuntime(runtimeId: LocalLlmRuntime): Promise<LocalRuntimeStartResult> {
  const before = await discoverLocalRuntime(runtimeId);
  if (!before) {
    return {
      runtime: manualRuntime(runtimeId),
      started: false,
      message: 'Unknown local runtime.',
    };
  }
  if (before.reachable) {
    return {
      runtime: before,
      started: false,
      message: before.models.length
        ? `${before.label} is already running.`
        : `${before.label} is running, but no models are installed. Install a model in ${before.label}, then refresh.`,
    };
  }
  if (!before.canStart) {
    return {
      runtime: before,
      started: false,
      message: before.startHint || `${before.label} is installed but Cortex cannot start it automatically.`,
    };
  }
  if (before.runtimeId === 'llamacpp') {
    return startLlamaCppRuntime(before);
  }

  const startError = await startRuntimeProcess(before);
  if (startError) {
    const failed = { ...before, error: startError };
    return { runtime: failed, started: false, message: startError };
  }

  const latest = await waitForRuntimeStart(runtimeId, before, runtimeStartWaitMs(before));
  if (latest.reachable) {
    return {
      runtime: latest,
      started: true,
      message: `${latest.label} is running.`,
    };
  }

  const startDetail = runtimeStartFailureDetail(before, latest);
  return {
    runtime: latest,
    started: true,
    message: startDetail || `${before.label} was started, but the API did not become reachable yet.`,
  };
}

async function startLlamaCppRuntime(before: LocalRuntimeDiscovery): Promise<LocalRuntimeStartResult> {
  const binaryPath = before.binaryPaths[0];
  if (!binaryPath || !before.modelFiles.length) {
    return {
      runtime: before,
      started: false,
      message: before.startHint || 'llama.cpp needs llama-server and a GGUF model before Cortex can start it.',
    };
  }

  const gpuAvailable = llamaCppGpuAvailable(binaryPath);
  if (gpuAvailable) {
    const gpuError = startLlamaCppProcess(before, 'gpu');
    if (!gpuError) {
      const gpuLatest = await waitForRuntimeStart(before.runtimeId, before, LLAMA_CPP_GPU_START_WAIT_MS);
      if (gpuLatest.reachable) {
        return {
          runtime: gpuLatest,
          started: true,
          message: `${gpuLatest.label} is running with GPU acceleration.`,
        };
      }
      if (gpuLatest.running) {
        return {
          runtime: gpuLatest,
          started: true,
          message: `${gpuLatest.label} was started with GPU acceleration, but the API did not become reachable yet.`,
        };
      }
    }
  }

  const cpuError = startLlamaCppProcess(before, 'cpu');
  if (cpuError) {
    return {
      runtime: { ...before, error: cpuError },
      started: false,
      message: cpuError,
    };
  }

  const cpuLatest = await waitForRuntimeStart(before.runtimeId, before, LLAMA_CPP_START_WAIT_MS);
  if (cpuLatest.reachable) {
    return {
      runtime: cpuLatest,
      started: true,
      message: gpuAvailable
        ? `${cpuLatest.label} GPU start failed, so Cortex fell back to CPU-safe mode.`
        : `${cpuLatest.label} is running in CPU-safe mode because no GPU device was detected.`,
    };
  }

  const startDetail = runtimeStartFailureDetail(before, cpuLatest);
  return {
    runtime: cpuLatest,
    started: true,
    message: startDetail || `${before.label} was started in CPU-safe mode, but the API did not become reachable yet.`,
  };
}

export async function installLocalRuntime(runtimeId: LocalLlmRuntime): Promise<LocalRuntimeInstallResult> {
  const before = await discoverLocalRuntime(runtimeId);
  if (!before) {
    writeRuntimeInstallProgress(runtimeId, 'error', 100, 'Unknown local runtime.');
    return {
      runtime: manualRuntime(runtimeId),
      installStarted: false,
      message: 'Unknown local runtime.',
    };
  }
  if (before.reachable) {
    writeRuntimeInstallProgress(runtimeId, 'complete', 100, `${before.label} is already running.`);
    return {
      runtime: before,
      installStarted: false,
      message: `${before.label} is already running.`,
    };
  }
  if (before.installed) {
    writeRuntimeInstallProgress(runtimeId, 'complete', 100, `${before.label} is already installed.`);
    return {
      runtime: before,
      installStarted: false,
      message: before.runtimeId === 'llamacpp' && !before.modelFiles.length
        ? 'llama-server is installed. Install a default llama.cpp model, or add a GGUF model in ~/models or Downloads.'
        : `${before.label} is already installed.`,
    };
  }

  writeRuntimeInstallProgress(runtimeId, 'starting', 0, `Starting ${before.label} installer...`);

  if (runtimeId === 'ollama') {
    const installError = await startOllamaInstaller();
    if (installError) {
      writeRuntimeInstallProgress(runtimeId, 'error', 100, installError);
      return {
        runtime: { ...before, error: installError },
        installStarted: false,
        fallbackUrl: runtimeDownloadUrl(runtimeId),
        message: installError,
      };
    }

    return {
      runtime: before,
      installStarted: true,
      message: 'Installing Ollama. Cortex will keep checking until it is ready.',
    };
  }

  if (runtimeId === 'lmstudio') {
    const installError = await startLmStudioInstaller();
    if (installError) {
      writeRuntimeInstallProgress(runtimeId, 'error', 100, installError);
      return {
        runtime: { ...before, error: installError },
        installStarted: false,
        fallbackUrl: runtimeDownloadUrl(runtimeId),
        message: installError,
      };
    }

    return {
      runtime: before,
      installStarted: true,
      message: 'Installing LM Studio. Cortex will keep checking until it is ready.',
    };
  }

  if (runtimeId === 'llamacpp') {
    const installError = await startLlamaCppInstaller();
    if (installError) {
      writeRuntimeInstallProgress(runtimeId, 'error', 100, installError);
      return {
        runtime: { ...before, error: installError },
        installStarted: false,
        fallbackUrl: runtimeDownloadUrl(runtimeId),
        message: installError,
      };
    }

    return {
      runtime: before,
      installStarted: true,
      message: 'Installing llama.cpp. Cortex will keep checking until llama-server is ready.',
    };
  }

  return {
    runtime: before,
    installStarted: false,
    fallbackUrl: runtimeDownloadUrl(runtimeId),
    message: `Automatic installation for ${before.label} is not available yet.`,
  };
}

export function normalizeOllamaModelName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const model = value.trim();
  if (!model || model.length > 200) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/:+-]*$/.test(model)) return null;
  if (model.includes('..') || model.includes('//')) return null;
  return model;
}

export async function installOllamaModel(modelName: string, signal?: AbortSignal): Promise<LocalModelInstallResult> {
  const model = normalizeOllamaModelName(modelName);
  if (!model) {
    return {
      runtime: manualRuntime('ollama'),
      model: '',
      installed: false,
      message: 'Enter a valid Ollama model name, for example qwen2.5-coder:7b.',
    };
  }
  if (signal?.aborted) return cancelledModelInstallResult('ollama', model);
  writeLocalModelInstallProgress('ollama', model, 'starting', 0, `Preparing ${model} download...`);

  let runtime = await discoverLocalRuntime('ollama', 3_000);
  if (!runtime?.installed && !runtime?.reachable) {
    writeLocalModelInstallProgress('ollama', model, 'error', 100, 'Ollama is not installed yet.');
    return {
      runtime: runtime || manualRuntime('ollama'),
      model,
      installed: false,
      message: 'Ollama is not installed yet.',
    };
  }

  if (!runtime.reachable) {
    const started = await startLocalRuntime('ollama');
    if (signal?.aborted) return cancelledModelInstallResult('ollama', model);
    runtime = started.runtime;
    if (!runtime.reachable) {
      writeLocalModelInstallProgress('ollama', model, 'error', 100, started.message || 'Ollama could not be started.');
      return {
        runtime,
        model,
        installed: false,
        message: started.message || 'Ollama could not be started.',
      };
    }
  }

  const binary = runtime.binaryPaths[0] || await findBinary(process.platform === 'win32' ? 'ollama.exe' : 'ollama');
  if (!binary) {
    writeLocalModelInstallProgress('ollama', model, 'error', 100, 'Ollama is running, but the ollama CLI was not found.');
    return {
      runtime,
      model,
      installed: false,
      message: 'Ollama is running, but the ollama CLI was not found.',
    };
  }

  const pull = await runOllamaPull(binary, model, signal);
  const latest = await discoverLocalRuntime('ollama', 8_000) || runtime;
  if (pull.code !== 0) {
    if (localModelPresent('ollama', model, latest.models, [])) {
      writeLocalModelInstallProgress('ollama', model, 'complete', 100, `${model} is installed.`);
      return {
        runtime: latest,
        model,
        installed: true,
        message: `${model} is installed.`,
        log: pull.log,
      };
    }
    writeLocalModelInstallProgress('ollama', model, 'error', 100, pull.log || `Could not install ${model}.`);
    return {
      runtime: latest,
      model,
      installed: false,
      message: pull.log || `Could not install ${model}.`,
      log: pull.log,
    };
  }

  const available = latest.models.includes(model)
    || latest.models.some((id) => id === model.replace(/:latest$/, '') || id.startsWith(`${model}:`));
  writeLocalModelInstallProgress('ollama', model, 'complete', 100, available ? `${model} is installed.` : `${model} finished installing.`);
  return {
    runtime: latest,
    model,
    installed: available || latest.models.length > 0,
    message: available
      ? `${model} is installed.`
      : `${model} finished installing. Refresh Ollama if it does not appear yet.`,
    log: pull.log,
  };
}

export function normalizeLmStudioModelName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const model = value.trim();
  if (!model || model.length > 300) return null;
  const withoutScheme = model.startsWith('https://huggingface.co/')
    ? model.slice('https://huggingface.co/'.length)
    : model;
  if (withoutScheme.includes('..') || withoutScheme.includes('//')) return null;
  if (!/^(?:https:\/\/huggingface\.co\/)?[A-Za-z0-9][A-Za-z0-9._/@:+-]*$/.test(model)) return null;
  return model;
}

export async function installLmStudioModel(modelName: string, signal?: AbortSignal): Promise<LocalModelInstallResult> {
  const model = normalizeLmStudioModelName(modelName);
  if (!model) {
    return {
      runtime: manualRuntime('lmstudio'),
      model: '',
      installed: false,
      message: 'Enter a valid LM Studio model name, for example qwen/qwen3.5-4b.',
    };
  }
  if (signal?.aborted) return cancelledModelInstallResult('lmstudio', model);
  writeLocalModelInstallProgress('lmstudio', model, 'starting', 0, `Preparing ${model} download...`);

  let runtime = await discoverLocalRuntime('lmstudio', 3_000);
  if (!runtime?.installed && !runtime?.reachable) {
    writeLocalModelInstallProgress('lmstudio', model, 'error', 100, 'LM Studio is not installed yet.');
    return {
      runtime: runtime || manualRuntime('lmstudio'),
      model,
      installed: false,
      message: 'LM Studio is not installed yet.',
    };
  }

  if (!runtime.reachable) {
    const started = await startLocalRuntime('lmstudio');
    if (signal?.aborted) return cancelledModelInstallResult('lmstudio', model);
    runtime = started.runtime;
    if (!runtime.reachable && !runtime.binaryPaths.length) {
      writeLocalModelInstallProgress('lmstudio', model, 'error', 100, started.message || 'LM Studio could not be started.');
      return {
        runtime,
        model,
        installed: false,
        message: started.message || 'LM Studio could not be started.',
      };
    }
  }

  const binary = runtime.binaryPaths[0]
    || await findBinary(process.platform === 'win32' ? 'lms.exe' : 'lms');
  if (!binary) {
    writeLocalModelInstallProgress('lmstudio', model, 'error', 100, 'LM Studio is installed, but the lms CLI was not found.');
    return {
      runtime,
      model,
      installed: false,
      message: 'LM Studio is installed, but the lms CLI was not found.',
    };
  }

  const beforeModelCount = runtime.models.length;
  const download = await runLmStudioModelCommand(binary, ['get', model, '-y'], model, 'download', signal);
  if (download.code !== 0) {
    const latest = await discoverLocalRuntime('lmstudio', 8_000) || runtime;
    if (localModelPresent('lmstudio', model, latest.models, [])) {
      writeLocalModelInstallProgress('lmstudio', model, 'complete', 100, `${model} is installed.`);
      return {
        runtime: latest,
        model,
        installed: true,
        message: `${model} is installed and available in LM Studio.`,
        log: download.log,
      };
    }
    writeLocalModelInstallProgress('lmstudio', model, 'error', 100, download.log || `Could not download ${model}.`);
    return {
      runtime: latest,
      model,
      installed: false,
      message: download.log || `Could not download ${model}.`,
      log: download.log,
    };
  }

  writeLocalModelInstallProgress('lmstudio', model, 'load', 96, `Loading ${model}...`);
  const load = await runLmStudioModelCommand(binary, ['load', model, '-y'], model, 'load', signal);
  const latest = await discoverLocalRuntime('lmstudio', 8_000) || runtime;
  const available = latest.models.includes(model)
    || latest.models.some((id) => id === model.replace(/@.+$/, '') || id.startsWith(`${model}:`));
  const hasNewChatModel = latest.models.some(isLocalChatModelId)
    && (latest.models.length > beforeModelCount || !runtime.models.some(isLocalChatModelId));
  const installed = available || hasNewChatModel || download.code === 0;
  const log = [download.log, load.log].filter(Boolean).join(' ');
  writeLocalModelInstallProgress(
    'lmstudio',
    model,
    installed ? 'complete' : 'error',
    100,
    installed ? `${model} is installed.` : `${model} was downloaded, but LM Studio did not load it yet.`,
  );
  return {
    runtime: latest,
    model,
    installed,
    message: available || hasNewChatModel
      ? `${model} is installed and available in LM Studio.`
      : load.code === 0
        ? `${model} was downloaded. Refresh LM Studio if it does not appear yet.`
        : `${model} was downloaded, but LM Studio did not load it into the local server yet.`,
    log,
  };
}

export function normalizeLlamaCppModelName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const model = value.trim();
  if (!model || model.length > 800) return null;
  return resolveLlamaCppModelSpec(model) ? model : null;
}

export async function installLlamaCppModel(modelName: string, signal?: AbortSignal): Promise<LocalModelInstallResult> {
  const model = normalizeLlamaCppModelName(modelName);
  const spec = model ? resolveLlamaCppModelSpec(model) : null;
  if (!model || !spec) {
    return {
      runtime: manualRuntime('llamacpp'),
      model: '',
      installed: false,
      message: 'Choose a default llama.cpp model or enter a direct Hugging Face .gguf URL.',
    };
  }
  if (signal?.aborted) return cancelledModelInstallResult('llamacpp', model);
  writeLocalModelInstallProgress('llamacpp', model, 'starting', 0, `Preparing ${spec.fileName} download...`);

  let runtime = await discoverLocalRuntime('llamacpp', 3_000) || manualRuntime('llamacpp');
  const targetDir = llamaCppDefaultModelDir();
  const targetPath = path.join(targetDir, spec.fileName);
  const alreadyDownloaded = pathExists(targetPath);
  let log = '';

  if (!alreadyDownloaded) {
    const download = await provideLlamaCppModel(spec, targetPath, model, signal);
    log = download.log;
    if (!download.ok) {
      const latest = await discoverLocalRuntime('llamacpp', 8_000) || runtime;
      writeLocalModelInstallProgress('llamacpp', model, 'error', 100, download.log || `Could not download ${spec.fileName}.`);
      return {
        runtime: latest,
        model,
        installed: false,
        message: download.log || `Could not download ${spec.fileName}.`,
        log,
      };
    }
  } else {
    log = `${spec.fileName} already exists in ${targetDir}.`;
    const fileSize = fileSizeBytes(targetPath);
    writeLocalModelInstallProgress('llamacpp', model, 'complete', 100, `${spec.fileName} already exists.`, fileSize, fileSize);
  }

  let latest = await discoverLocalRuntime('llamacpp', 8_000) || runtime;
  let startMessage = '';
  if (!latest.reachable && latest.binaryPaths.length && latest.modelFiles.length) {
    const started = await startLocalRuntime('llamacpp');
    latest = started.runtime;
    startMessage = started.message;
  }

  const installed = latest.modelFiles.some((file) => path.basename(file) === spec.fileName) || pathExists(targetPath);
  const fileSize = fileSizeBytes(targetPath);
  writeLocalModelInstallProgress(
    'llamacpp',
    model,
    installed ? 'complete' : 'error',
    100,
    installed ? `${spec.fileName} is installed.` : `${spec.fileName} download did not finish.`,
    fileSize,
    fileSize,
  );
  return {
    runtime: latest,
    model,
    installed,
    message: latest.reachable
      ? `${spec.fileName} is installed and llama.cpp is running.`
      : latest.binaryPaths.length
        ? `${spec.fileName} is installed. ${startMessage || 'Start llama.cpp to use it.'}`
        : `${spec.fileName} is installed. Install llama.cpp, then Cortex can start it.`,
    log,
  };
}

async function discoverRuntime(
  spec: RuntimeSpec,
  processList: string,
  timeoutMs: number,
): Promise<LocalRuntimeDiscovery> {
  const paths = spec.paths();
  const binaryPaths = unique([
    ...await findBinaries(spec.binaryNames),
    ...paths.binaries.filter(pathExists),
  ]);
  const appPaths = unique(paths.apps.filter(pathExists));
  const modelPaths = unique(paths.modelDirs.filter(pathExists));
  const modelFiles = spec.runtimeId === 'llamacpp'
    ? findModelFiles(modelPaths, 4)
    : [];
  const running = spec.processNames.some((name) => processList.includes(name));
  const probes = await Promise.all(spec.endpoints.map(async (baseUrl) => {
    const probe = await probeLocalEndpoint({ baseUrl, timeoutMs });
    return { ...probe, baseUrl: normalizeLocalBaseUrl(baseUrl) };
  }));
  const reachable = probes.find((probe) => probe.reachable);
  const baseUrl = reachable?.baseUrl || normalizeLocalBaseUrl(spec.endpoints[0]);
  const installed = Boolean(binaryPaths.length || appPaths.length);
  const canStart = startCapability(spec.runtimeId, binaryPaths, appPaths, modelFiles);
  let installProgress = readRuntimeInstallProgress(spec.runtimeId);
  if (
    installProgress
    && installProgress.phase !== 'complete'
    && installProgress.phase !== 'error'
    && (installed || reachable?.reachable === true)
  ) {
    writeRuntimeInstallProgress(spec.runtimeId, 'complete', 100, `${spec.label} is installed.`);
    installProgress = readRuntimeInstallProgress(spec.runtimeId);
  }
  let modelInstallProgress = readLocalModelInstallProgress(spec.runtimeId);
  const modelInstallProgressForCorrection = modelInstallProgress
    || readLocalModelInstallProgress(spec.runtimeId, { includeStale: true });
  if (
    modelInstallProgressForCorrection
    && spec.runtimeId !== 'openai-compatible'
    && modelInstallProgressForCorrection.phase !== 'complete'
    && localModelPresent(spec.runtimeId, modelInstallProgressForCorrection.model, reachable?.models || [], modelFiles)
  ) {
    writeLocalModelInstallProgress(
      spec.runtimeId,
      modelInstallProgressForCorrection.model,
      'complete',
      100,
      `${modelInstallProgressForCorrection.model} is installed.`,
    );
    modelInstallProgress = readLocalModelInstallProgress(spec.runtimeId);
  }

  return {
    runtimeId: spec.runtimeId,
    label: spec.label,
    platform: process.platform,
    installed,
    running: running || reachable?.reachable === true,
    reachable: reachable?.reachable === true,
    baseUrl,
    endpointCandidates: spec.endpoints.map(normalizeLocalBaseUrl),
    models: reachable?.models || [],
    binaryPaths,
    appPaths,
    modelPaths,
    modelFiles,
    ...canStart,
    ...(installProgress ? { installProgress } : {}),
    ...(modelInstallProgress ? { modelInstallProgress } : {}),
    error: reachable?.error,
  };
}

function startCapability(
  runtimeId: LocalLlmRuntime,
  binaryPaths: string[],
  appPaths: string[],
  modelFiles: string[],
): Pick<LocalRuntimeDiscovery, 'canStart' | 'startKind' | 'startLabel' | 'startHint'> {
  if (runtimeId === 'ollama') {
    if (appPaths.length) {
      return {
        canStart: true,
        startKind: 'open-app',
        startLabel: 'Start Ollama',
        startHint: 'Open the Ollama app and wait for its local API.',
      };
    }
    if (binaryPaths.length) {
      return {
        canStart: true,
        startKind: 'serve',
        startLabel: 'Start Ollama',
        startHint: 'Run ollama serve in the background.',
      };
    }
    return {
      canStart: false,
      startKind: 'manual',
      startLabel: 'Install Ollama',
      startHint: 'Install Ollama, then Cortex can start it for you.',
    };
  }

  if (runtimeId === 'lmstudio') {
    if (binaryPaths.length) {
      return {
        canStart: true,
        startKind: 'lms-server',
        startLabel: 'Start LM Studio server',
        startHint: 'Run lms server start on port 1234.',
      };
    }
    if (appPaths.length) {
      return {
        canStart: true,
        startKind: 'open-app',
        startLabel: 'Open LM Studio',
        startHint: 'Open LM Studio, then start the Local Server from the Developer tab.',
      };
    }
    return {
      canStart: false,
      startKind: 'manual',
      startLabel: 'Install LM Studio',
      startHint: 'Install LM Studio or its lms CLI, then start the local server.',
    };
  }

  if (runtimeId === 'llamacpp') {
    if (binaryPaths.length && modelFiles.length) {
      return {
        canStart: true,
        startKind: 'llama-server',
        startLabel: 'Start llama.cpp',
        startHint: 'Run llama-server with GPU acceleration when available, then fall back to CPU-safe mode if needed.',
      };
    }
    if (modelFiles.length) {
      return {
        canStart: false,
        startKind: 'manual',
        startLabel: 'Install llama-server',
        startHint: `Found ${modelFiles.length} GGUF model${modelFiles.length === 1 ? '' : 's'}, but llama-server is not installed.`,
      };
    }
    return {
      canStart: false,
      startKind: 'manual',
      startLabel: binaryPaths.length ? 'Install model' : 'Install llama.cpp',
      startHint: binaryPaths.length
        ? 'Install a default GGUF model, or add a .gguf model to ~/models or Downloads.'
        : 'Install llama-server and download a GGUF model.',
    };
  }

  return {
    canStart: false,
    startKind: 'manual',
    startLabel: 'Manual server',
    startHint: 'Start your OpenAI-compatible server manually, then enter its base URL.',
  };
}

function localModelPresent(
  runtimeId: LocalLlmRuntime,
  model: string,
  models: string[],
  modelFiles: string[],
): boolean {
  const wanted = model.trim().toLowerCase();
  if (!wanted) return false;
  if (runtimeId === 'llamacpp') {
    const spec = resolveLlamaCppModelSpec(model);
    if (spec) {
      return modelFiles.some((file) =>
        file.replace(/\\/g, '/').toLowerCase().endsWith(`/${spec.fileName.toLowerCase()}`)
      );
    }
    return Boolean(modelFiles.length);
  }
  if (runtimeId === 'lmstudio') {
    const withoutQuant = wanted.replace(/@.+$/, '');
    return models.some((item) => {
      const id = item.trim().toLowerCase();
      return id === wanted || id === withoutQuant || id.startsWith(`${withoutQuant}:`) || id.startsWith(`${withoutQuant}/`);
    });
  }
  if (runtimeId === 'ollama') {
    const withoutLatest = wanted.replace(/:latest$/, '');
    return models.some((item) => {
      const id = item.trim().toLowerCase();
      return id === wanted || id === withoutLatest || id.startsWith(`${withoutLatest}:`);
    });
  }
  return false;
}

async function startRuntimeProcess(runtime: LocalRuntimeDiscovery): Promise<string | null> {
  try {
    if (runtime.runtimeId === 'ollama') {
      if (runtime.appPaths.length && process.platform === 'darwin') {
        detach('open', [runtime.appPaths[0]]);
        return null;
      }
      if (runtime.appPaths.length && process.platform === 'win32') {
        detach(runtime.appPaths[0], []);
        return null;
      }
      const binary = runtime.binaryPaths[0] || 'ollama';
      detach(binary, ['serve']);
      return null;
    }

    if (runtime.runtimeId === 'lmstudio') {
      if (runtime.binaryPaths.length) {
        const startCommand = lmStudioStartCommand(runtime.binaryPaths[0]);
        if (!startCommand) return `Automatic LM Studio server start is not supported on ${process.platform}.`;
        detach(startCommand.command, startCommand.args, { logName: 'lm-studio-server' });
        return null;
      }
      if (runtime.appPaths.length && process.platform === 'darwin') {
        detach('open', [runtime.appPaths[0]]);
        return null;
      }
      if (runtime.appPaths.length && process.platform === 'win32') {
        detach(runtime.appPaths[0], []);
        return null;
      }
      if (runtime.appPaths.length) {
        detach(runtime.appPaths[0], []);
        return null;
      }
    }

    return `${runtime.label} cannot be started automatically. ${runtime.startHint}`;
  } catch (e) {
    return e instanceof Error ? e.message : `Could not start ${runtime.label}.`;
  }
}

function runtimeStartWaitMs(runtime: LocalRuntimeDiscovery): number {
  if (runtime.runtimeId === 'lmstudio') {
    return process.platform === 'win32' ? LM_STUDIO_WINDOWS_START_WAIT_MS : LM_STUDIO_START_WAIT_MS;
  }
  return runtime.runtimeId === 'llamacpp' ? LLAMA_CPP_START_WAIT_MS : START_WAIT_MS;
}

async function waitForRuntimeStart(
  runtimeId: LocalLlmRuntime,
  fallback: LocalRuntimeDiscovery,
  waitMs: number,
): Promise<LocalRuntimeDiscovery> {
  const deadline = Date.now() + waitMs;
  let latest = fallback;
  while (Date.now() < deadline) {
    await delay(750);
    const next = await discoverLocalRuntime(runtimeId, 2_000);
    if (next) latest = next;
    if (next?.reachable) return next;
  }
  return latest;
}

function runtimeStartFailureDetail(before: LocalRuntimeDiscovery, latest: LocalRuntimeDiscovery): string | null {
  if (before.runtimeId !== 'llamacpp') return null;
  if (latest.running || latest.reachable) return null;
  const tail = readRuntimeLogTail('llama-server.err.log', 8);
  if (!tail) return 'llama.cpp exited before its API became reachable.';
  return `llama.cpp exited before its API became reachable. Last log: ${tail}`;
}

function startLlamaCppProcess(runtime: LocalRuntimeDiscovery, mode: 'gpu' | 'cpu'): string | null {
  try {
    const binaryPath = runtime.binaryPaths[0];
    const modelPath = runtime.modelFiles[0];
    detach(binaryPath, llamaCppServerArgs(binaryPath, modelPath, mode), {
      cwd: path.dirname(binaryPath),
      logName: 'llama-server',
    });
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : `Could not start ${runtime.label}.`;
  }
}

function llamaCppServerArgs(binaryPath: string, modelPath: string, mode: 'gpu' | 'cpu'): string[] {
  const help = llamaCppHelp(binaryPath);
  const args = [
    '--model',
    modelPath,
    '--host',
    '127.0.0.1',
    '--port',
    '8080',
    '--ctx-size',
    LLAMA_CPP_CTX_SIZE,
  ];
  if (mode === 'gpu') {
    args.push(...supportedLlamaCppGpuArgs(help));
  } else {
    args.push(...supportedLlamaCppCpuArgs(help));
  }
  return args;
}

function supportedLlamaCppGpuArgs(help: string): string[] {
  const args: string[] = [];
  if (help.includes('--parallel')) args.push('--parallel', '1');
  if (help.includes('--gpu-layers')) {
    args.push('--gpu-layers', '999');
  } else if (help.includes('--n-gpu-layers')) {
    args.push('--n-gpu-layers', '999');
  }
  if (help.includes('--fit')) args.push('--fit', 'on');
  if (help.includes('--fit-ctx')) args.push('--fit-ctx', LLAMA_CPP_MIN_FIT_CTX_SIZE);
  return args;
}

function supportedLlamaCppCpuArgs(help: string): string[] {
  const args: string[] = [];
  if (help.includes('--device')) args.push('--device', 'none');
  if (help.includes('--gpu-layers')) {
    args.push('--gpu-layers', '0');
  } else if (help.includes('--n-gpu-layers')) {
    args.push('--n-gpu-layers', '0');
  }
  if (help.includes('--no-kv-offload')) args.push('--no-kv-offload');
  if (help.includes('--no-op-offload')) args.push('--no-op-offload');
  return args;
}

function llamaCppGpuAvailable(binaryPath: string): boolean {
  const help = llamaCppHelp(binaryPath);
  if (!help.includes('--list-devices') || (!help.includes('--gpu-layers') && !help.includes('--n-gpu-layers'))) {
    return false;
  }
  const devices = llamaCppDeviceList(binaryPath);
  return devices.split(/\r?\n/).some((line) => /^\s*\S+:\s+.+/.test(line));
}

function llamaCppHelp(binaryPath: string): string {
  try {
    return execFileSync(binaryPath, ['--help'], {
      encoding: 'utf8',
      timeout: LLAMA_CPP_HELP_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
  } catch (e) {
    if (typeof e === 'object' && e) {
      const { stdout, stderr } = e as { stdout?: unknown; stderr?: unknown };
      return `${bufferLikeToString(stdout)}\n${bufferLikeToString(stderr)}`;
    }
    return '';
  }
}

function llamaCppDeviceList(binaryPath: string): string {
  try {
    return execFileSync(binaryPath, ['--list-devices'], {
      encoding: 'utf8',
      timeout: LLAMA_CPP_DEVICE_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
  } catch (e) {
    if (typeof e === 'object' && e) {
      const { stdout, stderr } = e as { stdout?: unknown; stderr?: unknown };
      return `${bufferLikeToString(stdout)}\n${bufferLikeToString(stderr)}`;
    }
    return '';
  }
}

function bufferLikeToString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  return '';
}

async function startOllamaInstaller(): Promise<string | null> {
  try {
    if (process.platform === 'win32') {
      const winget = await findBinary('winget.exe') || await findBinary('winget');
      if (winget) {
        detachWingetInstall(winget, 'Ollama.Ollama', 'ollama-installer');
        return null;
      }
      detach('powershell.exe', [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        'irm https://ollama.com/install.ps1 | iex',
      ], { logName: 'ollama-installer' });
      return null;
    }

    if (process.platform === 'darwin') {
      detach('/bin/sh', ['-lc', ollamaDarwinInstaller(runtimeInstallProgressPath('ollama'))], { logName: 'ollama-installer' });
      return null;
    }

    if (process.platform === 'linux') {
      detach('/bin/sh', ['-lc', 'curl -fsSL https://ollama.com/install.sh | sh'], { logName: 'ollama-installer' });
      return null;
    }

    return 'Automatic Ollama installation is not supported on this platform.';
  } catch (e) {
    return e instanceof Error ? e.message : 'Could not start the Ollama installer.';
  }
}

async function startLmStudioInstaller(): Promise<string | null> {
  const unsupported = unsupportedOnThisMacReason('lmstudio');
  if (unsupported) return unsupported;
  try {
    const downloadUrl = lmStudioDownloadUrl();
    if (!downloadUrl) {
      return `Automatic LM Studio installation is not supported for ${process.platform} ${process.arch}.`;
    }
    const progressPath = runtimeInstallProgressPath('lmstudio');

    if (process.platform === 'win32') {
      const winget = await findBinary('winget.exe') || await findBinary('winget');
      detach('powershell.exe', [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        winget
          ? lmStudioWingetPowerShellInstaller(winget, downloadUrl, progressPath)
          : lmStudioPowerShellInstaller(downloadUrl, progressPath),
      ], { logName: 'lm-studio-installer' });
      return null;
    }

    if (process.platform === 'darwin') {
      detach('/bin/sh', ['-lc', lmStudioDarwinInstaller(downloadUrl, progressPath)], { logName: 'lm-studio-installer' });
      return null;
    }

    if (process.platform === 'linux') {
      detach('/bin/sh', ['-lc', lmStudioLinuxInstaller(downloadUrl, progressPath)], { logName: 'lm-studio-installer' });
      return null;
    }

    return 'Automatic LM Studio installation is not supported on this platform.';
  } catch (e) {
    return e instanceof Error ? e.message : 'Could not start the LM Studio installer.';
  }
}

async function startLlamaCppInstaller(): Promise<string | null> {
  try {
    if (process.platform === 'win32') {
      const winget = await findBinary('winget.exe') || await findBinary('winget');
      const assetPatterns = llamaCppReleaseAssetPatterns();
      if (!assetPatterns) return `Automatic llama.cpp installation is not supported for ${process.platform} ${process.arch}.`;
      const progressPath = runtimeInstallProgressPath('llamacpp');
      detachPowerShellScript(
        llamaCppPowerShellInstaller(assetPatterns, llamaCppBinDir(), progressPath, winget),
        'llamacpp-installer',
      );
      return null;
    }

    if (process.platform === 'darwin' || process.platform === 'linux') {
      const assetPatterns = llamaCppReleaseAssetPatterns();
      if (!assetPatterns) return `Automatic llama.cpp installation is not supported for ${process.platform} ${process.arch}.`;
      detach('/bin/sh', ['-lc', llamaCppShellInstaller(assetPatterns, llamaCppBinDir(), runtimeInstallProgressPath('llamacpp'))], { logName: 'llamacpp-installer' });
      return null;
    }

    return 'Automatic llama.cpp installation is not supported on this platform.';
  } catch (e) {
    return e instanceof Error ? e.message : 'Could not start the llama.cpp installer.';
  }
}

function runtimeDownloadUrl(runtimeId: LocalLlmRuntime): string | undefined {
  if (runtimeId === 'ollama') return OLLAMA_DOWNLOAD_URLS[process.platform] || OLLAMA_DOWNLOAD_URLS.default;
  if (runtimeId === 'lmstudio') return lmStudioDownloadUrl() || 'https://lmstudio.ai/download';
  if (runtimeId === 'llamacpp') return 'https://github.com/ggml-org/llama.cpp/releases';
  return undefined;
}

function detachWingetInstall(winget: string, packageId: string, logName: string): void {
  const command = [
    cmdArg(winget),
    'install',
    '--id',
    packageId,
    '--exact',
    '--source',
    'winget',
    '--accept-source-agreements',
    '--accept-package-agreements',
    '--silent',
  ].join(' ');
  detach('cmd.exe', ['/d', '/s', '/c', command], { logName });
}

function cmdArg(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function detach(command: string, args: string[], options: { cwd?: string; logName?: string } = {}): void {
  const stdio = options.logName ? openDetachedLogStdio(options.logName, command, args) : 'ignore';
  const child = spawn(command, args, {
    cwd: options.cwd,
    detached: process.platform !== 'win32',
    stdio,
    windowsHide: true,
  });
  child.once('error', () => {});
  child.unref();
  closeDetachedLogStdio(stdio);
}

function runOllamaPull(binary: string, model: string, signal?: AbortSignal): Promise<{ code: number | null; log: string }> {
  return new Promise((resolve) => {
    writeLocalModelInstallProgress('ollama', model, 'download', 0, `Downloading ${model}...`);
    const child = spawn(binary, ['pull', model], {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    let settled = false;
    const finish = (value: { code: number | null; log: string }) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      resolve(value);
    };
    const abort = () => {
      child.kill();
    };
    if (signal?.aborted) {
      child.kill();
    } else {
      signal?.addEventListener('abort', abort, { once: true });
    }
    const append = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > 80_000) output = output.slice(-80_000);
      const progress = parseCliDownloadProgress(output);
      if (progress) {
        writeLocalModelInstallProgress(
          'ollama',
          model,
          'download',
          progress.percent === null ? 0 : Math.min(95, progress.percent * 0.95),
          `Downloading ${model}...`,
          progress.downloadedBytes ?? undefined,
          progress.totalBytes ?? undefined,
        );
      }
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.once('error', (error) => {
      writeLocalModelInstallProgress('ollama', model, 'error', 100, error.message);
      finish({ code: null, log: error.message });
    });
    child.once('close', (code) => {
      if (code === 0) writeLocalModelInstallProgress('ollama', model, 'install', 98, `Finalizing ${model}...`);
      finish({ code, log: signal?.aborted ? 'Installation cancelled.' : cleanCliLog(output, 12) });
    });
  });
}

function runLmStudioModelCommand(
  binary: string,
  args: string[],
  model: string,
  action: 'download' | 'load',
  signal?: AbortSignal,
): Promise<{ code: number | null; log: string }> {
  return new Promise((resolve) => {
    writeLocalModelInstallProgress(
      'lmstudio',
      model,
      action === 'download' ? 'download' : 'load',
      action === 'download' ? 0 : 96,
      action === 'download' ? `Downloading ${model}...` : `Loading ${model}...`,
    );
    const child = spawn(binary, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let output = '';
    let settled = false;
    const finish = (value: { code: number | null; log: string }) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', abort);
      resolve(value);
    };
    const abort = () => {
      child.kill();
    };
    if (signal?.aborted) {
      child.kill();
    } else {
      signal?.addEventListener('abort', abort, { once: true });
    }
    const append = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > 80_000) output = output.slice(-80_000);
      const progress = parseCliDownloadProgress(output);
      if (progress) {
        writeLocalModelInstallProgress(
          'lmstudio',
          model,
          action === 'download' ? 'download' : 'load',
          action === 'download' && progress.percent !== null ? Math.min(95, progress.percent * 0.95) : 96,
          action === 'download' ? `Downloading ${model}...` : `Loading ${model}...`,
          progress.downloadedBytes ?? undefined,
          progress.totalBytes ?? undefined,
        );
      }
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.once('error', (error) => {
      writeLocalModelInstallProgress('lmstudio', model, 'error', 100, error.message);
      finish({ code: null, log: error.message });
    });
    child.once('close', (code) => {
      if (code === 0 && action === 'download') writeLocalModelInstallProgress('lmstudio', model, 'load', 96, `Loading ${model}...`);
      finish({ code, log: signal?.aborted ? 'Installation cancelled.' : cleanCliLog(output, 12) });
    });
  });
}

const GGUF_ORIGIN_LABELS: Record<GgufOrigin, string> = {
  'hf-cache': 'the shared Hugging Face cache',
  ollama: 'an Ollama model already on this Mac',
  lmstudio: "LM Studio's model folder",
  download: 'Hugging Face',
};

// Security refusals must surface; only transport/metadata trouble may fall back.
const NO_FALLBACK_CODES = new Set(['download_digest_mismatch', 'download_host_rejected', 'download_cancelled', 'download_size_mismatch']);

/**
 * Shared-store path first (lib/models/gguf-reuse): hard-link a copy that is
 * already on disk, or download once into the shared Hugging Face cache with
 * sha256 verification. Falls back to the direct download only when the file
 * is not a Hugging Face resolve URL or the bytes cannot be linked.
 */
async function provideLlamaCppModel(
  spec: { url: string; fileName: string },
  targetPath: string,
  model: string,
  signal?: AbortSignal,
): Promise<{ ok: boolean; log: string }> {
  const source = ggufSourceFromUrl(spec.url);
  if (source) {
    let lastProgressAt = 0;
    try {
      writeLocalModelInstallProgress('llamacpp', model, 'download', 0, `Looking for ${spec.fileName} on this Mac...`);
      const provided = await provideGgufForLlamaCpp({
        source,
        targetPath,
        signal,
        onProgress: (bytesDone, bytesTotal) => {
          const now = Date.now();
          if (now - lastProgressAt < 500 && bytesDone !== bytesTotal) return;
          lastProgressAt = now;
          const percent = bytesTotal ? Math.min(95, (bytesDone / bytesTotal) * 95) : 0;
          writeLocalModelInstallProgress('llamacpp', model, 'download', percent, `Downloading ${spec.fileName}...`, bytesDone, bytesTotal ?? undefined);
        },
      });
      if (provided) {
        return {
          ok: true,
          log: provided.origin === 'download'
            ? `Downloaded ${spec.fileName} into the shared Hugging Face cache and linked it into ${path.dirname(targetPath)}.`
            : `Reused ${spec.fileName} from ${GGUF_ORIGIN_LABELS[provided.origin]}; nothing was downloaded.`,
        };
      }
    } catch (e) {
      if (signal?.aborted) return { ok: false, log: 'Installation cancelled.' };
      if (e instanceof ModelDownloadError && NO_FALLBACK_CODES.has(e.code)) return { ok: false, log: e.message };
      console.warn('[local-llm] shared GGUF path failed; using direct download', {
        model,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return downloadLlamaCppModel(spec.url, targetPath, model, signal);
}

async function downloadLlamaCppModel(url: string, targetPath: string, model: string, signal?: AbortSignal): Promise<{ ok: boolean; log: string }> {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  try {
    if (signal?.aborted) throw new Error('Installation cancelled.');
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Cortex' },
      signal,
    });
    if (!res.ok || !res.body) {
      return {
        ok: false,
        log: `Download failed with HTTP ${res.status}.`,
      };
    }
    const totalBytes = parseContentLength(res.headers.get('content-length'));
    let downloadedBytes = 0;
    let lastProgressAt = 0;
    writeLocalModelInstallProgress('llamacpp', model, 'download', 0, `Downloading ${path.basename(targetPath)}...`, 0, totalBytes);
    const tracker = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        downloadedBytes += chunk.length;
        const now = Date.now();
        if (now - lastProgressAt >= 500 || (totalBytes && downloadedBytes >= totalBytes)) {
          const percent = totalBytes ? Math.min(95, (downloadedBytes / totalBytes) * 95) : 0;
          writeLocalModelInstallProgress(
            'llamacpp',
            model,
            'download',
            percent,
            `Downloading ${path.basename(targetPath)}...`,
            downloadedBytes,
            totalBytes,
          );
          lastProgressAt = now;
        }
        callback(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(res.body as any), tracker, fs.createWriteStream(tmpPath), { signal });
    writeLocalModelInstallProgress(
      'llamacpp',
      model,
      'install',
      96,
      `Installing ${path.basename(targetPath)}...`,
      downloadedBytes,
      totalBytes,
    );
    await fs.promises.rename(tmpPath, targetPath);
    return {
      ok: true,
      log: `Downloaded ${path.basename(targetPath)} to ${path.dirname(targetPath)}.`,
    };
  } catch (e) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Best-effort cleanup for interrupted downloads.
    }
    return {
      ok: false,
      log: e instanceof Error ? e.message : `Could not download ${path.basename(targetPath)}.`,
    };
  }
}

function cancelledModelInstallResult(
  runtimeId: Exclude<LocalLlmRuntime, 'openai-compatible'>,
  model: string,
): LocalModelInstallResult {
  return {
    runtime: manualRuntime(runtimeId),
    model,
    installed: false,
    message: 'Installation cancelled.',
  };
}

function resolveLlamaCppModelSpec(model: string): { url: string; fileName: string } | null {
  const known = LLAMA_CPP_DEFAULT_MODELS[model];
  if (known) return known;

  let url: URL;
  try {
    url = new URL(model);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'huggingface.co') return null;
  if (!url.pathname.includes('/resolve/')) return null;
  const fileName = decodeURIComponent(url.pathname.split('/').pop() || '').trim();
  if (!isSafeGgufFileName(fileName)) return null;
  url.hash = '';
  return {
    url: url.toString(),
    fileName,
  };
}

function isSafeGgufFileName(fileName: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._@+-]*\.gguf$/i.test(fileName) && !fileName.includes('..');
}

function parseCliDownloadProgress(output: string): {
  percent: number | null;
  downloadedBytes: number | null;
  totalBytes: number | null;
} | null {
  const clean = output
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '\n');
  const line = clean
    .split(/\n+/)
    .map((item) => item.trim())
    .reverse()
    .find((item) => /%|[0-9.]+\s*(?:B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)/i.test(item));
  if (!line) return null;

  const percentMatch = line.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
  let percent = percentMatch ? Number(percentMatch[1]) : null;
  const pairMatch = line.match(/([0-9.]+)\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)\s*\/\s*([0-9.]+)\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)/i);
  let downloadedBytes = pairMatch ? parseByteAmount(pairMatch[1], pairMatch[2]) : null;
  let totalBytes = pairMatch ? parseByteAmount(pairMatch[3], pairMatch[4]) : null;

  if (!pairMatch) {
    const sizes = Array.from(line.matchAll(/([0-9.]+)\s*(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)/gi))
      .map((match) => parseByteAmount(match[1], match[2]))
      .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
    if (sizes.length >= 2) {
      downloadedBytes = sizes[0];
      totalBytes = sizes[1];
    } else if (sizes.length === 1) {
      totalBytes = sizes[0];
    }
  }

  if ((percent === null || !Number.isFinite(percent)) && downloadedBytes !== null && totalBytes !== null && totalBytes > 0) {
    percent = (downloadedBytes / totalBytes) * 100;
  }
  if (downloadedBytes === null && percent !== null && totalBytes !== null && totalBytes > 0) {
    downloadedBytes = (Math.max(0, Math.min(100, percent)) / 100) * totalBytes;
  }
  if (percent === null && downloadedBytes === null && totalBytes === null) return null;
  return {
    percent: percent === null || !Number.isFinite(percent) ? null : Math.max(0, Math.min(100, percent)),
    downloadedBytes,
    totalBytes,
  };
}

function parseByteAmount(value: string, unit: string): number | null {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  const normalized = unit.toLowerCase();
  const power = normalized === 'b'
    ? 0
    : normalized.startsWith('k')
      ? 1
      : normalized.startsWith('m')
        ? 2
        : normalized.startsWith('g')
          ? 3
          : normalized.startsWith('t')
            ? 4
            : 0;
  return Math.round(amount * (1024 ** power));
}

function parseContentLength(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function cleanCliLog(output: string, maxLines: number): string {
  return output
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '\n')
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-maxLines)
    .join(' ');
}

function openDetachedLogStdio(logName: string, command: string, args: string[]): ['ignore', number, number] {
  const logDir = runtimeLogDir();
  fs.mkdirSync(logDir, { recursive: true });
  const outPath = path.join(logDir, `${logName}.out.log`);
  const errPath = path.join(logDir, `${logName}.err.log`);
  const header = `\n[${new Date().toISOString()}] ${command} ${args.map(shellArgForLog).join(' ')}\n`;
  fs.appendFileSync(outPath, header);
  fs.appendFileSync(errPath, header);
  return ['ignore', fs.openSync(outPath, 'a'), fs.openSync(errPath, 'a')];
}

function closeDetachedLogStdio(stdio: 'ignore' | ['ignore', number, number]): void {
  if (stdio === 'ignore') return;
  for (const fd of [stdio[1], stdio[2]]) {
    try {
      fs.closeSync(fd);
    } catch {
      // The child process already received its handles.
    }
  }
}

function detachPowerShellScript(script: string, logName: string): void {
  const logDir = runtimeLogDir();
  fs.mkdirSync(logDir, { recursive: true });
  const scriptPath = path.join(logDir, `${logName}-${Date.now()}.ps1`);
  fs.writeFileSync(scriptPath, script, 'utf8');
  detach('powershell.exe', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
  ], { logName });
}

function shellArgForLog(value: string): string {
  return /\s/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

function runtimeLogDir(): string {
  return path.join(appDataDir(), 'Cortex', 'logs');
}

function runtimeInstallProgressPath(runtimeId: LocalLlmRuntime): string {
  return path.join(runtimeLogDir(), `${runtimeId}-install-progress.json`);
}

function localModelInstallProgressPath(runtimeId: LocalLlmRuntime): string {
  return path.join(runtimeLogDir(), `${runtimeId}-model-install-progress.json`);
}

function writeRuntimeInstallProgress(
  runtimeId: LocalLlmRuntime,
  phase: LocalRuntimeInstallProgress['phase'],
  percent: number,
  message?: string,
  downloadedBytes?: number,
  totalBytes?: number,
): void {
  try {
    const now = Date.now();
    const existing = readRuntimeInstallProgress(runtimeId, { includeStale: true });
    const payload: LocalRuntimeInstallProgress = {
      runtimeId,
      phase,
      percent: clampInstallPercent(percent),
      ...(typeof downloadedBytes === 'number' && Number.isFinite(downloadedBytes) ? { downloadedBytes } : {}),
      ...(typeof totalBytes === 'number' && Number.isFinite(totalBytes) ? { totalBytes } : {}),
      ...(message ? { message } : {}),
      startedAt: phase === 'starting' ? now : existing?.startedAt || now,
      updatedAt: now,
    };
    fs.mkdirSync(runtimeLogDir(), { recursive: true });
    fs.writeFileSync(runtimeInstallProgressPath(runtimeId), JSON.stringify(payload), 'utf8');
  } catch {
    // Progress is best-effort and must never block installation.
  }
}

function writeLocalModelInstallProgress(
  runtimeId: Exclude<LocalLlmRuntime, 'openai-compatible'>,
  model: string,
  phase: LocalModelInstallProgress['phase'],
  percent: number,
  message?: string,
  downloadedBytes?: number,
  totalBytes?: number,
): void {
  try {
    const now = Date.now();
    const existing = readLocalModelInstallProgress(runtimeId, { includeStale: true });
    const payload: LocalModelInstallProgress = {
      runtimeId,
      model,
      phase,
      percent: clampInstallPercent(percent),
      ...(typeof downloadedBytes === 'number' && Number.isFinite(downloadedBytes) ? { downloadedBytes } : {}),
      ...(typeof totalBytes === 'number' && Number.isFinite(totalBytes) ? { totalBytes } : {}),
      ...(message ? { message } : {}),
      startedAt: existing?.model === model ? existing.startedAt : now,
      updatedAt: now,
    };
    fs.mkdirSync(runtimeLogDir(), { recursive: true });
    fs.writeFileSync(localModelInstallProgressPath(runtimeId), JSON.stringify(payload), 'utf8');
  } catch {
    // Progress is best-effort and must never block model installation.
  }
}

function readLocalModelInstallProgress(
  runtimeId: LocalLlmRuntime,
  options: { includeStale?: boolean } = {},
): LocalModelInstallProgress | null {
  if (runtimeId === 'openai-compatible') return null;
  try {
    const raw = fs.readFileSync(localModelInstallProgressPath(runtimeId), 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw) as Partial<LocalModelInstallProgress>;
    if (!parsed || parsed.runtimeId !== runtimeId || typeof parsed.model !== 'string' || typeof parsed.percent !== 'number') return null;
    if (!isModelInstallProgressPhase(parsed.phase)) return null;
    const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
    const startedAt = typeof parsed.startedAt === 'number' ? parsed.startedAt : updatedAt;
    const now = Date.now();
    const done = parsed.phase === 'complete' || parsed.phase === 'error';
    const staleMs = done ? INSTALL_PROGRESS_DONE_STALE_MS : INSTALL_PROGRESS_STALE_MS;
    if (!options.includeStale && (!updatedAt || now - updatedAt > staleMs)) return null;
    return {
      runtimeId,
      model: parsed.model,
      phase: parsed.phase,
      percent: clampInstallPercent(parsed.percent),
      ...(typeof parsed.downloadedBytes === 'number' ? { downloadedBytes: parsed.downloadedBytes } : {}),
      ...(typeof parsed.totalBytes === 'number' ? { totalBytes: parsed.totalBytes } : {}),
      ...(typeof parsed.message === 'string' ? { message: parsed.message } : {}),
      startedAt,
      updatedAt,
    };
  } catch {
    return null;
  }
}

function readRuntimeInstallProgress(
  runtimeId: LocalLlmRuntime,
  options: { includeStale?: boolean } = {},
): LocalRuntimeInstallProgress | null {
  try {
    const raw = fs.readFileSync(runtimeInstallProgressPath(runtimeId), 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw) as Partial<LocalRuntimeInstallProgress>;
    if (!parsed || parsed.runtimeId !== runtimeId || typeof parsed.percent !== 'number') return null;
    if (!isInstallProgressPhase(parsed.phase)) return null;
    const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0;
    const startedAt = typeof parsed.startedAt === 'number' ? parsed.startedAt : updatedAt;
    const now = Date.now();
    const done = parsed.phase === 'complete' || parsed.phase === 'error';
    const staleMs = done ? INSTALL_PROGRESS_DONE_STALE_MS : INSTALL_PROGRESS_STALE_MS;
    if (!options.includeStale && (!updatedAt || now - updatedAt > staleMs)) return null;
    return {
      runtimeId,
      phase: parsed.phase,
      percent: clampInstallPercent(parsed.percent),
      ...(typeof parsed.downloadedBytes === 'number' ? { downloadedBytes: parsed.downloadedBytes } : {}),
      ...(typeof parsed.totalBytes === 'number' ? { totalBytes: parsed.totalBytes } : {}),
      ...(typeof parsed.message === 'string' ? { message: parsed.message } : {}),
      startedAt,
      updatedAt,
    };
  } catch {
    return null;
  }
}

function isInstallProgressPhase(value: unknown): value is LocalRuntimeInstallProgress['phase'] {
  return value === 'starting' || value === 'download' || value === 'install' || value === 'complete' || value === 'error';
}

function isModelInstallProgressPhase(value: unknown): value is LocalModelInstallProgress['phase'] {
  return value === 'starting' || value === 'download' || value === 'install' || value === 'load' || value === 'complete' || value === 'error';
}

function clampInstallPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value * 10) / 10));
}

function readRuntimeLogTail(fileName: string, maxLines: number): string {
  try {
    const text = fs.readFileSync(path.join(runtimeLogDir(), fileName), 'utf8');
    return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(-maxLines).join(' ');
  } catch {
    return '';
  }
}

function ollamaPaths() {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return {
      binaries: [
        '/opt/homebrew/bin/ollama',
        '/usr/local/bin/ollama',
        '/Applications/Ollama.app/Contents/Resources/ollama',
        path.join(home, 'Applications', 'Ollama.app', 'Contents', 'Resources', 'ollama'),
      ],
      apps: [
        '/Applications/Ollama.app',
        path.join(home, 'Applications', 'Ollama.app'),
      ],
      modelDirs: [path.join(home, '.ollama', 'models')],
    };
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    return {
      binaries: [
        path.join(localAppData, 'Programs', 'Ollama', 'ollama.exe'),
        path.join(localAppData, 'Ollama', 'ollama.exe'),
        path.join(programFiles, 'Ollama', 'ollama.exe'),
      ],
      apps: [
        path.join(localAppData, 'Programs', 'Ollama', 'Ollama.exe'),
        path.join(localAppData, 'Ollama', 'Ollama.exe'),
        path.join(programFiles, 'Ollama', 'Ollama.exe'),
      ],
      modelDirs: [path.join(home, '.ollama', 'models')],
    };
  }
  return {
    binaries: [
      '/usr/bin/ollama',
      '/usr/local/bin/ollama',
      '/snap/bin/ollama',
      path.join(home, '.local', 'bin', 'ollama'),
    ],
    apps: [],
    modelDirs: [
      path.join(home, '.ollama', 'models'),
      '/usr/share/ollama/.ollama/models',
      '/var/lib/ollama/.ollama/models',
    ],
  };
}

function lmStudioPaths() {
  const home = os.homedir();
  if (process.platform === 'darwin') {
    return {
      binaries: [
        '/opt/homebrew/bin/lms',
        '/usr/local/bin/lms',
        path.join(home, '.lmstudio', 'bin', 'lms'),
        '/Applications/LM Studio.app/Contents/Resources/app/.webpack/lms',
        path.join(home, 'Applications', 'LM Studio.app', 'Contents', 'Resources', 'app', '.webpack', 'lms'),
      ],
      apps: [
        '/Applications/LM Studio.app',
        path.join(home, 'Applications', 'LM Studio.app'),
      ],
      modelDirs: [
        path.join(home, '.lmstudio', 'models'),
        path.join(home, 'Library', 'Application Support', 'LM Studio', 'models'),
        path.join(home, '.cache', 'lm-studio', 'models'),
      ],
    };
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    return {
      binaries: [
        path.join(home, '.lmstudio', 'bin', 'lms.exe'),
        path.join(localAppData, 'Programs', 'LM Studio', 'resources', 'app', 'bin', 'lms.exe'),
        path.join(localAppData, 'Programs', 'LM Studio', 'resources', 'app', '.webpack', 'lms.exe'),
      ],
      apps: [
        path.join(localAppData, 'Programs', 'LM Studio', 'LM Studio.exe'),
        path.join(programFiles, 'LM Studio', 'LM Studio.exe'),
      ],
      modelDirs: [
        path.join(home, '.lmstudio', 'models'),
        path.join(localAppData, 'LM Studio', 'models'),
      ],
    };
  }
  return {
    binaries: [
      '/usr/bin/lms',
      '/usr/local/bin/lms',
      path.join(home, '.lmstudio', 'bin', 'lms'),
      path.join(home, '.local', 'bin', 'lms'),
      path.join(home, '.local', 'bin', 'lm-studio-lms'),
    ],
    apps: [
      '/usr/bin/lm-studio',
      '/usr/local/bin/lm-studio',
      path.join(home, '.local', 'bin', 'lm-studio'),
    ],
    modelDirs: [
      path.join(home, '.lmstudio', 'models'),
      path.join(home, '.cache', 'lm-studio', 'models'),
    ],
  };
}

function llamaCppPaths() {
  const home = os.homedir();
  const binName = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  const appLocalBin = path.join(llamaCppBinDir(), binName);
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const wingetPackages = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    return {
      binaries: [
        appLocalBin,
        path.join(localAppData, 'Microsoft', 'WinGet', 'Links', binName),
        path.join(localAppData, 'llama.cpp', binName),
        path.join(programFiles, 'llama.cpp', binName),
        ...findNestedFiles(wingetPackages, binName, 5, 8),
      ],
      apps: [],
      modelDirs: [
        path.join(home, 'models'),
        path.join(home, 'Downloads'),
        path.join(home, '.cache', 'llama.cpp'),
      ],
    };
  }
  return {
    binaries: [
      appLocalBin,
      `/usr/bin/${binName}`,
      `/usr/local/bin/${binName}`,
      `/opt/homebrew/bin/${binName}`,
      path.join(home, '.local', 'bin', binName),
    ],
    apps: [],
    modelDirs: [
      path.join(home, 'models'),
      path.join(home, 'Downloads'),
      path.join(home, '.cache', 'llama.cpp'),
    ],
  };
}

function appDataDir(): string {
  const home = os.homedir();
  if (process.platform === 'win32') return process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support');
  return process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
}

function llamaCppBinDir(): string {
  return path.join(appDataDir(), 'Cortex', 'runtimes', 'llama.cpp', 'bin');
}

function llamaCppDefaultModelDir(): string {
  return path.join(os.homedir(), 'models');
}

function llamaCppReleaseAssetPatterns(): string[] | null {
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : null;
  if (!arch) return null;
  if (process.platform === 'win32') {
    return [
      `llama-*-bin-win-cpu-${arch}.zip`,
      `llama-*-bin-win-vulkan-${arch}.zip`,
      `llama-*-bin-win-openvino-*-${arch}.zip`,
      `llama-*-bin-win-sycl-*-${arch}.zip`,
      `llama-*-bin-win-hip-*-${arch}.zip`,
      `llama-*-bin-win-cuda-*-${arch}.zip`,
    ];
  }
  if (process.platform === 'darwin') return [`llama-[^/"]*-bin-macos-${arch}\\.tar\\.gz`];
  if (process.platform === 'linux') {
    return [
      `llama-[^/"]*-bin-ubuntu-${arch}\\.tar\\.gz`,
      `llama-[^/"]*-bin-ubuntu[^/"]*-${arch}\\.tar\\.gz`,
    ];
  }
  return null;
}

function lmStudioDownloadUrl(): string | null {
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'x64' : null;
  if (!arch) return null;
  if (process.platform === 'darwin') {
    return arch === 'arm64' ? `${LM_STUDIO_DOWNLOAD_BASE_URL}/darwin/arm64?format=dmg` : null;
  }
  if (process.platform === 'win32') return `${LM_STUDIO_DOWNLOAD_BASE_URL}/win32/${arch}`;
  if (process.platform === 'linux') return `${LM_STUDIO_DOWNLOAD_BASE_URL}/linux/${arch}?format=AppImage`;
  return null;
}

function lmStudioStartCommand(preferredLms: string): { command: string; args: string[] } | null {
  if (process.platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        lmStudioWindowsHeadlessStartScript(preferredLms),
      ],
    };
  }
  if (process.platform === 'darwin' || process.platform === 'linux') {
    return {
      command: '/bin/sh',
      args: ['-lc', lmStudioUnixHeadlessStartScript(preferredLms)],
    };
  }
  return null;
}

function lmStudioUnixHeadlessStartScript(preferredLms: string): string {
  const headlessLms = path.join(os.homedir(), '.lmstudio', 'bin', 'lms');
  return [
    'set -eu',
    `preferred_lms=${shSingleQuote(preferredLms)}`,
    `headless_lms=${shSingleQuote(headlessLms)}`,
    `installer_url=${shSingleQuote(LM_STUDIO_HEADLESS_INSTALL_SH_URL)}`,
    'export LMS_NO_MODIFY_PATH=1',
    'export INSTALLER_NO_MODIFY_PATH=1',
    'export LMS_PRINT_QUIET=1',
    'export INSTALLER_PRINT_QUIET=1',
    'if [ ! -x "$headless_lms" ]; then',
    '  curl -fsSL "$installer_url" | sh -s -- --quiet --no-modify-path',
    'fi',
    'lms_bin="$headless_lms"',
    'if [ ! -x "$lms_bin" ] && [ -x "$preferred_lms" ]; then lms_bin="$preferred_lms"; fi',
    'if [ ! -x "$lms_bin" ]; then echo "LM Studio lms CLI was not found after installation." >&2; exit 1; fi',
    '"$lms_bin" daemon up',
    '"$lms_bin" server start --port 1234 --bind 127.0.0.1',
  ].join('\n');
}

function lmStudioWindowsHeadlessStartScript(preferredLms: string): string {
  const headlessLms = path.join(os.homedir(), '.lmstudio', 'bin', 'lms.exe');
  return [
    '$ErrorActionPreference = "Stop"',
    `$preferredLms = ${psSingleQuote(preferredLms)}`,
    `$headlessLms = ${psSingleQuote(headlessLms)}`,
    `$installerUrl = ${psSingleQuote(LM_STUDIO_HEADLESS_INSTALL_PS_URL)}`,
    '$env:LMS_NO_MODIFY_PATH = "1"',
    '$env:INSTALLER_NO_MODIFY_PATH = "1"',
    '$env:LMS_PRINT_QUIET = "1"',
    '$env:INSTALLER_PRINT_QUIET = "1"',
    'if (-not (Test-Path -LiteralPath $headlessLms)) {',
    '  Invoke-Expression (Invoke-RestMethod -Uri $installerUrl)',
    '}',
    '$lms = $headlessLms',
    'if (-not (Test-Path -LiteralPath $lms) -and (Test-Path -LiteralPath $preferredLms)) { $lms = $preferredLms }',
    'if (-not (Test-Path -LiteralPath $lms)) { throw "LM Studio lms CLI was not found after installation." }',
    '& $lms daemon up',
    '& $lms server start --port 1234 --bind 127.0.0.1',
  ].join('\n');
}

function lmStudioWingetPowerShellInstaller(winget: string, downloadUrl: string, progressPath: string): string {
  return [
    '$ErrorActionPreference = "Stop"',
    ...powerShellInstallProgressHelpers('lmstudio', progressPath),
    'try {',
    `$winget = ${psSingleQuote(winget)}`,
    `$downloadUrl = ${psSingleQuote(downloadUrl)}`,
    '$total = Get-CortexContentLength $downloadUrl',
    '$installerCache = Join-Path $env:LOCALAPPDATA "lm-studio-updater\\installer.exe"',
    'Remove-Item -LiteralPath $installerCache -Force -ErrorAction SilentlyContinue',
    'Write-CortexInstallProgress "download" 0 0 $total "Downloading LM Studio"',
    '$wingetArgs = @("install", "--id", "ElementLabs.LMStudio", "--exact", "--source", "winget", "--accept-source-agreements", "--accept-package-agreements", "--silent", "--disable-interactivity")',
    '$process = Start-Process -FilePath $winget -ArgumentList $wingetArgs -PassThru -WindowStyle Hidden',
    'while (-not $process.HasExited) {',
    '  $downloaded = 0',
    '  if (Test-Path -LiteralPath $installerCache) { $downloaded = (Get-Item -LiteralPath $installerCache).Length }',
    '  $percent = if ($total -and $total -gt 0 -and $downloaded -gt 0) { [math]::Min(95.0, (([double]$downloaded / [double]$total) * 95.0)) } else { 0 }',
    '  Write-CortexInstallProgress "download" $percent $downloaded $total "Downloading LM Studio"',
    '  Start-Sleep -Milliseconds 700',
    '}',
    '$process.WaitForExit()',
    'if ($process.ExitCode -ne 0) { throw "winget install failed with exit code $($process.ExitCode)" }',
    '$downloaded = if (Test-Path -LiteralPath $installerCache) { (Get-Item -LiteralPath $installerCache).Length } else { $null }',
    'Write-CortexInstallProgress "install" 98 $downloaded $total "Installing LM Studio"',
    ...lmStudioWindowsStartLines().map((line) => `  ${line}`),
    'Write-CortexInstallProgress "complete" 100 $downloaded $total "LM Studio is installed"',
    '} catch {',
    '  Write-CortexInstallProgress "error" 100 $null $null $_.Exception.Message',
    '  throw',
    '}',
  ].join('\n');
}

function lmStudioPowerShellInstaller(downloadUrl: string, progressPath: string): string {
  return [
    '$ErrorActionPreference = "Stop"',
    ...powerShellInstallProgressHelpers('lmstudio', progressPath),
    'try {',
    `$downloadUrl = ${psSingleQuote(downloadUrl)}`,
    '$tmpDir = Join-Path ([IO.Path]::GetTempPath()) ("cortex-lmstudio-" + [guid]::NewGuid().ToString("N"))',
    'New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null',
    'try {',
    '  $installer = Join-Path $tmpDir "LM-Studio.exe"',
    '  Invoke-CortexTrackedDownload $downloadUrl $installer "LM Studio"',
    '  $total = if (Test-Path -LiteralPath $installer) { (Get-Item -LiteralPath $installer).Length } else { $null }',
    '  Write-CortexInstallProgress "install" 96 $total $total "Installing LM Studio"',
    '  $process = Start-Process -FilePath $installer -ArgumentList "/S" -Wait -PassThru',
    '  if ($process.ExitCode -ne 0) { Start-Process -FilePath $installer -Wait }',
    ...lmStudioWindowsStartLines().map((line) => `  ${line}`),
    '  Write-CortexInstallProgress "complete" 100 $total $total "LM Studio is installed"',
    '} finally {',
    '  Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue',
    '}',
    '} catch {',
    '  Write-CortexInstallProgress "error" 100 $null $null $_.Exception.Message',
    '  throw',
    '}',
  ].join('\n');
}

function lmStudioWindowsStartLines(): string[] {
  return [
    '$candidatePaths = @(',
    '  (Join-Path $env:LOCALAPPDATA "Programs\\LM Studio\\LM Studio.exe"),',
    '  (Join-Path $env:ProgramFiles "LM Studio\\LM Studio.exe")',
    ')',
    '$app = $candidatePaths | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1',
    'if ($app) { Start-Process -FilePath $app }',
  ];
}

function ollamaDarwinInstaller(progressPath: string): string {
  const appDir = path.join(os.homedir(), 'Applications');
  return [
    'set -eu',
    ...shellInstallProgressHelpers('ollama', progressPath, 'Ollama'),
    `app_dir=${shSingleQuote(appDir)}`,
    `download_url=${shSingleQuote(OLLAMA_DARWIN_ZIP_URL)}`,
    'tmp_dir="$(mktemp -d)"',
    'cleanup() { status=$?; report_failed_exit "$status"; rm -rf "$tmp_dir"; }',
    'trap cleanup EXIT',
    'mkdir -p "$app_dir"',
    'zip="$tmp_dir/Ollama-darwin.zip"',
    'tracked_curl_download "$download_url" "$zip" "Ollama"',
    'write_progress install 96 "$(file_size "$zip")" "$(file_size "$zip")" "Installing Ollama"',
    'ditto -x -k "$zip" "$tmp_dir"',
    'if [ ! -d "$tmp_dir/Ollama.app" ]; then echo "Ollama.app was not found in the downloaded archive." >&2; exit 1; fi',
    'rm -rf "$app_dir/Ollama.app"',
    'mv "$tmp_dir/Ollama.app" "$app_dir/Ollama.app"',
    'open "$app_dir/Ollama.app" --args hidden',
    'write_progress complete 100 "$(file_size "$zip")" "$(file_size "$zip")" "Ollama is installed"',
  ].join('\n');
}

function lmStudioDarwinInstaller(downloadUrl: string, progressPath: string): string {
  const appDir = path.join(os.homedir(), 'Applications');
  return [
    'set -eu',
    ...shellInstallProgressHelpers('lmstudio', progressPath, 'LM Studio'),
    `download_url=${shSingleQuote(downloadUrl)}`,
    `app_dir=${shSingleQuote(appDir)}`,
    'tmp_dir="$(mktemp -d)"',
    'mount_dir="$tmp_dir/mount"',
    'mounted=0',
    // Stage the copy next to the final destination (same volume, so the later
    // `mv` is an atomic rename) instead of ditto-ing straight into
    // "LM Studio.app". Otherwise the app bundle exists half-copied for the whole
    // multi-GB copy, and the 1s status poll launches the damaged bundle.
    'staging="$app_dir/.cortex-lmstudio-staging-$$"',
    'cleanup() {',
    '  status=$?',
    '  report_failed_exit "$status"',
    '  if [ "$mounted" = "1" ]; then hdiutil detach "$mount_dir" -quiet >/dev/null 2>&1 || true; fi',
    '  rm -rf "$tmp_dir" "$staging"',
    '}',
    'trap cleanup EXIT',
    'mkdir -p "$app_dir" "$mount_dir"',
    'dmg="$tmp_dir/LM-Studio.dmg"',
    'tracked_curl_download "$download_url" "$dmg" "LM Studio"',
    'write_progress install 96 "$(file_size "$dmg")" "$(file_size "$dmg")" "Installing LM Studio"',
    'hdiutil attach "$dmg" -nobrowse -quiet -mountpoint "$mount_dir"',
    'mounted=1',
    'src_app="$(find "$mount_dir" -maxdepth 1 -type d -name "LM Studio.app" | head -n 1)"',
    'if [ -z "$src_app" ]; then echo "LM Studio.app was not found in the downloaded DMG." >&2; exit 1; fi',
    'rm -rf "$staging"',
    'ditto "$src_app" "$staging"',
    'xattr -dr com.apple.quarantine "$staging" >/dev/null 2>&1 || true',
    'rm -rf "$app_dir/LM Studio.app"',
    'mv "$staging" "$app_dir/LM Studio.app"',
    'open "$app_dir/LM Studio.app"',
    'write_progress complete 100 "$(file_size "$dmg")" "$(file_size "$dmg")" "LM Studio is installed"',
  ].join('\n');
}

function lmStudioLinuxInstaller(downloadUrl: string, progressPath: string): string {
  const installDir = path.join(os.homedir(), '.local', 'bin');
  const desktopDir = path.join(os.homedir(), '.local', 'share', 'applications');
  return [
    'set -eu',
    ...shellInstallProgressHelpers('lmstudio', progressPath, 'LM Studio'),
    `download_url=${shSingleQuote(downloadUrl)}`,
    `install_dir=${shSingleQuote(installDir)}`,
    `desktop_dir=${shSingleQuote(desktopDir)}`,
    'tmp_dir="$(mktemp -d)"',
    'cleanup() { status=$?; report_failed_exit "$status"; rm -rf "$tmp_dir"; }',
    'trap cleanup EXIT',
    'mkdir -p "$install_dir" "$desktop_dir"',
    'appimage_tmp="$tmp_dir/LM-Studio.AppImage"',
    'appimage="$install_dir/lm-studio"',
    'tracked_curl_download "$download_url" "$appimage_tmp" "LM Studio"',
    'write_progress install 96 "$(file_size "$appimage_tmp")" "$(file_size "$appimage_tmp")" "Installing LM Studio"',
    'chmod +x "$appimage_tmp"',
    'mv "$appimage_tmp" "$appimage"',
    'cat > "$desktop_dir/lm-studio.desktop" <<EOF',
    '[Desktop Entry]',
    'Name=LM Studio',
    'Exec=$appimage',
    'Type=Application',
    'Categories=Development;Utility;',
    'Terminal=false',
    'EOF',
    'chmod +x "$desktop_dir/lm-studio.desktop" >/dev/null 2>&1 || true',
    'if [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then nohup "$appimage" >/dev/null 2>&1 & fi',
    'write_progress complete 100 "$(file_size "$appimage")" "$(file_size "$appimage")" "LM Studio is installed"',
  ].join('\n');
}

function llamaCppPowerShellInstaller(assetPatterns: string[], installDir: string, progressPath: string, winget: string | null): string {
  return [
    '$ErrorActionPreference = "Stop"',
    ...powerShellInstallProgressHelpers('llamacpp', progressPath),
    'try {',
    `$installDir = ${psSingleQuote(installDir)}`,
    `$assetPatterns = ${psArray(assetPatterns)}`,
    `$releaseUrl = ${psSingleQuote(LLAMA_CPP_RELEASE_API_URL)}`,
    `$winget = ${winget ? psSingleQuote(winget) : '$null'}`,
    '$tmpDir = Join-Path ([IO.Path]::GetTempPath()) ("cortex-llamacpp-" + [guid]::NewGuid().ToString("N"))',
    'New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null',
    'try {',
    '  New-Item -ItemType Directory -Force -Path $installDir | Out-Null',
    '  Write-CortexInstallProgress "starting" 0 $null $null "Resolving llama.cpp installer"',
    '  $downloadUrl = $null',
    '  $assetName = $null',
    '  if ($winget) {',
    '    try {',
    '      $wingetOutput = & $winget show --id ggml.llamacpp --exact --source winget --accept-source-agreements --disable-interactivity 2>&1 | Out-String',
    '      $line = ($wingetOutput -split "\\r?\\n") | Where-Object { $_ -match "^\\s*Installer Url:\\s*(https?://\\S+)\\s*$" } | Select-Object -First 1',
    '      if ($line -and $line -match "^\\s*Installer Url:\\s*(https?://\\S+)\\s*$") { $downloadUrl = $Matches[1] }',
    '    } catch {}',
    '  }',
    '  $headers = @{ "User-Agent" = "Cortex" }',
    '  if (-not $downloadUrl) {',
    '    $release = Invoke-RestMethod -Uri $releaseUrl -Headers $headers',
    '    $asset = $null',
    '    foreach ($assetPattern in $assetPatterns) {',
    '      $asset = $release.assets | Where-Object { $_.name -like $assetPattern } | Select-Object -First 1',
    '      if ($asset) { break }',
    '    }',
    "    if (-not $asset) { throw \"No llama.cpp release asset matched $($assetPatterns -join ', ').\" }",
    '    $downloadUrl = $asset.browser_download_url',
    '    $assetName = $asset.name',
    '  }',
    '  if (-not $assetName) {',
    '    try { $assetName = [IO.Path]::GetFileName(([Uri]$downloadUrl).AbsolutePath) } catch { $assetName = "llama.cpp.zip" }',
    '  }',
    '  $archive = Join-Path $tmpDir $assetName',
    '  Invoke-CortexTrackedDownload $downloadUrl $archive "llama.cpp"',
    '  $archiveSize = if (Test-Path -LiteralPath $archive) { (Get-Item -LiteralPath $archive).Length } else { $null }',
    '  Write-CortexInstallProgress "install" 96 $archiveSize $archiveSize "Installing llama.cpp"',
    '  Expand-Archive -Path $archive -DestinationPath $tmpDir -Force',
    '  $server = Get-ChildItem -Path $tmpDir -Filter "llama-server.exe" -File -Recurse | Select-Object -First 1',
    '  if (-not $server) { throw "llama-server.exe was not found in the llama.cpp release." }',
    '  Get-ChildItem -LiteralPath $server.DirectoryName -Force | Copy-Item -Destination $installDir -Recurse -Force',
    '  Write-CortexInstallProgress "complete" 100 $archiveSize $archiveSize "llama.cpp is installed"',
    '} finally {',
    '  Remove-Item -LiteralPath $tmpDir -Recurse -Force -ErrorAction SilentlyContinue',
    '}',
    '} catch {',
    '  Write-CortexInstallProgress "error" 100 $null $null $_.Exception.Message',
    '  throw',
    '}',
  ].join('\n');
}

function llamaCppShellInstaller(assetPatterns: string[], installDir: string, progressPath: string): string {
  return [
    'set -eu',
    ...shellInstallProgressHelpers('llamacpp', progressPath, 'llama.cpp'),
    `install_dir=${shSingleQuote(installDir)}`,
    `asset_patterns=${shSingleQuote(assetPatterns.join('\n'))}`,
    `release_url=${shSingleQuote(LLAMA_CPP_RELEASE_API_URL)}`,
    'tmp_dir="$(mktemp -d)"',
    'cleanup() { status=$?; report_failed_exit "$status"; rm -rf "$tmp_dir"; }',
    'trap cleanup EXIT',
    'mkdir -p "$install_dir"',
    'release_urls="$(curl -fsSL -H "User-Agent: Cortex" "$release_url" | grep -Eo \'https://[^\"]+\')"',
    'url=""',
    'for asset_pattern in $asset_patterns; do',
    '  url="$(printf "%s\\n" "$release_urls" | grep -E "$asset_pattern$" | head -n 1)"',
    '  if [ -n "$url" ]; then break; fi',
    'done',
    'if [ -z "$url" ]; then echo "No llama.cpp release asset matched: $(printf "%s" "$asset_patterns" | tr "\\n" ",")." >&2; exit 1; fi',
    'archive="$tmp_dir/llama.cpp.tar.gz"',
    'tracked_curl_download "$url" "$archive" "llama.cpp"',
    'write_progress install 96 "$(file_size "$archive")" "$(file_size "$archive")" "Installing llama.cpp"',
    'tar -xzf "$archive" -C "$tmp_dir"',
    'server="$(find "$tmp_dir" -type f -name llama-server | head -n 1)"',
    'if [ -z "$server" ]; then echo "llama-server was not found in the llama.cpp release." >&2; exit 1; fi',
    'src_dir="$(dirname "$server")"',
    'cp -R "$src_dir"/. "$install_dir"/',
    'chmod +x "$install_dir"/llama-* 2>/dev/null || true',
    'write_progress complete 100 "$(file_size "$archive")" "$(file_size "$archive")" "llama.cpp is installed"',
  ].join('\n');
}

function powerShellInstallProgressHelpers(runtimeId: LocalLlmRuntime, progressPath: string): string[] {
  return [
    `$cortexProgressPath = ${psSingleQuote(progressPath)}`,
    `$cortexRuntimeId = ${psSingleQuote(runtimeId)}`,
    '$cortexStartedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()',
    'function Write-CortexInstallProgress {',
    '  param([string]$Phase, [double]$Percent, [object]$DownloadedBytes = $null, [object]$TotalBytes = $null, [string]$Message = "")',
    '  try {',
    '    $payload = [ordered]@{',
    '      runtimeId = $script:cortexRuntimeId',
    '      phase = $Phase',
    '      percent = [math]::Round([math]::Max(0, [math]::Min(100, $Percent)), 1)',
    '      message = $Message',
    '      startedAt = $script:cortexStartedAt',
    '      updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()',
    '    }',
    '    if ($null -ne $DownloadedBytes) { $payload.downloadedBytes = [int64]$DownloadedBytes }',
    '    if ($null -ne $TotalBytes) { $payload.totalBytes = [int64]$TotalBytes }',
    '    $dir = Split-Path -Parent $script:cortexProgressPath',
    '    New-Item -ItemType Directory -Force -Path $dir | Out-Null',
    '    ($payload | ConvertTo-Json -Compress) | Set-Content -LiteralPath $script:cortexProgressPath -Encoding UTF8',
    '  } catch {}',
    '}',
    'function Get-CortexContentLength {',
    '  param([string]$Url)',
    '  try {',
    '    Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue',
    '    $client = [System.Net.Http.HttpClient]::new()',
    '    try {',
    '      $client.DefaultRequestHeaders.UserAgent.ParseAdd("Cortex")',
    '      $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Head, $Url)',
    '      $response = $client.SendAsync($request).GetAwaiter().GetResult()',
    '      if ($response.Content.Headers.ContentLength) { return [int64]$response.Content.Headers.ContentLength }',
    '    } finally { $client.Dispose() }',
    '  } catch {}',
    '  return $null',
    '}',
    'function Invoke-CortexTrackedDownload {',
    '  param([string]$Url, [string]$OutFile, [string]$Label)',
    '  Add-Type -AssemblyName System.Net.Http -ErrorAction SilentlyContinue',
    '  $client = [System.Net.Http.HttpClient]::new()',
    '  try {',
    '    $client.DefaultRequestHeaders.UserAgent.ParseAdd("Cortex")',
    '    $response = $client.GetAsync($Url, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()',
    '    $response.EnsureSuccessStatusCode() | Out-Null',
    '    $total = $response.Content.Headers.ContentLength',
    '    $stream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()',
    '    $file = [System.IO.File]::Open($OutFile, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write, [System.IO.FileShare]::None)',
    '    try {',
    '      $buffer = New-Object byte[] 1048576',
    '      [int64]$downloaded = 0',
    '      $lastUpdate = 0',
    '      Write-CortexInstallProgress "download" 0 0 $total "Downloading $Label"',
    '      while (($read = $stream.Read($buffer, 0, $buffer.Length)) -gt 0) {',
    '        $file.Write($buffer, 0, $read)',
    '        $downloaded += $read',
    '        $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()',
    '        if (($now - $lastUpdate) -ge 500 -or ($total -and $downloaded -ge $total)) {',
    '          $percent = if ($total -and $total -gt 0) { [math]::Min(95.0, (([double]$downloaded / [double]$total) * 95.0)) } else { 0 }',
    '          Write-CortexInstallProgress "download" $percent $downloaded $total "Downloading $Label"',
    '          $lastUpdate = $now',
    '        }',
    '      }',
    '      $percent = if ($total -and $total -gt 0) { 95 } else { 95 }',
    '      Write-CortexInstallProgress "download" $percent $downloaded $total "Download complete"',
    '    } finally {',
    '      $file.Dispose()',
    '      $stream.Dispose()',
    '    }',
    '  } finally { $client.Dispose() }',
    '}',
  ];
}

function shellInstallProgressHelpers(runtimeId: LocalLlmRuntime, progressPath: string, label: string): string[] {
  return [
    `progress_path=${shSingleQuote(progressPath)}`,
    `runtime_id=${shSingleQuote(runtimeId)}`,
    `cortex_fail_message=${shSingleQuote(`${label} installation failed. See the runtime log for details.`)}`,
    'cortex_completed=0',
    'started_at="$(($(date +%s) * 1000))"',
    'json_escape() { printf "%s" "$1" | sed \'s/\\\\/\\\\\\\\/g; s/"/\\\\"/g\'; }',
    'write_progress() {',
    '  phase="$1"; percent="$2"; downloaded="${3:-}"; total="${4:-}"; message="$(json_escape "${5:-}")"; updated_at="$(($(date +%s) * 1000))"',
    '  if [ "$phase" = "complete" ] || [ "$phase" = "error" ]; then cortex_completed=1; fi',
    '  bytes_json=""',
    '  if [ -n "$downloaded" ]; then bytes_json="$bytes_json,\\"downloadedBytes\\":$downloaded"; fi',
    '  if [ -n "$total" ]; then bytes_json="$bytes_json,\\"totalBytes\\":$total"; fi',
    '  mkdir -p "$(dirname "$progress_path")"',
    '  printf \'{"runtimeId":"%s","phase":"%s","percent":%s,"message":"%s","startedAt":%s,"updatedAt":%s%s}\\n\' "$runtime_id" "$phase" "$percent" "$message" "$started_at" "$updated_at" "$bytes_json" > "$progress_path"',
    '}',
    // Called from every installer\'s EXIT trap so a failure under `set -e` (a
    // dead download, a missing app in the DMG, a bad archive) still records a
    // terminal `error` phase. Without it the progress file stays stuck in
    // `download`/`starting` and the UI shows "Installing..." for hours.
    'report_failed_exit() {',
    '  code="${1:-$?}"',
    '  if [ "$cortex_completed" = "0" ] && [ "$code" != "0" ]; then',
    '    write_progress error 100 "" "" "$cortex_fail_message"',
    '  fi',
    '}',
    'file_size() { wc -c < "$1" 2>/dev/null | tr -d " " || printf 0; }',
    'content_length() { curl -fsIL -H "User-Agent: Cortex" "$1" | awk \'tolower($1)=="content-length:" { value=$2 } END { gsub("\\r", "", value); print value }\'; }',
    'tracked_curl_download() {',
    '  url="$1"; out="$2"; label="$3"; total="$(content_length "$url")"; : "${total:=}"',
    '  : > "$out"',
    '  write_progress download 0 0 "$total" "Downloading $label"',
    '  curl --fail --show-error --location --retry 2 -H "User-Agent: Cortex" -o "$out" "$url" &',
    '  curl_pid="$!"',
    '  while kill -0 "$curl_pid" 2>/dev/null; do',
    '    downloaded="$(file_size "$out")"',
    '    if [ -n "$total" ] && [ "$total" -gt 0 ] 2>/dev/null; then percent="$(awk -v d="$downloaded" -v t="$total" \'BEGIN { p=(d/t)*95; if (p>95) p=95; printf "%.1f", p }\')"; else percent=0; fi',
    '    write_progress download "$percent" "$downloaded" "$total" "Downloading $label"',
    '    sleep 1',
    '  done',
    '  wait "$curl_pid"',
    '  downloaded="$(file_size "$out")"',
    '  write_progress download 95 "$downloaded" "$total" "Download complete"',
    '}',
  ];
}

function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function psArray(values: string[]): string {
  return `@(${values.map(psSingleQuote).join(', ')})`;
}

function shSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

async function findBinaries(names: string[]): Promise<string[]> {
  const found = await Promise.all(names.map(findBinary));
  return unique(found.filter((item): item is string => !!item));
}

async function findBinary(name: string): Promise<string | null> {
  if (!name) return null;
  const command = process.platform === 'win32' ? 'where.exe' : 'which';
  return new Promise((resolve) => {
    execFile(command, [name], { timeout: 2_000, windowsHide: true }, (error, stdout) => {
      if (error) return resolve(null);
      const first = stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
      resolve(first && pathExists(first) ? first : null);
    });
  });
}

async function readProcessList(): Promise<string> {
  if (process.platform === 'win32') {
    return execOutput('tasklist.exe', ['/fo', 'csv', '/nh'], 3_000);
  }
  const args = process.platform === 'darwin' ? ['-axo', 'comm'] : ['-eo', 'comm'];
  return execOutput('ps', args, 3_000);
}

function execOutput(command: string, args: string[], timeout: number): Promise<string> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout, windowsHide: true }, (error, stdout) => {
      resolve(error ? '' : stdout);
    });
  });
}

function pathExists(candidate: string): boolean {
  try {
    if (fs.existsSync(candidate)) return true;
    if (isWindowsAppExecutionAlias(candidate)) return fs.lstatSync(candidate).isSymbolicLink();
    return false;
  } catch {
    return false;
  }
}

function fileSizeBytes(candidate: string): number | undefined {
  try {
    const stats = fs.statSync(candidate);
    return stats.isFile() ? stats.size : undefined;
  } catch {
    return undefined;
  }
}

function isWindowsAppExecutionAlias(candidate: string): boolean {
  if (process.platform !== 'win32') return false;
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const windowsAppsDir = path.normalize(path.join(localAppData, 'Microsoft', 'WindowsApps') + path.sep).toLowerCase();
  const normalized = path.normalize(candidate).toLowerCase();
  return normalized.startsWith(windowsAppsDir);
}

function findNestedFiles(root: string, fileName: string, maxDepth: number, limit: number): string[] {
  const out: string[] = [];
  const target = fileName.toLowerCase();
  const visit = (dir: string, depth: number) => {
    if (out.length >= limit || depth > maxDepth) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= limit) return;
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === target) {
        out.push(full);
      } else if (entry.isDirectory() && !entry.name.startsWith('.')) {
        visit(full, depth + 1);
      }
    }
  };
  visit(root, 0);
  return out;
}

function findModelFiles(dirs: string[], limit: number): string[] {
  const out: string[] = [];
  for (const dir of dirs) {
    collectGguf(dir, out, limit, 0);
    if (out.length >= limit) break;
  }
  return out;
}

function collectGguf(dir: string, out: string[], limit: number, depth: number): void {
  if (out.length >= limit || depth > 2) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= limit) return;
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.gguf')) {
      out.push(full);
    } else if (entry.isDirectory() && !entry.name.startsWith('.')) {
      collectGguf(full, out, limit, depth + 1);
    }
  }
}

function unique(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

function compareDiscoveries(a: LocalRuntimeDiscovery, b: LocalRuntimeDiscovery): number {
  const score = (item: LocalRuntimeDiscovery) =>
    (item.reachable ? 100 : 0) +
    (item.models.length ? 20 : 0) +
    (item.running ? 10 : 0) +
    (item.installed ? 5 : 0) +
    (item.modelFiles.length ? 4 : 0) +
    (item.canStart ? 2 : 0);
  return score(b) - score(a);
}

function manualRuntime(runtimeId: LocalLlmRuntime): LocalRuntimeDiscovery {
  return {
    runtimeId,
    label: runtimeId,
    platform: process.platform,
    installed: false,
    running: false,
    reachable: false,
    baseUrl: '',
    endpointCandidates: [],
    models: [],
    binaryPaths: [],
    appPaths: [],
    modelPaths: [],
    modelFiles: [],
    canStart: false,
    startHint: 'Start the runtime manually, then refresh Cortex.',
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
