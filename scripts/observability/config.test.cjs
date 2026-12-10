'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { readConfig } = require('../../electron/observability/config');
const DSN = 'https://627cb23a574e0808de5e95cab6b2e39a@o1.ingest.de.sentry.io/2';

test('only a product with a baked Sentry configuration reports and uploads maps', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-observability-config-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const env = { NODE_ENV: 'production', CORTEX_SENTRY_DSN: DSN };
  // Without a baked config, a non-Cortex product ignores the development override.
  assert.equal(readConfig({ productId: 'w3i', root, env }).configured, false);
  assert.equal(readConfig({ productId: 'cortex', root, env }).configured, true);
  fs.mkdirSync(path.join(root, 'products', 'w3i'), { recursive: true });
  fs.writeFileSync(path.join(root, 'products', 'w3i', 'observability.json'),
    JSON.stringify({ organization: 'shared-org', project: 'shared-project', dsn: DSN }));
  const w3i = readConfig({ productId: 'w3i', root, env: { NODE_ENV: 'production' } });
  assert.equal(w3i.configured, true);
  assert.equal(w3i.organization, 'shared-org');
  assert.equal(w3i.project, 'shared-project');
  assert.match(w3i.release, /^w3i@/);
});
