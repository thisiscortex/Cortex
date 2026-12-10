'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { liveExecutionEnabled, requireLiveExecution } = require('../lib/live-safety');

test('live execution requires both the config and environment gates', () => {
  assert.equal(liveExecutionEnabled({ execution: { allowLive: false } }, {}), false);
  assert.equal(liveExecutionEnabled({ execution: { allowLive: true } }, {}), false);
  assert.equal(liveExecutionEnabled({ execution: { allowLive: false } }, { DOPAMINE_ALLOW_LIVE: '1' }), false);
  assert.equal(liveExecutionEnabled({ execution: { allowLive: true } }, { DOPAMINE_ALLOW_LIVE: '1' }), true);
  assert.equal(liveExecutionEnabled({ execution: { allowLive: true } }, { DOPAMINE_ALLOW_LIVE: 'true' }), true);
});

test('live gate failure is explicit and cannot be treated as dry-run success', () => {
  assert.throws(
    () => requireLiveExecution({ execution: { allowLive: true } }, {}, 'risk gates missing'),
    /risk gates missing/,
  );
  assert.equal(
    requireLiveExecution(
      { execution: { allowLive: true } },
      { DOPAMINE_ALLOW_LIVE: 'yes' },
      'risk gates missing',
    ),
    true,
  );
});
