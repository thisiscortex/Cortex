'use strict';

const MIN_PLATFORM_PASSKEY_ELECTRON_MAJOR = 45;

function electronMajor(version) {
  const match = /^(\d+)\./.exec(String(version || ''));
  return match ? Number(match[1]) : 0;
}

function createInternalBrowserWebAuthn({
  app,
  platform = process.platform,
  electronVersion = process.versions?.electron,
  isPackaged = app?.isPackaged === true,
  log = () => {},
} = {}) {
  let publicStatus;
  const boundSessions = new Map();

  if (platform !== 'darwin') {
    publicStatus = Object.freeze({ state: 'unavailable', reason: 'unsupported_platform' });
  } else if (electronMajor(electronVersion) < MIN_PLATFORM_PASSKEY_ELECTRON_MAJOR) {
    publicStatus = Object.freeze({ state: 'unavailable', reason: 'unsupported_runtime' });
  } else if (!isPackaged) {
    // Native platform passkeys require a signed app identity and provisioning
    // profile. An unpackaged Electron binary cannot qualify that trust boundary.
    publicStatus = Object.freeze({ state: 'unavailable', reason: 'unpackaged' });
  } else if (typeof app?.configureWebAuthn !== 'function') {
    publicStatus = Object.freeze({ state: 'unavailable', reason: 'api_unavailable' });
  } else {
    try {
      app.configureWebAuthn({ platformPasskeys: true });
      // Runtime configuration alone cannot prove Apple entitlement, provisioning,
      // associated-domain/AASA, or managed-browser approval. Keep that explicit.
      publicStatus = Object.freeze({ state: 'configured', mode: 'platform', qualification: 'unverified' });
    } catch {
      publicStatus = Object.freeze({ state: 'unavailable', reason: 'configuration_failed' });
      log('Internal browser native WebAuthn configuration failed.');
    }
  }

  const status = () => publicStatus;

  function bindSession(targetSession) {
    if (publicStatus.state !== 'configured' || !targetSession?.on || boundSessions.has(targetSession)) return false;

    const selectAuthenticator = (event, callback) => {
      let selected = null;
      try {
        const authenticators = Array.isArray(event?.authenticators) ? event.authenticators : [];
        if (authenticators.includes('platformPasskeys')) selected = 'platformPasskeys';
      } finally {
        callback(selected);
      }
    };
    const selectAccount = (_event, _details, callback) => {
      // Platform-passkey assertions select an account inside Apple's system
      // sheet. If another authenticator reaches this event, cancel rather than
      // auto-selecting or exposing account/credential identifiers to Cortex.
      callback(null);
    };

    targetSession.on('select-webauthn-authenticator', selectAuthenticator);
    targetSession.on('select-webauthn-account', selectAccount);
    boundSessions.set(targetSession, { selectAuthenticator, selectAccount });
    return true;
  }

  function dispose() {
    for (const [targetSession, handlers] of boundSessions) {
      targetSession.removeListener?.('select-webauthn-authenticator', handlers.selectAuthenticator);
      targetSession.removeListener?.('select-webauthn-account', handlers.selectAccount);
    }
    boundSessions.clear();
  }

  return Object.freeze({ status, bindSession, dispose });
}

module.exports = {
  MIN_PLATFORM_PASSKEY_ELECTRON_MAJOR,
  createInternalBrowserWebAuthn,
  electronMajor,
};
