import assert from 'node:assert/strict';
import { summarizeCommandFailure } from '../lib/appstore/engine/command-failure';

// An npm warning must never hide the real failure.
const warned = summarizeCommandFailure({
  stdout: '',
  stderr: [
    'npm warn Unknown env config "nodedir". This will stop working in the next major version of npm.',
    'npm warn Unknown env config "nodedir". This will stop working in the next major version of npm.',
    'npm error code ELIFECYCLE',
    'ERROR: native build exit 1: gyp failed',
  ].join('\n'),
}, { logPath: '/x/logs/install-demo.log' });
assert.ok(warned.includes('ERROR: native build exit 1'), warned);
assert.ok(!warned.includes('nodedir'), warned);
assert.ok(warned.endsWith('(full log: /x/logs/install-demo.log)'), warned);

// Only warnings and one plain line: the plain line survives.
const plain = summarizeCommandFailure({ stderr: 'npm warn deprecated x\nsomething broke\n' });
assert.equal(plain, 'something broke');

// Long output keeps the END, within the cap.
const long = summarizeCommandFailure({ stderr: `${'Error: padding '.repeat(80)}\nError: the last line` }, { maxChars: 400 });
assert.ok(long.length <= 400, String(long.length));
assert.ok(long.endsWith('Error: the last line'), long);

// stdout is used when stderr is empty; nothing at all is reported honestly.
assert.equal(summarizeCommandFailure({ stderr: '', stdout: 'FAIL: from stdout' }), 'FAIL: from stdout');
assert.equal(summarizeCommandFailure({ stderr: 'npm warn only' }), 'no output');
console.log('verify:appstore-adapter-error OK');
