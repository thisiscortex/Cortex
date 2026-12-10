const { contextBridge, ipcRenderer } = require('electron');

// With a preload (or sandbox off), Electron's own window.close() closes the
// owner BrowserWindow. For a docked tab that is the Cortex workspace itself,
// so a page that closes itself (an OAuth "you can close this window" page)
// would close Cortex. Route the request to main, which closes only this page.
contextBridge.executeInMainWorld({
  func: (requestClose) => {
    Object.defineProperty(window, 'close', {
      configurable: true,
      writable: true,
      value: function close() { requestClose(); },
    });
  },
  args: [() => ipcRenderer.send('internal-browser-close-request')],
});

let inspectMode = false;
let addToContext = true;
let recordingActive = false;
let highlight = null;

ipcRenderer.on('internal-browser-mode', (_event, next) => {
  inspectMode = next?.mode === 'inspect';
  addToContext = next?.addToContext !== false;
  document.documentElement.toggleAttribute('data-cortex-inspect-mode', inspectMode);
});

ipcRenderer.on('internal-browser-recording', (_event, next) => {
  recordingActive = next?.active === true;
  document.documentElement.toggleAttribute('data-cortex-recording', recordingActive);
});

window.addEventListener('click', (event) => {
  recordClick(event);

  if (!inspectMode) return;

  const payload = inspectElementAt(event.clientX, event.clientY);
  if (!payload) return;

  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation();
  showHighlight(payload.rect);
  ipcRenderer.send('internal-browser-inspected', { ...payload, addToContext });
}, true);

window.addEventListener('wheel', (event) => {
  recordScroll(event);
}, { capture: true, passive: true });

window.addEventListener('error', (event) => {
  ipcRenderer.send('internal-browser-console', {
    type: 'pageerror',
    text: event.error?.stack || event.message || 'Page error',
    url: event.filename || location.href,
    lineNumber: event.lineno,
    columnNumber: event.colno,
  });
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason;
  ipcRenderer.send('internal-browser-console', {
    type: 'unhandledrejection',
    text: reason?.stack || reason?.message || String(reason || 'Unhandled promise rejection'),
    url: location.href,
  });
});

function inspectElementAt(x, y) {
  const element = document.elementFromPoint(x, y) || document.body || document.documentElement;
  if (!element || !(element instanceof Element)) return null;
  return serializeElement(element, x, y);
}

function recordClick(event) {
  if (!recordingActive) return;
  const element = inspectElementAt(event.clientX, event.clientY);
  ipcRenderer.send('internal-browser-action-recorded', {
    type: 'click',
    timestamp: new Date().toISOString(),
    url: location.href,
    title: document.title || '',
    viewport: viewportSnapshot(),
    point: {
      x: Math.round(event.clientX),
      y: Math.round(event.clientY),
    },
    element,
  });
}

function recordScroll(event) {
  if (!recordingActive) return;
  ipcRenderer.send('internal-browser-action-recorded', {
    type: 'scroll',
    timestamp: new Date().toISOString(),
    url: location.href,
    title: document.title || '',
    viewport: viewportSnapshot(),
    point: {
      x: Math.round(event.clientX),
      y: Math.round(event.clientY),
    },
    deltaX: Math.round(event.deltaX || 0),
    deltaY: Math.round(event.deltaY || 0),
    scroll: {
      x: Math.round(window.scrollX || document.documentElement.scrollLeft || 0),
      y: Math.round(window.scrollY || document.documentElement.scrollTop || 0),
    },
  });
}

function viewportSnapshot() {
  return {
    width: Math.round(window.innerWidth || document.documentElement.clientWidth || 0),
    height: Math.round(window.innerHeight || document.documentElement.clientHeight || 0),
  };
}

function serializeElement(element, x, y) {
  const rect = element.getBoundingClientRect();
  return {
    selector: selectorFor(element),
    tagName: element.tagName.toLowerCase(),
    text: clipped(visibleText(element), 1200),
    attributes: attributesFor(element),
    rect: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
    click: {
      x: Math.round(x),
      y: Math.round(y),
    },
    snippet: clipped(element.outerHTML || '', 2200),
    url: location.href,
    title: document.title || '',
  };
}

function visibleText(element) {
  const value =
    element.innerText ||
    element.getAttribute('aria-label') ||
    element.getAttribute('title') ||
    element.getAttribute('placeholder') ||
    '';
  return value.replace(/\s+/g, ' ').trim();
}

function attributesFor(element) {
  const attrs = {};
  for (const attr of Array.from(element.attributes || [])) {
    if (/authorization|cookie|token|secret|password|passwd|credential|session|api[-_]?key|csrf|xsrf/i.test(attr.name)) {
      attrs[attr.name] = '[redacted]';
      continue;
    }
    if (attr.name === 'value' && /input|textarea/i.test(element.tagName)) continue;
    attrs[attr.name] = clipped(attr.value, 500);
  }
  return attrs;
}

function selectorFor(element) {
  if (element.id) return `#${cssEscape(element.id)}`;

  const parts = [];
  let node = element;
  while (node && node.nodeType === Node.ELEMENT_NODE && parts.length < 5) {
    let part = node.tagName.toLowerCase();
    if (node.classList.length) {
      part += Array.from(node.classList)
        .slice(0, 3)
        .map((name) => `.${cssEscape(name)}`)
        .join('');
    }

    const parent = node.parentElement;
    if (parent) {
      const siblings = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
      if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
    }

    parts.unshift(part);
    node = parent;
  }

  return parts.join(' > ');
}

function cssEscape(value) {
  if (window.CSS?.escape) return window.CSS.escape(value);
  return String(value).replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`);
}

function clipped(value, max) {
  const text = String(value || '');
  return text.length > max ? `${text.slice(0, max - 1)}...` : text;
}

function showHighlight(rect) {
  if (!highlight) {
    highlight = document.createElement('div');
    highlight.style.position = 'fixed';
    highlight.style.zIndex = '2147483647';
    highlight.style.pointerEvents = 'none';
    highlight.style.border = '2px solid rgba(20, 184, 166, 0.95)';
    highlight.style.background = 'rgba(20, 184, 166, 0.12)';
    highlight.style.boxShadow = '0 0 0 1px rgba(0, 0, 0, 0.35), 0 0 20px rgba(20, 184, 166, 0.24)';
    document.documentElement.appendChild(highlight);
  }

  highlight.style.left = `${rect.x}px`;
  highlight.style.top = `${rect.y}px`;
  highlight.style.width = `${Math.max(1, rect.width)}px`;
  highlight.style.height = `${Math.max(1, rect.height)}px`;
  window.clearTimeout(highlight.__cortexTimer);
  highlight.__cortexTimer = window.setTimeout(() => {
    highlight?.remove();
    highlight = null;
  }, 1800);
}
