import fs from 'node:fs';
import path from 'node:path';
import { CORTEX_DATA_DIR } from '../paths';
import { resolveInside } from './fs';

/**
 * Validation, transport and cache primitives shared by every package source.
 *
 * These lived in `registry.ts` while the signed registry was the only source.
 * A tracked GitHub release (`release-track.ts`) needs the same bounded reads,
 * the same redirect allowlist and the same canonical encoding, and neither
 * module may import the other: the registry decides what a track is allowed to
 * be, and the track resolves what the registry pointed at.
 */

export const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
export const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
export const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
export const SHA256 = /^[a-f0-9]{64}$/;
export const KEY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
export const BASE64URL = /^[A-Za-z0-9_-]+$/;

export class AppStoreRegistryError extends Error {
  constructor(
    message: string,
    readonly code: string,
    /** Whether the error was caused by registry/network availability. */
    readonly unavailable = false,
  ) {
    super(message);
    this.name = 'AppStoreRegistryError';
  }
}

export function registryError(message: string, code: string, unavailable = false): never {
  throw new AppStoreRegistryError(message, code, unavailable);
}

export function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return registryError(`${label} must be an object.`, 'registry_invalid');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return registryError(`${label} must be a plain object.`, 'registry_invalid');
  }
  return value as Record<string, unknown>;
}

export function exactKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[],
  label: string,
): void {
  const allowed = new Set([...required, ...optional]);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) registryError(`${label} contains an unknown property "${key}".`, 'registry_invalid');
  }
  for (const key of required) {
    if (!(key in value)) registryError(`${label} is missing "${key}".`, 'registry_invalid');
  }
}

export function text(value: unknown, label: string, maximum: number, pattern?: RegExp): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > maximum || (pattern && !pattern.test(value))) {
    return registryError(`${label} is invalid.`, 'registry_invalid');
  }
  return value;
}

export function integer(value: unknown, label: string, maximum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < 1 || (value as number) > maximum) {
    return registryError(`${label} is invalid.`, 'registry_invalid');
  }
  return value as number;
}

/** Plain HTTP is only ever acceptable against a loopback test server. */
export function isAllowedLoopbackHttp(url: URL): boolean {
  return process.env.CORTEX_APPSTORE_REGISTRY_ALLOW_LOOPBACK_HTTP === '1'
    && url.protocol === 'http:'
    && ['127.0.0.1', 'localhost', '::1'].includes(url.hostname);
}

export function trustedUrl(value: unknown, label: string): string {
  const raw = text(value, label, 4096);
  let url: URL;
  try { url = new URL(raw); } catch { return registryError(`${label} is invalid.`, 'registry_invalid'); }
  const loopbackHttp = isAllowedLoopbackHttp(url);
  if ((!loopbackHttp && url.protocol !== 'https:') || url.username || url.password || url.hash) {
    return registryError(`${label} must be a credential-free HTTPS URL.`, 'registry_invalid');
  }
  return url.href;
}

