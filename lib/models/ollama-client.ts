import fs from 'fs';
import path from 'path';
import { ModelDownloadError } from './download';
import { ollamaModelName } from './scan-ollama';
import { ollamaModelsDir } from './stores';

/**
 * The few Ollama calls the model store needs: presence (from disk), pull and
 * delete (through the running server — Ollama owns its blob GC, so its files
 * are never removed by hand).
 *
 * When nothing listens, the shared Ollama service starts the installed one.
 */

const NAME = /^(?:[a-z0-9][a-z0-9.-]{0,62}\/){0,3}[a-z0-9][a-z0-9._-]{0,127}(?::[A-Za-z0-9][A-Za-z0-9._-]{0,127})?$/i;
const DEFAULT_HOST = 'registry.ollama.ai';
const DEFAULT_NAMESPACE = 'library';

function fail(message: string, code: string): never {
  throw new ModelDownloadError(message, code);
}

export function assertOllamaModelName(name: string): void {
  if (!NAME.test(name) || name.includes('..')) fail('Invalid Ollama model name.', 'ollama_name_invalid');
}

/** Loopback only: a model store must never be driven on another machine. */
export function ollamaBaseUrl(): string {
  const raw = (process.env.OLLAMA_HOST || '127.0.0.1:11434').trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//.test(raw) ? raw : `http://${raw}`);
  } catch {
    return 'http://127.0.0.1:11434';
  }
  const host = url.hostname === '0.0.0.0' || url.hostname === '' ? '127.0.0.1' : url.hostname;
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host)) return 'http://127.0.0.1:11434';
  return `http://${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${url.port || '11434'}`;
}

function parseOllamaName(name: string): { host: string; namespace: string; model: string; tag: string } {
  assertOllamaModelName(name);
  const colon = name.lastIndexOf(':');
  const hasTag = colon > name.lastIndexOf('/');
  const repo = hasTag ? name.slice(0, colon) : name;
  const tag = hasTag ? name.slice(colon + 1) : 'latest';
  const parts = repo.split('/');
  const [host, namespace, model] = parts.length === 1
    ? [DEFAULT_HOST, DEFAULT_NAMESPACE, parts[0]]
    : parts.length === 2
      ? [DEFAULT_HOST, parts[0], parts[1]]
      : [parts[0], parts.slice(1, -1).join('/'), parts[parts.length - 1]];
  return { host, namespace, model, tag };
}

/** The name the scanner reports, so a spec and a scan agree on the model key. */
export function canonicalOllamaName(name: string): string {
  const { host, namespace, model, tag } = parseOllamaName(name);
  return ollamaModelName(host, namespace, model, tag);
}

/** `qwen2.5:7b` → `manifests/registry.ollama.ai/library/qwen2.5/7b`, as Ollama lays it out. */
export function ollamaManifestPath(name: string, root = ollamaModelsDir()): string {
  const { host, namespace, model, tag } = parseOllamaName(name);
  return path.join(root, 'manifests', host, ...namespace.split('/'), model, tag);
}

export function ollamaModelPresent(name: string): boolean {
  try {
    return fs.lstatSync(ollamaManifestPath(name)).isFile();
  } catch {
    return false;
  }
}

async function ollamaReachable(baseUrl: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const response = await fetchImpl(`${baseUrl}/api/version`, { signal: AbortSignal.timeout(2000) });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * A reachable Ollama: the one already listening, else the shared service
 * starts the installed Ollama (lib/models/ollama-service). Imported lazily so
 * the store's pure paths do not load the Local provider's runtime module.
 */
async function requireOllama(fetchImpl: typeof fetch): Promise<string> {
  const baseUrl = ollamaBaseUrl();
  if (await ollamaReachable(baseUrl, fetchImpl)) return baseUrl;
  const { ensureOllamaRunning } = await import('./ollama-service');
  return ensureOllamaRunning();
}

/** Pull through the running server, streaming its NDJSON progress. */
export async function pullOllamaModel(options: {
  name: string;
  signal?: AbortSignal;
  onProgress?: (bytesDone: number, bytesTotal: number | null) => void;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  assertOllamaModelName(options.name);
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = await requireOllama(fetchImpl);
  const response = await fetchImpl(`${baseUrl}/api/pull`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: options.name, stream: true }),
    signal: options.signal,
  });
  if (!response.ok || !response.body) fail(`Ollama pull failed with HTTP ${response.status}.`, 'ollama_pull_failed');
  const decoder = new TextDecoder();
  let buffered = '';
  let succeeded = false;
  const reader = response.body.getReader();
  const handle = (line: string): void => {
    if (!line.trim()) return;
    let event: { status?: string; error?: string; completed?: number; total?: number };
    try { event = JSON.parse(line); } catch { return; }
    if (event.error) fail(`Ollama could not pull ${options.name}: ${event.error}`, 'ollama_pull_failed');
    if (typeof event.completed === 'number') options.onProgress?.(event.completed, typeof event.total === 'number' ? event.total : null);
    if (event.status === 'success') succeeded = true;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffered += decoder.decode(value, { stream: true });
    const lines = buffered.split('\n');
    buffered = lines.pop() ?? '';
    lines.forEach(handle);
  }
  handle(buffered);
  if (!succeeded || !ollamaModelPresent(options.name)) fail(`Ollama did not finish pulling ${options.name}.`, 'ollama_pull_incomplete');
}

export async function deleteOllamaModel(name: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  assertOllamaModelName(name);
  const baseUrl = await requireOllama(fetchImpl);
  const response = await fetchImpl(`${baseUrl}/api/delete`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: name }),
  });
  if (!response.ok && response.status !== 404) fail(`Ollama could not delete ${name} (HTTP ${response.status}).`, 'ollama_delete_failed');
}
