#!/usr/bin/env node
'use strict';

const { nextDevBundlerArgs } = require('./next-dev-bundler.cjs');

const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const {
  applyProductEnvironment,
  productStateDirectory,
  resolveProductProfile,
} = require('../electron/product-profile');
const { productPortRange } = require('../lib/product/port-policy');
const { cleanNextEnvironment } = require('./next-clean-env.cjs');

const ROOT = path.resolve(__dirname, '..');
const HOST = '127.0.0.1';
const profile = resolveProductProfile({
  cwd: ROOT,
  configuredIdentity: require('../package.json').build,
});
// Same scrubbing as `next-clean-env.cjs`, which every other Next command uses.
const environment = cleanNextEnvironment(process.env, 'dev');
applyProductEnvironment(profile, environment);
environment.CORTEX_DATA_DIR ||= productStateDirectory(profile);
const range = productPortRange(profile, 'desktop', 'development');

function explicitPort(raw) {
  if (raw === undefined || raw === '') return null;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT=${JSON.stringify(raw)}. Use an integer from 1 to 65535.`);
  }
  return port;
}

function available(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', (error) => {
      if (error.code === 'EADDRINUSE') resolve(false);
      else reject(error);
    });
    server.listen(port, HOST, () => server.close(() => resolve(true)));
  });
}

async function selectPort() {
  const requested = explicitPort(process.env.PORT);
  if (requested !== null) {
    if (!await available(requested)) throw new Error(`${HOST}:${requested} is already in use.`);
    return requested;
  }
  for (let port = range[0]; port <= range[1]; port += 1) {
    if (await available(port)) return port;
  }
  throw new Error(`No free ${profile.marketingName} development port exists from ${range[0]} to ${range[1]}.`);
}

async function main() {
  const port = await selectPort();
  environment.PORT = String(port);
  environment.NODE_ENV = 'development';
  console.log(`[next:dev] ${profile.marketingName} using http://${HOST}:${port}`);
  const child = spawn(process.execPath, [
    require.resolve('next/dist/bin/next'), 'dev', ...nextDevBundlerArgs(), '-H', HOST, '-p', String(port),
  ], { cwd: ROOT, env: environment, stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, () => child.kill(signal));
  }
  child.once('error', (error) => {
    console.error(`[next:dev] ${error.message}`);
    process.exitCode = 1;
  });
  child.once('exit', (code, signal) => {
    process.exitCode = typeof code === 'number' ? code : signal ? 1 : 0;
  });
}

main().catch((error) => {
  console.error(`[next:dev] ${error.message}`);
  process.exitCode = 1;
});
