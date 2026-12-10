'use strict';

const {
  STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES,
  STANDALONE_ROOT_ALLOWLIST,
} = require('../electron/standalone-state-policy.js');

// These trees are either build-only dependencies or copied later by reviewed
// packaging policies. Per-route traces must not pull their complete contents
// into the standalone server.
const BASE_NEXT_OUTPUT_FILE_TRACING_EXCLUDES = Object.freeze([
  'dist-electron/**',
  '**/dist-electron/**',
  'node_modules/electron/**',
  'node_modules/electron-builder/**',
  'node_modules/app-builder-lib/**',
  'node_modules/dmg-builder/**',
  'node_modules/typescript/**',
  'node_modules/onnxruntime-web/**',
  'node_modules/@ricky0123/vad-web/**',
  ...STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES,
]);
const TURBOPACK_NEXT_OUTPUT_FILE_TRACING_EXCLUDES = Object.freeze([
  'scripts/**',
  'addons/**',
]);
const NEXT_OUTPUT_FILE_TRACING_EXCLUDES = Object.freeze([
  ...BASE_NEXT_OUTPUT_FILE_TRACING_EXCLUDES,
  ...TURBOPACK_NEXT_OUTPUT_FILE_TRACING_EXCLUDES,
]);

module.exports = {
  BASE_NEXT_OUTPUT_FILE_TRACING_EXCLUDES,
  NEXT_OUTPUT_FILE_TRACING_EXCLUDES,
  STANDALONE_OUTPUT_FILE_TRACING_EXCLUDES,
  STANDALONE_ROOT_ALLOWLIST,
  TURBOPACK_NEXT_OUTPUT_FILE_TRACING_EXCLUDES,
};
