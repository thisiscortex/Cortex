import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Shared model inventory: scanning and ledger.
 *
 * Everything runs against a throwaway fixture tree (HOME, XDG cache, apps root
 * and ledger are all redirected), so the real model stores are never read or
 * written. What it pins down:
 *   - HF size is counted from blobs, never double-counted through snapshot symlinks;
 *   - Ollama tags sharing a blob do not inflate the store total;
 *   - the same model in the shared store and an app's private dir becomes one
 *     entry with a duplicate figure, claimed by the owning app;
 *   - loose GGUF in two roots is one model with two copies; symlinks are not followed;
 *   - concurrent ledger writes are not lost; releasing a consumer never touches files;
 *   - malformed ledger rows and unsafe keys are refused.
 */

// Bun resolves os.homedir() once at startup, so a fixture HOME only takes
// effect in a fresh process: re-run this script with it set.
if (!process.env.CORTEX_MODELS_VERIFY_ROOT) {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-models-verify-'));
  const child = spawnSync(process.execPath, [process.argv[1]], {
    stdio: 'inherit',
    env: { ...process.env, CORTEX_MODELS_VERIFY_ROOT: fixture, HOME: path.join(fixture, 'home') },
  });
  fs.rmSync(fixture, { recursive: true, force: true });
  process.exit(child.status ?? 1);
}

const root = process.env.CORTEX_MODELS_VERIFY_ROOT;
assert(os.homedir() === path.join(root, 'home'), 'Fixture HOME did not take effect.');
process.env.XDG_CACHE_HOME = path.join(root, 'home', '.cache');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_APPS_ROOT = path.join(root, 'data', 'appstore');
process.env.CORTEX_MODELS_LEDGER = path.join(root, 'data', 'models-ledger.json');
for (const name of ['HF_HOME', 'HF_HUB_CACHE', 'HUGGINGFACE_HUB_CACHE', 'OLLAMA_MODELS', 'CORTEX_MODELS_DIR']) delete process.env[name];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function write(file: string, bytes: number | string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof bytes === 'number' ? Buffer.alloc(bytes) : bytes);
}

function makeHfRepo(hub: string, dirName: string, blobs: Record<string, number>): void {
  const repo = path.join(hub, dirName);
  for (const [name, size] of Object.entries(blobs)) write(path.join(repo, 'blobs', name), size);
  const snapshot = path.join(repo, 'snapshots', 'abc123');
  fs.mkdirSync(snapshot, { recursive: true });
  for (const name of Object.keys(blobs)) {
    if (name.endsWith('.incomplete')) continue;
    fs.symlinkSync(path.join('..', '..', 'blobs', name), path.join(snapshot, `file-${name}`));
  }
  write(path.join(repo, 'refs', 'main'), 'abc123');
}

function makeOllamaModel(modelsDir: string, model: string, tag: string, layers: Array<[string, number]>): void {
  for (const [digest, size] of layers) {
    const blob = path.join(modelsDir, 'blobs', `sha256-${digest}`);
    if (!fs.existsSync(blob)) write(blob, size);
  }
  write(
    path.join(modelsDir, 'manifests', 'registry.ollama.ai', 'library', model, tag),
    JSON.stringify({
      schemaVersion: 2,
      config: { digest: 'sha256:cfg', size: 10 },
      layers: layers.map(([digest, size]) => ({ digest: `sha256:${digest}`, size })),
    }),
  );
}

