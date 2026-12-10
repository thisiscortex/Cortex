#!/usr/bin/env node
// Stand-in for the Codex CLI lifecycle commands lib/codex-remote-control/manager.ts runs.
// It answers with the JSON shapes recorded from codex-cli 0.162/0.163 and
// keeps the daemon's remoteControlEnabled setting under $CODEX_HOME.
import fs from 'node:fs';
import path from 'node:path';

const home = process.env.CODEX_HOME;
const settings = path.join(home, 'app-server-daemon', 'settings.json');
const socketPath = path.join(home, 'app-server-control', 'app-server-control.sock');
const args = process.argv.slice(2).join(' ');

function setEnabled(enabled) {
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, JSON.stringify({ remoteControlEnabled: enabled }, null, 2));
}

if (args === 'app-server daemon version') {
  console.log(JSON.stringify({ status: 'running', backend: 'pid', socketPath, cliVersion: '0.162.1', appServerVersion: '0.163.0' }));
} else if (args === 'remote-control start --json') {
  // The real CLI logs JSON lifecycle events to stderr and the summary to stdout.
  console.error(JSON.stringify({ stage: 'process_spawn', outcome: 'succeeded' }));
  setEnabled(true);
  console.log(JSON.stringify({ mode: 'daemon', status: 'connected', serverName: 'fake-mac', environmentId: 'env_fake' }));
} else if (args === 'app-server daemon disable-remote-control') {
  setEnabled(false);
  console.log(JSON.stringify({ status: 'running', remoteControlEnabled: false, socketPath }));
} else {
  console.error(`fake-codex: unsupported arguments: ${args}`);
  process.exit(2);
}
