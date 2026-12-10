// Managed by Cortex Builder: the install check. The download's size and sha256
// are already verified; this makes sure the app that landed is intact, is the
// one this package names and keeps the signer it was released with. It runs
// nothing from the bundle.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { loadApp } from '../lib/native.mjs';

function fail(message) {
  process.stderr.write(`miniapp adapter: ${message}\n`);
  process.exit(1);
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

if (process.platform !== 'darwin') fail(`this app supports macOS only; this is ${process.platform}.`);
const app = loadApp();
if (!fs.existsSync(app.executable)) fail(`the download did not produce ${app.bundleName}.`);

const verify = run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app.bundle]);
if (verify.status !== 0) fail(`${app.bundleName} does not carry a valid signature:\n${verify.output.trim()}`);

const identifier = run('/usr/libexec/PlistBuddy', ['-c', 'Print :CFBundleIdentifier', path.join(app.bundle, 'Contents', 'Info.plist')]).output.trim();
if (identifier !== app.bundleId) fail(`${app.bundleName} identifies as ${identifier}, not ${app.bundleId}.`);

if (app.signing === 'developer-id') {
  const details = run('/usr/bin/codesign', ['-dv', '--verbose=2', app.bundle]).output;
  if (!details.includes(`TeamIdentifier=${app.teamId}`)) fail(`${app.bundleName} is not signed by the team ${app.teamId}.`);
  const gatekeeper = run('/usr/sbin/spctl', ['--assess', '--type', 'execute', app.bundle]);
  if (gatekeeper.status !== 0) fail(`Gatekeeper refuses ${app.bundleName}:\n${gatekeeper.output.trim()}`);
  process.stdout.write(`miniapp adapter: ${app.bundleName} is signed by team ${app.teamId}\n`);
} else {
  process.stdout.write(`miniapp adapter: ${app.bundleName} is ad-hoc signed and intact; Apple has not verified its publisher\n`);
}
