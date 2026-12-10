'use strict';

/**
 * App API 1.11 site bridge — the Electron half.
 *
 * An installed app that declared `surfaces.siteBridge` + `browser:site-bridge`
 * may ask Cortex to evaluate ITS OWN packaged page script in the user's
 * signed-in Internal Browser tab of ONE declared HTTPS origin. Next reads that
 * script from the verified install (`lib/appstore/host-bridge/site-bridge.ts`)
 * and forwards it here over the token-gated private bridge; neither the app nor
 * the model can supply script source, a different origin, or a tab.
 *
 * What the script can do inside that tab is what the signed-in site itself can
 * do — including, for a wallet site, signing. That is why the permission is
 * shown on the store card and bound to one origin, and why an app remains
 * responsible for its own confirmations (App API 1.5 approvals).
 */

const MAX_SCRIPT_CHARS = 512 * 1024;
const MAX_ARGS_CHARS = 48 * 1024;
const MAX_RESULT_CHARS = 480 * 1024;
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 240_000;
const APP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const OP = /^[a-z][a-z0-9-]{0,39}$/;

function bridgeError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function canonicalOrigin(value) {
  let url;
  try { url = new URL(String(value || '')); } catch { throw bridgeError('Invalid site bridge origin'); }
  if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) {
    throw bridgeError('Invalid site bridge origin');
  }
  return url.origin;
}

function pageOrigin(page) {
  try { return new URL(page.webContents.getURL()).origin; } catch { return ''; }
}

function withTimeout(promise, ms, onTimeout) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((resolve) => { timer = setTimeout(() => resolve(onTimeout()), ms); }),
  ]);
}

/**
 * @param {object} host
 * @param {() => Array<object>} host.pages all Internal Browser pages
 * @param {() => string | null} host.activePageId
 * @param {(url: string) => void} host.openInNewPage opens and activates a new user tab
 * @param {(id: string) => Promise<unknown>} host.activatePage
 * @param {(url: string) => void} host.revealDock shows the Internal Browser dock
 */
function createAppSiteBridge(host) {
  // A user tab, never an app-owned hidden background page or a detached window
  // someone else is driving: the whole point is the session the user signed in.
  function userPagesFor(origin) {
    return host.pages().filter((page) => (
      page
      && page.background !== true
      && !page.appBackgroundOwner
      && page.webContents
      && !page.webContents.isDestroyed()
      && pageOrigin(page) === origin
    ));
  }

  function pageFor(origin) {
    const pages = userPagesFor(origin);
    return pages.find((page) => page.id === host.activePageId()) || pages[0] || null;
  }

  async function status(origin) {
    const page = pageFor(origin);
    return page
      ? { ok: true, open: true, url: page.webContents.getURL(), loading: page.webContents.isLoading() }
      : { ok: true, open: false };
  }

  async function open(origin, rawPath) {
    const path = rawPath === undefined ? '/' : String(rawPath);
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\') || /\s/.test(path) || path.length > 1024) {
      throw bridgeError('Invalid site bridge path');
    }
    const url = new URL(path, origin);
    if (url.origin !== origin) throw bridgeError('Invalid site bridge path');
    const page = pageFor(origin);
    if (page) {
      await host.activatePage(page.id);
      // Sites commonly redirect client-side; Electron rejects that load with
      // ERR_ABORTED although the page keeps loading, so it is not a failure.
      page.webContents.loadURL(url.toString()).catch(() => {});
    } else {
      host.openInNewPage(url.toString());
    }
    host.revealDock(url.toString());
    return { ok: true, opened: url.toString() };
  }

  async function run(origin, body) {
    const script = String(body.script || '');
    if (!script || script.length > MAX_SCRIPT_CHARS) throw bridgeError('Invalid site bridge script');
    const op = String(body.op || '');
    if (!OP.test(op)) throw bridgeError('Invalid site bridge operation name');
    const args = body.args === undefined ? {} : body.args;
    if (!args || typeof args !== 'object' || Array.isArray(args)) throw bridgeError('Site bridge args must be an object');
    const serializedArgs = JSON.stringify(args);
    if (serializedArgs.length > MAX_ARGS_CHARS) throw bridgeError('Site bridge args are too large', 413);
    const timeoutMs = body.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : Number(body.timeoutMs);
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1_000 || timeoutMs > MAX_TIMEOUT_MS) throw bridgeError('Invalid site bridge timeout');

    const page = pageFor(origin);
    if (!page) return { ok: false, code: 'site_bridge_page_missing', message: `No ${origin} tab is open in Cortex Internal Browser.` };

    // The packaged file is an expression that evaluates to a function; Cortex
    // only ever appends the JSON-encoded op name and argument object.
    const source = `(${script}\n)(${JSON.stringify(op)}, ${serializedArgs})`;
    const outcome = await withTimeout(
      page.webContents.executeJavaScript(source, true).then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, code: 'site_bridge_script_error', message: String(error?.message || error).slice(0, 500) }),
      ),
      timeoutMs,
      () => ({ ok: false, code: 'site_bridge_timeout', message: `The page script did not finish within ${Math.round(timeoutMs / 1000)}s.` }),
    );
    if (!outcome.ok) return outcome;
    // A tab can navigate away while an operation is in flight.
    if (pageOrigin(page) !== origin) return { ok: false, code: 'site_bridge_page_changed', message: 'The tab left the declared origin during the operation.' };
    let serialized;
    try { serialized = JSON.stringify(outcome.value ?? null); } catch { return { ok: false, code: 'site_bridge_unserializable', message: 'The page script returned a value that is not JSON.' }; }
    if (serialized.length > MAX_RESULT_CHARS) return { ok: false, code: 'site_bridge_result_too_large', message: 'The page script result is too large.' };
    return { ok: true, result: JSON.parse(serialized) };
  }

  async function handle(body) {
    const appId = String(body?.appId || '');
    if (!APP_ID.test(appId)) throw bridgeError('Invalid app id');
    const origin = canonicalOrigin(body?.origin);
    const operation = String(body?.operation || '');
    if (operation === 'status') return status(origin);
    if (operation === 'open') return open(origin, body.path);
    if (operation === 'run') return run(origin, body);
    throw bridgeError('Unsupported site bridge operation');
  }

  return { handle };
}

module.exports = { createAppSiteBridge };
