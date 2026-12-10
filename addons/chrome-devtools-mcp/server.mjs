#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const UPSTREAM_VERSION = '1.8.0';
const addonRoot = import.meta.dirname;
const upstreamRoot = path.join(addonRoot, 'node_modules', 'chrome-devtools-mcp');
const upstreamPackagePath = path.join(upstreamRoot, 'package.json');
const upstreamServerPath = path.join(upstreamRoot, 'build', 'src', 'bin', 'chrome-devtools-mcp.js');
const leaseDir = process.env.CORTEX_CHROME_DEVTOOLS_LEASE_DIR || '';
const leaseToken = process.env.CORTEX_CHROME_DEVTOOLS_LEASE_TOKEN || '';

let installedVersion = '';
try {
  installedVersion = JSON.parse(fs.readFileSync(upstreamPackagePath, 'utf8')).version || '';
} catch {
  // The actionable error below is stable and does not disclose a host path.
}

if (installedVersion !== UPSTREAM_VERSION || !fs.existsSync(upstreamServerPath)) {
  console.error(`Chrome DevTools MCP ${UPSTREAM_VERSION} is not installed. Repair it from the Cortex App Store.`);
  process.exit(1);
}

// This add-on is deliberately opinionated. It launches a fresh, temporary
// Chrome profile instead of attaching to Cortex Browser or the user's normal
// Chrome profile. Keep only the host values Chrome needs; a provider's shell,
// cloud, Git, agent-home, and credential environment must never cross this
// third-party boundary.
const allowedEnvironment = new Set([
  'PATH', 'Path', 'HOME', 'USERPROFILE', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'LC_CTYPE',
  'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', 'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'LOCALAPPDATA', 'APPDATA', 'XDG_RUNTIME_DIR', 'DISPLAY',
  'WAYLAND_DISPLAY', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS',
]);
for (const key of Object.keys(process.env)) {
  const proxy = /^(HTTPS?_PROXY|NO_PROXY)$/i.test(key);
  const proxyValue = process.env[key] || '';
  if (!allowedEnvironment.has(key) && !(proxy && !/^[a-z]+:\/\/[^/]*@/i.test(proxyValue))) {
    delete process.env[key];
  }
}
process.env.ELECTRON_RUN_AS_NODE = '1';
process.env.CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS = '1';
process.env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS = '1';

let leasePath = '';
if (leaseDir && leaseToken && /^[A-Za-z0-9_-]{16,128}$/.test(leaseToken)) {
  try {
    fs.mkdirSync(leaseDir, { recursive: true, mode: 0o700 });
    leasePath = path.join(leaseDir, `${process.pid}-${leaseToken}.json`);
    fs.writeFileSync(leasePath, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), token: leaseToken }), { mode: 0o600 });
  } catch {
    // A missing lease makes the runtime unavailable to future turns, but must
    // not cause an imported upstream server to reveal a host path.
    console.error('Chrome DevTools MCP runtime lease could not be created. Repair it from the Cortex App Store.');
    process.exit(1);
  }
}
const releaseLease = () => {
  if (!leasePath) return;
  try { fs.rmSync(leasePath, { force: true }); } catch { /* process exit cleanup is best effort */ }
  leasePath = '';
};
process.once('exit', releaseLease);

process.argv.push(
  '--isolated',
  '--headless',
  '--no-usage-statistics',
  '--no-performance-crux',
  '--redact-network-headers',
  '--screenshot-format=jpeg',
  '--screenshot-quality=82',
  '--screenshot-max-width=1920',
  '--screenshot-max-height=1080',
);

await import(pathToFileURL(upstreamServerPath).href);
