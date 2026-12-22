'use strict';

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildStartupDocumentUrl(productName, { failed = false } = {}) {
  const title = escapeHtml(productName || 'Cortex');
  const status = failed ? 'The local workspace could not start.' : 'Preparing your workspace…';
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <meta name="color-scheme" content="dark">
  <style>
    :root { color-scheme: dark; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    * { box-sizing: border-box; }
    html, body { width: 100%; height: 100%; margin: 0; overflow: hidden; background: #090b0a; }
    body { display: grid; place-items: center; color: #f4f7f5; user-select: none; }
    main { width: 100%; text-align: center; padding: 42px; }
    .mark { width: 54px; height: 54px; margin: 0 auto 22px; border-radius: 17px; display: grid; place-items: center;
      background: ${failed ? '#a83939' : 'linear-gradient(145deg, #1ce6a0, #08a875)'}; box-shadow: 0 16px 42px ${failed ? 'rgba(210, 58, 58, .18)' : 'rgba(12, 216, 145, .24)'}; }
    .mark::before { content: ""; width: 22px; height: 22px; border: 3px solid rgba(4, 25, 18, .35); border-top-color: #06271c;
      border-radius: 50%; animation: spin .8s linear infinite; }
    h1 { margin: 0; font-size: 23px; font-weight: 650; letter-spacing: -.02em; }
    p { margin: 10px 0 0; color: #8f9994; font-size: 13px; }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .mark::before { animation: none; border-color: #06271c; } }
  </style>
</head>
<body><main><div class="mark" aria-hidden="true"></div><h1>${title}</h1><p>${status}</p></main></body>
</html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function buildStartupWindowOptions(productName) {
  return {
    width: 440,
    height: 270,
    title: String(productName || 'Cortex'),
    show: false,
    frame: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    center: true,
    backgroundColor: '#090b0a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  };
}

function createStartupWindow({ BrowserWindow, productName, reportError = console.error }) {
  if (typeof BrowserWindow !== 'function') throw new Error('Startup window requires BrowserWindow.');
  const window = new BrowserWindow(buildStartupWindowOptions(productName));
  window.setMenuBarVisibility?.(false);

  let closed = false;
  const show = () => {
    if (closed || window.isDestroyed?.()) return;
    window.show?.();
  };
  window.once?.('ready-to-show', show);
  Promise.resolve(window.loadURL(buildStartupDocumentUrl(productName))).catch((error) => {
    reportError('Startup window could not load:', error);
    show();
  });

  return {
    window,
    showFailure() {
      if (closed || window.isDestroyed?.()) return;
      Promise.resolve(window.loadURL(buildStartupDocumentUrl(productName, { failed: true }))).catch((error) => {
        reportError('Startup failure surface could not load:', error);
      });
      show();
    },
    close() {
      if (closed) return;
      closed = true;
      if (!window.isDestroyed?.()) window.close?.();
    },
  };
}

module.exports = {
  buildStartupDocumentUrl,
  buildStartupWindowOptions,
  createStartupWindow,
  escapeHtml,
};
