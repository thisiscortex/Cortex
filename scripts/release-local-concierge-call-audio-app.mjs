#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { preflightCallAudioAppRelease } = require('../electron/local-concierge-call-audio-app-release');

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--preflight')) {
  console.error('Usage: release-local-concierge-call-audio-app.mjs [--preflight]');
  process.exit(64);
}

try {
  const release = preflightCallAudioAppRelease();
  console.log(`PASS: Call Audio app release inputs are valid for ${release.releaseVersion} / ${release.teamId} using ${release.credentialStrategy}.`);
  if (args[0] === '--preflight') {
    console.log('No keychain, network, build, signing, notarization, or output mutation was performed.');
    process.exit(0);
  }
  const steps = [
    ['bun', ['run', 'clean']],
    ['bun', ['run', 'build:standalone']],
    ['zsh', ['native/macos-call-audio-doctor/scripts/build.sh']],
    [process.execPath, ['node_modules/electron-builder/cli.js', '--mac', 'dmg', '--config', 'electron-builder.call-audio-release.cjs']],
  ];
  for (const [command, commandArgs] of steps) {
    const result = spawnSync(command, commandArgs, { stdio: 'inherit', env: process.env });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
} catch (error) {
  console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(64);
}
