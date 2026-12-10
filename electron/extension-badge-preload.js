(function () {
  if (typeof window === 'undefined' || typeof require !== 'function') return;

  let ipc;
  try {
    ({ ipcRenderer: ipc } = require('electron'));
  } catch {
    return;
  }

  const patchedMethods = new Set();

  function patch(actionNamespace, extensionId) {
    const transforms = {
      setBadgeBackgroundColor: (d) => ({ color: d?.color }),
      setBadgeTextColor: (d) => ({ color: d?.color }),
      setIcon: (d) => ({ path: typeof d?.path === 'string' ? d.path : d?.path ? '[object]' : null }),
    };
    for (const method of ['setBadgeText', 'setBadgeBackgroundColor', 'setBadgeTextColor', 'setIcon']) {
      const key = `${method}:done`;
      if (patchedMethods.has(key)) continue;
      const original = actionNamespace[method];
      if (typeof original !== 'function') continue;
      const transform = transforms[method];
      actionNamespace[method] = function patchedMethod(details, callback) {
        const safeDetails = details == null ? {} : details;
        const result = original.call(actionNamespace, details, callback);
        try {
          ipc.send('extension-badge-update', {
            method,
            extensionId,
            details: transform ? transform(safeDetails) : safeDetails,
          });
        } catch { /* ignore */ }
        return result;
      };
      patchedMethods.add(key);
    }
  }

  function tryPatch() {
    // In LavaMoat-scuttled realms (e.g. MetaMask Snaps' offscreen/sandbox execution
    // environment), `globalThis.chrome` is a throwing getter, not undefined. Reading it
    // raw would throw an uncaught exception that crashes the Snap. Guard the access and
    // bail out quietly — badge bridging is irrelevant in those realms anyway.
    let chrome;
    try {
      chrome = globalThis.chrome;
    } catch {
      return true; // stop polling; this realm will never expose chrome to us
    }
    if (!chrome) return false;
    const id = chrome.runtime?.id;
    if (typeof id !== 'string' || !id) return false;
    const ns = chrome.action || chrome.browserAction;
    if (!ns) return false;
    patch(ns, id);
    return true;
  }

  // Try immediately, then poll briefly until chrome is injected. Every global used here
  // (chrome, setInterval, clearInterval) is a throwing getter in LavaMoat-scuttled realms
  // (MetaMask Snaps), and a throw from the async interval callback escapes as an uncaught
  // SES exception that crashes the Snap. Guard every access so this preload can never
  // throw into the realm.
  try {
    if (!tryPatch()) {
      let attempts = 0;
      let timer = null;
      const stop = () => { try { if (timer != null) clearInterval(timer); } catch { /* scuttled */ } };
      timer = setInterval(() => {
        try {
          if (tryPatch() || ++attempts > 20) stop();
        } catch {
          stop();
        }
      }, 50);
    }
  } catch { /* setInterval/global scuttled — nothing to bridge in this realm */ }
})();
