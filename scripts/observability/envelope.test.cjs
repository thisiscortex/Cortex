const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sendReport } = require('../../electron/observability/host');
test('final envelope omits empty stacks and sends no attachment or extra item', async () => {
  const original = global.fetch; let options;
  try {
    global.fetch = async (_url, init) => { options = init; return { status: 200 }; };
    const event = { event_id: '0'.repeat(32), exception: { values: [{ type: 'Error', value: 'Error details withheld', stacktrace: { frames: [] } }] } };
    assert.equal(await sendReport({ endpoint: 'https://o0.ingest.sentry.io/api/1/envelope/', key: '0'.repeat(32) }, event), 200);
    const lines = options.body.split('\n'); assert.equal(lines.length, 3);
    assert.equal(JSON.parse(lines[1]).type, 'event');
    assert.equal(JSON.parse(lines[2]).exception.values[0].stacktrace, undefined);
    assert.deepEqual(event.exception.values[0].stacktrace, { frames: [] });
    assert.equal(options.redirect, 'error');
  } finally { global.fetch = original; }
});