/** Stable JSON encoding used by both publisher and verifier. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => Buffer.from(left).compare(Buffer.from(right)));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  return registryError('The signing payload contains an unsupported value.', 'registry_invalid');
}

export async function boundedResponse(response: Response, maximum: number, label: string): Promise<Buffer> {
  const declared = response.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maximum)) {
    await response.body?.cancel().catch(() => {});
    return registryError(`${label} exceeds its byte limit.`, 'registry_response_too_large');
  }
  if (!response.body) registryError(`${label} returned no data.`, 'registry_response_empty');
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = response.body!.getReader();
  while (true) {
    const next = await reader.read();
    if (next.done) break;
    const chunk = Buffer.from(next.value);
    total += chunk.length;
    if (total > maximum) {
      await reader.cancel().catch(() => {});
      return registryError(`${label} exceeds its byte limit.`, 'registry_response_too_large');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

export async function fetchWithRedirects(
  url_: string,
  allowedRedirectHosts: readonly string[],
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
  bearerToken?: string,
  _platform: NodeJS.Platform = process.platform,
): Promise<Response> {
  const original = new URL(url_);
  const allowed = new Set([original.hostname.toLowerCase(), ...allowedRedirectHosts]);
  let current = original;
  // The credential is scoped to the signed archive host and nothing else. A
  // GitHub release asset answers with a redirect to a pre-signed object store
  // URL, which both rejects a second credential and has no business seeing
  // this one. GitHub repository transfers add one same-origin canonicalization
  // hop before the object store; retain the token only for that exact asset.
  let bearer = bearerToken;
  for (let redirects = 0; redirects <= 4; redirects += 1) {
    let response: Response;
    try {
      response = await fetchImpl(current, {
        signal: downloadDeadline(signal),
        redirect: 'manual',
        headers: {
          Accept: 'application/octet-stream',
          'Accept-Encoding': 'identity',
          'User-Agent': 'Cortex-AppStore/1',
          ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        },
      });
    } catch {
      return registryError('The App Store package registry is unavailable.', 'registry_unavailable', true);
    }
    if (!REDIRECT_STATUSES.has(response.status)) return response;
    const location = response.headers.get('location');
    await response.body?.cancel().catch(() => {});
    if (!location || redirects === 4) registryError('The package download returned an invalid redirect.', 'registry_redirect_invalid');
    let next: URL;
    try { next = new URL(location!, current); } catch { return registryError('The package download returned an invalid redirect.', 'registry_redirect_invalid'); }
    if (next.protocol !== 'https:' || next.username || next.password || next.hash || !allowed.has(next.hostname.toLowerCase())) {
      registryError('The package download redirected outside its signed allowlist.', 'registry_redirect_rejected');
    }
    const signedAsset = /^\/repos\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/releases\/assets\/(\d{1,20})$/.exec(original.pathname);
    const canonicalAsset = /^\/repositories\/\d{1,20}\/releases\/assets\/(\d{1,20})$/.exec(next.pathname);
    const repositoryAssetTransfer = redirects === 0
      && [301, 308].includes(response.status)
      && original.origin === 'https://api.github.com' && next.origin === original.origin
      && !original.search && !next.search
      && signedAsset !== null && canonicalAsset !== null && signedAsset[1] === canonicalAsset[1];
    if (!repositoryAssetTransfer) bearer = undefined;
    current = next;
  }
  return registryError('The package download exceeded its redirect limit.', 'registry_redirect_invalid');
}

/**
 * Deadlines for every request the App Store makes.
 *
 * Nothing here ever ran with a timeout: the only `signal` came from callers,
 * and the two that matter — the install route and runtime discovery — pass
 * none. A connection that opens and then stalls therefore hung forever, and
 * because a hung resolution is memoised as an in-flight promise, it poisoned
 * every later attempt: the install sat at 0% with no error and no retry that
 * could ever recover it.
 */
const REQUEST_TIMEOUT_MS = 20_000;
const DOWNLOAD_TIMEOUT_MS = 180_000;

/** Overridable so the verifier can prove the deadline without waiting for it. */
function configuredTimeout(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  return Number.isSafeInteger(raw) && raw > 0 ? raw : fallback;
}

/** The caller's signal, if any, plus a deadline that always applies. */
export function withDeadline(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const deadline = AbortSignal.timeout(ms);
  if (!signal) return deadline;
  // `any` exists in Node 20+ and Bun; falling back to the caller's signal
  // alone would silently drop the deadline, so prefer the deadline instead.
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, deadline]) : deadline;
}

export function requestDeadline(signal?: AbortSignal): AbortSignal {
  return withDeadline(signal, configuredTimeout('CORTEX_APPSTORE_REQUEST_TIMEOUT_MS', REQUEST_TIMEOUT_MS));
}

export function downloadDeadline(signal?: AbortSignal): AbortSignal {
  return withDeadline(signal, configuredTimeout('CORTEX_APPSTORE_DOWNLOAD_TIMEOUT_MS', DOWNLOAD_TIMEOUT_MS));
}

export function cacheRoot(): string {
  return path.resolve(process.env.CORTEX_APPSTORE_REGISTRY_CACHE_ROOT || path.join(CORTEX_DATA_DIR, 'appstore-registry'));
}

/** Read a bounded regular file, or null when it is absent. */
export function readCacheFile(filePath: string, maximum: number): Buffer | null {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum) return null;
    return fs.readFileSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export { resolveInside };
