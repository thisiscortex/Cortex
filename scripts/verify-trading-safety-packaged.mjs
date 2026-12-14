import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import * as tar from 'tar';

const app = process.argv[2];
const source = path.join('addons', 'dopamine-trading');
const resources = app?.endsWith('.app') ? path.join(app, 'Contents', 'Resources') : app && path.join(app, 'resources');
const addon = resources ? path.join(resources, 'standalone', source) : source;
const receipt = JSON.parse(fs.readFileSync(path.join(addon, 'release.json'), 'utf8'));
assert.deepEqual(receipt, JSON.parse(fs.readFileSync(path.join(source, 'release.json'), 'utf8')));

const archive = path.join(addon, 'cortex-app-dopamine-trading.tar.gz');
const release = fs.readFileSync(archive);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
assert.equal(release.length, receipt.bytes);
assert.equal(sha256(release), receipt.sha256);

const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-release-verify-'));
try {
  await tar.x({ file: archive, cwd: unpacked, strict: true });
  const manifest = fs.readFileSync(path.join(unpacked, 'cortex-app.json'));
  assert.equal(sha256(manifest), receipt.manifestSha256);
  assert.equal(JSON.parse(manifest).version, receipt.version);
  const adapter = path.join(unpacked, 'vendor', 'tradingview-mcp');
  const provenance = JSON.parse(fs.readFileSync(path.join(adapter, 'adapter-provenance.json'), 'utf8'));
  for (const [file, hash] of Object.entries(provenance.files)) {
    assert.equal(sha256(fs.readFileSync(path.join(adapter, file))), hash, file);
  }

  // The legacy repair templates must match the verified offline release.
  for (const provider of ['plugins', 'plugins-claude']) {
    const plugin = path.join(provider, 'dopamine-hyperliquid');
    for (const file of ['mcp/launcher.mjs', 'skills/dopamine-trading/SKILL.md', '.mcp.json']) {
      const relative = path.join(plugin, file);
      assert.deepEqual(fs.readFileSync(path.join(addon, relative)), fs.readFileSync(path.join(unpacked, relative)), relative);
    }
    const launcher = fs.readFileSync(path.join(addon, plugin, 'mcp', 'launcher.mjs'), 'utf8');
    assert(launcher.includes('CORTEX_DOPAMINE_PASSIVE_LAUNCHER_V1'));
    assert(!launcher.includes('tradingview-ensure'));
    const skill = fs.readFileSync(path.join(addon, plugin, 'skills', 'dopamine-trading', 'SKILL.md'), 'utf8');
    assert(skill.includes('Use only when the current user message explicitly names'));
    if (provider === 'plugins-claude') assert(skill.includes('disable-model-invocation: true'));
  }
  execFileSync(process.execPath, ['--test', path.join(unpacked, 'test', 'tradingview-launcher.test.js')], {
    stdio: 'inherit',
    env: { ...process.env, CORTEX_DOPAMINE_LAUNCHER_TEST_SOURCE: path.resolve(addon) },
  });
} finally {
  fs.rmSync(unpacked, { recursive: true, force: true });
}
console.log('Dopamine release and passive TradingView launchers verified.');
