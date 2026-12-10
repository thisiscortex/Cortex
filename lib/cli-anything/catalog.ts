import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CLI_ANYTHING_CATALOG_CACHE } from './paths';
import { atomicWriteJson, readCliAnythingReceipt, readJson } from './store';
import {
  TRUSTED_CLI_ANYTHING_TOOLS,
  CLI_ANYTHING_TRUST_MANIFEST_SHA256,
} from './trust-manifest';
import type { CliAnythingCatalogItem, CliAnythingCatalogSnapshot } from './types';

const REGISTRY_URLS = [
  'https://hkuds.github.io/CLI-Anything/registry.json',
  'https://hkuds.github.io/CLI-Anything/public_registry.json',
] as const;
const MAX_REGISTRY_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12_000;
const CACHE_MAX_AGE_MS = 24 * 60 * 60_000;
const ALLOWED_REGISTRY_ORIGINS = new Set(['https://hkuds.github.io', 'https://clianything.cc']);

interface CachedCatalog {
  schemaVersion: 1;
  fetchedAt: number;
  sha256: string;
  entries: UpstreamEntry[];
}

interface UpstreamEntry {
  name: string;
  displayName: string;
  description: string;
  category: string;
  version: string;
  requires?: string;
  entryPoint?: string;
}

function safeText(value: unknown, maximum: number): string {
  return typeof value === 'string'
    ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, maximum)
    : '';
}

export function parseCliAnythingRegistry(value: unknown): UpstreamEntry[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Registry must be an object.');
  const clis = (value as { clis?: unknown }).clis;
  if (!Array.isArray(clis) || clis.length > 2_000) throw new Error('Registry clis must be a bounded array.');
  const output: UpstreamEntry[] = [];
  const seen = new Set<string>();
  for (const raw of clis) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const row = raw as Record<string, unknown>;
    const name = safeText(row.name, 80).toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{0,79}$/.test(name) || seen.has(name)) continue;
    seen.add(name);
    output.push({
      name,
      displayName: safeText(row.display_name, 120) || name,
      description: safeText(row.description, 600),
      category: safeText(row.category, 80) || 'uncategorized',
      version: safeText(row.version, 80) || 'unknown',
      ...(safeText(row.requires, 300) ? { requires: safeText(row.requires, 300) } : {}),
      ...(safeText(row.entry_point, 120) ? { entryPoint: safeText(row.entry_point, 120) } : {}),
    });
  }
  return output;
}

