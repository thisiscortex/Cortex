'use strict';

// Some servers reset the connection for any User-Agent naming Electron
// (https://www.kmu.admin.ch does), so the page opens in Chrome but not here.
// Google keeps the native identity: rewriting it can make Google reject the
// sign-in identifier step.
function keepsNativeIdentity(hostname) {
  return /(^|\.)google\.[a-z]{2,3}(\.[a-z]{2})?$/i.test(hostname)
    || /(^|\.)(youtube\.com|googleapis\.com|gstatic\.com|googleusercontent\.com)$/i.test(hostname);
}

// Returns replacement request headers, or null to leave the request alone.
function withoutElectronUserAgent(url, requestHeaders) {
  let hostname = '';
  try { hostname = new URL(url).hostname; } catch { return null; }
  if (!hostname || keepsNativeIdentity(hostname)) return null;
  const key = Object.keys(requestHeaders || {}).find((name) => name.toLowerCase() === 'user-agent');
  if (!key) return null;
  const current = String(requestHeaders[key]);
  const next = current.replace(/ Electron\/\S+/g, '');
  return next === current ? null : { ...requestHeaders, [key]: next };
}

module.exports = { withoutElectronUserAgent };
