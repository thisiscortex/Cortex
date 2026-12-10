import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * llama.cpp reusing GGUF bytes already on disk (phase 3 of the shared store).
 *
 * Fixture HOME/XDG/ledger, fake Hugging Face. Pins down:
 *   - a GGUF in the HF cache, in an Ollama `hf.co/...` pull, or in LM Studio's
 *     store is hard-linked into ~/models (same inode) with no download;
 *   - an Ollama blob whose digest disagrees with Hugging Face is not reused,
 *     and offline an exact `hf.co/<repo>:<quant>` blob with a GGUF header is;
 *   - nothing on disk → one verified download into the HF cache, then linked;
 *   - the inventory counts linked bytes once, and deleting the HF repo reports
 *     no freed bytes while llama.cpp's linked file keeps working;
 *   - claims land in the ledger for every store the bytes came from.
 */

if (!process.env.CORTEX_MODELS_VERIFY_ROOT) {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-models-gguf-'));
  const child = spawnSync(process.execPath, [process.argv[1]], {
    stdio: 'inherit',
    env: { ...process.env, CORTEX_MODELS_VERIFY_ROOT: fixture, HOME: path.join(fixture, 'home') },
  });
  fs.rmSync(fixture, { recursive: true, force: true });
  process.exit(child.status ?? 1);
}

const root = process.env.CORTEX_MODELS_VERIFY_ROOT;
const home = path.join(root, 'home');
assert(os.homedir() === home, 'Fixture HOME did not take effect.');
process.env.XDG_CACHE_HOME = path.join(home, '.cache');
process.env.CORTEX_DATA_DIR = path.join(root, 'data');
process.env.CORTEX_APPS_ROOT = path.join(root, 'data', 'appstore');
process.env.CORTEX_MODELS_LEDGER = path.join(root, 'data', 'models-ledger.json');
for (const name of ['HF_HOME', 'HF_HUB_CACHE', 'HUGGINGFACE_HUB_CACHE', 'OLLAMA_MODELS', 'OLLAMA_HOST', 'CORTEX_MODELS_DIR']) delete process.env[name];

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const sha256 = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex');
const gguf = (size: number) => Buffer.concat([Buffer.from('GGUF'), crypto.randomBytes(size)]);
const COMMIT = 'b'.repeat(40);
const counts = { get: 0 };
// Read through a function so earlier assertions cannot narrow the count's type.
const downloads = (): number => counts.get;

// Bytes Hugging Face would serve for each fixture repo's GGUF.
const REMOTE: Record<string, Buffer> = {};

const fakeFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.hostname === '127.0.0.1' && url.port === '11434') {
    if (url.pathname === '/api/version') return new Response('{"version":"0"}', { status: 200 });
    if (url.pathname === '/api/delete') {
      // Like Ollama: drop the manifest and its now-unreferenced blob.
      const tagFile = path.join(process.env.HOME!, '.ollama', 'models', 'manifests', 'hf.co', 'pub', 'InOllama-GGUF', 'q4_k_m');
      const layer = JSON.parse(fs.readFileSync(tagFile, 'utf8')).layers[0].digest.slice('sha256:'.length);
      fs.rmSync(tagFile);
      fs.rmSync(path.join(process.env.HOME!, '.ollama', 'models', 'blobs', `sha256-${layer}`));
      return new Response(null, { status: 200 });
    }
  }
  if (url.hostname === 'cdn-lfs.hf.co') {
    counts.get += 1;
    const bytes = REMOTE[url.pathname.slice(1)];
    return new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-length': String(bytes.length) } });
  }
  const match = /^\/(.+?\/.+?)\/resolve\/[^/]+\/(.+)$/.exec(url.pathname);
  if (url.hostname === 'huggingface.co' && match) {
    const key = `${match[1]}/${match[2]}`;
    const bytes = REMOTE[key];
    if (!bytes) return new Response(null, { status: 404 });
    if (process.env.FAKE_HF_OFFLINE === '1') throw new TypeError('fetch failed');
    return new Response(null, {
      status: 302,
      headers: {
        location: `https://cdn-lfs.hf.co/${key}`,
        'x-repo-commit': COMMIT,
        'x-linked-etag': `"${sha256(bytes)}"`,
        'x-linked-size': String(bytes.length),
      },
    });
  }
  return new Response(null, { status: 404 });
}) as typeof fetch;

