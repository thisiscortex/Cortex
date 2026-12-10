'use strict';

// NFT interprets runtime-computed filesystem paths as asset globs such as
// `**/*.json` relative to the checkout. Those are user data, not build inputs.
// Next 15's webpack trace runs BEFORE outputFileTracingExcludes is applied.
// Match the literal leading `**/`, not real filenames or a bounded asset glob
// such as `addons/dopamine-trading/**/*`. The lookbehind anchors this despite
// Next's picomatch `contains: true` option (which removes normal anchors).
const UNBOUNDED_ROOT_ASSET_GLOB = String.raw`(?<![\s\S])\*\*/**`;

function constrainNextAssetTracing(config, { dev, isServer, nextRuntime }) {
  if (dev || !isServer || nextRuntime === 'edge') return config;
  const tracer = config.plugins.find((plugin) => plugin?.constructor?.name === 'TraceEntryPointsPlugin');
  if (!tracer || !Array.isArray(tracer.traceIgnores)) {
    throw new Error('Next asset tracing hook changed; review the bounded tracing policy before packaging.');
  }
  tracer.traceIgnores.push(UNBOUNDED_ROOT_ASSET_GLOB);
  return config;
}

module.exports = { UNBOUNDED_ROOT_ASSET_GLOB, constrainNextAssetTracing };
