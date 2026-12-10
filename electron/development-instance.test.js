'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const { applyDevelopmentInstanceIdentity } = require('./development-instance');
const { PROFILES } = require('./product-profile');

const PROFILE = PROFILES.cortex;

function fixture({ packaged = false } = {}) {
  const calls = [];
  const appData = path.join(path.parse(process.cwd()).root, 'tmp', 'cortex-app-data');
  const app = {
    isPackaged: packaged,
    getPath(name) {
      assert.equal(name, 'appData');
      return appData;
    },
    setName(value) { calls.push(['setName', value]); },
    setPath(name, value) { calls.push(['setPath', name, value]); },
  };
  return { app, appData, calls };
}

test('electron development instance gets a distinct name and user-data lock scope', () => {
  const { app, appData, calls } = fixture();
  const env = {
    CORTEX_ELECTRON_DEV_INSTANCE: '1',
    CORTEX_DATA_DIR: '/shared/cortex-state',
  };
  const before = { ...env };
  const identity = applyDevelopmentInstanceIdentity(app, PROFILE, env);
  const userData = path.join(appData, 'Cortex Development');

  assert.deepEqual(identity, {
    development: true,
    name: 'Cortex Development',
    userData,
    appUserModelId: 'com.local.cortex.development',
  });
  assert.deepEqual(calls, [
    ['setName', 'Cortex Development'],
    ['setPath', 'userData', userData],
    ['setPath', 'sessionData', userData],
  ]);
  assert.deepEqual(env, before, 'identity isolation must not mutate launcher-owned state roots');
});

test('normal development launch keeps the product identity and user-data directory', () => {
  const { app, appData, calls } = fixture();
  const identity = applyDevelopmentInstanceIdentity(app, PROFILE, {});
  const userData = path.join(appData, 'Cortex');

  assert.deepEqual(identity, {
    development: false,
    name: 'Cortex',
    userData,
    appUserModelId: 'com.local.cortex',
  });
  assert.deepEqual(calls, [
    ['setName', 'Cortex'],
    ['setPath', 'userData', userData],
    ['setPath', 'sessionData', userData],
  ]);
});

test('only an unpackaged Windows app shell can select its development owner via argv', () => {
  const argv = ['electron', 'source', '--installed-app-shell=12345678-1234-4123-8123-123456789abc', '--installed-app-development'];
  const { app, appData } = fixture();
  const selected = applyDevelopmentInstanceIdentity(app, PROFILE, {}, argv);
  assert.equal(selected.development, process.platform === 'win32');
  assert.equal(selected.userData, path.join(appData, process.platform === 'win32' ? 'Cortex Development' : 'Cortex'));
  assert.equal(applyDevelopmentInstanceIdentity(app, PROFILE, {}, ['--installed-app-development']).development, false);
  assert.equal(applyDevelopmentInstanceIdentity(app, PROFILE, {}, ['--installed-app-shell=../../bad', '--installed-app-development']).development, false);
  assert.equal(applyDevelopmentInstanceIdentity(fixture({ packaged: true }).app, PROFILE, {}, argv).development, false);
});

test('packaged Cortex ignores the development-instance flag', () => {
  const { app, appData, calls } = fixture({ packaged: true });
  const env = { CORTEX_ELECTRON_DEV_INSTANCE: '1' };
  const identity = applyDevelopmentInstanceIdentity(app, PROFILE, env);
  const userData = path.join(appData, 'Cortex');

  assert.deepEqual(identity, {
    development: false,
    name: 'Cortex',
    userData,
    appUserModelId: 'com.local.cortex',
  });
  assert.deepEqual(calls, [
    ['setName', 'Cortex'],
    ['setPath', 'userData', userData],
    ['setPath', 'sessionData', userData],
  ]);
});
