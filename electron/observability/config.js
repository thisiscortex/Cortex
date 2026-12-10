'use strict';
const fs = require('node:fs');
const path = require('node:path');

function parseDsn(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.password || url.search || url.hash
      || !/^[a-f0-9]{16,64}$/i.test(url.username) || !/^\/\d+$/.test(url.pathname)) return null;
    // An arbitrary URL is not an egress target. SaaS Sentry only; self-hosted
    // deployments must add a reviewed configuration policy, not a renderer URL.
    if (!/^(?:[a-z0-9-]+\.)*ingest(?:\.[a-z]{2})?\.sentry\.io$/.test(url.hostname)) return null;
    return { dsn: url.href, endpoint: `https://${url.host}/api${url.pathname}/envelope/`, key: url.username };
  } catch { return null; }
}

function readConfig({ productId, resourcesPath, root = path.join(__dirname, '..', '..'), env = process.env }) {
  let baked = {};
  try { baked = JSON.parse(fs.readFileSync(path.join(root, 'products', productId, 'observability.json'), 'utf8')); } catch { /* No telemetry build. */ }
  // A product reports only when it bakes a Sentry configuration. Cortex also
  // accepts a development DSN override without one.
  const parsed = baked.dsn || productId === 'cortex' ? parseDsn(env.CORTEX_SENTRY_DSN || baked.dsn) : null;
  let version = {};
  try { version = JSON.parse(fs.readFileSync(path.join(resourcesPath ? path.join(resourcesPath, 'standalone') : root, 'version.json'), 'utf8')); } catch { /* Dev. */ }
  const tag = typeof version.tag === 'string' && /^v?[0-9.]+(?:[-a-zA-Z0-9.]*)$/.test(version.tag) ? version.tag : 'dev';
  const commit = typeof version.commit === 'string' && /^[a-f0-9]{7,40}$/i.test(version.commit) ? version.commit.slice(0, 12) : 'local';
  const release = `${productId}@${tag}+${commit}`;
  const environment = env.CORTEX_SENTRY_ENVIRONMENT === 'staging' ? 'staging' : env.NODE_ENV === 'production' ? 'production' : 'development';
  const dist = `${process.platform}-${process.arch}`;
  const upload = parsed && { organization: typeof baked.organization === 'string' ? baked.organization : undefined,
    project: typeof baked.project === 'string' ? baked.project : undefined };
  // App Store app reports share the product's project unless a separate apps
  // destination is configured. Shared reports keep the product release (the app
  // version is a tag) so app versions never enter the product's release ordering.
  // A product that does not report at all reports no app failures either.
  const ownApps = parsed
    ? parseDsn((productId === 'cortex' ? env.CORTEX_SENTRY_APPS_DSN : undefined) || baked.apps?.dsn) : null;
  const apps = ownApps || parsed;
  return { ...parsed, ...upload, configured: !!parsed, release, environment, dist, productId,
    apps: { ...apps, configured: !!apps, shared: !ownApps, release, environment, dist, productId } };
}
module.exports = { parseDsn, readConfig };