async function main(): Promise<void> {
  const cache = process.env.XDG_CACHE_HOME!;
  const hub = path.join(cache, 'huggingface', 'hub');
  makeHfRepo(hub, 'models--org--whisper', { a: 1000, b: 500, 'c.incomplete': 70 });
  makeHfRepo(hub, 'models--gpt2', { x: 42 });
  fs.mkdirSync(path.join(hub, '.locks'), { recursive: true });

  const ollama = path.join(process.env.HOME!, '.ollama', 'models');
  makeOllamaModel(ollama, 'qwen2.5', '7b', [['weights', 3000], ['tmpl', 5]]);
  makeOllamaModel(ollama, 'qwen2.5', 'latest', [['weights', 3000], ['tmpl', 5]]);

  write(path.join(cache, 'whisper', 'small.pt'), 200);
  write(path.join(process.env.HOME!, 'models', 'qwen.gguf'), 800);
  write(path.join(process.env.HOME!, '.lmstudio', 'models', 'pub', 'repo', 'Qwen.GGUF'), 800);
  fs.symlinkSync(path.join(process.env.HOME!, 'models', 'qwen.gguf'), path.join(process.env.HOME!, 'models', 'link.gguf'));

  // An app keeping its own copies: one HF repo also in the shared hub, one private Ollama store.
  const appData = path.join(process.env.CORTEX_APPS_ROOT!, 'shorts', 'data');
  makeHfRepo(path.join(appData, 'cache', 'huggingface', 'hub'), 'models--org--whisper', { a: 1000, b: 500 });
  makeOllamaModel(path.join(appData, 'ollama', 'models'), 'qwen2.5', '7b', [['weights', 3000], ['tmpl', 5]]);
  // Unsafe app dir names are ignored.
  makeHfRepo(path.join(process.env.CORTEX_APPS_ROOT!, 'Bad_Name', 'data', 'hub'), 'models--evil--x', { z: 9 });

  const { buildModelInventory } = await import('../lib/models/inventory');
  const ledger = await import('../lib/models/ledger');

  const inventory = await buildModelInventory();
  const byKey = new Map(inventory.models.map((model) => [model.key, model]));
  const store = (kind: string) => inventory.stores.find((entry) => entry.store === kind)!;

  const whisper = byKey.get('hf:org/whisper');
  assert(whisper, 'HF repo with org was not found.');
  assert(whisper.locations.length === 2, 'Shared and app-private copies were not merged into one model.');
  const sharedWhisper = whisper.locations.find((location) => location.scope === 'shared')!;
  assert(sharedWhisper.sizeBytes === 1500, `HF size double-counted snapshot symlinks (${sharedWhisper.sizeBytes}).`);
  assert(sharedWhisper.incompleteBytes === 70, 'Unfinished HF download bytes were not reported.');
  assert(whisper.duplicateBytes === 1500, `Duplicate bytes wrong (${whisper.duplicateBytes}).`);
  assert(whisper.claim === 'claimed' && whisper.consumers.some((c) => c.kind === 'app' && c.id === 'shorts'),
    'The app owning a private copy was not recorded as a consumer.');
  assert(byKey.has('hf:gpt2'), 'HF repo without an org was not found.');
  assert(!byKey.has('hf:evil/x'), 'An app dir with an unsafe name was scanned.');
  assert(store('hf').totalBytes === 1500 + 70 + 42, `HF store total wrong (${store('hf').totalBytes}).`);

  const qwen = byKey.get('ollama:qwen2.5:7b');
  assert(qwen && qwen.locations.length === 2, 'Shared and private Ollama copies were not merged.');
  assert(byKey.get('ollama:qwen2.5:latest')?.totalBytes === 3015, 'Ollama model size is not the sum of its layers.');
  assert(store('ollama').totalBytes === 3005, `Ollama blobs shared between tags were double-counted (${store('ollama').totalBytes}).`);

  const gguf = byKey.get('gguf:qwen.gguf');
  assert(gguf && gguf.locations.length === 2, 'The same GGUF in two roots was not reported as two copies of one model.');
  assert(!byKey.has('gguf:link.gguf'), 'A symlinked GGUF was followed.');

  const small = byKey.get('whisper-pt:small');
  assert(small?.consumers.some((c) => c.kind === 'feature' && c.id === 'voice-stt'), 'Feature claim for whisper small missing.');
  assert(byKey.get('hf:gpt2')?.claim === 'unclaimed', 'A model with no consumer was reported as claimed.');
  assert(inventory.totals.appPrivateBytes === 1500 + 3005, `App-private total wrong (${inventory.totals.appPrivateBytes}).`);

  // Ledger: concurrent writes are all kept.
  await Promise.all([
    ledger.registerModelConsumer('hf:gpt2', { kind: 'app', id: 'voicebox' }),
    ledger.registerModelConsumer('hf:gpt2', { kind: 'app', id: 'video-use' }),
    ledger.registerModelConsumer('ollama:qwen2.5:7b', { kind: 'app', id: 'voicebox' }),
    ledger.registerModelConsumer('hf:gpt2', { kind: 'app', id: 'voicebox' }),
  ]);
  let rows = ledger.readModelLedger();
  assert(rows['hf:gpt2']?.length === 2, 'Concurrent ledger registrations were lost or duplicated.');
  assert((await buildModelInventory()).models.find((m) => m.key === 'hf:gpt2')?.claim === 'claimed',
    'A ledger registration did not mark the model claimed.');

  // Releasing never deletes weights.
  await ledger.releaseConsumerEverywhere({ kind: 'app', id: 'voicebox' });
  rows = ledger.readModelLedger();
  assert(!rows['ollama:qwen2.5:7b'], 'Releasing the last consumer left an empty ledger row.');
  assert(rows['hf:gpt2']?.length === 1 && rows['hf:gpt2'][0].id === 'video-use', 'Release removed the wrong consumer.');
  assert(fs.existsSync(path.join(ollama, 'blobs', 'sha256-weights')), 'Releasing a consumer deleted model files.');

  // Hostile input.
  let refused = false;
  await ledger.registerModelConsumer('hf:../../etc', { kind: 'app', id: 'x' }).catch(() => { refused = true; });
  assert(refused, 'A traversal model key was accepted.');
  let badConsumer = false;
  try {
    await ledger.registerModelConsumer('hf:gpt2', { kind: 'app', id: '../x' });
  } catch {
    badConsumer = true;
  }
  assert(badConsumer, 'An unsafe consumer id was accepted.');
  fs.writeFileSync(process.env.CORTEX_MODELS_LEDGER!, JSON.stringify({
    version: 1,
    models: { 'hf:ok/model': [{ kind: 'app', id: 'fine', since: 1 }, { kind: 'root', id: 'x', since: 1 }], 'bad key': [] },
  }));
  rows = ledger.readModelLedger();
  assert(rows['hf:ok/model']?.length === 1 && !('bad key' in rows), 'Malformed ledger rows were not dropped.');

  console.log('verify-models: all checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
