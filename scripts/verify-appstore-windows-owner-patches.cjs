const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const delivery = path.resolve(__dirname, '../release/appstore-windows-fixes');
const metadata = JSON.parse(fs.readFileSync(path.join(delivery, 'patchset.json'), 'utf8'));
const args = process.argv.slice(2);
assert.equal(args.length, 2, 'Use --packages-root <original package cache>');
assert.equal(args[0], '--packages-root');
const packages = fs.realpathSync(args[1]);
assert.deepEqual(metadata.packages.map(entry => entry.id), ['meetily', 'markitdown', 'video-use']);
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const temporaryBase = fs.realpathSync(os.tmpdir());
const fixture = fs.mkdtempSync(path.join(temporaryBase, 'cortex-owner-patches-'));
try {
  for (const entry of metadata.packages) {
    assert.match(entry.baselineArchiveSha256, /^[a-f0-9]{64}$/);
    assert.equal(entry.patch, `${entry.id}-windows.patch`);
    const patch = path.join(delivery, entry.patch);
    assert.equal(digest(patch), entry.patchSha256, 'Patch delivery changed');
    const source = path.join(packages, entry.id, entry.baselineArchiveSha256);
    const manifest = JSON.parse(fs.readFileSync(path.join(source, 'cortex-app.json'), 'utf8'));
    assert.equal(manifest.id, entry.id);
    assert.equal(manifest.version, entry.baselineVersion);
    const stage = path.join(fixture, entry.id);
    fs.mkdirSync(stage);
    for (const file of entry.files) {
      assert.match(file.path, /^(?:lib|cortex|mcp)\/(?:[a-z-]+\/)?[a-z-]+\.mjs$/);
      const original = path.join(source, file.path);
      if (file.beforeSha256 === null) {
        assert.equal(fs.existsSync(original), false, `Unexpected original: ${file.path}`);
        continue;
      }
      const stat = fs.lstatSync(original);
      assert.ok(stat.isFile() && !stat.isSymbolicLink());
      assert.equal(digest(original), file.beforeSha256, `Changed preimage: ${entry.id}/${file.path}`);
      const destination = path.join(stage, file.path);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(original, destination);
    }
    const gitOptions = ['-c', 'core.autocrlf=false', '-c', 'core.eol=lf'];
    execFileSync('git', [...gitOptions, 'apply', '--check', patch], { cwd: stage, stdio: 'pipe' });
    execFileSync('git', [...gitOptions, 'apply', patch], { cwd: stage, stdio: 'pipe' });
    for (const file of entry.files) {
      const patched = path.join(stage, file.path);
      assert.equal(digest(patched), file.afterSha256, `Changed result: ${entry.id}/${file.path}`);
      execFileSync(process.execPath, ['--check', patched], { stdio: 'pipe' });
      if (file.beforeSha256 !== null) assert.equal(digest(path.join(source, file.path)), file.beforeSha256);
    }
    console.log(`${entry.id} ${entry.baselineVersion}: patch, hashes, syntax and cache preservation passed`);
  }
} finally {
  const resolved = fs.realpathSync(fixture);
  assert.ok(resolved.startsWith(temporaryBase + path.sep));
  fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
