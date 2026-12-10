'use strict';

/**
 * Decide where a link opened from the workspace window should go.
 *
 * Chat transcripts and UI chrome render links as target=_blank, so every one
 * of them reaches the window-open handler. A web page belongs in Cortex's own
 * browser: the user stays in the app, and the agent can keep working against
 * the page they just opened. Anything that is not a web page (mail, tel,
 * custom app schemes) is still the OS handler's job.
 *
 * Script-bearing schemes are refused outright rather than forwarded. Handing
 * `javascript:` or `data:` to the OS handler executes attacker-chosen content
 * in whatever application claims it, and the previous handler passed every
 * scheme through untouched.
 *
 * Deliberate "open in your real browser" affordances do not come through here.
 * They call the open-external-url IPC, which keeps its own host allowlist.
 */

const WEB_SCHEME_RE = /^https?:\/\//i;
const BLOCKED_SCHEME_RE = /^(?:javascript|data|blob|vbscript):/i;

// Sites that do not finish loading inside the embedded browser (my.telegram.org,
// where users register their Telegram API credentials, only loads reliably in a
// normal browser). Exact host match, so lookalike hosts never qualify.
const EXTERNAL_ONLY_HOSTS = new Set(['my.telegram.org']);

function isExternalOnlyHost(target) {
  try { return EXTERNAL_ONLY_HOSTS.has(new URL(target).hostname.toLowerCase()); } catch { return false; }
}

function resolveWindowOpenTarget(url, { internalBrowserAvailable = false } = {}) {
  const target = typeof url === 'string' ? url.trim() : '';
  if (!target) return 'block';
  if (BLOCKED_SCHEME_RE.test(target)) return 'block';
  if (WEB_SCHEME_RE.test(target)) {
    return internalBrowserAvailable && !isExternalOnlyHost(target) ? 'internal' : 'external';
  }
  return 'external';
}

module.exports = { resolveWindowOpenTarget };
