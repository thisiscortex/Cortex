'use strict';

/**
 * Development bundler for `next dev`. Turbopack is the default; set
 * CORTEX_DEV_TURBOPACK=0 only when diagnosing a bundler-specific regression.
 */
function nextDevBundlerArgs(env = process.env) {
  return env.CORTEX_DEV_TURBOPACK === '0' ? [] : ['--turbopack'];
}

module.exports = { nextDevBundlerArgs };
