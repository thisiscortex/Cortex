const crypto = require('crypto');

const PROVIDERS = new Set(['grok', 'antigravity', 'meta']);

function createHostProviderClient({ accountId, timeoutMs = 125000 }) {
  const pending = new Map();
  const onMessage = (message) => {
    if (!message || message.type !== 'messenger-provider-result' || typeof message.requestId !== 'string') return;
    const request = pending.get(message.requestId);
    if (!request) return;
    pending.delete(message.requestId);
    clearTimeout(request.timer);
    if (message.ok === true && typeof message.reply === 'string' && message.reply.trim()) {
      request.resolve({ reply: message.reply, sessionId: message.sessionId, slug: message.slug });
    } else {
      request.reject(Object.assign(new Error(`Provider turn failed (${message.error || 'unknown'})`), { code: message.error || 'provider_turn_failed' }));
    }
  };
  process.on('message', onMessage);

  function ask({ scope, key, provider, prompt, name, phone }) {
    if (!PROVIDERS.has(provider)) return Promise.reject(new Error(`Unsupported host provider: ${provider}`));
    if (!process.connected || typeof process.send !== 'function') return Promise.reject(new Error('Cortex host is unavailable'));
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(Object.assign(new Error(`${provider} timed out`), { code: 'turn_timeout' }));
      }, timeoutMs);
      timer.unref();
      pending.set(requestId, { resolve, reject, timer });
      process.send({
        type: 'messenger-provider-turn', requestId, accountId, scope, key, provider, prompt,
        ...(name ? { name: String(name).slice(0, 512) } : {}),
        ...(phone && /^[0-9]{5,20}$/.test(phone) ? { phone } : {}),
      }, (error) => {
        if (!error) return;
        const request = pending.get(requestId);
        if (!request) return;
        pending.delete(requestId);
        clearTimeout(request.timer);
        reject(error);
      });
    });
  }

  function close() {
    process.removeListener('message', onMessage);
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error('WhatsApp worker stopped'));
    }
    pending.clear();
  }

  process.once('disconnect', close);

  return { ask, close, supports: (provider) => PROVIDERS.has(provider) };
}

module.exports = { createHostProviderClient };
