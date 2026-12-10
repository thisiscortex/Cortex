import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import policy from '../electron/copy-assets-policy.js';
import { buildSupportBundle, legacyVoiceCleanupRuntime } from './build-support-bundle.mjs';
import { generatedAssets, inspectRuntime, runtimeManifest } from './support-runtime-policy.mjs';

// Jarvis's runtime clone is 17.7 MB before compression and cannot safely be
// removed. Leave modest headroom over the measured 16.3 MiB gzip archive.
export const SUPPORT_BUNDLE_BUDGET_BYTES = 20 * 1024 ** 2;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  'package.json', 'bun.lock', 'support-runtime.json',
  'setup.command', 'start.command', 'codex-email.sh',
  'setup.ps1', 'start.cmd',
  'uninstall.sh', 'uninstall.ps1',
  'scripts/computer-mcp/pyautogui_daemon.py',
  'scripts/obsidian-skills/.claude-plugin/plugin.json',
  'scripts/tts_pocket.py', 'scripts/stt_daemon.py', 'scripts/provision-realtime-stt.sh',
  'scripts/voice-assets/jarvis-pocket.safetensors', 'scripts/voice-assets/pocket-model/english.yaml',
  legacyVoiceCleanupRuntime,
  ...generatedAssets,
];

function walk(dir, relative = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((item) => {
    const name = relative ? `${relative}/${item.name}` : item.name;
    assert.ok(!item.isSymbolicLink(), `Unexpected link: ${name}`);
    return item.isDirectory() ? walk(path.join(dir, item.name), name) : [name];
  });
}

function verifyRuntimeResolution(runtimeRoot) {
  runtimeRoot = fs.realpathSync(runtimeRoot);
  const inventory = inspectRuntime(runtimeRoot);
  const receipt = JSON.parse(fs.readFileSync(path.join(runtimeRoot, 'support-runtime.json'), 'utf8'));
  assert.deepEqual(inventory, receipt, 'Runtime source differs from the staged inventory');
  for (const file of inventory.files) execFileSync(process.execPath, ['--check', path.join(runtimeRoot, file)], { stdio: 'pipe' });
  for (const { file, line, specifier } of inventory.imports) {
    const require = createRequire(path.join(runtimeRoot, file));
    const resolved = fs.realpathSync(require.resolve(specifier));
    assert.ok(resolved.startsWith(`${runtimeRoot}${path.sep}node_modules${path.sep}`), `Resolution escaped installed tree: ${file}:${line} ${specifier} -> ${resolved}`);
  }
  for (const file of inventory.entries) {
    const specifiers = inventory.imports.filter((item) => item.file === file).map((item) => item.specifier);
    console.log(`Runtime resolution: ${file}: ${specifiers.join(', ') || 'builtins/relative helpers only'}`);
  }
  console.log(`Support runtime: PASS (${inventory.entries.length} entries, ${inventory.files.length} syntax checks, ${inventory.imports.length} bare imports)`);
}

