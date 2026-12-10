// Release-only archive/readback gate. Excluded from the packaged scripts tree.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const policy = require('../electron/standalone-state-policy.js');
const json = (bytes) => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const tar = (args) => execFileSync('tar', args, { maxBuffer: 64 * 1024 ** 2, timeout: 60_000 });
const entries = (archive) => tar(['-tf', archive]).toString('utf8').split(/\r?\n/).filter(Boolean);
const normalize = (name) => name.replace(/^\.\//, '').replace(/\/$/, '');

export function verifyWindowsReleaseArtifacts({ root, tag, commit, repo, arch, install, appId, productName, assetPrefix = 'Cortex' }) {
  assert(['x64', 'arm64'].includes(arch), 'Unsupported Windows architecture');
  const zipName = `${assetPrefix}-win-${arch}.zip`;
  const zip = path.join(root, zipName);
  const support = path.join(root, 'support.tar.gz');
  const unpacked = path.join(root, 'dist-electron', arch === 'x64' ? 'win-unpacked' : 'win-arm64-unpacked');
  const standalone = path.join(unpacked, 'resources', 'standalone');
  policy.assertNoForbiddenStandaloneState(standalone);
  const version = json(fs.readFileSync(path.join(standalone, 'version.json')));
  assert.equal(version.tag, tag.replace(/^(?:cortex|w3i)-/, ''), 'Packaged tag mismatch');
  assert.equal(version.commit, commit, 'Packaged source commit mismatch');
  assert.equal(version.publishRepo, repo, 'Packaged publication channel mismatch');
  const profile = json(fs.readFileSync(path.join(unpacked, 'resources', 'product-profile.json')));
  assert.equal(profile.appId, appId, 'Packaged app identity mismatch');
  assert.equal(profile.productName, productName, 'Packaged product name mismatch');
  const appStoreNodeRoot = path.join(unpacked, 'resources', 'appstore-node');
  const appStoreNode = json(fs.readFileSync(path.join(appStoreNodeRoot, 'cortex-appstore-node.json')));
  assert.equal(appStoreNode.version, '24.22.2', 'Packaged App Store Node version mismatch');
  assert.equal(appStoreNode.target, `win32-${arch}`, 'Packaged App Store Node target mismatch');
  const appStoreBun = json(fs.readFileSync(path.join(appStoreNodeRoot, 'cortex-appstore-bun.json')));
  assert.equal(appStoreBun.target, `win32-${arch}`, 'Packaged App Store bun target mismatch');
  assert(fs.existsSync(path.join(appStoreNodeRoot, 'bun.exe')), 'Packaged App Store bun.exe is missing');
  // The output directory name alone does not prove the executable architecture.
  const executable = fs.openSync(path.join(unpacked, `${productName}.exe`), 'r');
  try {
    const dos = Buffer.alloc(64);
    assert.equal(fs.readSync(executable, dos, 0, 64, 0), 64, 'Truncated executable');
    assert.equal(dos.toString('ascii', 0, 2), 'MZ', 'Invalid DOS header');
    const pe = Buffer.alloc(6);
    assert.equal(fs.readSync(executable, pe, 0, 6, dos.readUInt32LE(60)), 6, 'Truncated PE header');
    assert.equal(pe.toString('ascii', 0, 4), 'PE\0\0', 'Invalid PE header');
    assert.equal(pe.readUInt16LE(4), arch === 'x64' ? 0x8664 : 0xaa64, 'Executable architecture mismatch');
  } finally { fs.closeSync(executable); }

  const zipFiles = entries(zip).map(normalize);
  assert.equal(new Set(zipFiles).size, zipFiles.length, 'Duplicate ZIP paths');
  for (const name of zipFiles) {
    assert(!name.includes('\\') && !name.startsWith('/') && !/^[A-Za-z]:/.test(name) && !name.split('/').includes('..'), `Unsafe ZIP path: ${name}`);
  }
  for (const name of [`${productName}.exe`, 'resources/app.asar', 'resources/product-profile.json', 'resources/standalone/server.js', 'resources/standalone/.next/BUILD_ID', 'resources/appstore-node/node.exe', 'resources/appstore-node/cortex-appstore-node.json']) {
    assert(zipFiles.includes(name), `ZIP entrypoint missing: ${name}`);
  }
  for (const name of zipFiles.filter((name) => name.startsWith('resources/standalone/'))) {
    const relative = name.slice('resources/standalone/'.length);
    if (!relative) continue;
    assert(!policy.isForbiddenStandaloneStatePath(relative), `Forbidden ZIP state: ${relative}`);
    assert(policy.STANDALONE_ROOT_ALLOWLIST.includes(relative.split('/')[0]), `Unreviewed standalone root: ${relative}`);
  }
  assert.deepEqual(json(tar(['-xOf', zip, 'resources/standalone/version.json'])), version, 'ZIP version differs from unpacked build');
  assert.deepEqual(json(tar(['-xOf', zip, 'resources/product-profile.json'])), profile, 'ZIP product differs from unpacked build');
  assert.deepEqual(json(tar(['-xOf', zip, 'resources/appstore-node/cortex-appstore-node.json'])), appStoreNode, 'ZIP App Store Node manifest differs from unpacked build');
  assert.equal(hash(tar(['-xOf', zip, 'resources/app.asar'])), hash(fs.readFileSync(path.join(unpacked, 'resources', 'app.asar'))), 'ZIP Electron code differs from smoke-tested build');

  const supportEntries = entries(support);
  const supportFiles = supportEntries.map(normalize);
  assert.equal(new Set(supportFiles).size, supportFiles.length, 'Duplicate support paths');
  assert(supportFiles.includes('setup.command'), 'Support setup.command missing');
  for (let index = 0; index < supportFiles.length; index++) {
    const name = supportFiles[index];
    const parts = name.split('/');
    assert(!name.includes('\\') && !name.startsWith('/') && !/^[A-Za-z]:/.test(name) && !parts.includes('..'), `Unsafe support path: ${name}`);
    assert(!parts.some((part) => ['.git', '.gitnexus', '.cortex-run', '.venv', '__pycache__', 'node_modules', 'session-metadata', 'session-forks', 'session-merges'].includes(part)) && !/(^|\/)\.env(?:\.|$)/.test(name), `Forbidden support state: ${name}`);
    if (/\.(?:sh|command)$/.test(name)) {
      const bytes = tar(['-xOf', support, supportEntries[index]]);
      assert(!bytes.includes(Buffer.from('\r\n')), `Unix support script contains CRLF: ${name}`);
      if (name === 'setup.command') assert.equal(bytes.subarray(0, 2).toString(), '#!', 'setup.command shebang missing');
    }
  }
  const checksums = json(fs.readFileSync(path.join(root, 'installer-artifacts.json')));
  for (const [name, file] of [[zipName, zip], ['support.tar.gz', support], ['install.ps1', install]]) {
    assert.equal(hash(fs.readFileSync(file)), checksums[name], `Checksum mismatch: ${name}`);
  }
  return { ok: true, tag: version.tag, commit, arch, zipEntries: zipFiles.length, supportEntries: supportFiles.length, setupCommandCRLF: false, checksumsVerified: 3 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [root, tag, commit, repo, arch, install, appId, productName, assetPrefix] = process.argv.slice(2);
  assert(root && tag && commit && repo && arch && install && appId && productName,
    'Usage: verify-windows-release-artifacts.mjs <root> <tag> <commit> <repo> <arch> <install.ps1> <appId> <productName> [assetPrefix]');
  console.log(JSON.stringify(verifyWindowsReleaseArtifacts({ root, tag, commit, repo, arch, install, appId, productName, assetPrefix })));
}
