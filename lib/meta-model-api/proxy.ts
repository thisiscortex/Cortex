import crypto from 'crypto';
import http, { type IncomingMessage, type ServerResponse } from 'http';
import { isSupportedMetaModelApiModel } from '@/lib/agent-config';
import { readMetaApiCredential } from './config';

const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_HEADER_BYTES = 16 * 1024;
const ALLOWED_REQUESTS = new Set(['GET /v1/models', 'POST /v1/responses']);

export const META_CREDENTIAL_PROXY_LIMITS = Object.freeze({
  windowMs: 60_000,
  maxConcurrentRequests: 8,
  maxRequestsPerWindow: 120,
  // Eight maximally sized requests and responses can complete in one window,
  // but a leaked/reused capability cannot spend quota without a host ceiling.
  maxBytesPerWindow: 8 * (MAX_REQUEST_BYTES + MAX_RESPONSE_BYTES),
});

export interface MetaCredentialProxyLimits {
  windowMs: number;
  maxConcurrentRequests: number;
  maxRequestsPerWindow: number;
  maxBytesPerWindow: number;
}

interface MetaCredentialProxyLimitError {
  ok: false;
  status: number;
  code: string;
  error: string;
  retryAfterSeconds: number;
}

interface MetaCredentialProxyLease {
  chargeBytes(bytes: number, now?: number): MetaCredentialProxyLimitError | null;
  release(): void;
}

interface MetaCredentialProxyGeneration {
  limiter: MetaCredentialProxyLimiter;
  controllers: Set<AbortController>;
  liveTestBudget: MetaLiveTestBudget | null;
}

interface MetaLiveTestBudget {
  readonly generationLimit: number;
  readonly maxOutputTokens: number;
  generationCount: number;
}

/** Generation-local limiter; exported so small-limit hermetic tests need no large allocations. */
export class MetaCredentialProxyLimiter {
  private windowStartedAt = 0;
  private requestCount = 0;
  private byteCount = 0;
  private activeCount = 0;

  constructor(private readonly limits: MetaCredentialProxyLimits = META_CREDENTIAL_PROXY_LIMITS) {}

  acquire(now = Date.now()): MetaCredentialProxyLease | MetaCredentialProxyLimitError {
    this.rollWindow(now);
    if (this.activeCount >= this.limits.maxConcurrentRequests) {
      return limitError(
        'meta_proxy_concurrency_limited',
        'Meta already has several requests in progress. Wait for one to finish, then try again.',
        1,
      );
    }
    if (this.requestCount >= this.limits.maxRequestsPerWindow) {
      return limitError(
        'meta_proxy_rate_limited',
        'Cortex has sent many Meta requests in a short time. Wait a moment, then try again.',
        this.retryAfterSeconds(now),
      );
    }
    this.activeCount += 1;
    this.requestCount += 1;
    let released = false;
    return {
      chargeBytes: (bytes, observedAt = Date.now()) => this.chargeBytes(bytes, observedAt),
      release: () => {
        if (released) return;
        released = true;
        this.activeCount = Math.max(0, this.activeCount - 1);
      },
    };
  }

  private chargeBytes(bytes: number, now: number): MetaCredentialProxyLimitError | null {
    this.rollWindow(now);
    if (!Number.isSafeInteger(bytes) || bytes < 0 || this.byteCount + bytes > this.limits.maxBytesPerWindow) {
      return limitError(
        'meta_proxy_budget_exceeded',
        'Cortex has reached its short-term Meta data limit. Wait a moment, then try again.',
        this.retryAfterSeconds(now),
      );
    }
    this.byteCount += bytes;
    return null;
  }

  private rollWindow(now: number): void {
    if (this.windowStartedAt && now - this.windowStartedAt < this.limits.windowMs) return;
    this.windowStartedAt = now;
    this.requestCount = 0;
    this.byteCount = 0;
  }

