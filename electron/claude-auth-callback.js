'use strict';

// Claude's OAuth callback page no longer carries the authorization code in the
// URL: it shows "Paste this into Claude Code:" followed by the code. The sign-in
// card reads it from that page, and only from this exact origin and path. The
// code is a credential, so nothing here logs it.
const CLAUDE_AUTH_CALLBACK_ORIGIN = 'https://platform.claude.com';
const CLAUDE_AUTH_CALLBACK_PATH = '/oauth/code/callback';
const MARKER_RE = /paste this into claude code:?/i;
const CODE_RE = /^[A-Za-z0-9_\-#.~]{20,512}$/;

function isClaudeAuthCallbackUrl(raw) {
  try {
    const url = new URL(String(raw || ''));
    return url.origin === CLAUDE_AUTH_CALLBACK_ORIGIN && url.pathname === CLAUDE_AUTH_CALLBACK_PATH;
  } catch {
    return false;
  }
}

// Returns the code printed after the marker, or null when the page does not
// have the expected shape.
function parseClaudeAuthCodeFromPageText(text) {
  const value = typeof text === 'string' ? text : '';
  const marker = MARKER_RE.exec(value);
  if (!marker) return null;
  const lines = value
    .slice(marker.index + marker[0].length)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const first = lines[0];
  return first && CODE_RE.test(first) ? first : null;
}

// Reads the code from the page when (and only when) it is on the callback URL.
async function readClaudeAuthCodeFromPage(webContents) {
  if (!webContents || webContents.isDestroyed()) return null;
  if (!isClaudeAuthCallbackUrl(webContents.getURL())) return null;
  try {
    const text = await webContents.executeJavaScript('document.body ? document.body.innerText : ""', true);
    // Re-check: the page may have navigated while the script ran.
    if (!isClaudeAuthCallbackUrl(webContents.getURL())) return null;
    return parseClaudeAuthCodeFromPageText(text);
  } catch {
    return null;
  }
}

module.exports = {
  isClaudeAuthCallbackUrl,
  parseClaudeAuthCodeFromPageText,
  readClaudeAuthCodeFromPage,
};
