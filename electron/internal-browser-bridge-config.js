'use strict';

function assertInternalBrowserBridgePort(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Internal browser bridge requires a valid loopback port.');
  }
  return port;
}

/** The development launcher gives Next and Electron this same fixed address. */
function internalBrowserBridgePort(rawUrl) {
  if (!rawUrl) return undefined;
  const url = new URL(rawUrl);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1'
    || url.pathname !== '/api/internal-browser' || url.username || url.password
    || url.search || url.hash) {
    throw new Error('Internal browser bridge requires the launch-owned loopback URL.');
  }
  return assertInternalBrowserBridgePort(Number(url.port));
}

module.exports = { assertInternalBrowserBridgePort, internalBrowserBridgePort };
