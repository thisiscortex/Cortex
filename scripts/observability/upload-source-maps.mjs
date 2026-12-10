import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { readConfig } = require('../../electron/observability/config');
const { resolveProductProfile } = require('../../electron/product-profile');
const root = path.resolve(import.meta.dirname, '../..');
const profile = resolveProductProfile({ cwd: root, explicitId: process.env.APP_PRODUCT_ID });
const config = readConfig({ productId: profile.id, root });
// A product without a baked Sentry configuration ships no telemetry.
if (!config.configured) process.exit(0);
if (!process.env.SENTRY_AUTH_TOKEN) {
  console.log('Sentry source-map upload skipped: configure the CI SENTRY_AUTH_TOKEN secret before a telemetry release.');
  process.exit(process.argv.includes('--required') ? 1 : 0);
}
const directories = ['.next/static', '.next/server'].map(value => path.join(root, value));
for (const directory of directories) if (!fs.existsSync(directory)) throw new Error('Build source-map artifacts before upload.');
require('./sentry-cli-binary.cjs').useInstalledSentryCliBinary();
const { SentryCli } = require('@sentry/cli');
const cli = new SentryCli();
// The post-build step injects Debug IDs before hashes/signing. This uploader is
// read-only: it uploads immutable artifacts and never injects or rebuilds them.
await cli.execute(['sourcemaps', 'upload', '--org', process.env.SENTRY_ORG || config.organization,
  '--project', process.env.SENTRY_PROJECT || config.project, '--release', config.release,
  '--validate', '--wait',
  ...directories], true);
console.log(`Uploaded ${profile.id} source maps for ${config.release}.`);
