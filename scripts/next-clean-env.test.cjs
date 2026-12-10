'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { cleanNextEnvironment } = require('./next-clean-env.cjs');
const { nextDevBundlerArgs } = require('./next-dev-bundler.cjs');

test('removes inherited packaged Next internals and preserves public/project env', () => {
  assert.deepEqual(cleanNextEnvironment({
    __NEXT_PRIVATE_ORIGIN: 'http://127.0.0.1:3210',
    __NEXT_PRIVATE_STANDALONE_CONFIG: '{"distDir":"./.next"}',
    NEXT_PUBLIC_APP_PRODUCT_ID: 'w3i',
    PORT: '4100',
  }), {
    NEXT_PUBLIC_APP_PRODUCT_ID: 'w3i',
    PORT: '4100',
  });
});

test('gives the large production build enough heap without overriding an operator limit', () => {
  assert.equal(cleanNextEnvironment({}, 'build').NODE_OPTIONS, '--max-old-space-size=8192');
  assert.equal(
    cleanNextEnvironment({ NODE_OPTIONS: '--trace-warnings --max-old-space-size=12288' }, 'build').NODE_OPTIONS,
    '--trace-warnings --max-old-space-size=12288',
  );
  assert.equal(cleanNextEnvironment({}, 'dev').NODE_OPTIONS, undefined);
});

test('development drops inherited Turbopack selectors while builds preserve explicit selection', () => {
  const inherited = { TURBOPACK: '1', IS_TURBOPACK_TEST: '1', KEEP_ME: 'yes' };
  assert.deepEqual(cleanNextEnvironment(inherited, 'dev'), { KEEP_ME: 'yes' });
  assert.deepEqual(cleanNextEnvironment(inherited, 'build'), {
    ...inherited,
    NODE_OPTIONS: '--max-old-space-size=8192',
  });
});

test('development defaults to Turbopack with an explicit webpack diagnostic fallback', () => {
  assert.deepEqual(nextDevBundlerArgs({}), ['--turbopack']);
  assert.deepEqual(nextDevBundlerArgs({ CORTEX_DEV_TURBOPACK: '1' }), ['--turbopack']);
  assert.deepEqual(nextDevBundlerArgs({ CORTEX_DEV_TURBOPACK: '0' }), []);
});

test('package scripts and Electron launcher use the scrubbed environment', () => {
  const root = path.resolve(__dirname, '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const name of ['build', 'start']) {
    assert.match(pkg.scripts[name], /next-clean-env\.cjs/, `${name} bypasses the Next environment scrubber`);
  }
  // `dev` picks a free port in the product's range first (scripts/next-dev.js) and
  // must still scrub the environment the same way.
  assert.match(pkg.scripts.dev, /next-dev\.js/);
  assert.match(fs.readFileSync(path.join(root, 'scripts', 'next-dev.js'), 'utf8'), /cleanNextEnvironment\(process\.env, 'dev'\)/);
  const launcher = fs.readFileSync(path.join(root, 'scripts', 'electron-dev.js'), 'utf8');
  assert.match(launcher, /cleanNextEnvironment\(launchEnvironment, 'dev'\)/);
  assert.doesNotMatch(launcher, /startsWith\('__NEXT_PRIVATE_'\)/, 'Electron launcher duplicated the shared scrubber');
});
