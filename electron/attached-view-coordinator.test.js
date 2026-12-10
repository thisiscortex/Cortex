'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createAttachedViewCoordinator } = require('./attached-view-coordinator');

test('hideAll hides in registration order, restoreAll restores in reverse', () => {
  const coordinator = createAttachedViewCoordinator();
  const events = [];
  coordinator.register('a', { hide: () => events.push('hide-a'), restore: () => events.push('restore-a') });
  coordinator.register('b', { hide: () => events.push('hide-b'), restore: () => events.push('restore-b') });

  coordinator.hideAll();
  coordinator.restoreAll();

  assert.deepEqual(events, ['hide-a', 'hide-b', 'restore-b', 'restore-a']);
});

test('one owner throwing does not stop the others from hiding or restoring', () => {
  const coordinator = createAttachedViewCoordinator();
  const events = [];
  coordinator.register('broken', {
    hide: () => { throw new Error('boom'); },
    restore: () => { throw new Error('boom'); },
  });
  coordinator.register('fine', { hide: () => events.push('hide-fine'), restore: () => events.push('restore-fine') });

  assert.doesNotThrow(() => coordinator.hideAll());
  assert.doesNotThrow(() => coordinator.restoreAll());
  assert.deepEqual(events, ['hide-fine', 'restore-fine']);
});

test('register rejects an owner missing hide/restore', () => {
  const coordinator = createAttachedViewCoordinator();
  assert.throws(() => coordinator.register('bad', {}));
});

test('unregister removes an owner from future hide/restore sequencing', () => {
  const coordinator = createAttachedViewCoordinator();
  const events = [];
  coordinator.register('a', { hide: () => events.push('hide-a'), restore: () => events.push('restore-a') });
  coordinator.unregister('a');
  coordinator.hideAll();
  coordinator.restoreAll();
  assert.deepEqual(events, []);
});

test('re-registering the same id moves it to the end of the order', () => {
  const coordinator = createAttachedViewCoordinator();
  const events = [];
  coordinator.register('a', { hide: () => events.push('hide-a'), restore: () => events.push('restore-a') });
  coordinator.register('b', { hide: () => events.push('hide-b'), restore: () => events.push('restore-b') });
  coordinator.register('a', { hide: () => events.push('hide-a-2'), restore: () => events.push('restore-a-2') });
  coordinator.hideAll();
  assert.deepEqual(events, ['hide-b', 'hide-a-2']);
});
