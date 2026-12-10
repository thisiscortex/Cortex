/* Managed by Cortex Builder: rewritten on every sync. Preload of the always-on-top
 * "AI is controlling this computer" bar. It draws the bar and can send exactly one
 * message: stop. It exposes nothing to a page. */
'use strict';
const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  document.documentElement.style.cssText = 'margin:0;height:100%;background:#111;color:#fff;font:600 13px -apple-system,Segoe UI,sans-serif';
  document.body.style.cssText = 'margin:0;height:100%;display:flex;align-items:center;gap:10px;padding:0 14px;border-radius:10px;border:1px solid #f59e0b;box-sizing:border-box;-webkit-app-region:drag;user-select:none';
  const dot = document.createElement('span');
  dot.style.cssText = 'width:9px;height:9px;border-radius:50%;background:#f59e0b;flex:none';
  const label = document.createElement('span');
  label.textContent = 'AI is controlling this computer';
  label.style.cssText = 'flex:1;white-space:nowrap';
  const stop = document.createElement('button');
  stop.textContent = 'Stop';
  stop.style.cssText = 'font:inherit;padding:4px 12px;border-radius:6px;border:0;background:#ef4444;color:#fff;cursor:pointer;-webkit-app-region:no-drag';
  stop.addEventListener('click', () => ipcRenderer.send('miniapp-computer:stop'));
  document.body.append(dot, label, stop);
});
