'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const levelArgument = process.argv.find((value) => value.startsWith('--installed-app-level='));
const level = Number(levelArgument?.split('=')[1]) || 1;
const bridge = {
  llm: Object.freeze({
    invoke: (input) => ipcRenderer.invoke('installed-app:llm-invoke', input),
  }),
  storage: Object.freeze({
    get: async (key) => {
      const result = await ipcRenderer.invoke('installed-app:storage', { action: 'get', key });
      return result?.exists ? result.value : undefined;
    },
    set: (key, value) => ipcRenderer.invoke('installed-app:storage', { action: 'set', key, value }),
    delete: (key) => ipcRenderer.invoke('installed-app:storage', { action: 'delete', key }),
    keys: async (prefix = '') => (await ipcRenderer.invoke('installed-app:storage', { action: 'keys', prefix }))?.keys || [],
    transaction: async (callbackOrTransaction) => {
      if (typeof callbackOrTransaction !== 'function') {
        return ipcRenderer.invoke('installed-app:storage', { action: 'transaction', transaction: callbackOrTransaction });
      }
      const info = await ipcRenderer.invoke('installed-app:storage', { action: 'info' });
      const operations = [];
      const assertRevision = (revision) => {
        if (revision !== info.revision) throw Object.assign(new Error('Portable storage changed during this transaction.'), { code: 'INSTALLED_APP_STORAGE_CONFLICT' });
      };
      const transaction = Object.freeze({
        get: async (key) => {
          const result = await ipcRenderer.invoke('installed-app:storage', { action: 'get', key });
          assertRevision(result.revision);
          return result.exists ? result.value : undefined;
        },
        keys: async (prefix = '') => {
          const result = await ipcRenderer.invoke('installed-app:storage', { action: 'keys', prefix });
          assertRevision(result.revision);
          return result.keys || [];
        },
        set: async (key, value) => { operations.push({ type: 'set', key, value }); },
        delete: async (key) => { operations.push({ type: 'delete', key }); },
      });
      const result = await callbackOrTransaction(transaction);
      const committed = await ipcRenderer.invoke('installed-app:storage', {
        action: 'transaction',
        transaction: { expectedRevision: info.revision, operations },
      });
      return { ...committed, result };
    },
    info: () => ipcRenderer.invoke('installed-app:storage', { action: 'info' }),
  }),
  windows: Object.freeze({
    open: (input) => ipcRenderer.invoke('installed-app:window-open', input),
    list: async () => (await ipcRenderer.invoke('installed-app:window-list'))?.windows || [],
    focus: (name) => ipcRenderer.invoke('installed-app:window-focus', { name }),
    close: (name) => ipcRenderer.invoke('installed-app:window-close', { name }),
  }),
  background: Object.freeze({
    start: (input) => ipcRenderer.invoke('installed-app:background-start', input),
    status: () => ipcRenderer.invoke('installed-app:background-status'),
    stop: () => ipcRenderer.invoke('installed-app:background-stop'),
  }),
  app: Object.freeze({
    info: () => ipcRenderer.invoke('installed-app:info'),
    close: () => ipcRenderer.invoke('installed-app:close'),
  }),
  permissions: Object.freeze({
    request: (level) => ipcRenderer.invoke('installed-app:permission-request', { level }),
  }),
  notifications: Object.freeze({ show: (input) => ipcRenderer.invoke('installed-app:notification-show', input) }),
};

if (level >= 2) {
  bridge.window = Object.freeze({ setAlwaysOnTop: (enabled) => ipcRenderer.invoke('installed-app:always-on-top', enabled) });
  bridge.shortcuts = Object.freeze({
    register: (accelerator) => ipcRenderer.invoke('installed-app:shortcut-register', accelerator),
    unregister: () => ipcRenderer.invoke('installed-app:shortcut-unregister'),
    onTrigger: (callback) => {
      const listener = (_event, accelerator) => callback(accelerator);
      ipcRenderer.on('installed-app:shortcut', listener);
      return () => ipcRenderer.removeListener('installed-app:shortcut', listener);
    },
  });
  bridge.tray = Object.freeze({ set: (input) => ipcRenderer.invoke('installed-app:tray-set', input) });
}

if (level >= 3) {
  bridge.files = Object.freeze({
    read: (path) => ipcRenderer.invoke('installed-app:file-read', { path }),
    write: (path, content) => ipcRenderer.invoke('installed-app:file-write', { path, content }),
    delete: (path) => ipcRenderer.invoke('installed-app:file-delete', { path }),
  });
  bridge.process = Object.freeze({ run: (input) => ipcRenderer.invoke('installed-app:process-run', input) });
}

contextBridge.exposeInMainWorld('cortexApp', Object.freeze(bridge));

let sourceProjectButtonInstalled = false;

function mountSourceProjectButton(info) {
  if (sourceProjectButtonInstalled || !info?.available || !document.documentElement) return;
  sourceProjectButtonInstalled = true;
  const host = document.createElement('div');
  host.setAttribute('data-cortex-source-project', '');
  host.style.setProperty('position', 'fixed', 'important');
  host.style.setProperty('right', '14px', 'important');
  host.style.setProperty('bottom', '14px', 'important');
  host.style.setProperty('z-index', '2147483647', 'important');
  host.style.setProperty('display', 'block', 'important');
  host.style.setProperty('visibility', 'visible', 'important');
  host.style.setProperty('opacity', '1', 'important');
  host.style.setProperty('pointer-events', 'auto', 'important');
  host.style.setProperty('transform', 'none', 'important');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `button{all:initial;box-sizing:border-box;display:inline-flex;align-items:center;gap:7px;padding:9px 13px;border:1px solid rgba(255,255,255,.24);border-radius:999px;background:#17191f;color:#f5f7ff;box-shadow:0 6px 24px rgba(0,0,0,.34);font:600 12px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;cursor:pointer;user-select:none}button:hover{background:#252936}button:focus-visible{outline:2px solid #8f83ff;outline-offset:2px}button[disabled]{cursor:wait;opacity:.72}`;
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', info.label || 'Open conversation in Cortex');
  button.textContent = `↗ ${info.label || 'Open conversation in Cortex'}`;
  button.addEventListener('click', () => {
    button.disabled = true;
    void ipcRenderer.invoke('installed-app:open-source-project').catch(() => {
      button.textContent = typeof info.openFailed === 'string' && info.openFailed ? info.openFailed : 'Could not open Cortex';
    }).finally(() => { button.disabled = false; });
  });
  shadow.append(style, button);
  document.documentElement.append(host);
  const observer = new MutationObserver(() => {
    if (!host.isConnected && document.documentElement) document.documentElement.append(host);
  });
  observer.observe(document.documentElement, { childList: true });
}

function installSourceProjectButton() {
  void ipcRenderer.invoke('installed-app:source-project-info').then(mountSourceProjectButton).catch(() => undefined);
}

ipcRenderer.on('installed-app:source-project-available', (_event, info) => mountSourceProjectButton({ ...info, available: true }));

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installSourceProjectButton, { once: true });
else installSourceProjectButton();
