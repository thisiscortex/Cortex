/**
 * Stands in for the dependency install a real git-pin app needs.
 *
 * There is no `install.build` field: a checkout that must run `npm ci` or
 * compile something declares an adapter, which is exactly this. The fixture
 * records that it ran, and from where, so the test can prove the adapter fires
 * AFTER the checkout exists — the ordering the whole strategy depends on.
 */
import fs from 'node:fs';
import path from 'node:path';

const currentDir = process.env.CORTEX_APP_CURRENT_DIR;
if (!currentDir) {
  console.error('CORTEX_APP_CURRENT_DIR is not set. This adapter is run by Cortex, not by hand.');
  process.exit(2);
}
const vendor = path.join(currentDir, 'vendor');
if (!fs.existsSync(path.join(vendor, 'server.mjs'))) {
  console.error('The pinned checkout is not on disk yet; the adapter ran too early.');
  process.exit(1);
}
fs.writeFileSync(
  path.join(currentDir, 'cortex', '.adapter-ran.json'),
  `${JSON.stringify({ ranAt: new Date().toISOString(), sawCheckout: true, hostToken: Boolean(process.env.CORTEX_HOST_TOKEN) }, null, 2)}\n`,
  { mode: 0o600 },
);