function write(file: string, bytes: Buffer | string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
}

function sameInode(a: string, b: string): boolean {
  const left = fs.statSync(a);
  const right = fs.statSync(b);
  return left.ino === right.ino && left.dev === right.dev;
}

async function main(): Promise<void> {
  const { provideGgufForLlamaCpp, ggufSourceFromUrl } = await import('../lib/models/gguf-reuse');
  const { buildModelInventory } = await import('../lib/models/inventory');
  const { deleteModel } = await import('../lib/models/delete');
  const { readModelLedger } = await import('../lib/models/ledger');
  const { hfHubCacheDir, ollamaModelsDir } = await import('../lib/models/stores');
  const models = path.join(home, 'models');
  const provide = (url: string, fileName: string) => provideGgufForLlamaCpp({
    source: ggufSourceFromUrl(url)!,
    targetPath: path.join(models, fileName),
    fetchImpl: fakeFetch,
  });

  assert(!ggufSourceFromUrl('https://example.com/a/b/resolve/main/x.gguf'), 'A non-HF URL was accepted.');
  assert(!ggufSourceFromUrl('https://huggingface.co/a/b/resolve/main/x.bin'), 'A non-GGUF file was accepted.');

  // 1. Already in the HF cache.
  const hfBytes = gguf(4000);
  const hfRepo = path.join(hfHubCacheDir(), 'models--pub--InCache-GGUF');
  write(path.join(hfRepo, 'blobs', sha256(hfBytes)), hfBytes);
  fs.mkdirSync(path.join(hfRepo, 'snapshots', COMMIT), { recursive: true });
  fs.symlinkSync(path.join('..', '..', 'blobs', sha256(hfBytes)), path.join(hfRepo, 'snapshots', COMMIT, 'InCache-Q4_K_M.gguf'));
  const fromHf = await provide('https://huggingface.co/pub/InCache-GGUF/resolve/main/InCache-Q4_K_M.gguf', 'InCache-Q4_K_M.gguf');
  assert(fromHf?.origin === 'hf-cache' && downloads() === 0, 'An HF-cached GGUF was not reused.');
  assert(sameInode(path.join(models, 'InCache-Q4_K_M.gguf'), path.join(hfRepo, 'blobs', sha256(hfBytes))), 'The HF reuse is not a hard link.');

  // 2. In Ollama as hf.co/<repo>:<quant> (tag case differs), digest agrees with HF.
  const ollamaBytes = gguf(5000);
  REMOTE['pub/InOllama-GGUF/InOllama-Q4_K_M.gguf'] = ollamaBytes;
  const blob = path.join(ollamaModelsDir(), 'blobs', `sha256-${sha256(ollamaBytes)}`);
  write(blob, ollamaBytes);
  write(path.join(ollamaModelsDir(), 'manifests', 'hf.co', 'pub', 'InOllama-GGUF', 'q4_k_m'), JSON.stringify({
    config: { size: 1 },
    layers: [{ mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${sha256(ollamaBytes)}`, size: ollamaBytes.length }],
  }));
  const fromOllama = await provide('https://huggingface.co/pub/InOllama-GGUF/resolve/main/InOllama-Q4_K_M.gguf', 'InOllama-Q4_K_M.gguf');
  assert(fromOllama?.origin === 'ollama' && downloads() === 0, 'A matching Ollama blob was not reused.');
  assert(sameInode(path.join(models, 'InOllama-Q4_K_M.gguf'), blob), 'The Ollama reuse is not a hard link.');
  assert(readModelLedger()['ollama:hf.co/pub/InOllama-GGUF:q4_k_m']?.[0]?.id === 'local-llm', 'The Ollama model was not claimed under its real tag.');

  // 3. Ollama blob that disagrees with HF → not reused, downloaded instead.
  const staleBytes = gguf(3000);
  const freshBytes = gguf(3000);
  REMOTE['pub/Stale-GGUF/Stale-Q8_0.gguf'] = freshBytes;
  write(path.join(ollamaModelsDir(), 'blobs', `sha256-${sha256(staleBytes)}`), staleBytes);
  write(path.join(ollamaModelsDir(), 'manifests', 'hf.co', 'pub', 'Stale-GGUF', 'Q8_0'), JSON.stringify({
    layers: [{ mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${sha256(staleBytes)}` }],
  }));
  const stale = await provide('https://huggingface.co/pub/Stale-GGUF/resolve/main/Stale-Q8_0.gguf', 'Stale-Q8_0.gguf');
  assert(stale?.origin === 'download' && downloads() === 1, 'A mismatched Ollama blob was reused.');
  assert(fs.readFileSync(path.join(models, 'Stale-Q8_0.gguf')).equals(freshBytes), 'The downloaded GGUF has the wrong bytes.');

  // 4. Offline: the exact hf.co name with a GGUF header is accepted.
  const offlineBytes = gguf(2000);
  REMOTE['pub/Offline-GGUF/Offline-Q4_0.gguf'] = offlineBytes;
  write(path.join(ollamaModelsDir(), 'blobs', `sha256-${sha256(offlineBytes)}`), offlineBytes);
  write(path.join(ollamaModelsDir(), 'manifests', 'hf.co', 'pub', 'Offline-GGUF', 'Q4_0'), JSON.stringify({
    layers: [{ mediaType: 'application/vnd.ollama.image.model', digest: `sha256:${sha256(offlineBytes)}` }],
  }));
  process.env.FAKE_HF_OFFLINE = '1';
  const offline = await provide('https://huggingface.co/pub/Offline-GGUF/resolve/main/Offline-Q4_0.gguf', 'Offline-Q4_0.gguf');
  delete process.env.FAKE_HF_OFFLINE;
  assert(offline?.origin === 'ollama', 'An offline exact-name Ollama GGUF was not reused.');

  // 5. LM Studio's store.
  const lmBytes = gguf(1500);
  const lmFile = path.join(home, '.lmstudio', 'models', 'pub', 'InLm-GGUF', 'InLm-Q4_K_M.gguf');
  write(lmFile, lmBytes);
  const fromLm = await provide('https://huggingface.co/pub/InLm-GGUF/resolve/main/InLm-Q4_K_M.gguf', 'InLm-Q4_K_M.gguf');
  assert(fromLm?.origin === 'lmstudio' && sameInode(path.join(models, 'InLm-Q4_K_M.gguf'), lmFile), 'LM Studio GGUF was not reused by link.');
  assert(downloads() === 1, 'A reuse made a download.');

  // Inventory counts linked bytes once.
  const inventory = await buildModelInventory();
  const entry = (key: string) => inventory.models.find((model) => model.key === key);
  const linkedGguf = entry('gguf:incache-q4_k_m.gguf');
  assert(linkedGguf?.locations[0].linked && linkedGguf.totalBytes === 0, 'A hard-linked GGUF was counted as extra disk.');
  const ggufStore = inventory.stores.find((store) => store.store === 'gguf')!;
  assert(ggufStore.totalBytes === 0, `GGUF store double-counted linked files (${ggufStore.totalBytes}).`);
  assert(entry('hf:pub/InCache-GGUF')?.totalBytes === hfBytes.length, 'The HF copy of the linked GGUF lost its size.');

  // Deleting the HF repo frees nothing while llama.cpp's link holds the bytes.
  const deleted = await deleteModel('hf:pub/InCache-GGUF', { force: true });
  assert(deleted.freedBytes === 0, `Deleting a hard-linked HF blob claimed ${deleted.freedBytes} freed bytes.`);
  assert(fs.readFileSync(path.join(models, 'InCache-Q4_K_M.gguf')).equals(hfBytes), "llama.cpp's linked GGUF broke when the HF repo was deleted.");

  // Same for an Ollama model whose GGUF llama.cpp links.
  const ollamaDeleted = await deleteModel('ollama:hf.co/pub/InOllama-GGUF:q4_k_m', { force: true, fetchImpl: fakeFetch });
  assert(ollamaDeleted.freedBytes === 0, `Deleting a hard-linked Ollama model claimed ${ollamaDeleted.freedBytes} freed bytes.`);
  assert(fs.readFileSync(path.join(models, 'InOllama-Q4_K_M.gguf')).equals(ollamaBytes), "llama.cpp's linked GGUF broke when Ollama deleted the model.");

  console.log('verify-models-gguf-reuse: all checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
