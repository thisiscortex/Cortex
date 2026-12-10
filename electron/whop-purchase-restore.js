'use strict';

const { randomUUID } = require('crypto');
const { capturePlan, pageOriginAllowed } = require('./whop-license-capture');

const AUTH_COOKIE_NAMES = new Set(['whop-core.access-token', 'whop-core.uid-token']);
const LOGIN_ORIGIN = 'https://whop.com';

function isWhopAuthCookie(cookie, now = Date.now()) {
  if (!cookie || !AUTH_COOKIE_NAMES.has(cookie.name) || !/^\.?whop\.com$/i.test(cookie.domain || '')
    || cookie.path !== '/' || cookie.secure !== true || cookie.httpOnly !== true
    || typeof cookie.value !== 'string' || !cookie.value.trim()) return false;
  if (cookie.session !== true && (!Number.isFinite(cookie.expirationDate) || cookie.expirationDate * 1000 <= now)) return false;
  // Cookie metadata can outlive a JWT's own expiry. Inspect only that claim;
  // neither the token nor any identity claims leave Electron.
  if (cookie.value.split('.').length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(cookie.value.split('.')[1], 'base64url').toString('utf8'));
      if (payload.exp !== undefined && (!Number.isFinite(payload.exp) || payload.exp * 1000 <= now)) return false;
    } catch { return false; }
  }
  return true;
}

function hasWhopSession(cookies, now = Date.now()) {
  const names = new Set((Array.isArray(cookies) ? cookies : []).filter((cookie) => isWhopAuthCookie(cookie, now)).map((cookie) => cookie.name));
  return [...AUTH_COOKIE_NAMES].every((name) => names.has(name));
}

function loginUrl(plan) {
  // Whop's current login uses `next` and accepts an internal route. Keep the
  // return path on whop.com; only its fixed launcher redirects to the app.
  const target = new URL(plan.openUrl);
  return `${LOGIN_ORIGIN}/login/?next=${encodeURIComponent(target.pathname + target.search)}`;
}

function allowedFlowUrl(raw, plan) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && (url.origin === LOGIN_ORIGIN || url.origin === 'https://www.whop.com' || pageOriginAllowed(raw, plan));
  } catch { return false; }
}

/** One user-started restore, bound to one native page and its session. Cookie
 * events make login handoff immediate; polling covers delayed/refresh writes.
 * This is a navigation gate, never proof of a paid membership. */
