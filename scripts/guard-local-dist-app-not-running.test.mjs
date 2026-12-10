import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { findRunningLocalApps } from './guard-local-dist-app-not-running.mjs';

const root = path.resolve('/Users/test/Project/claude-sessions/dist-electron');

test('finds the unpacked main app but ignores its helpers and installed apps', () => {
  const rows = findRunningLocalApps([
    `13159 ${root}/mac-arm64/Cortex.app/Contents/MacOS/Cortex`,
    `13162 ${root}/mac-arm64/Cortex.app/Contents/Frameworks/Cortex Helper.app/Contents/MacOS/Cortex Helper --type=gpu-process`,
    '20000 /Applications/Cortex.app/Contents/MacOS/Cortex',
    '20001 /bin/zsh -c node scripts/guard-local-dist-app-not-running.mjs',
  ].join('\n'), root);
  assert.deepEqual(rows, [{ pid: 13159, command: `${root}/mac-arm64/Cortex.app/Contents/MacOS/Cortex` }]);
});

test('returns empty for malformed and unrelated process rows', () => {
  assert.deepEqual(findRunningLocalApps('not-a-process\n42 /usr/bin/node server.js', root), []);
});