async function fetchRegistry(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let current = new URL(url);
    if (!ALLOWED_REGISTRY_ORIGINS.has(current.origin)) throw new Error('Registry origin is not allowed.');
    let response = await fetch(current, {
      cache: 'no-store',
      redirect: 'manual',
      credentials: 'omit',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if ([301, 302, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error('Registry redirect omitted its destination.');
      const redirected = new URL(location, current);
      const registryFile = path.posix.basename(current.pathname);
      if (!ALLOWED_REGISTRY_ORIGINS.has(redirected.origin)
        || !['registry.json', 'public_registry.json'].includes(registryFile)
        || redirected.pathname !== `/${registryFile}`
        || redirected.search || redirected.hash) {
        throw new Error('Registry redirected outside the reviewed origin/path allowlist.');
      }
      current = redirected;
      response = await fetch(current, {
        cache: 'no-store', redirect: 'manual', credentials: 'omit', signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if ([301, 302, 307, 308].includes(response.status)) throw new Error('Registry redirected more than once.');
    }
    if (!response.ok) throw new Error(`Registry returned HTTP ${response.status}.`);
    const declared = Number(response.headers.get('content-length') || 0);
    if (Number.isFinite(declared) && declared > MAX_REGISTRY_BYTES) throw new Error('Registry response is too large.');
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_REGISTRY_BYTES) throw new Error('Registry response is too large.');
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } finally {
    clearTimeout(timer);
  }
}

async function refreshCatalog(): Promise<CachedCatalog> {
  const payloads = await Promise.all(REGISTRY_URLS.map(fetchRegistry));
  const entries = payloads.flatMap(parseCliAnythingRegistry);
  const deduped = [...new Map(entries.map((entry) => [entry.name, entry])).values()];
  const fetchedAt = Date.now();
  const sha256 = createHash('sha256').update(JSON.stringify(deduped)).digest('hex');
  const cache: CachedCatalog = { schemaVersion: 1, fetchedAt, sha256, entries: deduped };
  atomicWriteJson(CLI_ANYTHING_CATALOG_CACHE, cache);
  return cache;
}

function readCache(): CachedCatalog | null {
  const cache = readJson<CachedCatalog>(CLI_ANYTHING_CATALOG_CACHE);
  return cache?.schemaVersion === 1 && Array.isArray(cache.entries) ? cache : null;
}

function mergedItems(entries: UpstreamEntry[]): CliAnythingCatalogItem[] {
  const upstream = new Map(entries.map((entry) => [entry.name, entry]));
  const trustedIds = new Set(TRUSTED_CLI_ANYTHING_TOOLS.map((tool) => tool.id));
  const qualified = TRUSTED_CLI_ANYTHING_TOOLS.map((tool): CliAnythingCatalogItem => {
    const remote = upstream.get(tool.id);
    const receipt = readCliAnythingReceipt(tool.id);
    return {
      id: tool.id,
      displayName: remote?.displayName || tool.displayName,
      description: remote?.description || tool.description,
      category: remote?.category || tool.category,
      upstreamVersion: remote?.version || tool.version,
      trustedVersion: tool.version,
      trust: 'qualified',
      requires: tool.requires,
      entryPoint: tool.entryPoint,
      capabilities: tool.capabilities,
      installed: Boolean(receipt),
      ...(receipt ? { installedVersion: receipt.version } : {}),
      updateAvailable: Boolean(receipt && receipt.version !== tool.version),
    };
  });
  const unqualified = entries
    .filter((entry) => !trustedIds.has(entry.name))
    .map((entry): CliAnythingCatalogItem => ({
      id: entry.name,
      displayName: entry.displayName,
      description: entry.description,
      category: entry.category,
      upstreamVersion: entry.version,
      trust: 'review-required',
      trustReason: 'This catalog entry has not been pinned and qualified by Cortex.',
      requires: entry.requires,
      entryPoint: entry.entryPoint,
      installed: false,
      updateAvailable: false,
    }));
  return [...qualified, ...unqualified].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

export async function getCliAnythingCatalog(options: { refresh?: boolean } = {}): Promise<CliAnythingCatalogSnapshot> {
  let cache = readCache();
  let source: CliAnythingCatalogSnapshot['source'] = cache ? 'cache' : 'bundled';
  let warning: string | undefined;
  if (options.refresh) {
    try {
      cache = await refreshCatalog();
      source = 'network';
    } catch (error) {
      warning = error instanceof Error ? error.message : 'Catalog refresh failed.';
    }
  }
  const fetchedAt = cache?.fetchedAt ?? null;
  return {
    items: mergedItems(cache?.entries ?? []),
    fetchedAt,
    stale: fetchedAt !== null && Date.now() - fetchedAt > CACHE_MAX_AGE_MS,
    source,
    ...(warning ? { warning } : {}),
  };
}

export function cliAnythingCatalogDiagnostics(): Record<string, unknown> {
  let cacheBytes = 0;
  try { cacheBytes = fs.statSync(CLI_ANYTHING_CATALOG_CACHE).size; } catch { /* no cache */ }
  return {
    trustManifestSha256: CLI_ANYTHING_TRUST_MANIFEST_SHA256,
    qualifiedTools: TRUSTED_CLI_ANYTHING_TOOLS.length,
    cacheBytes,
    cacheDirectory: path.dirname(CLI_ANYTHING_CATALOG_CACHE),
  };
}
