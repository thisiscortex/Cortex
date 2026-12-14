import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const KEY = 'AbCdEfGhIjKlMnOpQrStUvWx_12-34';

test('the user-connected Alchemy key is the managed RPC key, after the env override, and is never bundled', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'alchemy-key-'));
  process.env.CORTEX_PROJECT_DIR = root;
  delete process.env.CORTEX_SWEET_ALCHEMY_API_KEY;
  const store = await import('./alchemy-key');
  const config = await import('./config');

  assert.equal(store.normalizeAlchemyKey(`https://base-mainnet.g.alchemy.com/v2/${KEY}`), KEY);
  assert.equal(store.normalizeAlchemyKey('not a key'), '');
  assert.throws(() => store.saveStoredAlchemyKey('not a key'), /not a valid/);

  // Nothing connected: no managed URLs and nothing to leak.
  assert.deepEqual(config.loadSweetWalletDashboardConfig().evmRpcUrls, {});
  assert.equal(config.redactSweetWalletDashboardConfig().managedRpc.keyConfigured, false);

  store.saveStoredAlchemyKey(KEY, 'auto');
  assert.equal(store.storedAlchemyKeySource(), 'auto');
  assert.match(config.loadSweetWalletDashboardConfig().solanaRpcUrl, new RegExp(`/v2/${KEY}$`));
  const redacted = JSON.stringify(config.redactSweetWalletDashboardConfig());
  assert.equal(redacted.includes(KEY), false);
  assert.equal(config.redactSweetWalletDashboardConfig().managedRpc.keyConfigured, true);

  process.env.CORTEX_SWEET_ALCHEMY_API_KEY = 'EnvKey_EnvKey_EnvKey_1234';
  assert.match(config.loadSweetWalletDashboardConfig().solanaRpcUrl, /\/v2\/EnvKey_EnvKey_EnvKey_1234$/);
  delete process.env.CORTEX_SWEET_ALCHEMY_API_KEY;

  store.clearStoredAlchemyKey();
  assert.equal(store.readStoredAlchemyKey(), '');
  fs.rmSync(root, { recursive: true, force: true });
});
