'use strict';
const { isExactMainTopFrame } = require('./task-notification-permission-main');
const ACTIONS = new Set(['stop', 'deny', 'allow', 'allow_always', 'open_desktop']);
function validInput(input) {
  return input && typeof input === 'object' && !Array.isArray(input)
    && Object.keys(input).every(key => ['slug', 'sessionId', 'action', 'controlId'].includes(key))
    && typeof input.slug === 'string' && input.slug.length > 0 && input.slug.length <= 512 && !/[\/\\\u0000-\u001f]/.test(input.slug)
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.sessionId || '')
    && ACTIONS.has(input.action) && (input.action === 'open_desktop'
      || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(input.controlId || ''));
}
function registerClaudeDesktopControlIpc({ ipcMain, getMainWebContents, getAppUrl, isPopupSender = () => false, env = process.env, fetchImpl = fetch }) {
  ipcMain.handle('claude-desktop:action', async (event, input) => {
    if (!validInput(input)) return { ok: false, error: 'invalid_request' };
    let allowed = isExactMainTopFrame(event, getMainWebContents, getAppUrl);
    if (allowed) {
      try {
        const document = new URL(event.senderFrame.url);
        allowed = document.pathname === new URL(getAppUrl()).pathname && !document.searchParams.has('cortexWindow');
      } catch { allowed = false; }
    }
    if (!allowed && isPopupSender(event)) {
      try {
        const query = new URL(event.senderFrame.url).searchParams;
        allowed = query.get('provider') === 'claude' && query.get('slug') === input.slug && query.get('sessionId') === input.sessionId;
      } catch { allowed = false; }
    }
    if (!allowed) return { ok: false, error: 'denied' };
    const token = env.ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN;
    if (!/^[a-f0-9]{64}$/.test(token || '')) return { ok: false, error: 'desktop_required' };
    try {
      const origin = new URL(getAppUrl());
      if (origin.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) return { ok: false, error: 'denied' };
      const url = new URL(`/api/session/${encodeURIComponent(input.slug)}/${input.sessionId}/external-runtime?provider=claude`, origin);
      const response = await fetchImpl(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(7000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action: input.action, ...(input.action === 'open_desktop' ? {} : { controlId: input.controlId }) }) });
      const text = await response.text();
      if (text.length > 32768) throw new Error();
      const result = JSON.parse(text);
      return response.ok ? { ok: true, result } : { ok: false, error: result.error || 'control_failed' };
    } catch { return { ok: false, error: 'host_unavailable' }; }
  });
}
module.exports = { registerClaudeDesktopControlIpc };