  private retryAfterSeconds(now: number): number {
    return Math.max(1, Math.ceil((this.windowStartedAt + this.limits.windowMs - now) / 1000));
  }
}

export interface MetaCredentialProxy {
  origin: string;
  capability: string;
  /** Present only for an explicitly budgeted live-test process. */
  liveTestBudget(): { generationLimit: number; maxOutputTokens: number; generationCount: number } | null;
  close(): Promise<void>;
}

interface MetaCredentialProxyStore {
  proxy: MetaCredentialProxy | null;
  starting: Promise<MetaCredentialProxy> | null;
  generation: number;
}

const storeKey = Symbol.for('cortex.metaModelApiProxy');

function store(): MetaCredentialProxyStore {
  const target = globalThis as typeof globalThis & { [storeKey]?: MetaCredentialProxyStore };
  if (!target[storeKey]) target[storeKey] = { proxy: null, starting: null, generation: 0 };
  return target[storeKey]!;
}

export async function ensureMetaCredentialProxy(): Promise<MetaCredentialProxy> {
  const current = store();
  if (current.proxy) return current.proxy;
  if (current.starting) return current.starting;
  const generation = current.generation;
  const starting = startProxy()
    .then(async (proxy) => {
      if (current.generation !== generation) {
        await proxy.close();
        throw Object.assign(new Error('Meta connection changed while Cortex was starting it. Please try again.'), { code: 'meta_proxy_reset' });
      }
      current.proxy = proxy;
      return proxy;
    })
    .finally(() => {
      if (current.starting === starting) current.starting = null;
    });
  current.starting = starting;
  return starting;
}

export async function resetMetaCredentialProxy(): Promise<void> {
  const current = store();
  current.generation += 1;
  const proxy = current.proxy;
  const starting = current.starting;
  current.proxy = null;
  if (proxy) await proxy.close();
  if (starting) await starting.catch(() => {});
}

