import os from 'os';
import path from 'path';
import type { ModelStoreKind } from './types';
import { ACTIVE_PRODUCT_ID } from '../product/profile';

/**
 * Where each shared model store lives on this machine.
 *
 * Decision (plans: shared model store): Cortex does NOT own a model root. The
 * Hugging Face and Ollama stores stay on their upstream default paths, so the
 * gigabytes already downloaded by Voicebox, video-use, Cortex voice and the
 * user's own tools are reused instead of migrated. Every resolver honours the
 * same environment variables the upstream tools honour, so Cortex and the
 * tool it launches always agree on the path.
 */

export interface ModelStoreRoot {
  store: ModelStoreKind;
  /** Primary root: where Cortex would write a new model of this kind. */
  root: string;
  /**
   * Extra read-only roots the scanner also inspects: legacy locations older
   * Cortex code wrote to, or a sibling runtime's store holding the same format.
   */
  extraRoots: string[];
}

function home(): string {
  return os.homedir();
}

/** `$XDG_CACHE_HOME` or `~/.cache` — the base both huggingface_hub and openai-whisper use. */
function cacheHome(): string {
  const xdg = process.env.XDG_CACHE_HOME;
  return xdg && path.isAbsolute(xdg) ? xdg : path.join(home(), '.cache');
}

function absoluteEnv(name: string): string | null {
  const value = process.env[name];
  return value && path.isAbsolute(value) ? value : null;
}

/** Same precedence as huggingface_hub: HF_HUB_CACHE, then HF_HOME/hub, then the XDG default. */
export function hfHubCacheDir(): string {
  const hubCache = absoluteEnv('HF_HUB_CACHE') ?? absoluteEnv('HUGGINGFACE_HUB_CACHE');
  if (hubCache) return hubCache;
  const hfHome = absoluteEnv('HF_HOME');
  if (hfHome) return path.join(hfHome, 'hub');
  return path.join(cacheHome(), 'huggingface', 'hub');
}

/** Ollama's model dir: OLLAMA_MODELS when the user set it, else ~/.ollama/models. */
export function ollamaModelsDir(): string {
  return absoluteEnv('OLLAMA_MODELS') ?? path.join(home(), '.ollama', 'models');
}

/** openai-whisper's `.pt` checkpoints: `$XDG_CACHE_HOME/whisper`. */
export function whisperPtDir(): string {
  return path.join(cacheHome(), 'whisper');
}

/**
 * Cortex's own root for formats that have no upstream shared cache (loose
 * GGUF for llama.cpp, GGML for whisper.cpp). Product-wide, not per build, for
 * the same reason as the voice runtimes in `lib/paths.ts`.
 */
export function cortexModelsDir(): string {
  return absoluteEnv('CORTEX_MODELS_DIR') ?? path.join(cacheHome(), `${ACTIVE_PRODUCT_ID}-models`);
}

/**
 * Stable read-only pointers given to manifest apps. Apps opt in to a specific
 * runtime's native variable (for example `HF_HUB_CACHE`) themselves; Cortex
 * does not overwrite a runtime's global cache policy merely by launching it.
 */
export function sharedModelEnvironment(ollamaBaseUrl: string | null = null): Record<string, string> {
  const cortexRoot = cortexModelsDir();
  return {
    CORTEX_MODELS_HF_HUB_CACHE: hfHubCacheDir(),
    CORTEX_MODELS_OLLAMA_DIR: ollamaModelsDir(),
    CORTEX_MODELS_GGUF_DIR: path.join(cortexRoot, 'gguf'),
    CORTEX_MODELS_GGML_DIR: path.join(cortexRoot, 'ggml'),
    ...(ollamaBaseUrl ? { CORTEX_OLLAMA_BASE_URL: ollamaBaseUrl } : {}),
  };
}

/**
 * Where the Local provider's llama.cpp installer has written GGUF files
 * (lib/local-llm-runtime.ts). Cortex wrote them, so Cortex may delete them.
 */
export function llamaCppLegacyDirs(): string[] {
  return [path.join(home(), 'models'), path.join(cacheHome(), 'llama.cpp')];
}

/** LM Studio's own model store (read-only for Cortex). */
export function lmStudioModelDirs(): string[] {
  const h = home();
  if (process.platform === 'darwin') {
    return [
      path.join(h, '.lmstudio', 'models'),
      path.join(h, 'Library', 'Application Support', 'LM Studio', 'models'),
      path.join(h, '.cache', 'lm-studio', 'models'),
    ];
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(h, 'AppData', 'Local');
    return [path.join(h, '.lmstudio', 'models'), path.join(localAppData, 'LM Studio', 'models')];
  }
  return [path.join(h, '.lmstudio', 'models'), path.join(h, '.cache', 'lm-studio', 'models')];
}

export function modelStoreRoots(): ModelStoreRoot[] {
  const cortexModels = cortexModelsDir();
  return [
    { store: 'hf', root: hfHubCacheDir(), extraRoots: [] },
    { store: 'ollama', root: ollamaModelsDir(), extraRoots: [] },
    { store: 'whisper-pt', root: whisperPtDir(), extraRoots: [] },
    {
      store: 'gguf',
      root: path.join(cortexModels, 'gguf'),
      // Read-only extras: llama.cpp's legacy dirs and LM Studio's store.
      extraRoots: [...llamaCppLegacyDirs(), ...lmStudioModelDirs()],
    },
    { store: 'ggml', root: path.join(cortexModels, 'ggml'), extraRoots: [] },
  ];
}
