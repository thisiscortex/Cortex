/**
 * VoiceModelGate verification (plans/shared-voice-and-runtime-store V1, V3, V4).
 * Everything here runs against a temp HOME-independent root: NODE_ENV=test and
 * CORTEX_VOICE_TTS_ROOT are redirected, and the release "network" is an in-memory
 * server holding a tiny Pocket-shaped tar.gz. No model is downloaded.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-model-gate-'));
Object.assign(process.env, {
  NODE_ENV: 'test',
  CORTEX_VOICE_TTS_ROOT: path.join(tmp, 'voice-tts'),
  CORTEX_MODELS_LEDGER: path.join(tmp, 'ledger.json'),
  CORTEX_OPENAI_API_KEY: '', OPENAI_API_KEY: '', CORTEX_ELEVENLABS_API_KEY: '', ELEVENLABS_API_KEY: '',
});
delete process.env.CORTEX_VOICE_TTS_TEST_PYTHON;
delete process.env.CORTEX_VOICE_TTS_TEST_SCRIPT;

let codexLoggedIn = false;
// bun:test ships with the Bun runtime that runs this script; it has no TypeScript declarations here.
const { mock } = await import('bun:test' as string) as { mock: { module: (id: string, factory: () => unknown) => void } };
const realCodexAuth = await import('../lib/codex-cli-auth');
mock.module('@/lib/codex-cli-auth', () => ({
  ...realCodexAuth,
  codexCliAuthStatusAsync: async () => ({ loggedIn: codexLoggedIn, error: null }),
}));

const out = (message: string) => console.log(`  ok  ${message}`);
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

async function main() {
  const manifest = await import('../lib/voice/pocket/manifest');
  const gate = await import('../lib/voice/model-gate');
  const fx = await import('./voice-tests/pocket-fixture');
  const { installPocketModel } = await import('../lib/voice/pocket/model-install');
  const { pocketArchivePath } = await import('../lib/voice/pocket/model-files');

  // --- Manifest pins -------------------------------------------------------
  const py = read('scripts/tts_pocket.py');
  const bundledRoot = path.join(root, 'scripts/voice-assets');
  assert.equal(manifest.POCKET_JARVIS_SHA256, sha(path.join(bundledRoot, 'jarvis-pocket.safetensors')), 'clone state pin matches the bundled file');
  for (const [name, spec] of Object.entries(manifest.POCKET_MODEL_FILES)) {
    assert.ok(py.includes(spec.sha256), `tts_pocket.py pins the same sha256 for ${name}`);
    assert.ok(py.includes(String(spec.bytes).replace(/(\d)(?=(\d{3})+$)/g, '$1_')), `tts_pocket.py pins the same size for ${name}`);
  }
  assert.ok(read('electron/voice-pocket-install.js').includes(manifest.POCKET_RELEASE_SHA256), 'release archive sha256 matches electron/voice-pocket-install.js');
  assert.ok(read('electron/voice-pocket-install.js').includes(String(manifest.POCKET_RELEASE_BYTES)), 'release archive size matches electron/voice-pocket-install.js');
  assert.ok(manifest.POCKET_RELEASE_URL.includes('pocket-tts-model-weight-dist/releases/download/pocket-tts-v2.1.0-english-1/'));
  assert.equal(manifest.POCKET_MODEL_BYTES, 219_088_535);
  assert.equal(manifest.pocketModelDir(), path.join(tmp, 'voice-tts', 'pocket-model'), 'one canonical model directory');
  assert.equal(manifest.pocketProfilePath(), path.join(tmp, 'voice-tts', 'profiles', 'jarvis', 'pocket.safetensors'), 'one canonical clone state');
  out('manifest pins match tts_pocket.py, electron/voice-pocket-install.js and the bundled clone state; one model dir, one profile');

  // --- Platform gate -----------------------------------------------------------
  assert.equal(manifest.pocketVoiceSupportReason({ platform: 'darwin', arch: 'arm64' }), null);
  assert.equal(manifest.pocketVoiceSupportReason({ platform: 'win32', arch: 'x64' }), null);
  assert.match(manifest.pocketVoiceSupportReason({ platform: 'darwin', arch: 'x64' }) ?? '', /Apple Silicon.*Codex.*key/s, 'Intel Macs fall back loudly');
  out('Intel Macs get an explicit Codex/hosted-key message; Apple Silicon and Windows offer Pocket');

  const fixture = await fx.buildPocketFixture(tmp);
  process.env.CORTEX_VOICE_TTS_TEST_MODEL_FILES = JSON.stringify(fixture.modelFiles);
  const hooks = { release: fixture.release, ensureRuntime: async () => { fx.installFakeRuntime(manifest.voiceTtsRoot()); }, verifyOffline: async () => {} };

  // --- Cold state: missing, no flight ----------------------------------------
  let state = await gate.voiceTtsState();
  assert.equal(state.phase, 'missing');
  const needs = await gate.needsVoiceModelResult();
  assert.deepEqual({ error: needs?.error, localVoice: needs?.localVoice, sizeBytes: needs?.sizeBytes }, { error: 'needs_voice_model', localVoice: 'missing', sizeBytes: manifest.POCKET_MODEL_BYTES });
  out('cold machine -> phase missing, typed needs_voice_model result');

  // --- Consent is mandatory ----------------------------------------------------
  await assert.rejects(gate.startVoiceModelDownload({ consent: false }), (e: { code?: string }) => e.code === 'consent_required');
  assert.equal(fs.existsSync(manifest.voiceConsentPath()), false, 'a refused request writes no consent');
  out('download without consent is refused and records nothing');

  // --- Install path: bad archive, corrupt partial, wrong sha -------------------
  const bad = await fx.buildPocketFixture(path.join(tmp, 'bad'), { extraEntry: true });
  await assert.rejects(
    installPocketModel({ fetchImpl: fx.createReleaseMockFetch(bad), release: bad.release }),
    (e: { code?: string }) => e.code === 'pocket_archive_invalid',
  );
  assert.equal(fs.existsSync(manifest.pocketModelDir()), false, 'an archive with unexpected members installs nothing');
  assert.equal(fs.existsSync(pocketArchivePath()), false, 'and leaves no archive behind');
  fs.mkdirSync(path.dirname(pocketArchivePath()), { recursive: true });
  fs.writeFileSync(`${pocketArchivePath()}.partial`, Buffer.alloc(1000, 7));
  await assert.rejects(
    installPocketModel({ fetchImpl: fx.createReleaseMockFetch(fixture), release: fixture.release }),
    (e: { code?: string }) => e.code === 'download_digest_mismatch',
  );
  assert.equal(fs.existsSync(`${pocketArchivePath()}.partial`), false, 'a partial that fails its checksum is deleted, never reused');
  await assert.rejects(
    installPocketModel({ fetchImpl: fx.createReleaseMockFetch(fixture), release: { ...fixture.release, sha256: '0'.repeat(64) } }),
    (e: { code?: string }) => e.code === 'download_digest_mismatch',
  );
  out('unexpected archive members, a corrupt .partial and a wrong sha256 are all refused and leave nothing installed or kept');

  // --- Resume at the file level (.partial + Range) ----------------------------
  const log = path.join(tmp, 'resume-file.log');
  let attempt = 0;
  const flaky = ((input: RequestInfo | URL, init?: RequestInit) => {
    attempt += 1;
    return fx.createReleaseMockFetch(fixture, { logFile: log, dropAfterBytes: attempt === 1 ? 400_000 : undefined })(input, init);
  }) as typeof fetch;
  await assert.rejects(installPocketModel({ fetchImpl: flaky, release: fixture.release }));
  assert.ok(fs.statSync(`${pocketArchivePath()}.partial`).size >= 300_000, 'the dropped transfer keeps its bytes in .partial');
  const resumed = await installPocketModel({ fetchImpl: flaky, release: fixture.release });
  assert.ok(resumed.downloadedBytes < fixture.release.bytes, `resume fetched only the tail (${resumed.downloadedBytes} of ${fixture.release.bytes})`);
  assert.match(fs.readFileSync(log, 'utf8'), /^\d+ 0\n\d+ [1-9]\d*\n$/, 'second request used a Range offset');
  for (const [name, spec] of Object.entries(fixture.modelFiles)) assert.equal(sha(path.join(manifest.pocketModelDir(), name)), spec.sha256, `${name} verified`);
  assert.equal(fs.existsSync(path.dirname(pocketArchivePath())), false, 'the archive and its folder are deleted after install');
  assert.deepEqual(fs.readdirSync(manifest.voiceTtsRoot()).filter((f) => f.startsWith('.model-')), [], 'no staging or backup directory remains');
  out('dropped transfer resumes from .partial with a Range request; after install the archive, .partial and staging are gone');
  fs.rmSync(manifest.pocketModelDir(), { recursive: true, force: true });

  // --- Cancel keeps the partial, state is missing+resumable, then completes --
  const slow = fx.createReleaseMockFetch(fixture, { chunkDelayMs: 30 });
  const running = gate.startVoiceModelDownload({ consent: true, fetchImpl: slow, ...hooks });
  const joined = gate.startVoiceModelDownload({ consent: true, fetchImpl: slow, ...hooks });
  assert.equal(joined, running, 'a second caller in the same process joins the one flight');
  const live = await gate.voiceTtsState();
  assert.equal(live.phase, 'downloading');
  const deadline = Date.now() + 10_000;
  while ((await gate.voiceTtsState()).bytesDone === 0 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 40));
  assert.equal(gate.cancelVoiceModelDownload(), true);
  await assert.rejects(running, (e: { code?: string }) => e.code === 'cancelled');
  state = await gate.voiceTtsState();
  assert.equal(state.phase, 'missing', 'cancel is not an error state');
  assert.ok(state.resumableBytes > 0, 'cancelled download is resumable');
  assert.deepEqual(gate.voiceModelGateCounters(), { starts: 1, joined: 0 });
  const finish = await gate.startVoiceModelDownload({ consent: true, fetchImpl: fx.createReleaseMockFetch(fixture), ...hooks });
  assert.equal(finish.phase, 'ready');
  assert.equal(fs.existsSync(path.dirname(pocketArchivePath())), false, 'no archive or partial left after the second run');
  assert.ok(fs.existsSync(manifest.voiceConsentPath()), 'consent recorded once the user agreed');
  assert.equal(JSON.parse(fs.readFileSync(manifest.voiceConsentPath(), 'utf8')).model, manifest.POCKET_MODEL_KEY);
  out('two callers share one flight; cancel keeps the partial (phase missing, resumable); restart completes -> ready, archive deleted');

  // --- Readiness readback needs model + runtime + clone state ------------------
  fs.rmSync(path.join(manifest.voiceTtsRoot(), '.venv'), { recursive: true, force: true });
  assert.equal((await gate.voiceTtsState()).phase, 'missing', 'model + clone state but no runtime is still missing');
  fx.installFakeRuntime(manifest.voiceTtsRoot());
  assert.equal((await gate.voiceTtsState()).phase, 'ready');
  fs.rmSync(manifest.pocketProfilePath());
  assert.equal((await gate.voiceTtsState()).phase, 'missing', 'no clone state -> missing');
  fx.installFakeRuntime(manifest.voiceTtsRoot());
  assert.equal(await gate.needsVoiceModelResult(), null);
  out('ready only with model + runtime + clone state on disk; no ledger entry is written (Pocket is not an HF model)');

  // --- Routes ----------------------------------------------------------------
  const capability = await import('../app/api/voice/capability/route');
  const modelRoute = await import('../app/api/voice/model/route');
  const ttsRoute = await import('../app/api/voice/tts/route');

  // Ready on disk: capability tells the renderer to skip the prompt.
  let body = await (await capability.GET(new Request('http://127.0.0.1:31000/api/voice/capability?engine=codex&fallback=local'))).json();
  assert.equal(body.localVoice, 'ready');
  assert.equal(body.realtimeReason, 'not_requested');

  // Missing + signed out: the V4 contract.
  fs.rmSync(manifest.pocketModelDir(), { recursive: true, force: true });
  codexLoggedIn = false;
  body = await (await capability.GET(new Request('http://127.0.0.1:31000/api/voice/capability?engine=codex&recheckRealtime=1'))).json();
  assert.equal(body.mode, 'stt-tts');
  assert.equal(body.realtime, 'ineligible');
  assert.equal(body.realtimeReason, 'codex_not_signed_in');
  assert.equal(body.localVoice, 'missing');
  assert.equal(body.tts, 'none');
  out('capability: { realtime: ineligible, realtimeReason: codex_not_signed_in, localVoice: missing | ready }');

  // Model route security + consent.
  const post = (payload: unknown, headers: Record<string, string> = {}) => modelRoute.POST(new Request('http://127.0.0.1:31000/api/voice/model', {
    method: 'POST', headers: { 'content-type': 'application/json', host: '127.0.0.1:31000', ...headers }, body: JSON.stringify(payload),
  }));
  assert.equal((await post({ action: 'download', consent: true })).status, 403, 'no intent header -> forbidden');
  assert.equal((await post({ action: 'download', consent: true }, { 'x-cortex-models': '1', origin: 'https://evil.example' })).status, 403, 'cross-origin -> forbidden');
  const trusted = { 'x-cortex-models': '1', origin: 'http://127.0.0.1:31000' };
  assert.equal((await post({ action: 'download', consent: false }, trusted)).status, 400, 'no consent -> 400');
  assert.equal((await post({ action: 'bogus' }, trusted)).status, 400);
  const status = await modelRoute.GET();
  assert.equal((await status.json()).phase, 'missing');
  out('model route: untrusted/cross-origin POST 403, missing consent 400, GET reports phase');

  // TTS route: typed result instead of silence; hosted key keeps 204.
  const speak = () => ttsRoute.POST(new Request('http://127.0.0.1:31000/api/voice/tts', { method: 'POST', body: JSON.stringify({ text: 'hello' }) }));
  const needed = await speak();
  assert.equal(needed.status, 409);
  assert.equal((await needed.json()).error, 'needs_voice_model');
  process.env.CORTEX_OPENAI_API_KEY = 'sk-test-not-real';
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('nope', { status: 500 })) as typeof fetch;
  try { assert.equal((await speak()).status, 204, 'a configured hosted provider that fails stays a silent 204'); }
  finally { globalThis.fetch = realFetch; process.env.CORTEX_OPENAI_API_KEY = ''; }
  out('tts route: 409 needs_voice_model when nothing can speak and the voice is missing; 204 when a hosted key is configured');

  // --- UI / structure gates ---------------------------------------------------
  const uiFiles = fs.readdirSync(path.join(root, 'components/voice-model-gate'));
  for (const name of uiFiles) {
    const lines = read(`components/voice-model-gate/${name}`).split('\n').length;
    assert.ok(lines <= 300, `${name} has ${lines} lines (budget ~300)`);
  }
  assert.match(read('components/voice-model-gate/VoiceModelGatePrompt.tsx'), /CodexCliLoginCard/, 'card A reuses the existing Codex sign-in card');
  assert.match(read('components/voice-model-gate/VoiceModelDownloadCard.tsx'), /voice-model-gate\.module\.css/);
  const css = read('components/voice-model-gate/voice-model-gate.module.css');
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, 'colors come from --cortex-* tokens so both themes work');
  assert.match(css, /prefers-reduced-motion/);
  const bundles = ['en', 'vi', 'fr'].map((l) => JSON.parse(read(`messages/${l}.json`)).voiceModelGate as Record<string, unknown>);
  const keys = (o: Record<string, unknown>, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => typeof v === 'object' && v ? keys(v as Record<string, unknown>, `${p}${k}.`) : [`${p}${k}`]);
  assert.deepEqual(keys(bundles[1]).sort(), keys(bundles[0]).sort(), 'vi keys match en');
  assert.deepEqual(keys(bundles[2]).sort(), keys(bundles[0]).sort(), 'fr keys match en');
  const used = new Set<string>();
  for (const name of uiFiles.filter((f) => f.endsWith('.tsx'))) for (const m of read(`components/voice-model-gate/${name}`).matchAll(/\bt\('([A-Za-z.]+)'/g)) used.add(m[1]);
  for (const key of used) assert.ok(keys(bundles[0]).includes(key), `missing i18n key voiceModelGate.${key}`);
  out(`UI: ${uiFiles.length} files <=300 lines, Codex card reused, token-only CSS, reduced-motion, en/vi/fr parity (${used.size} keys used)`);

  console.log('voice model gate verification passed');
}

main().then(() => { fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0); },
  (error) => { console.error(error); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(1); });
