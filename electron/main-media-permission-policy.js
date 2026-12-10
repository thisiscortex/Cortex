'use strict';

function parseOrigin(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  try {
    const origin = new URL(value).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}

function resolveExpectedOrigin(getAppUrl) {
  try {
    return parseOrigin(getAppUrl());
  } catch {
    return null;
  }
}

function isLiveAllowedWebContents(webContents, getMainWebContents, getAllowedWebContents) {
  if (!webContents) return false;
  let allowed;
  try {
    allowed = [getMainWebContents(), ...(getAllowedWebContents ? getAllowedWebContents() : [])];
  } catch {
    return false;
  }
  if (!allowed.some((item) => item && webContents === item)) return false;
  try {
    return typeof webContents.isDestroyed !== 'function' || !webContents.isDestroyed();
  } catch {
    return false;
  }
}

function declaredOriginsMatch(expectedOrigin, values) {
  const declared = values.filter((value) => typeof value === 'string' && value.length > 0);
  return Boolean(expectedOrigin)
    && declared.length > 0
    && declared.every((value) => parseOrigin(value) === expectedOrigin);
}

function createMainMediaPermissionPolicy({ getAppUrl, getMainWebContents, getAllowedWebContents }) {
  if (typeof getAppUrl !== 'function') throw new TypeError('getAppUrl must be a function');
  if (typeof getMainWebContents !== 'function') throw new TypeError('getMainWebContents must be a function');
  if (getAllowedWebContents !== undefined && typeof getAllowedWebContents !== 'function') {
    throw new TypeError('getAllowedWebContents must be a function');
  }

  const allowsPermissionCheck = (webContents, permission, requestingOrigin, details = {}) => {
    const mediaType = details?.mediaType;
    if (permission !== 'media'
      || details?.isMainFrame !== true
      // Electron may use `unknown` while enumerateDevices() resolves labels.
      // Actual capture remains restricted to an exact audio-only request below.
      || (mediaType !== 'audio' && mediaType !== 'unknown')
      || !isLiveAllowedWebContents(webContents, getMainWebContents, getAllowedWebContents)) return false;

    const expectedOrigin = resolveExpectedOrigin(getAppUrl);
    return declaredOriginsMatch(expectedOrigin, [
      requestingOrigin,
      details.securityOrigin,
      details.requestingUrl,
      details.embeddingOrigin,
    ]);
  };

  const allowsPermissionRequest = (webContents, permission, details = {}) => {
    if (!isLiveAllowedWebContents(webContents, getMainWebContents, getAllowedWebContents)
      || details?.isMainFrame !== true) return false;

    const expectedOrigin = resolveExpectedOrigin(getAppUrl);
    if (!declaredOriginsMatch(expectedOrigin, [
      details.requestingUrl,
      details.securityOrigin,
    ])) return false;

    if (permission === 'speaker-selection') return true;
    if (permission !== 'media') return false;

    const mediaTypes = Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
    return mediaTypes.length === 1 && mediaTypes[0] === 'audio';
  };

  return Object.freeze({ allowsPermissionCheck, allowsPermissionRequest });
}

function registerMainMediaPermissionPolicy({ targetSession, getAppUrl, getMainWebContents, getAllowedWebContents, additionalPermissionPolicy }) {
  if (!targetSession
    || typeof targetSession.setPermissionCheckHandler !== 'function'
    || typeof targetSession.setPermissionRequestHandler !== 'function') {
    throw new TypeError('targetSession must expose both Electron permission handlers');
  }

  const policy = createMainMediaPermissionPolicy({ getAppUrl, getMainWebContents, getAllowedWebContents });
  const additional = additionalPermissionPolicy && typeof additionalPermissionPolicy.allowsPermissionCheck === 'function'
    && typeof additionalPermissionPolicy.allowsPermissionRequest === 'function'
    ? additionalPermissionPolicy
    : null;
  targetSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => (
    policy.allowsPermissionCheck(webContents, permission, requestingOrigin, details)
      || additional?.allowsPermissionCheck(webContents, permission, requestingOrigin, details) === true
  ));
  targetSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    callback(policy.allowsPermissionRequest(webContents, permission, details)
      || additional?.allowsPermissionRequest(webContents, permission, details) === true);
  });
  return policy;
}

module.exports = {
  createMainMediaPermissionPolicy,
  registerMainMediaPermissionPolicy,
};
