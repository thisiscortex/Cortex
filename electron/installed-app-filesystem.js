'use strict';

// Host bridge/bootstrap sources may live inside Cortex's ASAR. Managed source,
// runtime archives and installed artifacts are real disk files. On Windows,
// Electron's virtual ASAR filesystem cannot inspect long external .asar paths.
// Use raw disk I/O there, while retaining ASAR-aware reads of the host assets.
const hostFs = require('node:fs');
const diskFs = process.platform === 'win32' && process.versions?.electron
  ? require('original-fs') : hostFs;

module.exports = { diskFs, hostFs };
