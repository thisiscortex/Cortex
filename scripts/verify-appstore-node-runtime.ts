import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-appstore-node-runtime-'));
const runtimeRoot = path.join(root, 'runtime');
const windows = process.platform === 'win32';
const nodeBin = path.join(runtimeRoot, windows ? 'node.exe' : 'bin/node');
const npmRoot = path.join(runtimeRoot, ...(windows ? ['node_modules', 'npm'] : ['lib', 'node_modules', 'npm']));
const npmCli = path.join(npmRoot, 'bin/npm-cli.js');
const npxCli = path.join(npmRoot, 'bin/npx-cli.js');
const license = path.join(runtimeRoot, 'LICENSE');
const manifestFile = path.join(runtimeRoot, 'cortex-appstore-node.json');

function write(file: string, value: string, mode = 0o600): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, value, { mode });
}

function hash(file: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function linkOrCopy(source: string, destination: string): void {
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  try { fs.linkSync(source, destination); } catch { fs.copyFileSync(source, destination); }
  if (!windows) fs.chmodSync(destination, 0o755);
}

try {
  const hostNode = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['node'], { encoding: 'utf8' })
    .split(/\r?\n/).find(Boolean);
  assert(hostNode, 'A host Node executable is required for the verifier fixture.');
  linkOrCopy(hostNode, nodeBin);
  write(npmCli, 'process.stdout.write(JSON.stringify({tool:"npm",version:process.version,managed:process.env.CORTEX_APPSTORE_NODE_VERSION,path:process.env.PATH,nodedir:process.env.npm_config_nodedir,nodeGyp:process.env.npm_config_node_gyp}));\n');
  const fakeNodeGyp = path.join(npmRoot, 'node_modules/node-gyp/bin/node-gyp.js');
  write(fakeNodeGyp, 'process.stdout.write(JSON.stringify({nodedir:process.env.npm_config_nodedir}));\n');
  write(npxCli, 'process.stdout.write("npx fixture");\n');
  write(license, 'Node.js fixture license\n');
  write(manifestFile, `${JSON.stringify({
    schemaVersion: 1,
    version: '24.22.2',
    target: `${process.platform}-${process.arch}`,
    files: {
      node: path.relative(runtimeRoot, nodeBin).split(path.sep).join('/'),
      npmCli: path.relative(runtimeRoot, npmCli).split(path.sep).join('/'),
      npxCli: path.relative(runtimeRoot, npxCli).split(path.sep).join('/'),
      license: 'LICENSE',
    },
    sha256: { node: hash(nodeBin), npmCli: hash(npmCli), npxCli: hash(npxCli) },
  }, null, 2)}\n`);

  process.env.CORTEX_APPSTORE_NODE_RUNTIME_DIR = runtimeRoot;
  const runtimeModule = await import('../lib/appstore/node-runtime');
  const { runCommand } = await import('../lib/appstore/engine/run-command');
  const { runPreflight } = await import('../lib/appstore/engine/preflight');

  const runtime = runtimeModule.appStoreNodeRuntime();
  assert.equal(runtime?.nodeBin, nodeBin);
  assert.equal(runtime?.version, '24.22.2');

  const npm = runtimeModule.resolveAppStoreRuntimeInvocation('npm', ['--version']);
  assert.equal(npm.command, nodeBin);
  assert.deepEqual(npm.args, [npmCli, '--version']);
  assert.equal(npm.env.CORTEX_APPSTORE_NODE_VERSION, '24.22.2');
  // npm 11 warns about an unknown npm_config_nodedir, so npm itself must not see it;
  // node-gyp gets it from the shim that npm_config_node_gyp points at.
  assert.equal(npm.env.npm_config_nodedir, undefined);
  assert.ok(npm.env.npm_config_node_gyp, 'npm_config_node_gyp must point at the nodedir shim.');
  const shimmed = JSON.parse(execFileSync(nodeBin, [npm.env.npm_config_node_gyp!], { encoding: 'utf8', env: { ...npm.env } }));
  assert.equal(shimmed.nodedir, runtimeRoot, 'node-gyp must still be pointed at the bundled Node headers.');
  assert.equal((npm.env.PATH ?? npm.env.Path)?.split(path.delimiter)[0], runtime?.binDir);

  const nodeProbe = await runCommand('node', ['-e', 'process.stdout.write(process.env.CORTEX_APPSTORE_NODE_VERSION || "missing")'], { cwd: root });
  assert.equal(nodeProbe.code, 0);
  assert.equal(nodeProbe.stdout, '24.22.2');
  const npmProbe = await runCommand('npm', ['--version'], { cwd: root });
  assert.equal(npmProbe.code, 0);
  const npmPayload = JSON.parse(npmProbe.stdout);
  assert.equal(npmPayload.tool, 'npm');
  assert.equal(npmPayload.managed, '24.22.2');
  assert.equal(npmPayload.nodedir, undefined);
  assert.equal(npmPayload.nodeGyp, npm.env.npm_config_node_gyp);
  // bun is staged beside node (same PATH entry), so `bun` resolves with no system install.
  assert.equal(runtimeModule.appStoreBunBin(), null, 'no bun staged yet');
  const bunBin = path.join(runtime!.binDir, windows ? 'bun.exe' : 'bun');
  write(bunBin, windows ? '' : '#!/bin/sh\necho 1.3.12\n', 0o755);
  if (!windows) {
    assert.equal(runtimeModule.appStoreBunBin(), bunBin);
    const bunProbe = await runCommand('bun', ['--version'], { cwd: root });
    assert.equal(bunProbe.code, 0);
    assert.equal(bunProbe.stdout.trim(), '1.3.12');
  }
  await runPreflight([
    { tool: 'node' as const, minimumMajor: 22 },
    { tool: 'npm' as const, minimumMajor: null },
    ...(windows ? [] : [{ tool: 'bun' as const, minimumMajor: 1 }]),
  ], runCommand, root);

  fs.appendFileSync(npxCli, '// damaged\n');
  runtimeModule.__resetAppStoreNodeRuntimeForTest();
  assert.throws(() => runtimeModule.appStoreNodeRuntime(), { code: 'managed_node_runtime_invalid' });

  delete process.env.CORTEX_APPSTORE_NODE_RUNTIME_DIR;
  runtimeModule.__resetAppStoreNodeRuntimeForTest();
  assert.equal(runtimeModule.appStoreNodeRuntime(), null);
  console.log('App Store bundled Node runtime selection, npm pairing, preflight and integrity checks passed.');
} finally {
  delete process.env.CORTEX_APPSTORE_NODE_RUNTIME_DIR;
  fs.rmSync(root, { recursive: true, force: true });
}
