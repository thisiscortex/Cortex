const MAX_RESPONSE_BYTES = 18 * 1024 * 1024;

function createAiTraderApiClient({ getAppUrl, token }) {
  if (typeof getAppUrl !== 'function' || typeof token !== 'string' || !token) {
    throw new Error('AI Trader internal API requires a dynamic app URL and launch token');
  }

  async function request(pathname, options = {}) {
    if (!/^\/api\/(?:ai-trader\/(?:config|package|providers(?:\/[^/]+\/(?:models|test))?|analyze|legacy-infer)(?:\?.*)?|appstore\/dopamine-config|codex-cli\/login(?:\?id=[A-Za-z0-9-]{1,100})?)$/.test(pathname)) {
      throw new Error('Unsupported AI Trader internal API path');
    }
    const base = new URL(getAppUrl());
    if (base.hostname !== '127.0.0.1' && base.hostname !== 'localhost' && base.hostname !== '::1') {
      throw new Error('AI Trader internal API must use a loopback Cortex origin');
    }
    const url = new URL(pathname, base);
    if (url.origin !== base.origin) throw new Error('AI Trader internal API origin mismatch');
    const controller = new AbortController();
    const maxTimeoutMs = Number.isFinite(Number(options.maxTimeoutMs))
      ? Math.max(1_000, Math.min(Number(options.maxTimeoutMs), 420_000))
      : 190_000;
    const timeoutMs = Math.max(1_000, Math.min(Number(options.timeoutMs) || 60_000, maxTimeoutMs));
    const timer = setTimeout(() => controller.abort(new Error('AI Trader internal request timed out')), timeoutMs);
    try {
      const response = await fetch(url, {
        method: options.method || 'GET',
        headers: {
          'X-Cortex-AI-Trader-UI-Token': token,
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal,
        redirect: 'error',
        cache: 'no-store',
      });
      const contentType = response.headers.get('content-type') || '';
      if (!/^application\/json(?:;|$)/i.test(contentType)) throw Object.assign(new Error('AI Trader internal API returned an invalid content type'), { status: 502 });
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > MAX_RESPONSE_BYTES) throw Object.assign(new Error('AI Trader internal response is too large'), { status: 502 });
      const text = await response.text();
      if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw Object.assign(new Error('AI Trader internal response is too large'), { status: 502 });
      let payload;
      try { payload = text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('AI Trader internal API returned invalid JSON'), { status: 502 }); }
      if (!response.ok) {
        throw Object.assign(new Error(sanitizeMessage(payload?.error || `AI Trader request failed (${response.status})`)), {
          status: response.status,
          code: typeof payload?.code === 'string' ? payload.code : 'AI_TRADER_INTERNAL_ERROR',
        });
      }
      return payload;
    } catch (error) {
      if (controller.signal.aborted || options.signal?.aborted) {
        throw Object.assign(new Error(options.signal?.aborted ? 'AI Trader request was cancelled' : 'AI Trader internal request timed out'), {
          status: options.signal?.aborted ? 499 : 504,
          code: options.signal?.aborted ? 'AI_TRADER_CANCELLED' : 'AI_TRADER_INTERNAL_TIMEOUT',
        });
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    packageLifecycle: (action) => request('/api/ai-trader/package', { method: 'POST', body: { action }, timeoutMs: 420_000, maxTimeoutMs: 420_000 }),
    getConfig: () => request('/api/ai-trader/config'),
    updateConfig: (patch) => request('/api/ai-trader/config', { method: 'PATCH', body: patch }),
    listProviders: (force = false) => request(`/api/ai-trader/providers${force ? '?force=1' : ''}`, { timeoutMs: 75_000 }),
    listModels: (provider, force = false) => request(`/api/ai-trader/providers/${encodeURIComponent(provider)}/models${force ? '?force=1' : ''}`, { timeoutMs: 75_000 }),
    testProvider: (provider, model, signal) => request(`/api/ai-trader/providers/${encodeURIComponent(provider)}/test`, { method: 'POST', body: { model }, signal, timeoutMs: 185_000 }),
    startCodexLogin: () => request('/api/codex-cli/login', { method: 'POST', body: { action: 'start' }, timeoutMs: 20_000 }),
    getCodexLogin: (id) => {
      if (!/^[A-Za-z0-9-]{1,100}$/.test(String(id || ''))) throw new Error('Invalid Codex login session');
      return request(`/api/codex-cli/login?id=${encodeURIComponent(id)}`, { timeoutMs: 20_000 });
    },
    stopCodexLogin: (id) => {
      if (!/^[A-Za-z0-9-]{1,100}$/.test(String(id || ''))) throw new Error('Invalid Codex login session');
      return request('/api/codex-cli/login', { method: 'POST', body: { action: 'stop', id }, timeoutMs: 20_000 });
    },
    analyze: (input, signal) => request('/api/ai-trader/analyze', { method: 'POST', body: input, signal, timeoutMs: 185_000 }),
    legacyInfer: (input, signal) => request('/api/ai-trader/legacy-infer', { method: 'POST', body: input, signal, timeoutMs: 370_000, maxTimeoutMs: 420_000 }),
    installTradingView: async (signal) => {
      const result = await request('/api/appstore/dopamine-config', {
        method: 'POST',
        body: { action: 'download-tradingview' },
        signal,
        timeoutMs: 20_000,
      });
      if (result?.download?.state !== 'success') return result;
      const opened = await request('/api/appstore/dopamine-config', {
        method: 'POST',
        body: { action: 'open-tradingview-installer' },
        signal,
        timeoutMs: 20_000,
      });
      return { ...result, installer: opened?.installer };
    },
  };
}

function sanitizeMessage(value) {
  return String(value || 'AI Trader request failed')
    .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
    .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 500);
}

module.exports = { createAiTraderApiClient };
