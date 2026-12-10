'use strict';

const { spawn } = require('node:child_process');

function cleanNextEnvironment(source = process.env, command = '') {
  const environment = { ...source };
  for (const key of Object.keys(environment)) {
    if (key.startsWith('__NEXT_PRIVATE_')) delete environment[key];
  }
  // Packaged Turbopack builds export these selectors into their process tree.
  // Development chooses its bundler with an explicit CLI flag instead.
  if (command === 'dev') {
    delete environment.TURBOPACK;
    delete environment.IS_TURBOPACK_TEST;
  }
  if (command === 'build' && !/--max-old-space-size(?:=|\s)/.test(environment.NODE_OPTIONS || '')) {
    environment.NODE_OPTIONS = `${environment.NODE_OPTIONS || ''} --max-old-space-size=8192`.trim();
  }
  return environment;
}

function run(args = process.argv.slice(2)) {
  const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), ...args], {
    cwd: process.cwd(),
    env: cleanNextEnvironment(process.env, args[0]),
    stdio: 'inherit',
  });
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => child.kill(signal));
  }
  child.once('error', (error) => {
    console.error(`[next-clean-env] ${error.message}`);
    process.exit(1);
  });
  child.once('exit', (code, signal) => {
    if (signal) process.exit(signal === 'SIGINT' ? 130 : 143);
    process.exit(code ?? 1);
  });
}

if (require.main === module) run();

module.exports = { cleanNextEnvironment, run };
