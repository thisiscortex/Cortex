/**
 * Shared vocabulary for the machine-wide local model inventory.
 *
 * A *model* is identified by a `ModelKey` that is stable across locations
 * (`hf:org/name`, `ollama:qwen2.5:7b`, `whisper-pt:small`, `gguf:<file>`), so
 * the same weights found in the shared store and in an app's private copy
 * collapse into one entry with two locations. That collapse is how duplicate
 * downloads become visible.
 */

/** Where a store's layout comes from. Each has its own scanner. */
export type ModelStoreKind = 'hf' | 'ollama' | 'whisper-pt' | 'gguf' | 'ggml';

/** `<store kind>:<id>` — e.g. `hf:mlx-community/whisper-small-mlx`. */
export type ModelKey = string;

/** Who uses a model. `app` ids are App Store ids; `feature` ids are Cortex subsystems. */
export interface ModelConsumer {
  kind: 'app' | 'feature';
  id: string;
}

/** One copy of a model on disk. */
export interface ModelLocation {
  store: ModelStoreKind;
  /** Directory or file that holds this copy. */
  path: string;
  sizeBytes: number;
  /** Shared machine store, or a copy private to one app's data dir. */
  scope: 'shared' | 'app-private';
  /** Set when `scope` is `app-private`. */
  ownerAppId?: string;
  /** HF snapshot revisions or an Ollama tag present in this copy. */
  revisions?: string[];
  /** Unfinished download bytes still on disk (HF `*.incomplete`). */
  incompleteBytes?: number;
  modifiedAt?: number;
  /**
   * A hard link to bytes another path also holds (e.g. llama.cpp's
   * `~/models/x.gguf` linked to an Ollama or HF blob). Costs no extra disk,
   * so it never counts toward totals or duplicates.
   */
  linked?: boolean;
}

/** A scanner's raw output: one location of one model. */
export interface ScannedModel {
  key: ModelKey;
  displayName: string;
  location: ModelLocation;
}

export interface ModelInventoryEntry {
  key: ModelKey;
  displayName: string;
  store: ModelStoreKind;
  locations: ModelLocation[];
  /** Sum across locations — what this model costs on disk today. */
  totalBytes: number;
  /** Bytes beyond the single copy that would be kept after dedupe. */
  duplicateBytes: number;
  consumers: ModelConsumer[];
  /**
   * `claimed`: at least one app or feature is recorded as using it.
   * `unclaimed`: nothing is recorded. This is NOT proof it is unused — apps
   * that predate model declarations write to the shared store without
   * registering.
   */
  claim: 'claimed' | 'unclaimed';
}

export interface ModelStoreSummary {
  store: ModelStoreKind;
  root: string;
  exists: boolean;
  totalBytes: number;
}

export interface ModelInventory {
  scannedAt: number;
  stores: ModelStoreSummary[];
  models: ModelInventoryEntry[];
  totals: {
    bytes: number;
    duplicateBytes: number;
    appPrivateBytes: number;
  };
  /** Non-fatal problems (unreadable dir, malformed manifest). */
  warnings: string[];
}
