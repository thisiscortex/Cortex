import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { SentryCli } = require('@sentry/cli');
const { readConfig } = require('../../electron/observability/config');
const { resolveProductProfile } = require('../../electron/product-profile');

// Desktop Turbopack builds use this post-build path because Sentry's webpack
// injection is unavailable. It is also safe for the explicit webpack fallback.
if (!['darwin', 'win32'].includes(process.platform)) process.exit(0);

const root = path.resolve(import.meta.dirname, '../..');
const profile = resolveProductProfile({ cwd: root, explicitId: process.env.APP_PRODUCT_ID });
const reporting = readConfig({ productId: profile.id, root });

if (!reporting.configured) process.exit(0);

const originalServer = path.join(root, '.next', 'server');
const originalStatic = path.join(root, '.next', 'static');
const standaloneServer = path.join(root, '.next', 'standalone', '.next', 'server');
const directories = [originalServer, originalStatic];
for (const directory of directories) {
  if (!fs.existsSync(directory)) throw new Error(`Debug-ID injection input is missing: ${directory}`);
}
if (!fs.existsSync(standaloneServer)) {
  throw new Error(`Debug-ID injection input is missing: ${standaloneServer}`);
}

const DEBUG_ID = /\/\/# debugId=([0-9a-f-]{36})/i;

function filesBelow(directory, suffix) {
  const files = [];
  const pending = [directory];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) pending.push(absolute);
      else if (entry.isFile() && suffix.test(entry.name)) files.push(absolute);
    }
  }
  return files;
}

function debugIdFor(file) {
  return DEBUG_ID.exec(fs.readFileSync(file, 'utf8'))?.[1]?.toLowerCase() || null;
}

// Keep Sentry's memory-heavy asset rewriting out of the bundler. Inject each
// server asset once, then mirror those exact bytes into Next's standalone copy.
// Injecting the two identical trees independently assigns different Debug IDs
// and breaks symbolication for packaged server frames.
const alreadyInjected = directories.every((directory) => (
  filesBelow(directory, /\.(?:js|mjs|cjs)$/i).some((file) => debugIdFor(file))
));
if (!alreadyInjected) {
  require('./sentry-cli-binary.cjs').useInstalledSentryCliBinary();
  await new SentryCli().execute(['sourcemaps', 'inject', '--quiet', ...directories], false);
}

let mirrored = 0;
for (const originalFile of filesBelow(originalServer, /\.(?:js|mjs|cjs|map)$/i)) {
  const standaloneFile = path.join(standaloneServer, path.relative(originalServer, originalFile));
  if (!fs.existsSync(standaloneFile)) continue;
  fs.copyFileSync(originalFile, standaloneFile);
  mirrored += 1;
}

function verifyTree(directory) {
  const javascript = filesBelow(directory, /\.(?:js|mjs|cjs)$/i);
  const maps = filesBelow(directory, /\.map$/i);
  const injectedJavascript = javascript.filter((file) => debugIdFor(file));
  const injectedMaps = maps.filter((file) => {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return typeof parsed.debug_id === 'string' || typeof parsed.debugId === 'string';
    } catch {
      return false;
    }
  });
  if (injectedJavascript.length === 0 || injectedMaps.length === 0) {
    throw new Error(`Sentry Debug-ID injection produced incomplete artifacts under ${directory}`);
  }
  return { javascript: injectedJavascript.length, maps: injectedMaps.length };
}

const serverResult = verifyTree(originalServer);
const staticResult = verifyTree(originalStatic);
const standaloneResult = verifyTree(standaloneServer);

// Next copies server output into standalone before this post-build step. Both
// copies must receive the same deterministic ID so uploaded original maps can
// symbolicate frames from the packaged standalone server.
let compared = 0;
for (const standaloneFile of filesBelow(standaloneServer, /\.(?:js|mjs|cjs)$/i)) {
  const relative = path.relative(standaloneServer, standaloneFile);
  const originalFile = path.join(originalServer, relative);
  if (!fs.existsSync(originalFile)) continue;
  const standaloneId = debugIdFor(standaloneFile);
  const originalId = debugIdFor(originalFile);
  if (!standaloneId && !originalId) continue;
  if (!standaloneId || !originalId || standaloneId !== originalId) {
    throw new Error(`Standalone/original Debug ID mismatch: ${relative}`);
  }
  compared += 1;
}
if (compared === 0) throw new Error('No standalone server Debug IDs matched original build artifacts.');

console.log(
  `Injected Sentry Debug IDs after Next: server ${serverResult.javascript}/${serverResult.maps}, `
  + `static ${staticResult.javascript}/${staticResult.maps}, standalone ${standaloneResult.javascript}/${standaloneResult.maps}; `
  + `${mirrored} assets mirrored and ${compared} standalone files matched original IDs.`,
);
