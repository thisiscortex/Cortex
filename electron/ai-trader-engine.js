const path = require('path');
const { randomUUID } = require('crypto');

const INVOKE_TIMEOUTS = Object.freeze({
  engineReady: 45_000,
  extensionStorage: 30_000,
  configureLegacyInference: 30_000,
  syncLegacyInferenceMode: 45_000,
  executeTradePlan: 180_000,
  legacyUiMessage: 420_000,
  stop: 30_000,
});

function createAiTraderEngine({ utilityProcess, runtimePath, bridgePath, handleHostRequest, verifyRuntime }) {
  if (!utilityProcess || typeof utilityProcess.fork !== 'function') throw new Error('AI Trader engine requires Electron utilityProcess.');
  if (typeof handleHostRequest !== 'function') throw new Error('AI Trader engine requires an Electron host handler.');
  const engineEntry = path.join(__dirname, 'ai-trader-engine-process.js');
  let child = null;
  let startRequest = null;
  let stopping = null;
  let ready = null;
  const pending = new Map();

  function publicError(error) {
    return String(error?.message || error || 'AI Trader engine failed')
      .replace(/((?:api|secret|token|password|credential|private)[-_ ]?(?:key)?\s*[:=]\s*)\S+/gi, '$1[redacted]')
      .replace(/\b(?:0x)?[0-9a-fA-F]{64}\b/g, '[redacted-private-key]')
      .replace(/[\r\n\t]+/g, ' ')
      .slice(0, 2000);
  }

  function settleAll(error) {
    for (const row of pending.values()) {
      clearTimeout(row.timer);
      row.reject(error);
    }
    pending.clear();
  }

  function onMessage(raw) {
    const message = raw && typeof raw === 'object' && Object.prototype.hasOwnProperty.call(raw, 'data') ? raw.data : raw;
    if (!message || typeof message !== 'object') return;
    if (message.type === 'engine-ready') {
      ready?.resolve(message.ready || { ready: true });
      return;
    }
    if (message.type === 'engine-failed') {
      ready?.reject(new Error(publicError(message.error)));
      return;
    }
    if (message.type === 'invoke-result') {
      const row = pending.get(message.id);
      if (!row) return;
      pending.delete(message.id);
      clearTimeout(row.timer);
      if (message.ok) row.resolve(message.result);
      else row.reject(new Error(publicError(message.error)));
      return;
    }
    if (message.type === 'host-request') {
      const recipient = child;
      void Promise.resolve().then(() => handleHostRequest(String(message.method || ''), message.payload || {})).then(
        (result) => { if (child === recipient) recipient?.postMessage({ type: 'host-result', id: message.id, ok: true, result }); },
        (error) => { if (child === recipient) recipient?.postMessage({ type: 'host-result', id: message.id, ok: false, error: publicError(error) }); },
      );
    }
  }

  async function start() {
    if (stopping) throw new Error('AI Trader engine is still stopping.');
    if (startRequest) return startRequest;
    if (verifyRuntime) verifyRuntime();
    startRequest = new Promise((resolve, reject) => {
      ready = { resolve, reject };
      child = utilityProcess.fork(engineEntry, [runtimePath, bridgePath], {
        serviceName: 'Cortex AI Trader Engine',
        env: { ...process.env },
      });
      const owned = child;
      owned.on('message', (message) => { if (child === owned) onMessage(message); });
      owned.once('exit', (code) => {
        if (child !== owned) return;
        const error = new Error(`AI Trader Electron engine exited${Number.isInteger(code) ? ` (${code})` : ''}.`);
        ready?.reject(error);
        settleAll(error);
        child = null;
        startRequest = null;
        stopping = null;
      });
      const timer = setTimeout(() => reject(new Error('AI Trader Electron engine startup timed out.')), 45_000);
      timer.unref?.();
      const originalResolve = ready.resolve;
      const originalReject = ready.reject;
      ready.resolve = (value) => { clearTimeout(timer); originalResolve(value); };
      ready.reject = (error) => { clearTimeout(timer); originalReject(error); };
    });
    try { return await startRequest; } catch (error) {
      if (child) { try { child.kill(); } catch {} }
      child = null;
      startRequest = null;
      throw error;
    }
  }

  async function invoke(method, payload = {}) {
    await start();
    if (!child) throw new Error('AI Trader Electron engine is unavailable.');
    const id = randomUUID();
    const timeoutMs = INVOKE_TIMEOUTS[method] || 120_000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`AI Trader Electron engine ${method} timed out.`));
      }, timeoutMs);
      timer.unref?.();
      pending.set(id, { resolve, reject, timer });
      child.postMessage({ type: 'invoke', id, method, payload });
    });
  }

  async function dispose() {
    if (stopping) return stopping;
    const current = child;
    if (!current) return;
    settleAll(new Error('AI Trader Electron engine stopped.'));
    stopping = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('AI Trader engine did not confirm shutdown; runtime replacement refused.')), 5000);
      current.once('exit', () => { clearTimeout(timer); resolve(); });
      try { current.kill(); } catch (error) { clearTimeout(timer); reject(error); }
    });
    await stopping;
    stopping = null;
  }

  return { start, invoke, dispose, status: () => ({ running: !!child, ready: !!child && !!startRequest, stopping: !!stopping }) };
}

module.exports = { createAiTraderEngine };
