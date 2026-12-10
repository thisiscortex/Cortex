(function () {
  // Electron MV3 service workers do not expose browser timer globals. Use the
  // worker scheduler (or AbortSignal.timeout fallback) so reviewed bundles can
  // retain bounded delays without relying on a long-lived window event loop.
  if (typeof globalThis.setTimeout !== 'function') {
    let nextTimerId = 1;
    const activeTimers = new Set();
    globalThis.setTimeout = function (callback, delay, ...args) {
      const id = nextTimerId++;
      const run = () => {
        if (!activeTimers.delete(id)) return;
        if (typeof callback === 'function') callback(...args);
      };
      activeTimers.add(id);
      if (globalThis.scheduler?.postTask) {
        void globalThis.scheduler.postTask(run, { delay: Math.max(0, Number(delay) || 0) }).catch(() => activeTimers.delete(id));
      } else if (typeof globalThis.AbortSignal?.timeout === 'function') {
        const signal = globalThis.AbortSignal.timeout(Math.max(0, Number(delay) || 0));
        signal.addEventListener('abort', run, { once: true });
      } else {
        void Promise.resolve().then(run);
      }
      return id;
    };
    globalThis.clearTimeout = function (id) { activeTimers.delete(id); };
  }
  // WorkerGlobalScope.fetch is receiver-branded in Chromium. MetaMask passes
  // the function through its network client, which later calls it detached
  // from the worker global; Chromium then throws `Illegal invocation` and the
  // selected network remains stuck in a connecting state. Bind it once before
  // exposing the window alias so both globalThis.fetch and window.fetch retain
  // the correct receiver.
  if (typeof globalThis.fetch === 'function' && globalThis.fetch.__cortexWorkerBound !== true) {
    try {
      const boundFetch = globalThis.fetch.bind(globalThis);
      Object.defineProperty(boundFetch, '__cortexWorkerBound', { value: true });
      globalThis.fetch = boundFetch;
    } catch {}
  }
  // Many MV3 SW bundles check window.* rather than globalThis.* (MetaMask, Preact, React).
  if (typeof globalThis.window === 'undefined') {
    globalThis.window = globalThis;
  }
  // Polyfill animation frame APIs — required by React (used by MetaMask and others).
  if (typeof globalThis.requestAnimationFrame !== 'function') {
    globalThis.requestAnimationFrame = function (cb) { return setTimeout(cb, 16); };
  }
  if (typeof globalThis.cancelAnimationFrame !== 'function') {
    globalThis.cancelAnimationFrame = function (id) { clearTimeout(id); };
  }

  // Stub chrome.sessions — not implemented in Electron's extension layer.
  // MetaMask calls chrome.sessions.onRemoved.addListener on startup.
  // chrome.windows is not implemented in Electron. webextension-polyfill returns the native
  // globalThis.browser as-is here (it does not wrap chrome), so stub browser.windows too.
  const windowEventState = globalThis.__cortexWindowEventState || {
    onRemoved: [],
    onCreated: [],
    onFocusChanged: [],
    onBoundsChanged: [],
  };
  globalThis.__cortexWindowEventState = windowEventState;
  if (globalThis.chrome || globalThis.browser) {
    const noop = () => {};
    const ev = (name) => ({
      addListener: (fn) => {
        const list = windowEventState[name] || [];
        if (typeof fn === 'function' && !list.includes(fn)) list.push(fn);
        windowEventState[name] = list;
      },
      removeListener: (fn) => {
        const list = windowEventState[name] || [];
        const index = list.indexOf(fn);
        if (index >= 0) list.splice(index, 1);
      },
      hasListener: (fn) => (windowEventState[name] || []).includes(fn),
    });
    const callMaybe = (promise, callback) => {
      if (typeof callback === 'function') {
        promise.then((value) => callback(value), () => callback(undefined));
        return undefined;
      }
      return promise;
    };
    const windowBridge = (api, args, fallback) => {
      const bridge = globalThis.__cortexWindowBridge;
      if (typeof bridge !== 'function') return Promise.resolve(fallback);
      return bridge(api, args);
    };
    const makeWindows = () => ({
      onRemoved: ev('onRemoved'), onCreated: ev('onCreated'), onFocusChanged: ev('onFocusChanged'), onBoundsChanged: ev('onBoundsChanged'),
      create: (createData, callback) => callMaybe(windowBridge('windows.create', [createData || {}], null), callback),
      update: (windowId, updateInfo, callback) => callMaybe(windowBridge('windows.update', [windowId, updateInfo || {}], null), callback),
      remove: (windowId, callback) => callMaybe(windowBridge('windows.remove', [windowId], undefined), callback),
      get: (windowId, getInfo, callback) => callMaybe(windowBridge('windows.get', [windowId, getInfo || {}], null), callback),
      getCurrent: (getInfo, callback) => {
        if (typeof getInfo === 'function') return callMaybe(windowBridge('windows.getCurrent', [{}], null), getInfo);
        return callMaybe(windowBridge('windows.getCurrent', [getInfo || {}], null), callback);
      },
      getLastFocused: (getInfo, callback) => {
        if (typeof getInfo === 'function') return callMaybe(windowBridge('windows.getLastFocused', [{}], null), getInfo);
        return callMaybe(windowBridge('windows.getLastFocused', [getInfo || {}], null), callback);
      },
      getAll: (getInfo, callback) => {
        if (typeof getInfo === 'function') return callMaybe(windowBridge('windows.getAll', [{}], []), getInfo);
        return callMaybe(windowBridge('windows.getAll', [getInfo || {}], []), callback);
      },
      WINDOW_ID_NONE: -1,
      WINDOW_ID_CURRENT: -2,
    });
    if (globalThis.chrome && !globalThis.chrome.windows) {
      try { globalThis.chrome.windows = makeWindows(); } catch {}
    }
    if (typeof globalThis.browser !== 'undefined' && globalThis.browser && !globalThis.browser.windows) {
      try { globalThis.browser.windows = makeWindows(); } catch {}
    }
  }

  if (globalThis.chrome && !globalThis.chrome.sessions) {
    const noop = () => {};
    const eventStub = { addListener: noop, removeListener: noop, hasListener: () => false };
    globalThis.chrome.sessions = {
      onChanged: eventStub,
      onRemoved: eventStub,
      getRecentlyClosed: noop,
      getDevices: noop,
      restore: noop,
      MAX_SESSION_RESULTS: 25,
    };
  }

  globalThis.__cortexMv3ServiceWorkerShimInstalled = true;

  // Auto-attach can report the same worker more than once while Chromium changes
  // target/session ownership. Keep one bridge state per worker global so a later
  // shim evaluation cannot replace __cortexResolve while calls created by an
  // earlier evaluation are still pending.
  const state = globalThis.__cortexMv3BridgeState || {
    nextRequestId: 1,
    pending: new Map(),
    actionClickedListeners: [],
  };
  globalThis.__cortexMv3BridgeState = state;

  function safeJson(value) {
    try {
      return JSON.stringify(value);
    } catch {
      return 'null';
    }
  }

  function invokeBridge(api, args) {
    const requestId = String(state.nextRequestId++);
    const payload = {
      requestId,
      extensionId: globalThis.chrome?.runtime?.id,
      api,
      args,
    };
    const result = new Promise((resolve, reject) => {
      state.pending.set(requestId, { resolve, reject });
      try {
        const bridge = globalThis.cortexExtBridge;
        if (typeof bridge === 'function') {
          bridge(safeJson(payload));
        } else {
          reject(new Error('Bridge binding is unavailable'));
        }
      } catch (err) {
        reject(err);
      }
    });
    return result;
  }

  function resolveFromNative(requestId, result, error) {
    const entry = state.pending.get(String(requestId));
    if (!entry) return;
    state.pending.delete(String(requestId));
    if (error) return entry.reject(new Error(String(error)));
    entry.resolve(result);
  }

  globalThis.__cortexResolve = resolveFromNative;

  function callChromeAsync(promise, callback) {
    if (typeof callback === 'function') {
      promise.then(
        (value) => callback(value),
        () => callback(undefined),
      );
      return;
    }
    return promise;
  }

  function patchAction() {
    const ns = globalThis.chrome?.action || globalThis.chrome?.browserAction;
    if (!ns || ns.__cortexPatched) return;
    ns.__cortexPatched = true;

    const originalAdd = ns.onClicked?.addListener && ns.onClicked.addListener.bind(ns.onClicked);
    const originalRemove = ns.onClicked?.removeListener && ns.onClicked.removeListener.bind(ns.onClicked);
    if (typeof originalAdd === 'function') {
      ns.onClicked.addListener = function (listener) {
        if (typeof listener === 'function' && !state.actionClickedListeners.includes(listener)) {
          state.actionClickedListeners.push(listener);
        }
        return originalAdd(listener);
      };
    }
    if (typeof originalRemove === 'function') {
      ns.onClicked.removeListener = function (listener) {
        if (typeof listener === 'function') {
          const index = state.actionClickedListeners.indexOf(listener);
          if (index >= 0) state.actionClickedListeners.splice(index, 1);
        }
        return originalRemove(listener);
      };
    }

    globalThis.__cortexDispatchActionClicked = function (tab) {
      const listeners = [...state.actionClickedListeners];
      const results = listeners.map((listener) => Promise.resolve().then(() => listener(tab)));
      return Promise.all(results).then(() => ({ ok: true, listenerCount: listeners.length }));
    };
  }

  function patchTabs() {
    if (!globalThis.chrome?.tabs || globalThis.chrome.tabs.__cortexPatched) return;
    globalThis.chrome.tabs.__cortexPatched = true;
    const methods = globalThis.chrome.tabs;
    const originalQuery = methods.query;
    const originalGet = methods.get;
    const originalCreate = methods.create;
    const originalUpdate = methods.update;
    const originalRemove = methods.remove;

    methods.query = function (queryInfo, callback) {
      return callChromeAsync(invokeBridge('tabs.query', [queryInfo || {}]), callback);
    };

    methods.get = function (tabId, callback) {
      return callChromeAsync(invokeBridge('tabs.get', [tabId]), callback);
    };

    methods.create = function (createProperties, callback) {
      return callChromeAsync(invokeBridge('tabs.create', [createProperties || {}]), callback);
    };

    methods.update = function (tabIdOrProperties, updateProperties, callback) {
      if (typeof tabIdOrProperties === 'object') {
        return callChromeAsync(invokeBridge('tabs.update', [undefined, tabIdOrProperties || {}]), updateProperties);
      }
      return callChromeAsync(invokeBridge('tabs.update', [tabIdOrProperties, updateProperties || {}]), callback);
    };

    methods.remove = function (tabIds, callback) {
      return callChromeAsync(invokeBridge('tabs.remove', [tabIds]), callback);
    };

    methods.captureTab = function (tabId, options, callback) {
      if (typeof options === 'function') return callChromeAsync(invokeBridge('tabs.captureTab', [tabId, {}]), options);
      return callChromeAsync(invokeBridge('tabs.captureTab', [tabId, options || {}]), callback);
    };

    if (typeof originalQuery === 'function') methods.query.__cortexOriginal = originalQuery;
    if (typeof originalGet === 'function') methods.get.__cortexOriginal = originalGet;
    if (typeof originalCreate === 'function') methods.create.__cortexOriginal = originalCreate;
    if (typeof originalUpdate === 'function') methods.update.__cortexOriginal = originalUpdate;
    if (typeof originalRemove === 'function') methods.remove.__cortexOriginal = originalRemove;
  }

  function eventApi(list) {
    return {
      addListener: (listener) => { if (typeof listener === 'function' && !list.includes(listener)) list.push(listener); },
      removeListener: (listener) => { const index = list.indexOf(listener); if (index >= 0) list.splice(index, 1); },
      hasListener: (listener) => list.includes(listener),
    };
  }

  function patchAlarms() {
    const listeners = globalThis.__cortexEarlyAlarmListeners || [];
    const alarms = globalThis.chrome.alarms || {};
    alarms.create = function (name, alarmInfo, callback) {
      return callChromeAsync(invokeBridge('alarms.create', [name, alarmInfo || {}]), callback);
    };
    alarms.clear = function (name, callback) {
      return callChromeAsync(invokeBridge('alarms.clear', [name]), callback);
    };
    alarms.getAll = function (callback) {
      return callChromeAsync(invokeBridge('alarms.getAll', []), callback);
    };
    alarms.onAlarm = eventApi(listeners);
    globalThis.chrome.alarms = alarms;
    globalThis.__cortexDispatchAlarm = function (alarm) {
      listeners.slice().forEach((listener) => { try { listener(alarm); } catch {} });
    };
  }

  function patchNotifications() {
    const clicked = globalThis.__cortexEarlyNotificationClicked || [];
    const buttonClicked = globalThis.__cortexEarlyNotificationButtonClicked || [];
    const closed = globalThis.__cortexEarlyNotificationClosed || [];
    const notifications = globalThis.chrome.notifications || {};
    notifications.create = function (notificationId, options, callback) {
      if (typeof notificationId === 'object') return callChromeAsync(invokeBridge('notifications.create', ['', notificationId || {}]), options);
      return callChromeAsync(invokeBridge('notifications.create', [notificationId, options || {}]), callback);
    };
    notifications.clear = function (notificationId, callback) {
      return callChromeAsync(invokeBridge('notifications.clear', [notificationId]), callback);
    };
    notifications.onClicked = eventApi(clicked);
    notifications.onButtonClicked = eventApi(buttonClicked);
    notifications.onClosed = eventApi(closed);
    globalThis.chrome.notifications = notifications;
    globalThis.__cortexDispatchNotificationClicked = function (...args) { clicked.slice().forEach((listener) => { try { listener(...args); } catch {} }); };
    globalThis.__cortexDispatchNotificationButtonClicked = function (...args) { buttonClicked.slice().forEach((listener) => { try { listener(...args); } catch {} }); };
    globalThis.__cortexDispatchNotificationClosed = function (...args) { closed.slice().forEach((listener) => { try { listener(...args); } catch {} }); };
  }

  function patchOffscreen() {
    const offscreen = globalThis.chrome.offscreen || {};
    offscreen.hasDocument = function () { return invokeBridge('offscreen.hasDocument', []); };
    offscreen.createDocument = function (options) { return invokeBridge('offscreen.createDocument', [options || {}]); };
    offscreen.closeDocument = function () { return invokeBridge('offscreen.closeDocument', []); };
    globalThis.chrome.offscreen = offscreen;
  }

  function patchWindows() {
    globalThis.__cortexWindowBridge = function (api, args) { return invokeBridge(api, args); };
    globalThis.__cortexDispatchWindowRemoved = function (windowId) {
      const listeners = (windowEventState.onRemoved || []).slice();
      for (let i = 0; i < listeners.length; i++) {
        try { listeners[i](windowId); } catch (e) {}
      }
    };
    const install = (root) => {
      if (!root) return;
      const ev = (name) => ({
        addListener: (fn) => {
          const list = windowEventState[name] || [];
          if (typeof fn === 'function' && !list.includes(fn)) list.push(fn);
          windowEventState[name] = list;
        },
        removeListener: (fn) => {
          const list = windowEventState[name] || [];
          const index = list.indexOf(fn);
          if (index >= 0) list.splice(index, 1);
        },
        hasListener: (fn) => (windowEventState[name] || []).includes(fn),
      });
      const api = root.windows || {};
      api.onRemoved = ev('onRemoved');
      api.onCreated = ev('onCreated');
      api.onFocusChanged = ev('onFocusChanged');
      api.onBoundsChanged = ev('onBoundsChanged');
      api.create = function (createData, callback) {
        return callChromeAsync(invokeBridge('windows.create', [createData || {}]), callback);
      };
      api.update = function (windowId, updateInfo, callback) {
        return callChromeAsync(invokeBridge('windows.update', [windowId, updateInfo || {}]), callback);
      };
      api.remove = function (windowId, callback) {
        return callChromeAsync(invokeBridge('windows.remove', [windowId]), callback);
      };
      api.get = function (windowId, getInfo, callback) {
        return callChromeAsync(invokeBridge('windows.get', [windowId, getInfo || {}]), callback);
      };
      api.getCurrent = function (getInfo, callback) {
        if (typeof getInfo === 'function') return callChromeAsync(invokeBridge('windows.getCurrent', [{}]), getInfo);
        return callChromeAsync(invokeBridge('windows.getCurrent', [getInfo || {}]), callback);
      };
      api.getLastFocused = function (getInfo, callback) {
        if (typeof getInfo === 'function') return callChromeAsync(invokeBridge('windows.getLastFocused', [{}]), getInfo);
        return callChromeAsync(invokeBridge('windows.getLastFocused', [getInfo || {}]), callback);
      };
      api.getAll = function (getInfo, callback) {
        if (typeof getInfo === 'function') return callChromeAsync(invokeBridge('windows.getAll', [{}]), getInfo);
        return callChromeAsync(invokeBridge('windows.getAll', [getInfo || {}]), callback);
      };
      api.WINDOW_ID_NONE = -1;
      api.WINDOW_ID_CURRENT = -2;
      try { root.windows = api; } catch {}
    };
    install(globalThis.chrome);
    if (typeof globalThis.browser !== 'undefined') install(globalThis.browser);
  }

  function patchBadges() {
    if (!globalThis.chrome?.action && !globalThis.chrome?.browserAction) return;
    const ns = globalThis.chrome.action || globalThis.chrome.browserAction;
    if (ns.__cortexBadgeBridgePatched) return;
    ns.__cortexBadgeBridgePatched = true;

    ['setBadgeText', 'setBadgeBackgroundColor', 'setBadgeTextColor', 'setIcon'].forEach((method) => {
      const original = ns[method];
      if (typeof original !== 'function') return;
      ns[method] = function (details, callback) {
        const result = original.call(ns, details, callback);
        try {
          const bridge = globalThis.cortexBadge;
          if (typeof bridge === 'function') {
            bridge(JSON.stringify({ method, extensionId: globalThis.chrome?.runtime?.id, details: details || {} }));
          }
        } catch {}
        return result;
      };
      ns[method].__cortexOriginal = original;
    });
  }

  // Electron doesn't implement chrome.cookies, so define it and route reads/writes through
  // the bridge to the main process (backed by the partition's session cookie store). Also
  // exposes onChanged, which the main process drives from the session 'changed' event.
  function patchCookies() {
    const c = globalThis.chrome;
    if (!c) return;
    // Wire the bridge used by the on-disk cookie stub (defined before the extension's
    // top-level code so onChanged listeners register). Once cortexExtBridge is live, reads
    // and writes flow through here.
    globalThis.__cortexCookieBridge = function (api, args) { return invokeBridge(api, args); };
    if (c.cookies) return; // on-disk polyfill (or a real impl) already defined chrome.cookies
    const onChangedListeners = [];
    c.cookies = {
      getAll: function (details, callback) {
        return callChromeAsync(invokeBridge('cookies.getAll', [details || {}]), callback);
      },
      get: function (details, callback) {
        return callChromeAsync(invokeBridge('cookies.get', [details || {}]), callback);
      },
      set: function (details, callback) {
        return callChromeAsync(invokeBridge('cookies.set', [details || {}]), callback);
      },
      remove: function (details, callback) {
        return callChromeAsync(invokeBridge('cookies.remove', [details || {}]), callback);
      },
      getAllCookieStores: function (callback) {
        const stores = [{ id: '0', tabIds: [] }];
        if (typeof callback === 'function') { callback(stores); return undefined; }
        return Promise.resolve(stores);
      },
      onChanged: {
        addListener: function (fn) { if (typeof fn === 'function' && onChangedListeners.indexOf(fn) < 0) onChangedListeners.push(fn); },
        removeListener: function (fn) { const i = onChangedListeners.indexOf(fn); if (i >= 0) onChangedListeners.splice(i, 1); },
        hasListener: function (fn) { return onChangedListeners.indexOf(fn) >= 0; },
      },
    };
    globalThis.__cortexDispatchCookieChanged = function (changeInfo) {
      const listeners = onChangedListeners.slice();
      for (let i = 0; i < listeners.length; i++) { try { listeners[i](changeInfo); } catch (e) {} }
    };
  }

  function install() {
    if (!globalThis.chrome?.runtime?.id) return;
    patchAction();
    patchTabs();
    patchAlarms();
    patchNotifications();
    patchOffscreen();
    patchWindows();
    patchBadges();
    patchCookies();
  }

  if (!install()) {
    let attempts = 0;
    const retry = () => {
      attempts += 1;
      if (install() || attempts >= 44) return;
      setTimeout(retry, 50);
    };
    setTimeout(retry, 50);
  }
})();
