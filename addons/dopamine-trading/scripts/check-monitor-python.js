#!/usr/bin/env node
'use strict';

const { spawnSync } = require('child_process');

const python = process.platform === 'win32' ? 'python.exe' : 'python3';
const probe = spawnSync(python, ['--version'], { stdio: 'ignore', timeout: 5000 });
if (probe.error || probe.status !== 0) {
  console.log('Python monitor syntax check skipped: install Python 3 to use the dashboard.');
  process.exit(0);
}

const result = spawnSync(
  python,
  ['-m', 'py_compile', 'monitor/server.py', 'monitor/archive_dashboard.py'],
  { stdio: 'inherit' },
);
if (result.error) throw result.error;
process.exit(result.status ?? 1);
