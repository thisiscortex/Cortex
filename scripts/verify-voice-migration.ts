/**
 * Tests the Qwen3-TTS / duplicate-Pocket cleanup (lib/voice/migrate-legacy-voice.ts)
 * on a temp tree. Never touches the real home.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrateLegacyVoice, migrateLegacyVoiceOnce, QWEN_CLAIM_KEY } from '../lib/voice/migrate-legacy-voice';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-migration-'));
const put = (relative: string, content: string | Buffer) => {
  const file = path.join(tmp, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
};
const has = (relative: string) => { try { fs.lstatSync(path.join(tmp, relative)); return true; } catch { return false; } };
const hub = path.join(tmp, 'hub');
const ledgerPath = path.join(tmp, 'models-ledger.json');

function build() {
  put('voice-tts/model-cache/models--Qwen--Qwen3-TTS/blobs/x', Buffer.alloc(4096, 1));
  put('voice-tts/qwen/venv/bin/python3', '#!/bin/sh');
  put('voice-tts/consent.json', JSON.stringify({ acceptedAt: 1, model: QWEN_CLAIM_KEY }));
  put('voice-tts/profiles/jarvis/pocket.safetensors', 'clone');
  put('voice-tts/profiles/jarvis/profile.json', JSON.stringify({ format: 'cortex-qwen3-tts-voice-prompt-v1' }));
  put('voice-tts/profiles/jarvis/prompt.pt', 'prompt');
  put('voice-tts/.daemon.lock', JSON.stringify({ pid: 999999, label: 'qwen-daemon' }));
  put('voice-tts/.locks/model-hf_Qwen_Qwen3.lock', JSON.stringify({ pid: 999999 }));
  put('voice-tts/.locks/pocket-runtime.lock', JSON.stringify({ pid: process.pid }));
  put('voice-tts/pocket-model/model.safetensors', Buffer.alloc(8192, 3));
  put('voice-tts/pocket-model/tokenizer.model', Buffer.alloc(512, 4));
  put('scripts/voice-assets/pocket-model/model.safetensors', Buffer.alloc(8192, 3));
  put('scripts/voice-assets/pocket-model/tokenizer.model', Buffer.alloc(512, 9));
  put('scripts/tts_qwen.py', '# qwen');
  put('scripts/voice-assets/jarvis-voice.pt', 'pt');
  put('scripts/tts_pocket.py', '# pocket - must stay');
  put('hub/models--Qwen--Qwen3-TTS-12Hz-0.6B-Base/blobs/b', Buffer.alloc(2048, 2));
  fs.writeFileSync(ledgerPath, JSON.stringify({ version: 1, models: {
    [QWEN_CLAIM_KEY]: [{ kind: 'feature', id: 'voice-tts', since: 1 }, { kind: 'app', id: 'voicebox', since: 2 }],
    'hf:other/model': [{ kind: 'feature', id: 'voice-tts', since: 3 }],
  } }));
}

build();
const snapshot = () => JSON.stringify([...walk(tmp)].sort());
function* walk(dir: string): Generator<string> {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isDirectory()) yield* walk(full); else yield `${path.relative(tmp, full)}:${stat.size}`;
  }
}

// Dry run: complete plan, zero changes.
const before = snapshot();
const ledgerBefore = fs.readFileSync(ledgerPath, 'utf8');
const dry = migrateLegacyVoice({ dataDir: tmp, ledgerPath, hubDir: hub, dryRun: true });
assert.equal(snapshot(), before, 'dry run must not change a single file');
assert.equal(fs.readFileSync(ledgerPath, 'utf8'), ledgerBefore, 'dry run leaves the ledger alone');
assert.ok(dry.actions.every((a) => !a.applied));
const portableRelative = (target: string) => path.relative(tmp, target).split(path.sep).join('/');
const kinds = (r: typeof dry) => r.actions.map((a) => `${a.kind}:${portableRelative(a.target)}`);
for (const expected of [
  'remove-dir:voice-tts/model-cache', 'remove-dir:voice-tts/qwen', 'remove-file:voice-tts/consent.json',
  'remove-file:voice-tts/profiles/jarvis/profile.json', 'remove-file:voice-tts/profiles/jarvis/prompt.pt',
  'remove-file:voice-tts/.daemon.lock', 'remove-file:voice-tts/.locks/model-hf_Qwen_Qwen3.lock',
  'remove-file:scripts/tts_qwen.py', 'remove-file:scripts/voice-assets/jarvis-voice.pt',
  'remove-duplicate:scripts/voice-assets/pocket-model/model.safetensors',
  'keep-different:scripts/voice-assets/pocket-model/tokenizer.model',
  `ledger-release:models-ledger.json#${QWEN_CLAIM_KEY}`, 'keep-shared-cache:hub/models--Qwen--Qwen3-TTS-12Hz-0.6B-Base',
]) assert.ok(kinds(dry).includes(expected), `plan lists ${expected}; got ${kinds(dry).join(', ')}`);
console.log(`  ok  dry run lists ${dry.actions.length} actions (${(dry.freedBytes / 1024).toFixed(1)} KiB) and changes nothing`);

// Apply.
const applied = migrateLegacyVoice({ dataDir: tmp, ledgerPath, hubDir: hub, dryRun: false });
for (const gone of ['voice-tts/model-cache', 'voice-tts/qwen', 'voice-tts/consent.json', 'voice-tts/profiles/jarvis/profile.json',
  'voice-tts/profiles/jarvis/prompt.pt', 'voice-tts/.daemon.lock', 'voice-tts/.locks/model-hf_Qwen_Qwen3.lock', 'scripts/tts_qwen.py',
  'scripts/voice-assets/jarvis-voice.pt', 'scripts/voice-assets/pocket-model/model.safetensors']) assert.equal(has(gone), false, `${gone} removed`);
for (const kept of ['voice-tts/profiles/jarvis/pocket.safetensors', 'voice-tts/pocket-model/model.safetensors', 'voice-tts/pocket-model/tokenizer.model',
  'scripts/tts_pocket.py', 'scripts/voice-assets/pocket-model/tokenizer.model', 'voice-tts/.locks/pocket-runtime.lock',
  'hub/models--Qwen--Qwen3-TTS-12Hz-0.6B-Base/blobs/b']) assert.equal(has(kept), true, `${kept} kept`);
const ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) as { models: Record<string, Array<{ id: string }>> };
assert.deepEqual(ledger.models[QWEN_CLAIM_KEY].map((c) => c.id), ['voicebox'], 'only the voice-tts claim on the Qwen model is dropped');
assert.equal(ledger.models['hf:other/model'].length, 1, 'other claims are untouched');
assert.ok(applied.actions.filter((a) => a.kind.startsWith('remove') || a.kind === 'ledger-release').every((a) => a.applied));
assert.equal(has('voice-tts/.legacy-voice-migrated-v1'), true, 'marker written when complete');
console.log('  ok  apply removes exactly the Qwen leftovers and the identical duplicate; Pocket files, other claims and the shared hub cache stay');

// Idempotent.
const again = migrateLegacyVoice({ dataDir: tmp, ledgerPath, hubDir: hub, dryRun: false });
assert.deepEqual(again.actions.map((a) => a.kind).sort(), ['keep-different', 'keep-shared-cache'], 'a second run only re-reports what is intentionally kept');
assert.equal(migrateLegacyVoiceOnce({ dataDir: tmp, ledgerPath }), null, 'the marker makes the app-side run a no-op');
console.log('  ok  second run is a no-op; the marker short-circuits the app-side run');

// Never delete the only copy.
const lone = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-migration-lone-'));
fs.mkdirSync(path.join(lone, 'scripts/voice-assets/pocket-model'), { recursive: true });
fs.writeFileSync(path.join(lone, 'scripts/voice-assets/pocket-model/model.safetensors'), 'only copy');
const loneReport = migrateLegacyVoice({ dataDir: lone, ledgerPath: path.join(lone, 'none.json'), hubDir: hub, dryRun: false });
assert.equal(loneReport.actions[0].kind, 'keep-no-canonical');
assert.equal(loneReport.complete, false);
assert.equal(fs.existsSync(path.join(lone, 'scripts/voice-assets/pocket-model/model.safetensors')), true, 'a duplicate with no canonical copy is never deleted');
assert.equal(fs.existsSync(path.join(lone, 'voice-tts/.legacy-voice-migrated-v1')), false, 'no marker, so it is retried later');
// A non-Qwen consent and a live-owner lock survive.
const other = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-migration-other-'));
fs.mkdirSync(path.join(other, 'voice-tts/.locks'), { recursive: true });
fs.writeFileSync(path.join(other, 'voice-tts/consent.json'), JSON.stringify({ acceptedAt: 1, model: 'release:pocket' }));
fs.writeFileSync(path.join(other, 'voice-tts/.locks/qwen-runtime.lock'), JSON.stringify({ pid: process.pid }));
const otherReport = migrateLegacyVoice({ dataDir: other, ledgerPath: path.join(other, 'none.json'), hubDir: hub, dryRun: false });
assert.equal(fs.existsSync(path.join(other, 'voice-tts/consent.json')), true, 'a Pocket consent is not a Qwen consent');
assert.equal(fs.existsSync(path.join(other, 'voice-tts/.locks/qwen-runtime.lock')), true, 'a lock held by a live process is never removed');
assert.equal(otherReport.complete, false);
console.log('  ok  the only copy, a Pocket consent and a live lock are never deleted');

const instrumentation = fs.readFileSync(path.resolve('instrumentation.ts'), 'utf8');
assert.match(instrumentation, /migrateLegacyVoiceOnce\(\{ dataDir: CORTEX_DATA_DIR, ledgerPath: modelLedgerPath\(\) \}\)/,
  'server startup must retry legacy cleanup without waiting for a voice route');
assert.match(instrumentation, /cleanup incomplete; retrying next startup/,
  'an incomplete startup cleanup must remain visible and retryable');
console.log('  ok  server startup retries the product-scoped migration without opening Voice');

for (const dir of [tmp, lone, other]) fs.rmSync(dir, { recursive: true, force: true });
console.log('voice migration verification passed');
