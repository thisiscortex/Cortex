const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPackagedReportingSmoke } = require('../../electron/observability/packaged-smoke');
test('packaged fault probes are unreachable without validated release isolation', () => {
  const previous = process.env.CORTEX_OBSERVABILITY_RELEASE_SMOKE;
  try {
    process.env.CORTEX_OBSERVABILITY_RELEASE_SMOKE = '1';
    assert.equal(createPackagedReportingSmoke({}, false), null);
    delete process.env.CORTEX_OBSERVABILITY_RELEASE_SMOKE;
    assert.equal(createPackagedReportingSmoke({}, true), null);
  } finally {
    if (previous === undefined) delete process.env.CORTEX_OBSERVABILITY_RELEASE_SMOKE;
    else process.env.CORTEX_OBSERVABILITY_RELEASE_SMOKE = previous;
  }
});
