import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const manifest = readJson('package.json');
const npmLock = readJson('package-lock.json');
const bunLock = readJson('bun.lock');
const sections = ['dependencies', 'devDependencies', 'optionalDependencies'];

assert.equal(manifest.packageManager, 'bun@1.3.14', 'The CI/runtime Bun version must remain repository-pinned');
assert.equal(manifest.engines?.node, '>=22.12.0 <23', 'Native modules must remain pinned to Node 22 LTS');
assert.equal(manifest.dependencies?.next, '15.5.21');
assert.equal(manifest.dependencies?.tar, '7.5.22');
assert.equal(manifest.dependencies?.ws, '^8.21.3');

for (const section of sections) {
  assert.deepEqual(
    npmLock.packages['']?.[section] || {},
    manifest[section] || {},
    `package-lock.json root ${section} differs from package.json`,
  );
  assert.deepEqual(
    bunLock.workspaces?.['']?.[section] || {},
    manifest[section] || {},
    `bun.lock root ${section} differs from package.json`,
  );
  for (const name of Object.keys(manifest[section] || {})) {
    const npmEntry = npmLock.packages?.[`node_modules/${name}`];
    const bunVersion = bunResolvedVersion(bunLock, name);
    // A dependency pinned to a commit tarball resolves to that URL in bun.lock and
    // to `resolved` in package-lock.json; its integrity must be recorded there.
    const pinnedTarball = /^https:\/\//.test(manifest[section][name]);
    if (pinnedTarball) assert.match(npmEntry?.integrity || '', /^sha512-/, `${name} tarball has no integrity in package-lock.json`);
    const gitDependency = /^(?:git\+|github:)/.test(manifest[section][name]);
    if (gitDependency) {
      assert.match(npmEntry?.resolved || '', /^git\+/, `${name} has no Git resolution in package-lock.json`);
      assert.match(bunVersion || '', /^(?:git\+|github:)/, `${name} has no Git resolution in bun.lock`);
      continue;
    }
    const npmVersion = pinnedTarball ? npmEntry?.resolved : npmEntry?.version;
    if (!npmVersion || !bunVersion) continue; // platform-filtered optional dependency
    assert.equal(bunVersion, npmVersion, `Direct dependency ${name} resolves differently between lockfiles`);
  }
}

assert.deepEqual(bunLock.overrides || {}, manifest.overrides || {}, 'bun.lock overrides differ from package.json');
for (const [name, version] of Object.entries({
  next: '15.5.21',
  tar: '7.5.22',
  ws: '8.21.3',
  '@next/swc-wasm-nodejs': '15.5.21',
})) {
  assert.equal(npmLock.packages?.[`node_modules/${name}`]?.version, version, `npm lock does not resolve ${name}@${version}`);
  assert.equal(bunResolvedVersion(bunLock, name), version, `Bun lock does not resolve ${name}@${version}`);
}

console.log('Dependency lock parity verified (package.json, bun.lock, package-lock.json).');

function readJson(relative) {
  const source = fs.readFileSync(path.join(root, relative), 'utf8');
  return JSON.parse(relative === 'bun.lock' ? stripJsonTrailingCommas(source) : source);
}

function stripJsonTrailingCommas(source) {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (char === ',') {
      let next = index + 1;
      while (/\s/.test(source[next] || '')) next += 1;
      if (source[next] === '}' || source[next] === ']') continue;
    }
    output += char;
  }
  return output;
}

function bunResolvedVersion(lock, name) {
  const record = lock.packages?.[name];
  const descriptor = Array.isArray(record) ? record[0] : '';
  return typeof descriptor === 'string' && descriptor.startsWith(`${name}@`)
    ? descriptor.slice(name.length + 1)
    : null;
}
