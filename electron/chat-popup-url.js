'use strict';

const ENGINE_KINDS = ['claude', 'codex', 'meta', 'local', 'antigravity', 'grok', 'kimi'];
const MAX_IDENTITY_LENGTH = 512;

function isEngineKind(value) {
  return typeof value === 'string' && ENGINE_KINDS.includes(value);
}

function isBoundedIdentityPart(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_IDENTITY_LENGTH
    && !/[\u0000-\u001f\u007f]/.test(value);
}

function isChatPopupTarget(value) {
  return !!value
    && isEngineKind(value.provider)
    && isBoundedIdentityPart(value.slug)
    && isBoundedIdentityPart(value.sessionId);
}

function buildChatPopupUrl(appUrl, target) {
  if (!isChatPopupTarget(target)) throw new Error('chat-popup-url: target must contain a canonical provider, slug, and session id');
  const url = new URL(appUrl);
  url.search = '';
  url.searchParams.set('cortexWindow', 'chat-popup');
  url.searchParams.set('provider', target.provider);
  url.searchParams.set('slug', target.slug);
  url.searchParams.set('sessionId', target.sessionId);
  return url.toString();
}

function parseChatPopupUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.searchParams.get('cortexWindow') !== 'chat-popup') return null;
    const target = {
      provider: url.searchParams.get('provider'),
      slug: url.searchParams.get('slug'),
      sessionId: url.searchParams.get('sessionId'),
    };
    return isChatPopupTarget(target) ? target : null;
  } catch {
    return null;
  }
}

function sameTarget(left, right) {
  return !!left && !!right
    && left.provider === right.provider
    && left.slug === right.slug
    && left.sessionId === right.sessionId;
}

function isSameOriginAndPath(appUrl, candidate) {
  try {
    const app = new URL(appUrl);
    const url = new URL(candidate);
    return url.origin === app.origin && url.pathname === app.pathname;
  } catch {
    return false;
  }
}

module.exports = {
  ENGINE_KINDS,
  isChatPopupTarget,
  buildChatPopupUrl,
  parseChatPopupUrl,
  sameTarget,
  isSameOriginAndPath,
};
