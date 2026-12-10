import os from 'os';
import path from 'path';
import { atomicWriteJson, readJsonFile } from '../appstore/fs';
import type { ModelConsumer, ModelKey } from './types';
import { ACTIVE_PRODUCT_PROFILE } from '../product/profile';

/**
 * Who uses which model — metadata only; the weights stay in their stores.
 *
 * Product-wide on purpose (not per `CORTEX_DATA_DIR`): the stores it
 * describes are machine-wide, so a dev build and the released app must agree
 * on whether a model is still claimed before either offers to delete it.
 *
 * Policy (plans: shared model store): removing a consumer never deletes a
 * model. A model with no consumers is only reported as unclaimed; deleting it
 * is a separate, user-confirmed action.
 */

const LEDGER_VERSION = 1;
const MAX_LEDGER_BYTES = 4 * 1024 * 1024;
const SAFE_KEY = /^(hf|ollama|whisper-pt|gguf|ggml):[A-Za-z0-9._:/@+-]{1,300}$/;
const SAFE_CONSUMER_ID = /^[a-z0-9][a-z0-9._-]{0,99}$/;

export interface LedgerConsumer extends ModelConsumer {
  since: number;
}

interface LedgerFile {
  version: number;
  models: Record<ModelKey, LedgerConsumer[]>;
}

export function modelLedgerPath(): string {
  const override = process.env.CORTEX_MODELS_LEDGER;
  if (override && path.isAbsolute(override)) return override;
  return path.join(os.homedir(), ACTIVE_PRODUCT_PROFILE.stateDirectoryName, 'models-ledger.json');
}

export function isValidModelKey(key: unknown): key is ModelKey {
  return typeof key === 'string' && SAFE_KEY.test(key) && !key.includes('..');
}

function isValidConsumer(value: unknown): value is LedgerConsumer {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (candidate.kind === 'app' || candidate.kind === 'feature')
    && typeof candidate.id === 'string'
    && SAFE_CONSUMER_ID.test(candidate.id)
    && typeof candidate.since === 'number';
}

/** Parse leniently: drop malformed rows instead of losing the whole ledger. */
export function readModelLedger(): Record<ModelKey, LedgerConsumer[]> {
  const raw = readJsonFile<LedgerFile>(modelLedgerPath(), MAX_LEDGER_BYTES);
  if (!raw || raw.version !== LEDGER_VERSION || !raw.models || typeof raw.models !== 'object') return {};
  const out: Record<ModelKey, LedgerConsumer[]> = {};
  for (const [key, consumers] of Object.entries(raw.models)) {
    if (!isValidModelKey(key) || !Array.isArray(consumers)) continue;
    const valid = consumers.filter(isValidConsumer);
    if (valid.length > 0) out[key] = valid;
  }
  return out;
}

function sameConsumer(a: ModelConsumer, b: ModelConsumer): boolean {
  return a.kind === b.kind && a.id === b.id;
}

// Every mutation is read-modify-write; serialising them in-process keeps two
// concurrent route calls from losing each other's update. The Next server is
// the only writer.
let writeChain: Promise<unknown> = Promise.resolve();

function mutate(change: (models: Record<ModelKey, LedgerConsumer[]>) => boolean): Promise<void> {
  const run = writeChain.then(() => {
    const models = readModelLedger();
    if (!change(models)) return;
    atomicWriteJson(modelLedgerPath(), { version: LEDGER_VERSION, models } satisfies LedgerFile);
  });
  writeChain = run.catch(() => undefined);
  return run;
}

function assertConsumer(consumer: ModelConsumer): void {
  if (!SAFE_CONSUMER_ID.test(consumer.id) || (consumer.kind !== 'app' && consumer.kind !== 'feature')) {
    throw new Error('Invalid model consumer.');
  }
}

export function registerModelConsumer(key: ModelKey, consumer: ModelConsumer): Promise<void> {
  if (!isValidModelKey(key)) return Promise.reject(new Error('Invalid model key.'));
  assertConsumer(consumer);
  return mutate((models) => {
    const current = models[key] ?? [];
    if (current.some((row) => sameConsumer(row, consumer))) return false;
    models[key] = [...current, { kind: consumer.kind, id: consumer.id, since: Date.now() }];
    return true;
  });
}

/** Atomically replace one consumer's declaration claims without touching weights. */
export function setModelConsumerClaims(consumer: ModelConsumer, keys: ModelKey[]): Promise<void> {
  assertConsumer(consumer);
  const desired = new Set(keys);
  for (const key of desired) {
    if (!isValidModelKey(key)) return Promise.reject(new Error('Invalid model key.'));
  }
  return mutate((models) => {
    let changed = false;
    const retained = new Map<ModelKey, LedgerConsumer>();
    for (const [key, current] of Object.entries(models) as Array<[ModelKey, LedgerConsumer[]]>) {
      const existing = current.find((row) => sameConsumer(row, consumer));
      if (existing && desired.has(key)) retained.set(key, existing);
      const next = current.filter((row) => !sameConsumer(row, consumer));
      if (next.length === current.length) continue;
      changed = true;
      if (next.length > 0) models[key] = next;
      else delete models[key];
    }
    const since = Date.now();
    for (const key of desired) {
      const current = models[key] ?? [];
      models[key] = [...current, retained.get(key) ?? { kind: consumer.kind, id: consumer.id, since }];
      if (!retained.has(key)) changed = true;
    }
    return changed;
  });
}

/** Drop one consumer from one model. The model itself is never touched. */
export function releaseModelConsumer(key: ModelKey, consumer: ModelConsumer): Promise<void> {
  assertConsumer(consumer);
  return mutate((models) => {
    const current = models[key];
    if (!current) return false;
    const next = current.filter((row) => !sameConsumer(row, consumer));
    if (next.length === current.length) return false;
    if (next.length > 0) models[key] = next;
    else delete models[key];
    return true;
  });
}

/** Drop a consumer from every model — what an app uninstall does. */
export function releaseConsumerEverywhere(consumer: ModelConsumer): Promise<void> {
  assertConsumer(consumer);
  return mutate((models) => {
    let changed = false;
    for (const [key, current] of Object.entries(models)) {
      const next = current.filter((row) => !sameConsumer(row, consumer));
      if (next.length === current.length) continue;
      changed = true;
      if (next.length > 0) models[key] = next;
      else delete models[key];
    }
    return changed;
  });
}

/** Drop every claim on a model — only after the model itself was deleted. */
export function forgetModel(key: ModelKey): Promise<void> {
  return mutate((models) => {
    if (!(key in models)) return false;
    delete models[key];
    return true;
  });
}
