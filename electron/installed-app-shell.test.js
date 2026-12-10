'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { applyInstalledAppShellIdentity, installedAppShellProductId, readInstalledAppShellDescriptor } = require('./installed-app-shell');

test('bundle marker and Windows argument resolve one bounded installed-app identity', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'installed-app-shell-'));
  const id = '12345678-1234-4123-8123-123456789abc';
  fs.writeFileSync(path.join(root, 'installed-app-shell.json'), JSON.stringify({ version: 1, id, title: '  Wallet\nTrace  ' }));
  assert.deepEqual(readInstalledAppShellDescriptor({ resourcesPath: root, argv: [] }), { version: 1, id, title: 'Wallet Trace' });
  assert.deepEqual(readInstalledAppShellDescriptor({ resourcesPath: root, argv: [`--installed-app-shell=${id}`] }), { version: 1, id, title: '' });
  assert.equal(readInstalledAppShellDescriptor({ resourcesPath: root, argv: ['--installed-app-shell=../../bad'] }), null);
  fs.writeFileSync(path.join(root, 'installed-app-shell.json'), JSON.stringify({ version: 2, id, title: 'Wallet Trace', hostRevision: 'fixture' }));
  assert.deepEqual(readInstalledAppShellDescriptor({ resourcesPath: root, argv: [] }), { version: 2, id, title: 'Wallet Trace' });
  fs.writeFileSync(path.join(root, 'installed-app-shell.json'), JSON.stringify({ version: 3, id, title: 'Wallet Trace', hostRevision: 'fixture' }));
  assert.deepEqual(readInstalledAppShellDescriptor({ resourcesPath: root, argv: [] }), { version: 3, id, title: 'Wallet Trace' });
  fs.rmSync(root, { recursive: true, force: true });
});

test('shell identity gets a per-app native profile and app id', () => {
  const calls = [];
  const appData = path.join(os.tmpdir(), 'installed-app-shell-fixture', 'Application Support');
  const app = {
    getPath: (name) => name === 'appData' ? appData : '',
    setName: (value) => calls.push(['name', value]),
    setPath: (name, value) => calls.push([name, value]),
    setAppUserModelId: (value) => calls.push(['aumid', value]),
  };
  const descriptor = { id: '12345678-1234-4123-8123-123456789abc', title: 'Wallet Trace' };
  const identity = applyInstalledAppShellIdentity({ app, descriptor, profile: { electronUserDataName: 'Cortex', marketingName: 'Cortex', appId: 'com.local.cortex' } });
  assert.equal(identity.userData, path.join(appData, 'Cortex Installed Apps', descriptor.id));
  assert(calls.some(([kind, value]) => kind === 'name' && value === 'Wallet Trace'));
});

test('Windows development app shells keep the owner profile separate', { skip: process.platform !== 'win32' }, () => {
  const appData = path.join(os.tmpdir(), 'installed-app-owner-fixture');
  const app = { getPath: (name) => name === 'appData' ? appData : path.join(appData, 'Cortex Development'), setName() {}, setPath() {}, setAppUserModelId() {} };
  const descriptor = { id: '12345678-1234-4123-8123-123456789abc', title: 'QA' };
  const identity = applyInstalledAppShellIdentity({ app, descriptor, profile: { electronUserDataName: 'Cortex', marketingName: 'Cortex', appId: 'com.local.cortex' } });
  assert.equal(identity.userData, path.join(appData, 'Cortex Development Installed Apps', descriptor.id));
});

test('source shell product selection accepts only a known product paired with a valid app UUID', () => {
  const id = '--installed-app-shell=12345678-1234-4123-8123-123456789abc';
  assert.equal(installedAppShellProductId([id, '--installed-app-product=cortex']), 'cortex');
  assert.equal(installedAppShellProductId([id, '--installed-app-product=w3i']), 'w3i');
  assert.equal(installedAppShellProductId([id, '--installed-app-product=other']), null);
  assert.equal(installedAppShellProductId(['--installed-app-shell=bad', '--installed-app-product=w3i']), null);
  assert.equal(installedAppShellProductId(['--installed-app-product=w3i']), null);
});