function createWhopPurchaseRestore({ getSession, navigatePage, onChange = () => {}, pollMs = 1000, timeoutMs = 15 * 60 * 1000, now = Date.now }) {
  let flow = null;
  let publicState = null;

  function state() { return publicState ? { ...publicState } : null; }

  function publish(current, phase, error) {
    if (flow !== current) return;
    if (publicState?.id === current.id && publicState.phase === phase && publicState.error === error) return;
    publicState = { id: current.id, pageId: current.page.id, phase, ...(error ? { error } : {}) };
    onChange();
  }

  function cleanup(current) {
    clearInterval(current.interval);
    clearTimeout(current.deadline);
    clearTimeout(current.scheduled);
    current.session?.cookies?.removeListener?.('changed', current.cookieChanged);
    for (const event of ['did-finish-load', 'did-navigate', 'did-navigate-in-page']) current.page.webContents.removeListener(event, current.pageChanged);
    current.page.webContents.removeListener('destroyed', current.closed);
  }

  function cancel(id) {
    if (!flow || id && flow.id !== id) return state();
    const previous = flow;
    publish(previous, 'cancelled');
    flow = null;
    cleanup(previous);
    return state();
  }

  function fail(current, error) {
    if (flow !== current) return;
    publish(current, 'failed', error);
    flow = null;
    cleanup(current);
  }

  function schedule(current) {
    if (flow !== current || current.scheduled) return;
    current.scheduled = setTimeout(() => {
      current.scheduled = null;
      void check(current);
    }, 0);
  }

  async function check(current) {
    if (flow !== current) return;
    if (current.checking || current.loading) { current.dirty = true; return; }
    if (current.page.webContents.isDestroyed()) { cancel(current.id); return; }
    const url = current.page.webContents.getURL();
    if (current.started && url && url !== 'about:blank' && !allowedFlowUrl(url, current.plan)) { cancel(current.id); return; }
    current.checking = true;
    try {
      const cookies = await current.session.cookies.get({ url: LOGIN_ORIGIN });
      if (flow !== current || current.page.webContents.isDestroyed()) return;
      if (!hasWhopSession(cookies, now())) { publish(current, 'waiting-for-login'); return; }
      // Whop may already have followed the login return URL. Do not reload a
      // license page that is ready for the existing capture flow.
      if (!pageOriginAllowed(current.page.webContents.getURL(), current.plan)) {
        current.loading = true;
        publish(current, 'opening-license');
        await navigatePage(current.page, current.plan.openUrl);
        current.loading = false;
      }
      if (flow !== current || current.page.webContents.isDestroyed()) return;
      const refreshed = await current.session.cookies.get({ url: LOGIN_ORIGIN });
      if (flow !== current) return;
      if (!hasWhopSession(refreshed, now())) {
        publish(current, 'waiting-for-login');
        current.loading = true;
        await navigatePage(current.page, loginUrl(current.plan));
        current.loading = false;
        return;
      }
      publish(current, 'license-ready');
      flow = null;
      cleanup(current);
    } catch {
      fail(current, 'Could not verify the Whop browser session. Try Restore Purchase again.');
    } finally {
      current.checking = false;
      if (current.dirty && flow === current) { current.dirty = false; schedule(current); }
    }
  }

  async function start(productId, page) {
    const plan = capturePlan(productId);
    if (!plan) throw new Error('Whop purchase restore supports only Cortex or W3I.');
    cancel();
    const session = getSession();
    if (!session?.cookies?.get || !page?.webContents || page.webContents.isDestroyed()) throw new Error('The Cortex desktop browser session is unavailable.');
    const current = { id: randomUUID(), page, plan, session, checking: false, loading: true, started: false, dirty: false };
    flow = current;
    const result = () => publicState?.id === current.id
      ? state() : { id: current.id, pageId: current.page.id, phase: 'cancelled' };
    current.cookieChanged = (_event, cookie) => {
      if (AUTH_COOKIE_NAMES.has(cookie?.name) && /^\.?whop\.com$/i.test(cookie.domain || '')) schedule(current);
    };
    current.pageChanged = () => schedule(current);
    current.closed = () => cancel(current.id);
    session.cookies.on('changed', current.cookieChanged);
    for (const event of ['did-finish-load', 'did-navigate', 'did-navigate-in-page']) page.webContents.on(event, current.pageChanged);
    page.webContents.once('destroyed', current.closed);
    current.interval = setInterval(() => schedule(current), pollMs);
    current.interval.unref?.();
    current.deadline = setTimeout(() => fail(current, 'Whop sign-in timed out. Click Restore Purchase to try again.'), timeoutMs);
    current.deadline.unref?.();
    publish(current, 'checking-session');
    try {
      const cookies = await session.cookies.get({ url: LOGIN_ORIGIN });
      if (flow !== current || page.webContents.isDestroyed()) return result();
      current.started = true;
      current.loading = true;
      const signedIn = hasWhopSession(cookies, now());
      publish(current, signedIn ? 'opening-license' : 'waiting-for-login');
      await navigatePage(page, signedIn ? plan.openUrl : loginUrl(plan));
      current.loading = false;
      if (flow === current) await check(current);
    } catch { fail(current, 'Could not open Whop sign-in. Try Restore Purchase again.'); }
    return result();
  }

  return { start, cancel, state };
}

module.exports = { createWhopPurchaseRestore, hasWhopSession, isWhopAuthCookie, loginUrl };
