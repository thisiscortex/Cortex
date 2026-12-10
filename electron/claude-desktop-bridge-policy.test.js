'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { validateDesktopHostInput, projectDesktopSnapshot } = require('./claude-desktop-bridge-policy');
const sessionId = 'local_de9d10cb-8a9d-4b99-a5ab-fef24d5a2f3e';
const snapshot = { status: 'available', sessionId, signature: 'a'.repeat(64), ownerKey: 'fixture-owner', appVersion: '2.26454.0',
  phase: 'waiting_approval', canStop: true, permission: { title: 'Permission request: act on', body: 'Allow Claude to act on https://example.org?', complete: true } };
test('host schema accepts exact session actions and rejects arbitrary controls', () => {
  assert.deepEqual(validateDesktopHostInput({ sessionId }), { sessionId });
  assert.throws(() => validateDesktopHostInput({ sessionId, pid: 123 }));
  assert.throws(() => validateDesktopHostInput({ sessionId, action: 'click', expectedSignature: 'a'.repeat(64) }));
  assert.throws(() => validateDesktopHostInput({ sessionId, action: 'allow' }));
  assert.throws(() => validateDesktopHostInput({ sessionId: '../escape' }));
});
test('only Stop is controllable; permission dialogs are a read-only view', () => {
  assert.equal(projectDesktopSnapshot(snapshot, sessionId).canStop, true);
  assert.deepEqual(projectDesktopSnapshot(snapshot, sessionId).permission.decisions, [], 'replies belong to the PermissionRequest hook');
  assert.equal(projectDesktopSnapshot({ ...snapshot, appVersion: 'next-version' }, sessionId).canStop, false);
  assert.equal(projectDesktopSnapshot(snapshot, 'local_00000000-0000-0000-0000-000000000000').canStop, false);
  assert.equal(projectDesktopSnapshot({ status: 'session_not_visible' }, sessionId).canStop, false);
  assert.throws(() => validateDesktopHostInput({ sessionId, action: 'deny', expectedSignature: 'a'.repeat(64) }), 'native host cannot answer permissions');
  assert.deepEqual(validateDesktopHostInput({ sessionId, action: 'stop', expectedSignature: 'a'.repeat(64) }),
    { sessionId, action: 'stop', expectedSignature: 'a'.repeat(64) });
});
