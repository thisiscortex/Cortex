'use strict';

// Preload of a hosted HTML preview whose page talks to window.miniAppCli: the
// transport of @cortex/miniapp-cli-sdk/browser, the same one a page gets once
// installed as an app. Nothing else of Node, Cortex or this computer is exposed
// to the page. Cortex itself draws one small control over the page, in a closed
// shadow root, so the user (never the page) picks which agent CLI answers.

const { contextBridge, ipcRenderer } = require('electron');

if (ipcRenderer.sendSync('html-preview-cli:enabled') === true) {
  contextBridge.exposeInMainWorld('miniAppCli', Object.freeze({
    async request(method, params, options) {
      const onEvent = typeof options?.onEvent === 'function' ? options.onEvent : null;
      const listener = (_event, value) => onEvent(value);
      if (method === 'run' && onEvent) ipcRenderer.on('html-preview-cli:event', listener);
      try {
        const reply = await ipcRenderer.invoke('html-preview-cli:request', { method, params });
        if (reply.ok) return reply.result;
        // A plain object: its code and status survive the context bridge.
        throw reply.error;
      } finally {
        ipcRenderer.removeListener('html-preview-cli:event', listener);
      }
    },
  }));

  const STYLE = `
    .box{position:relative;font:600 12px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#f5f7ff}
    button{all:unset;box-sizing:border-box;cursor:pointer}
    .pill{display:inline-flex;align-items:center;gap:7px;padding:8px 12px;border:1px solid rgba(255,255,255,.24);border-radius:999px;background:#17191f;box-shadow:0 6px 24px rgba(0,0,0,.34);user-select:none}
    .pill:hover{background:#252936}.pill:focus-visible,.item:focus-visible{outline:2px solid #8f83ff;outline-offset:2px}
    .menu{position:absolute;left:0;bottom:calc(100% + 8px);min-width:210px;padding:6px;border:1px solid rgba(255,255,255,.2);border-radius:12px;background:#17191f;box-shadow:0 12px 36px rgba(0,0,0,.45)}
    .item{display:flex;justify-content:space-between;gap:14px;width:100%;padding:8px 10px;border-radius:8px}
    .item:hover:not([aria-disabled=true]){background:#252936}.item[aria-disabled=true]{opacity:.45;cursor:default}
    .tick{color:#9ae6b4}.note{opacity:.7;font-weight:500}
    .row{display:flex;gap:8px;align-items:center}.stop{background:#b42318;border-color:#f97066;color:#fff}`;

  const mount = () => {
    if (!document.documentElement) return;
    const host = document.createElement('div');
    host.setAttribute('data-cortex-cli-provider', '');
    for (const [name, value] of Object.entries({ position: 'fixed', left: '14px', bottom: '14px', 'z-index': '2147483647', display: 'block', visibility: 'visible', opacity: '1', 'pointer-events': 'auto', transform: 'none' })) {
      host.style.setProperty(name, value, 'important');
    }
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const box = document.createElement('div');
    box.className = 'box';
    const pill = document.createElement('button');
    pill.className = 'pill';
    pill.type = 'button';
    pill.setAttribute('aria-haspopup', 'menu');
    const row0 = document.createElement('div');
    row0.className = 'row';
    const computerPill = document.createElement('button');
    computerPill.className = 'pill';
    computerPill.type = 'button';
    computerPill.hidden = true;
    const stopPill = document.createElement('button');
    stopPill.className = 'pill stop';
    stopPill.type = 'button';
    stopPill.hidden = true;
    stopPill.textContent = 'Stop AI';
    row0.append(pill, computerPill, stopPill);
    box.append(row0);
    shadow.append(style, box);
    document.documentElement.append(host);
    new MutationObserver(() => {
      if (!host.isConnected && document.documentElement) document.documentElement.append(host);
    }).observe(document.documentElement, { childList: true });

    let menu = null;
    let state = { selected: null, providers: [] };
    const label = () => (state.providers.find((item) => item.id === state.selected)?.label)
      || (state.providers.find((item) => item.available)?.label) || 'Automatic';
    const paint = () => { pill.textContent = `AI · ${state.selected ? label() : `Automatic (${label()})`} ▾`; };
    const close = () => { menu?.remove(); menu = null; };
    const refresh = async () => {
      try { state = await ipcRenderer.invoke('html-preview-cli:providers'); } catch { /* keep the last list */ }
      paint();
    };
    const choose = async (id) => {
      close();
      try { await ipcRenderer.invoke('html-preview-cli:select', { provider: id }); } catch { /* unchanged */ }
      await refresh();
    };
    const row = (text, id, available, selected) => {
      const item = document.createElement('button');
      item.className = 'item';
      item.type = 'button';
      item.setAttribute('role', 'menuitemradio');
      item.setAttribute('aria-checked', String(selected));
      if (!available) item.setAttribute('aria-disabled', 'true');
      const name = document.createElement('span');
      name.textContent = text;
      const tail = document.createElement('span');
      tail.className = selected ? 'tick' : 'note';
      tail.textContent = selected ? '✓' : available ? '' : 'not installed';
      item.append(name, tail);
      if (available) item.addEventListener('click', () => void choose(id));
      return item;
    };
    pill.addEventListener('click', async () => {
      if (menu) return close();
      await refresh();
      menu = document.createElement('div');
      menu.className = 'menu';
      menu.setAttribute('role', 'menu');
      menu.append(row('Automatic', null, true, state.selected === null));
      for (const item of state.providers) menu.append(row(item.label, item.id, item.available, state.selected === item.id));
      box.append(menu);
    });
    document.addEventListener('pointerdown', (event) => { if (menu && !event.composedPath().includes(host)) close(); }, true);
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); }, true);
    // Computer control: granted here by the user through native dialogs, per window.
    let computer = { available: false, granted: null, active: false };
    const paintComputer = () => {
      computerPill.hidden = !computer.available;
      stopPill.hidden = !computer.active;
      computerPill.textContent = computer.granted
        ? `Computer · ${computer.granted.apps.join(', ')}${computer.granted.mutation ? ' (click+type)' : ' (view)'} ✕`
        : 'Computer · off';
      computerPill.title = computer.granted ? 'Click to revoke' : 'Let the AI use chosen apps';
    };
    const askComputer = async (op) => {
      try { computer = await ipcRenderer.invoke('html-preview-cli:computer', { op }); } catch { /* unchanged */ }
      paintComputer();
    };
    computerPill.addEventListener('click', () => void askComputer(computer.granted ? 'revoke' : 'grant'));
    stopPill.addEventListener('click', () => void askComputer('stop'));
    ipcRenderer.on('html-preview-cli:computer-active', (_event, active) => { computer = { ...computer, active: active === true }; paintComputer(); });
    void askComputer('state');
    void refresh();
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
}