if (process.argv[2] === '--runtime-root') {
  verifyRuntimeResolution(process.argv[3]);
} else {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-support-verify-'));
  try {
    const stage = path.join(scratch, 'stage');
    const archive = path.join(scratch, 'support.tar.gz');
    const bytes = buildSupportBundle(archive, stage);
    assert.ok(bytes < SUPPORT_BUNDLE_BUDGET_BYTES, `Support bundle ${bytes} exceeds SUPPORT_BUNDLE_BUDGET_BYTES=${SUPPORT_BUNDLE_BUDGET_BYTES}`);
    assert.ok(!inspectRuntime(root).entries.includes('scripts/antigravity-mcp/server.mjs'), 'UI-only MCP harness must not become a runtime entrypoint');
    const extracted = path.join(scratch, 'extracted');
    fs.mkdirSync(extracted);
    execFileSync('tar', ['-xzf', archive, '-C', extracted]);
    const files = walk(extracted);
    assert.deepEqual(files.sort(), walk(stage).sort());
    for (const file of files) {
      assert.ok(fs.readFileSync(path.join(stage, file)).equals(fs.readFileSync(path.join(extracted, file))), `Archive bytes differ: ${file}`);
      assert.ok(!file.split('/').some((part) => ['node_modules', '.venv', '__pycache__', '.git'].includes(part)), `Generated state shipped: ${file}`);
      assert.ok(!path.basename(file).startsWith('._'), `AppleDouble metadata shipped: ${file}`);
      if (file.startsWith('scripts/')) assert.ok(policy.shouldCopyScriptAsset(path.join(root, 'scripts'), path.join(root, file)), `Excluded script shipped: ${file}`);
    }
    for (const file of [...required, ...inspectRuntime(root).files]) assert.ok(files.includes(file), `Required support asset missing: ${file}`);
    const cleanupRuntime = path.join(stage, legacyVoiceCleanupRuntime);
    execFileSync(process.execPath, ['--check', cleanupRuntime], { stdio: 'pipe' });
    const cleanupRoot = path.join(scratch, 'legacy-upgrade-fixture');
    const cleanupLedger = path.join(scratch, 'models-ledger.json');
    const writeCleanupFixture = (relative, value) => {
      const file = path.join(cleanupRoot, relative);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, value);
    };
    writeCleanupFixture('voice-tts/model-cache/qwen.bin', 'legacy');
    writeCleanupFixture('voice-tts/pocket-model/model.safetensors', 'pocket');
    writeCleanupFixture('scripts/voice-assets/pocket-model/model.safetensors', 'pocket');
    fs.writeFileSync(cleanupLedger, JSON.stringify({ version: 1, models: {
      'hf:Qwen/Qwen3-TTS-12Hz-0.6B-Base': [{ kind: 'feature', id: 'voice-tts', since: 1 }],
    } }));
    const cleanup = spawnSync(process.execPath, [cleanupRuntime, '--apply', '--summary', '--data-dir', cleanupRoot, '--ledger-path', cleanupLedger], {
      encoding: 'utf8', env: { ...process.env, HOME: path.join(scratch, 'cleanup-home') },
    });
    assert.equal(cleanup.status, 0, cleanup.stdout + cleanup.stderr);
    assert.match(cleanup.stdout, /legacy voice cleanup: mode=apply .*complete=true/);
    assert.equal(fs.existsSync(path.join(cleanupRoot, 'voice-tts/model-cache')), false);
    assert.equal(fs.existsSync(path.join(cleanupRoot, 'scripts/voice-assets/pocket-model/model.safetensors')), false);
    assert.equal(fs.existsSync(path.join(cleanupRoot, 'voice-tts/pocket-model/model.safetensors')), true);
    assert.equal(fs.existsSync(path.join(cleanupRoot, 'voice-tts/.legacy-voice-migrated-v1')), true);
    const cleanupAgain = spawnSync(process.execPath, [cleanupRuntime, '--apply', '--summary', '--data-dir', cleanupRoot, '--ledger-path', cleanupLedger], {
      encoding: 'utf8', env: { ...process.env, HOME: path.join(scratch, 'cleanup-home') },
    });
    assert.equal(cleanupAgain.status, 0, cleanupAgain.stdout + cleanupAgain.stderr);
    assert.match(cleanupAgain.stdout, /actions=0 .*complete=true/);
    const blockedRoot = path.join(scratch, 'legacy-upgrade-live-lock');
    const blockedLock = path.join(blockedRoot, 'voice-tts/.locks/qwen-runtime.lock');
    fs.mkdirSync(path.dirname(blockedLock), { recursive: true });
    fs.writeFileSync(blockedLock, JSON.stringify({ pid: process.pid }));
    const blocked = spawnSync(process.execPath, [cleanupRuntime, '--apply', '--summary', '--data-dir', blockedRoot, '--ledger-path', cleanupLedger], {
      encoding: 'utf8', env: { ...process.env, HOME: path.join(scratch, 'cleanup-home') },
    });
    assert.equal(blocked.status, 2, blocked.stdout + blocked.stderr);
    assert.match(blocked.stdout, /complete=false/);
    assert.equal(fs.existsSync(path.join(blockedRoot, 'voice-tts/.legacy-voice-migrated-v1')), false,
      'a live legacy lock must leave the marker absent for startup retry');
    fs.rmSync(blockedLock);
    const retried = spawnSync(process.execPath, [cleanupRuntime, '--apply', '--summary', '--data-dir', blockedRoot, '--ledger-path', cleanupLedger], {
      encoding: 'utf8', env: { ...process.env, HOME: path.join(scratch, 'cleanup-home') },
    });
    assert.equal(retried.status, 0, retried.stdout + retried.stderr);
    assert.equal(fs.existsSync(path.join(blockedRoot, 'voice-tts/.legacy-voice-migrated-v1')), true);
    console.log('Legacy upgrade cleanup runtime: PASS (Node-only apply, exact keep/remove, marker, live-lock retry, idempotent rerun)');
    for (const file of [
      'scripts/voice-assets/pocket-model/model.safetensors', 'scripts/voice-assets/pocket-model/tokenizer.model',
      'scripts/verify-cli-updates.ts', 'scripts/electron-dev.js',
      'scripts/bench/session-memory-bench.mjs', 'scripts/electron-dev.test.js',
      'scripts/fixtures/session-transcripts',
    ]) assert.ok(!files.some((name) => name === file || name.startsWith(`${file}/`)), `Forbidden support asset shipped: ${file}`);
    const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'package.json'), 'utf8'));
    assert.deepEqual(manifest, runtimeManifest(root).manifest);
    assert.ok(!manifest.devDependencies && !manifest.scripts.postinstall);
    // A new dependency in a transitive helper must force manifest review.
    const probe = path.join(stage, 'subscriber', 'index.js');
    assert.ok(files.includes('bot/index.js'), 'WhatsApp auto-reply must ship in Core');
    assert.ok(!files.some((file) => file.startsWith('bot/telegram/')), 'Telegram source must not ship in Core');
    for (const name of ['teleproto']) assert.ok(!manifest.dependencies?.[name] && !manifest.optionalDependencies?.[name], `${name} must not ship in Core`);
    fs.appendFileSync(probe, "\nrequire('cortex-unlisted-support-probe');\n");
    assert.throws(() => inspectRuntime(stage), /Support runtime review required/);
    console.log(`Support bundle: PASS (${files.length} files, ${bytes} bytes / ${SUPPORT_BUNDLE_BUDGET_BYTES} budget)`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}
