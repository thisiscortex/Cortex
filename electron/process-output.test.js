'use strict';

const assert = require('node:assert/strict');
const { Writable } = require('node:stream');
const test = require('node:test');
const { installProcessOutputErrorGuards } = require('./process-output');

function nextTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

test('revoked output errors are consumed without crashing the process', async () => {
  const stream = new Writable({
    write(_chunk, _encoding, callback) {
      process.nextTick(() => callback(Object.assign(new Error('revoked output'), { code: 'EIO' })));
    },
  });

  installProcessOutputErrorGuards({ streams: [stream] });
  assert.doesNotThrow(() => stream.write('diagnostic\n'));
  await nextTurn();
  assert.equal(stream.listenerCount('error'), 1);
  assert.doesNotThrow(() => stream.write('later diagnostic\n'));
});

test('output guards are idempotent and ignore invalid stream values', () => {
  const stream = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  installProcessOutputErrorGuards({ streams: [null, {}, stream] });
  installProcessOutputErrorGuards({ streams: [stream] });
  assert.equal(stream.listenerCount('error'), 1);
});
