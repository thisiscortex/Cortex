import fs from 'node:fs';
import path from 'node:path';
import { exchangeRefresh, readAdc } from './credentials.mjs';
import { readJson } from './paths.mjs';

const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

export class GoogleApiError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function inside(root, candidate) {
  return candidate === root || candidate.startsWith(root + path.sep);
}

function cleanName(value, fallback = 'google-file') {
  const name = String(value || fallback).normalize('NFKC').replace(/[\x00-\x1f/\\:*?"<>|]+/g, '-').trim();
  return (name || fallback).slice(0, 180);
}

function boundedWorkspace(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value)) throw new GoogleApiError('workspace_required');
  let real;
  try { real = fs.realpathSync(value); } catch { throw new GoogleApiError('workspace_unavailable'); }
  const stat = fs.lstatSync(real);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new GoogleApiError('workspace_unavailable');
  return real;
}

async function readBounded(response, maximum) {
  const reader = response.body?.getReader();
  if (!reader) throw new GoogleApiError('google_request_failed');
  const chunks = [];
  let bytes = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    bytes += chunk.value.byteLength;
    if (bytes > maximum) {
      await reader.cancel().catch(() => {});
      throw new GoogleApiError('google_response_too_large');
    }
    chunks.push(Buffer.from(chunk.value));
  }
  return Buffer.concat(chunks);
}

export function createGoogleApiClient(paths, fetchImpl = fetch) {
  let cached;
  let refreshing;

  async function bearer() {
    const adc = readAdc(paths);
    if (!adc?.refresh_token) throw new GoogleApiError('not_configured');
    if (cached?.key === adc.refresh_token && cached.expiresAt > Date.now()) return cached.token;
    if (refreshing?.key !== adc.refresh_token) {
      const promise = exchangeRefresh(paths, fetchImpl);
      refreshing = { key: adc.refresh_token, promise };
      void promise.finally(() => { if (refreshing?.promise === promise) refreshing = undefined; }).catch(() => {});
    }
    const result = await refreshing.promise;
    if (!result.ok) throw new GoogleApiError(result.error);
    cached = { key: adc.refresh_token, token: result.token, expiresAt: Date.now() + Math.max(0, result.expiresIn - 60) * 1000 };
    return result.token;
  }

  async function response(url, { method = 'GET', body, contentType, signal, timeoutMs = 25_000 } = {}) {
    const token = await bearer();
    let result;
    try {
      result = await fetchImpl(url, {
        method,
        headers: {
          authorization: 'Bearer ' + token,
          ...(body !== undefined ? { 'content-type': contentType || 'application/json' } : {}),
        },
        body: body === undefined ? undefined : contentType && contentType !== 'application/json' ? body : JSON.stringify(body),
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new GoogleApiError(method === 'GET' ? 'google_network_error' : 'google_write_uncertain');
    }
    if (result.status === 401) { cached = undefined; throw new GoogleApiError('reauthorization_required'); }
    if (result.status === 403) throw new GoogleApiError('google_permission_required');
    if (result.status === 404) throw new GoogleApiError('not_found');
    if (result.status === 409) throw new GoogleApiError('google_conflict');
    if (result.status === 429) throw new GoogleApiError('rate_limited');
    if (!result.ok) throw new GoogleApiError(method !== 'GET' && result.status >= 500 ? 'google_write_uncertain' : 'google_request_failed');
    return result;
  }

  async function json(url, options) {
    const result = await response(url, options);
    if (result.status === 204) return {};
    const data = await readBounded(result, options?.maxBytes || MAX_JSON_BYTES);
    try { return JSON.parse(data.toString('utf8')); } catch { throw new GoogleApiError('google_request_failed'); }
  }

  async function buffer(url, options) {
    return readBounded(await response(url, options), options?.maxBytes || MAX_DOWNLOAD_BYTES);
  }

  function account() {
    return readJson(paths.meta)?.email ?? null;
  }

  function localFile(workspace, input) {
    const root = boundedWorkspace(workspace);
    if (typeof input !== 'string' || !input.trim()) throw new GoogleApiError('invalid_local_path');
    const candidate = path.resolve(root, input);
    let real;
    try { real = fs.realpathSync(candidate); } catch { throw new GoogleApiError('local_file_missing'); }
    if (!inside(root, real)) throw new GoogleApiError('local_path_outside_workspace');
    const stat = fs.lstatSync(real);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_UPLOAD_BYTES) throw new GoogleApiError('local_file_invalid');
    return { root, path: real, size: stat.size, name: path.basename(real), bytes: fs.readFileSync(real) };
  }

  function save(workspace, filename, bytes) {
    const root = boundedWorkspace(workspace);
    if (!Buffer.isBuffer(bytes) || bytes.length > MAX_DOWNLOAD_BYTES) throw new GoogleApiError('google_response_too_large');
    const directory = path.join(root, 'google-downloads');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const parsed = path.parse(cleanName(filename));
    for (let index = 0; index < 1000; index++) {
      const name = index ? `${parsed.name}-${index + 1}${parsed.ext}` : `${parsed.name}${parsed.ext}`;
      const target = path.join(directory, name);
      try {
        const fd = fs.openSync(target, 'wx', 0o600);
        try { fs.writeFileSync(fd, bytes); } finally { fs.closeSync(fd); }
        return target;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw new GoogleApiError('workspace_write_failed');
      }
    }
    throw new GoogleApiError('workspace_write_failed');
  }

  return { account, bearer, buffer, json, localFile, response, save };
}

export function untrusted(source, data, extra = {}) {
  return { untrustedData: true, source, ...extra, data };
}

export function googleId(value, maximum = 200) {
  if (typeof value !== 'string' || value.length > maximum || !/^[A-Za-z0-9_.-]+$/.test(value)) throw new GoogleApiError('invalid_google_id');
  return value;
}

export function requiredString(value, maximum, code = 'invalid_arguments') {
  if (typeof value !== 'string' || !value.trim() || value.length > maximum) throw new GoogleApiError(code);
  return value.trim();
}

export function optionalString(value, maximum) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || value.length > maximum) throw new GoogleApiError('invalid_arguments');
  return value.trim();
}
