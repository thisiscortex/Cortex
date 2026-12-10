/* CORTEX_AI_TRADER_NATIVE_BOOTSTRAP */
(() => {
  if (globalThis.__cortexAiTraderNativeBootstrapInstalled) return;
  globalThis.__cortexAiTraderNativeBootstrapInstalled = true;
  const bridge = globalThis.cortexAiTraderLegacy;
  if (!bridge) throw new Error('Cortex AI Trader native bridge is unavailable.');

  const storageListeners = new Set();
  const runtimeListeners = new Set();
  let storagePollTimer = null;
  let storagePollActive = false;

  function invokeStorage(area, operation, args) {
    const callback = typeof args.at(-1) === 'function' ? args.pop() : null;
    const hasValue = args.length > 0;
    const request = bridge.storage(area, operation, args[0], hasValue);
    if (!callback) return request;
    void request.then(
      (result) => callback(result),
      () => callback(operation === 'get' ? {} : undefined),
    );
    return undefined;
  }

  function scheduleStoragePoll(delay = 0) {
    if (!storageListeners.size || storagePollTimer !== null) return;
    storagePollTimer = setTimeout(() => {
      storagePollTimer = null;
      void pollStorageChanges();
    }, delay);
  }

  async function pollStorageChanges() {
    if (!storageListeners.size || storagePollActive) return;
    storagePollActive = true;
    try {
      const rows = await bridge.storage('local', 'changes', undefined, false);
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!row?.changes || !['local', 'session'].includes(row.areaName)) continue;
        for (const listener of [...storageListeners]) {
          try { listener(row.changes, row.areaName); } catch {}
        }
      }
    } catch {}
    finally {
      storagePollActive = false;
      scheduleStoragePoll(750);
    }
  }

  const onChanged = {
    addListener(listener) {
      if (typeof listener !== 'function') return;
      storageListeners.add(listener);
      scheduleStoragePoll();
    },
    removeListener(listener) {
      storageListeners.delete(listener);
      if (!storageListeners.size && storagePollTimer !== null) {
        clearTimeout(storagePollTimer);
        storagePollTimer = null;
      }
    },
    hasListener(listener) { return storageListeners.has(listener); },
  };

  function responseFor(message, value, error = null) {
    return error
      ? {
          type: 'ERROR_RESPONSE',
          payload: { requestId: message?.id || '', error: String(error?.message || error), code: 'NATIVE_UI_MESSAGE_FAILED' },
          timestamp: Date.now(),
        }
      : {
          type: 'SUCCESS_RESPONSE',
          payload: { requestId: message?.id || '', data: value, messageType: message?.type || '' },
          timestamp: Date.now(),
        };
  }

  function sendMessage(...args) {
    const callback = typeof args.at(-1) === 'function' ? args.pop() : null;
    const message = args.length > 1 && typeof args[0] === 'string' ? args[1] : args[0];
    const request = bridge.message(message).then(
      (value) => responseFor(message, value),
      (error) => responseFor(message, null, error),
    );
    const deliver = (response) => {
      callback?.(response);
      for (const listener of [...runtimeListeners]) {
        try { listener(response, {}, () => {}); } catch {}
      }
      return response;
    };
    if (!callback) return request.then(deliver);
    void request.then(deliver);
    return undefined;
  }

  const storage = {
    local: {
      get: (...args) => invokeStorage('local', 'get', args),
      set: (...args) => invokeStorage('local', 'set', args),
      remove: (...args) => invokeStorage('local', 'remove', args),
    },
    session: {
      get: (...args) => invokeStorage('session', 'get', args),
      set: (...args) => invokeStorage('session', 'set', args),
      remove: (...args) => invokeStorage('session', 'remove', args),
    },
    onChanged,
  };
  const runtime = {
    lastError: null,
    sendMessage,
    onMessage: {
      addListener(listener) { if (typeof listener === 'function') runtimeListeners.add(listener); },
      removeListener(listener) { runtimeListeners.delete(listener); },
      hasListener(listener) { return runtimeListeners.has(listener); },
    },
    getURL(value = '') { return new URL(String(value), location.href).toString(); },
    getManifest() { return { name: 'Cortex AI Trader', version: '1.0.148', manifest_version: 3 }; },
    reload() { location.reload(); },
  };
  const tabs = {
    create(createProperties = {}, callback) {
      const request = bridge.openExternal(String(createProperties?.url || '')).then(() => ({ id: -1, url: String(createProperties?.url || '') }));
      if (typeof callback !== 'function') return request;
      void request.then((tab) => callback(tab), () => callback(undefined));
      return undefined;
    },
  };

  const chromeObject = globalThis.chrome || {};
  Object.defineProperty(chromeObject, 'storage', { configurable: true, enumerable: true, value: storage });
  Object.defineProperty(chromeObject, 'runtime', { configurable: true, enumerable: true, value: runtime });
  Object.defineProperty(chromeObject, 'tabs', { configurable: true, enumerable: true, value: tabs });
  if (!globalThis.chrome) Object.defineProperty(globalThis, 'chrome', { configurable: true, value: chromeObject });
})();