async function startProxy(): Promise<MetaCredentialProxy> {
  if (!readMetaApiCredential()) {
    throw Object.assign(new Error('Add your Meta API key in the Meta setup screen, then try again.'), { status: 400, code: 'meta_key_required' });
  }
  const capability = crypto.randomBytes(32).toString('hex');
  const generation: MetaCredentialProxyGeneration = {
    limiter: new MetaCredentialProxyLimiter(),
    controllers: new Set(),
    liveTestBudget: metaLiveTestBudgetFromEnvironment(),
  };
  const server = http.createServer({ maxHeaderSize: MAX_HEADER_BYTES }, (req, res) => {
    void handleRequest(req, res, capability, generation);
  });
  server.maxHeadersCount = 64;
  server.requestTimeout = REQUEST_TIMEOUT_MS;
  server.headersTimeout = 15_000;
  server.on('connect', (_req, socket) => socket.destroy());
  server.on('upgrade', (_req, socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port: 0, host: '127.0.0.1', exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    await closeServer(server);
    throw new Error('Cortex could not start Meta on this device. Restart Cortex, then try again.');
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    capability,
    liveTestBudget: () => generation.liveTestBudget ? { ...generation.liveTestBudget } : null,
    close: () => {
      for (const controller of generation.controllers) controller.abort();
      generation.controllers.clear();
      return closeServer(server);
    },
  };
}

async function handleRequest(
  req: IncomingMessage,
  res: ServerResponse,
  capability: string,
  generation: MetaCredentialProxyGeneration,
): Promise<void> {
  if (!isLoopback(req.socket.remoteAddress) || !authorized(req, capability)) {
    respond(res, 401, 'meta_proxy_unauthorized', 'Unauthorized Meta credential proxy request.');
    return;
  }
  if (!validHost(req)) {
    respond(res, 400, 'meta_proxy_host_invalid', 'Invalid Meta credential proxy host.');
    return;
  }
  const request = normalizeRequest(req);
  if (!request) {
    respond(res, 404, 'meta_proxy_request_unsupported', 'Unsupported Meta Model API request.');
    return;
  }
  const credential = readMetaApiCredential();
  if (!credential) {
    respond(res, 401, 'meta_key_required', 'Meta Model API key is not configured.');
    return;
  }
  const acquired = generation.limiter.acquire();
  if ('ok' in acquired) {
    respondLimitError(res, acquired);
    return;
  }
  const lease = acquired;
  let body: Buffer;
  try {
    body = await readBody(req, MAX_REQUEST_BYTES);
    const bodyError = validateBody(req, request, body);
    if (bodyError) throw bodyError;
    body = applyMetaLiveTestOutputLimit(request, body, generation.liveTestBudget);
    const budgetError = lease.chargeBytes(body.length);
    if (budgetError) {
      throw Object.assign(new Error(budgetError.error), budgetError);
    }
  } catch (error: any) {
    respond(
      res,
      error?.status || 400,
      error?.code || 'meta_proxy_request_invalid',
      error?.message || 'Invalid Meta request body.',
    );
    lease.release();
    return;
  }
  const controller = new AbortController();
  const liveTestBudgetError = claimMetaLiveTestGeneration(request, generation.liveTestBudget);
  if (liveTestBudgetError) {
    respond(res, liveTestBudgetError.status, liveTestBudgetError.code, liveTestBudgetError.message);
    lease.release();
    return;
  }
  generation.controllers.add(controller);
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const abort = () => controller.abort();
  req.once('aborted', abort);
  res.once('close', abort);
  try {
    const upstream = await fetch(`https://api.meta.ai${request.path}`, {
      method: request.method,
      headers: upstreamHeaders(req, credential.apiKey, body.length),
      ...(body.length ? { body: Uint8Array.from(body) as unknown as BodyInit } : {}),
      signal: controller.signal,
      redirect: 'error',
    });
    await relayResponse(upstream, res, lease);
  } catch (error: any) {
    const message = error?.name === 'AbortError'
      ? 'Meta took too long to respond. Please try again.'
      : 'Meta is unavailable right now. Please try again.';
    respond(res, 502, error?.name === 'AbortError' ? 'meta_proxy_timeout' : 'meta_proxy_unavailable', message);
  } finally {
    clearTimeout(timeout);
    req.off('aborted', abort);
    res.off('close', abort);
    generation.controllers.delete(controller);
    lease.release();
  }
}

function normalizeRequest(req: IncomingMessage): { method: string; path: string } | null {
  const method = req.method?.toUpperCase() || '';
  if (!req.url || req.url.includes('\\') || /%2f|%5c|%2e/i.test(req.url)) return null;
  let url: URL;
  try {
    url = new URL(req.url, 'http://127.0.0.1');
  } catch {
    return null;
  }
  if (url.origin !== 'http://127.0.0.1' || url.search || url.hash || url.pathname !== decodeURIComponent(url.pathname)) return null;
  const path = url.pathname;
  return ALLOWED_REQUESTS.has(`${method} ${path}`) ? { method, path } : null;
}

function upstreamHeaders(req: IncomingMessage, apiKey: string, bodyLength: number): Headers {
  const headers = new Headers();
  const contentType = singleHeader(req.headers['content-type']);
  const accept = singleHeader(req.headers.accept);
  if (contentType && contentType.length <= 256) headers.set('content-type', contentType);
  if (accept && accept.length <= 256) headers.set('accept', accept);
  if (bodyLength) headers.set('content-length', String(bodyLength));
  headers.set('authorization', `Bearer ${apiKey}`);
  return headers;
}

async function relayResponse(upstream: Response, res: ServerResponse, lease: MetaCredentialProxyLease): Promise<void> {
  if (!upstream.ok) {
    try { await upstream.body?.cancel(); } catch { /* best effort */ }
    const failure = normalizedUpstreamFailure(upstream);
    respond(res, failure.status, failure.code, failure.error, failure.retryAfterSeconds);
    return;
  }
  const contentType = upstream.headers.get('content-type');
  if (contentType) res.setHeader('content-type', contentType.slice(0, 256));
  res.statusCode = upstream.status;
  if (!upstream.body) {
    res.end();
    return;
  }
  const reader = upstream.body.getReader();
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > MAX_RESPONSE_BYTES) throw new Error('Meta Model API response exceeded the proxy limit.');
      const budgetError = lease.chargeBytes(next.value.byteLength);
      if (budgetError) throw Object.assign(new Error(budgetError.error), budgetError);
      if (!res.write(Buffer.from(next.value))) await onceDrain(res);
    }
    res.end();
  } catch (error: any) {
    try { await reader.cancel(); } catch { /* best effort */ }
    if (!res.headersSent) {
      respond(
        res,
        error?.status || 502,
        error?.code || 'meta_proxy_response_invalid',
        error?.message || 'Meta Model API response could not be relayed.',
        error?.retryAfterSeconds,
      );
    }
    else res.destroy();
  }
}

