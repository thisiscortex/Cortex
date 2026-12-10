'use strict';
const crypto = require('node:crypto');
const QUALIFIED_VERSIONS = new Set(['2.26454.0']);
const ID = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Native control is Stop only; permission replies go through the PermissionRequest hook.
const ACTIONS = new Set(['stop']);
function validateDesktopHostInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || Object.keys(input).some(key => !['sessionId', 'action', 'expectedSignature'].includes(key))
    || !ID.test(input.sessionId || '') || input.action !== undefined && !ACTIONS.has(input.action)
    || input.action && !/^[a-f0-9]{64}$/.test(input.expectedSignature || '')
    || !input.action && input.expectedSignature !== undefined) throw new Error('invalid_request');
  return input;
}
function projectDesktopSnapshot(snapshot, desktopId) {
  if (snapshot.status !== 'available' || snapshot.sessionId !== desktopId
    || !/^[a-f0-9]{64}$/.test(snapshot.signature || '') || typeof snapshot.ownerKey !== 'string'
    || !['running', 'waiting_approval', 'idle', 'unknown'].includes(snapshot.phase)) {
    return { status: snapshot.status === 'available' ? 'surface_unavailable' : snapshot.status, phase: 'unknown', canStop: false, permission: null };
  }
  const qualified = QUALIFIED_VERSIONS.has(snapshot.appVersion);
  const permission = snapshot.permission;
  return { status: qualified ? 'available' : 'desktop_version_unqualified', phase: snapshot.phase,
    canStop: qualified && snapshot.canStop === true,
    permission: permission && typeof permission.title === 'string' && typeof permission.body === 'string'
      ? { title: permission.title.slice(0, 512), body: permission.body.slice(0, 16384), decisions: [] } : null,
  };
}
function equalDesktopBearer(received, expected) {
  const left = Buffer.from(received || ''); const right = Buffer.from(expected || '');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}
module.exports = { validateDesktopHostInput, projectDesktopSnapshot, equalDesktopBearer };
