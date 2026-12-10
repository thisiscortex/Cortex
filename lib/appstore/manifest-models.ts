import { ModelDownloadError } from '../models/download';
import { modelKeyForSpec, validateModelSpec, type ModelSpec } from '../models/ensure';
import type { ModelKey } from '../models/types';

/**
 * API 1.9: the local models an app uses, declared up front.
 *
 * Declaring is what makes sharing possible: Cortex fetches each model into the
 * machine-wide store (lib/models) — once, however many apps want it — records
 * the app as a consumer, and can show before install how much will download
 * and how much is already on disk. It is also the allowlist: `models.ensure`
 * accepts only an id declared here, so an app cannot make the host download
 * arbitrary files at runtime.
 *
 * Hugging Face models must pin a commit, like `install.sources` does: a store
 * shared by every app is exactly where "main moved under me" must not happen.
 */

export interface AppModelDeclaration {
  /** The app's own handle, used in `models.ensure` and env names. */
  id: string;
  /** Approximate download size, for the store card before anything is fetched. */
  sizeBytes: number;
  /** Fetched during install (install fails if it cannot be); otherwise on demand. */
  required: boolean;
  spec: ModelSpec;
  /** The store-wide key (`hf:org/name`, `ollama:qwen2.5:7b`, …). */
  key: ModelKey;
}

export class AppModelsManifestError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'AppModelsManifestError';
  }
}

const MODEL_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const MAX_MODELS = 16;
const MAX_SIZE_BYTES = 512 * 1024 ** 3;
const COMMON_KEYS = ['id', 'store', 'sizeBytes', 'required'];
const STORE_KEYS: Record<ModelSpec['store'], string[]> = {
  hf: ['repo', 'revision', 'files'],
  ollama: ['name'],
  gguf: ['url', 'fileName', 'sha256'],
  ggml: ['url', 'fileName', 'sha256'],
  'whisper-pt': ['url', 'fileName', 'sha256'],
};

function fail(message: string, code = 'manifest_models_invalid'): never {
  throw new AppModelsManifestError(message, code);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function validateEntry(value: unknown, index: number): AppModelDeclaration {
  const label = `models[${index}]`;
  if (!isPlainRecord(value)) fail(`The ${label} entry is not an object.`);
  const store = value.store;
  if (typeof store !== 'string' || !(store in STORE_KEYS)) {
    fail(`The ${label} store must be one of: ${Object.keys(STORE_KEYS).join(', ')}.`);
  }
  const allowed = new Set([...COMMON_KEYS, ...STORE_KEYS[store as ModelSpec['store']]]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail(`The ${label} entry has an unknown property "${key}".`, 'manifest_unknown_property');
  }
  if (typeof value.id !== 'string' || !MODEL_ID.test(value.id)) fail(`The ${label} id must be lowercase letters, digits and dashes.`);
  if (typeof value.required !== 'boolean') fail(`The ${label} required flag must be true or false.`);
  if (!Number.isSafeInteger(value.sizeBytes) || (value.sizeBytes as number) <= 0 || (value.sizeBytes as number) > MAX_SIZE_BYTES) {
    fail(`The ${label} sizeBytes must be a positive byte count.`);
  }

  let spec: ModelSpec;
  if (store === 'hf') {
    if (typeof value.revision !== 'string' || !COMMIT.test(value.revision)) {
      fail(`The ${label} Hugging Face model must pin a 40-character commit revision.`, 'manifest_model_unpinned');
    }
    spec = { store: 'hf', repo: value.repo as string, revision: value.revision, files: value.files as string[] };
  } else if (store === 'ollama') {
    spec = { store: 'ollama', name: value.name as string };
  } else {
    spec = {
      store: store as 'gguf' | 'ggml' | 'whisper-pt',
      url: value.url as string,
      fileName: value.fileName as string,
      sha256: value.sha256 as string,
      bytes: value.sizeBytes as number,
    };
  }
  try {
    validateModelSpec(spec);
  } catch (error) {
    fail(`The ${label} model is invalid: ${error instanceof ModelDownloadError ? error.message : 'unreadable spec'}`);
  }
  return {
    id: value.id,
    sizeBytes: value.sizeBytes as number,
    required: value.required,
    spec,
    key: modelKeyForSpec(spec),
  };
}

export function validateAppModels(value: unknown): AppModelDeclaration[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail('The manifest models must be an array.');
  if (value.length > MAX_MODELS) fail(`The manifest declares more than ${MAX_MODELS} models.`);
  const models = value.map(validateEntry);
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const model of models) {
    if (ids.has(model.id)) fail(`The model id "${model.id}" is declared twice.`);
    if (keys.has(model.key)) fail(`The model ${model.key} is declared twice.`);
    ids.add(model.id);
    keys.add(model.key);
  }
  return models;
}