function normalizedUpstreamFailure(upstream: Response): {
  status: number;
  code: string;
  error: string;
  retryAfterSeconds?: number;
} {
  const status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
  if (status === 401 || status === 403) {
    return { status, code: 'meta_key_invalid', error: 'Meta did not accept this API key. Check the key, then try again.' };
  }
  if (status === 404) {
    return { status, code: 'meta_model_unavailable', error: 'This Meta model is not available for the current account.' };
  }
  if (status === 429) {
    return {
      status,
      code: 'meta_rate_limited',
      error: 'Meta is busy right now. Wait a moment, then try again.',
      retryAfterSeconds: boundedRetryAfter(upstream.headers.get('retry-after')),
    };
  }
  if (status >= 500) {
    return { status, code: 'meta_service_unavailable', error: 'Meta is temporarily unavailable. Please try again shortly.' };
  }
  return { status, code: 'meta_request_failed', error: 'Meta could not complete this request. Please try again.' };
}

function boundedRetryAfter(value: string | null): number {
  if (!value || !/^\d{1,4}$/.test(value)) return 30;
  return Math.max(1, Math.min(300, Number(value)));
}

function validateBody(
  req: IncomingMessage,
  request: { method: string; path: string },
  body: Buffer,
): Error | null {
  if (request.method === 'GET') {
    return body.length === 0
      ? null
      : policyError(400, 'meta_proxy_request_invalid', 'Meta model-list requests cannot include a body.');
  }
  if (singleHeader(req.headers['content-encoding'])) {
    return policyError(415, 'meta_proxy_content_encoding_unsupported', 'Compressed Meta request bodies are not supported.');
  }
  const contentType = singleHeader(req.headers['content-type']) || '';
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(contentType.trim())) {
    return policyError(415, 'meta_proxy_content_type_invalid', 'Meta requests must use application/json.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString('utf8'));
  } catch {
    return policyError(400, 'meta_proxy_json_invalid', 'Meta request body must be valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return policyError(400, 'meta_proxy_json_invalid', 'Meta request body must be a JSON object.');
  }
  const model = (parsed as Record<string, unknown>).model;
  if (!isSupportedMetaModelApiModel(model)) {
    return policyError(400, 'meta_model_unavailable', 'Choose a supported Meta Muse model, then try again.');
  }
  return null;
}

function metaLiveTestBudgetFromEnvironment(): MetaLiveTestBudget | null {
  const rawLimit = process.env.CORTEX_META_LIVE_TEST_GENERATION_LIMIT;
  const rawOutput = process.env.CORTEX_META_LIVE_TEST_MAX_OUTPUT_TOKENS;
  if (rawLimit === undefined && rawOutput === undefined) return null;
  if (!/^\d+$/.test(rawLimit || '') || !/^\d+$/.test(rawOutput || '')) {
    throw new Error('Meta live-test budget requires integer generation and output-token limits.');
  }
  const generationLimit = Number(rawLimit);
  const maxOutputTokens = Number(rawOutput);
  if (generationLimit < 1 || generationLimit > 4 || maxOutputTokens < 1 || maxOutputTokens > 256) {
    throw new Error('Meta live-test budget exceeds the allowed 4 generations / 256 output tokens.');
  }
  return { generationLimit, maxOutputTokens, generationCount: 0 };
}

function applyMetaLiveTestOutputLimit(
  request: { method: string; path: string },
  body: Buffer,
  budget: MetaLiveTestBudget | null,
): Buffer {
  if (!budget || request.method !== 'POST' || request.path !== '/v1/responses') return body;
  const parsed = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
  const requested = typeof parsed.max_output_tokens === 'number' && Number.isFinite(parsed.max_output_tokens)
    ? Math.floor(parsed.max_output_tokens)
    : budget.maxOutputTokens;
  return Buffer.from(JSON.stringify({
    ...parsed,
    max_output_tokens: Math.max(1, Math.min(requested, budget.maxOutputTokens)),
  }), 'utf8');
}

function claimMetaLiveTestGeneration(
  request: { method: string; path: string },
  budget: MetaLiveTestBudget | null,
): { status: number; code: string; message: string } | null {
  if (!budget || request.method !== 'POST' || request.path !== '/v1/responses') return null;
  if (budget.generationCount >= budget.generationLimit) {
    return {
      status: 429,
      code: 'meta_live_test_generation_budget_exceeded',
      message: 'The Meta live-test generation budget has been exhausted.',
    };
  }
  budget.generationCount += 1;
  return null;
}

function readBody(req: IncomingMessage, maximum: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maximum) {
        reject(Object.assign(new Error('Meta Model API request exceeds the proxy limit.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.once('end', () => resolve(Buffer.concat(chunks)));
    req.once('error', reject);
    req.once('aborted', () => reject(Object.assign(new Error('Meta request was aborted.'), { status: 499 })));
  });
}

function authorized(req: IncomingMessage, capability: string): boolean {
  const raw = singleHeader(req.headers.authorization);
  const value = raw?.match(/^Bearer ([0-9a-f]{64})$/i)?.[1];
  if (!value) return false;
  return crypto.timingSafeEqual(Buffer.from(value, 'utf8'), Buffer.from(capability, 'utf8'));
}

function validHost(req: IncomingMessage): boolean {
  const host = singleHeader(req.headers.host);
  const port = req.socket.localPort;
  return Boolean(host && port && host.toLowerCase() === `127.0.0.1:${port}`);
}

function singleHeader(value: string | string[] | undefined): string | null {
  if (typeof value === 'string') return value;
  return Array.isArray(value) && value.length === 1 ? value[0] : null;
}

function isLoopback(address: string | undefined): boolean {
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function respond(res: ServerResponse, status: number, code: string, error: string, retryAfterSeconds?: number): void {
  if (res.headersSent) return;
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  if (retryAfterSeconds) res.setHeader('retry-after', String(retryAfterSeconds));
  res.end(JSON.stringify({ error, code }));
}

function respondLimitError(res: ServerResponse, error: MetaCredentialProxyLimitError): void {
  respond(res, error.status, error.code, error.error, error.retryAfterSeconds);
}

function limitError(code: string, error: string, retryAfterSeconds: number): MetaCredentialProxyLimitError {
  return { ok: false, status: 429, code, error, retryAfterSeconds };
}

function policyError(status: number, code: string, message: string): Error {
  return Object.assign(new Error(message), { status, code });
}

function onceDrain(res: ServerResponse): Promise<void> {
  return new Promise((resolve, reject) => {
    res.once('drain', resolve);
    res.once('error', reject);
  });
}

function closeServer(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    // Closing the listener alone waits for idle/keep-alive clients. Tear them
    // down after active upstream work has been aborted so key rotation and app
    // shutdown complete promptly and the old capability stops being useful.
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
  });
}
