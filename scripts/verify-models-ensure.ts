import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Shared model store: ensure, delete, and the mutation route guard.
 *
 * All network traffic goes to an in-process fake (Hugging Face, its CDN, an
 * Ollama server), and HOME/XDG/ledger point at a throwaway fixture. Pins down:
 *   - HF files land in huggingface_hub's exact layout (checked with the real
 *     Python library when one is found), LFS via an allowlisted CDN redirect;
 *   - an ensure of something already present makes no GET;
 *   - concurrent ensures of one model download it once;
 *   - a redirect off the allowlist, a bad digest, or a size lie leave nothing behind;
 *   - Ollama pulls go through the server and are keyed like the scanner keys them;
 *   - delete refuses claimed models without force, never touches app-private
 *     copies or LM Studio's store, and forgets ledger claims only when gone;
 *   - the DELETE guard accepts only the same-origin renderer.
 */

if (!process.env.CORTEX_MODELS_VERIFY_ROOT) {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-models-ensure-'));
  // Resolved here, while HOME is still the real one: Cortex's own voice runtime ships huggingface_hub.
  const voicePython = path.join(os.homedir(), 'Library', 'Application Support', 'Cortex', 'voice-stt', 'bin', 'python3');
  const child = spawnSync(process.execPath, [process.argv[1]], {
    stdio: 'inherit',
    env: {
      ...process.env,
      CORTEX_MODELS_VERIFY_ROOT: fixture,
      HOME: path.join(fixture, 'home'),
      ...(!process.env.CORTEX_MODELS_VERIFY_PYTHON && fs.existsSync(voicePython) ? { CORTEX_MODELS_VERIFY_PYTHON: voicePython } : {}),
    },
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

async function rejects(promise: Promise<unknown>, code: string, what: string): Promise<void> {
  let caught: any;
  await promise.then(() => undefined, (error) => { caught = error; });
  assert(caught, `${what} was accepted.`);
  assert(caught.code === code, `${what}: expected ${code}, got ${caught.code} (${caught.message}).`);
}

const sha256 = (bytes: Buffer) => crypto.createHash('sha256').update(bytes).digest('hex');
const gitSha1 = (bytes: Buffer) => crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

// ── Fake network ─────────────────────────────────────────────────────────────
const COMMIT = 'a'.repeat(40);
const config = Buffer.from('{"model_type":"whisper"}\n');
const weights = crypto.randomBytes(64 * 1024);
const gguf = crypto.randomBytes(8 * 1024);
const ollamaRoot = path.join(home, '.ollama', 'models');
const counts = { get: 0, pull: 0 };

interface HfFile { bytes: Buffer; lfs: boolean; etagOverride?: string; cdnHost?: string }
const HF_REPOS: Record<string, Record<string, HfFile>> = {
  'org/tiny': { 'config.json': { bytes: config, lfs: false }, 'weights.bin': { bytes: weights, lfs: true } },
  'org/evil': { 'weights.bin': { bytes: weights, lfs: true, cdnHost: 'evil.example.com' } },
  'org/corrupt': { 'weights.bin': { bytes: weights, lfs: true, etagOverride: sha256(Buffer.from('other')) } },
};

function reply(body: BodyInit | null, init: ResponseInit): Response {
  return new Response(body, init);
}

function writeOllamaManifest(name: string): void {
  const [model, tag] = name.split(':');
  const file = path.join(ollamaRoot, 'manifests', 'registry.ollama.ai', 'library', model, tag);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(path.join(ollamaRoot, 'blobs'), { recursive: true });
  fs.writeFileSync(path.join(ollamaRoot, 'blobs', 'sha256-w'), Buffer.alloc(300));
  fs.writeFileSync(file, JSON.stringify({ config: { size: 1 }, layers: [{ size: 300 }] }));
}

const fakeFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  const method = init.method ?? 'GET';
  if (url.hostname === '127.0.0.1' && url.port === '11434') {
    if (url.pathname === '/api/version') return reply('{"version":"0.0.0"}', { status: 200 });
    if (url.pathname === '/api/pull') {
      counts.pull += 1;
      const { model } = JSON.parse(String(init.body));
      // Like the real server: `library/` is the default namespace.
      writeOllamaManifest(String(model).replace(/^library\//, ''));
      return reply('{"status":"pulling","completed":150,"total":300}\n{"status":"success"}\n', { status: 200 });
    }
    if (url.pathname === '/api/delete') {
      const { model } = JSON.parse(String(init.body));
      const [name, tag] = model.split(':');
      fs.rmSync(path.join(ollamaRoot, 'manifests', 'registry.ollama.ai', 'library', name, tag), { force: true });
      return reply(null, { status: 200 });
    }
  }
  if (url.hostname === 'cdn-lfs.hf.co' || url.hostname === 'evil.example.com') {
    counts.get += 1;
    const [, repo, file] = /^\/([^/]+\/[^/]+)\/(.+)$/.exec(url.pathname)!;
    const bytes = HF_REPOS[repo][file].bytes;
    return reply(new Uint8Array(bytes), { status: 200, headers: { 'content-length': String(bytes.length) } });
  }
  if (url.hostname === 'huggingface.co' && url.pathname === '/org/gguf/resolve/main/tiny.gguf') {
    counts.get += 1;
    return reply(new Uint8Array(gguf), { status: 200, headers: { 'content-length': String(gguf.length) } });
  }
  if (url.hostname === 'huggingface.co' && url.pathname.startsWith('/api/resolve-cache/')) {
    // Where real HF sends small files: 200 with the true size and etag.
    const [, repo, file] = /^\/api\/resolve-cache\/models\/([^/]+\/[^/]+)\/[0-9a-f]{40}\/(.+)$/.exec(url.pathname)!;
    const entry = HF_REPOS[repo][file];
    const headers = { 'x-repo-commit': COMMIT, etag: `"${gitSha1(entry.bytes)}"`, 'content-length': String(entry.bytes.length) };
    if (method === 'HEAD') return reply(null, { status: 200, headers });
    counts.get += 1;
    return reply(new Uint8Array(entry.bytes), { status: 200, headers });
  }
  if (url.hostname === 'huggingface.co') {
    const match = /^\/(.+?\/.+?)\/resolve\/([^/]+)\/(.+)$/.exec(url.pathname);
    if (match) {
      const [, repo, , file] = match;
      const entry = HF_REPOS[repo]?.[decodeURIComponent(file)];
      if (!entry) return reply(null, { status: 404 });
      const etag = entry.etagOverride ?? (entry.lfs ? sha256(entry.bytes) : gitSha1(entry.bytes));
      if (entry.lfs) {
        const location = `https://${entry.cdnHost ?? 'cdn-lfs.hf.co'}/${repo}/${file}`;
        return reply(null, {
          status: 302,
          headers: {
            location,
            'x-repo-commit': COMMIT,
            'x-linked-etag': `"${etag}"`,
            'x-linked-size': String(entry.bytes.length),
            'content-length': '1014',
          },
        });
      }
      // Real HF: a relative 307 whose own content-length is the redirect body, not the file.
      return reply('redirecting', {
        status: 307,
        headers: {
          location: `/api/resolve-cache/models/${repo}/${COMMIT}/${file}?etag=%22${etag}%22`,
          'x-repo-commit': COMMIT,
          'x-linked-etag': `"${etag}"`,
          'content-length': '276',
        },
      });
    }
  }
  return reply(null, { status: 404 });
}) as typeof fetch;

function findPython(): string | null {
  const candidates = [
    process.env.CORTEX_MODELS_VERIFY_PYTHON,
    'python3',
  ].filter(Boolean) as string[];
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ['-c', 'import huggingface_hub'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  return null;
}

function leftoverParts(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { recursive: true }).map(String).filter((name) => name.endsWith('.part'));
}

async function main(): Promise<void> {
  const { ensureModel } = await import('../lib/models/ensure');
  const { deleteModel } = await import('../lib/models/delete');
  const ledger = await import('../lib/models/ledger');
  const { isTrustedModelsMutation } = await import('../lib/models/request-security');
  const { hfHubCacheDir } = await import('../lib/models/stores');
  const opts = { fetchImpl: fakeFetch };

  // HF: layout, CDN redirect, both digest kinds.
  const spec = { store: 'hf' as const, repo: 'org/tiny', files: ['config.json', 'weights.bin'] };
  const [first, second] = await Promise.all([
    ensureModel(spec, { kind: 'app', id: 'voicebox' }, opts),
    ensureModel(spec, { kind: 'app', id: 'video-use' }, opts),
  ]);
  assert(counts.get === 2, `Concurrent ensures downloaded ${counts.get} files instead of 2.`);
  assert(!first.alreadyPresent && second.alreadyPresent, 'The second concurrent ensure was not served from the first.');
  const repoDir = path.join(hfHubCacheDir(), 'models--org--tiny');
  assert(fs.readFileSync(path.join(repoDir, 'refs', 'main'), 'utf8') === COMMIT, 'refs/main does not hold the commit.');
  const link = path.join(repoDir, 'snapshots', COMMIT, 'weights.bin');
  assert(fs.lstatSync(link).isSymbolicLink() && fs.readlinkSync(link) === path.join('..', '..', 'blobs', sha256(weights)),
    'Snapshot file is not a relative symlink to its blob.');
  assert(fs.readFileSync(link).equals(weights), 'Snapshot content differs from the download.');
  assert(fs.existsSync(path.join(repoDir, 'blobs', gitSha1(config))), 'Small file blob is not named by its git sha1.');
  assert(ledger.readModelLedger()['hf:org/tiny']?.length === 2, 'Both consumers were not recorded.');

  const before = counts.get;
  const again = await ensureModel(spec, null, opts);
  assert(again.alreadyPresent && counts.get === before, 'Ensuring a present model downloaded again.');

  const python = findPython();
  if (python) {
    const script = [
      'import os, sys',
      'from huggingface_hub import hf_hub_download, scan_cache_dir',
      'hub = sys.argv[1]',
      "p = hf_hub_download('org/tiny', 'weights.bin', revision='main', cache_dir=hub, local_files_only=True)",
      'repo = [r for r in scan_cache_dir(hub).repos if r.repo_id == "org/tiny"][0]',
      "print(os.path.getsize(p), repo.size_on_disk, sorted(f.file_name for rev in repo.revisions for f in rev.files))",
    ].join('\n');
    const run = spawnSync(python, ['-c', script, hfHubCacheDir()], { encoding: 'utf8', env: { ...process.env, HF_HUB_OFFLINE: '1' } });
    assert(run.status === 0, `huggingface_hub could not read the store: ${run.stderr}`);
    assert(run.stdout.trim() === `${weights.length} ${weights.length + config.length} ['config.json', 'weights.bin']`,
      `huggingface_hub saw an unexpected cache: ${run.stdout.trim()}`);
    console.log(`verify-models-ensure: huggingface_hub (${python}) reads the store offline`);
  } else {
    console.log('verify-models-ensure: no Python with huggingface_hub; skipped the library cross-check');
  }

  // Hostile downloads leave nothing behind.
  await rejects(ensureModel({ store: 'hf', repo: 'org/evil', files: ['weights.bin'] }, null, opts), 'download_host_rejected', 'An off-allowlist CDN redirect');
  await rejects(ensureModel({ store: 'hf', repo: 'org/corrupt', files: ['weights.bin'] }, null, opts), 'download_digest_mismatch', 'A digest mismatch');
  assert(leftoverParts(hfHubCacheDir()).length === 0, 'A failed download left a .part file.');
  assert(!fs.existsSync(path.join(hfHubCacheDir(), 'models--org--corrupt', 'snapshots')), 'A failed download created a snapshot.');
  await rejects(ensureModel({ store: 'hf', repo: '../etc', files: ['x'] }, null, opts), 'hf_repo_invalid', 'A traversal repo id');
  await rejects(ensureModel({ store: 'hf', repo: 'org/tiny', files: ['../../x'] }, null, opts), 'hf_file_invalid', 'A traversal file path');

  // Loose file store.
  const ggufSpec = {
    store: 'gguf' as const,
    url: 'https://huggingface.co/org/gguf/resolve/main/tiny.gguf',
    fileName: 'tiny.gguf',
    sha256: sha256(gguf),
    bytes: gguf.length,
  };
  await rejects(ensureModel({ ...ggufSpec, sha256: sha256(Buffer.from('x')) }, null, opts), 'download_digest_mismatch', 'A GGUF with the wrong sha256');
  const ggufResult = await ensureModel(ggufSpec, null, opts);
  assert(fs.readFileSync(ggufResult.path).equals(gguf), 'GGUF did not land in the store.');
  await rejects(ensureModel({ ...ggufSpec, url: 'https://example.com/tiny.gguf', fileName: 'other.gguf' }, null, opts),
    'download_host_rejected', 'A GGUF from an unlisted host');
  await rejects(ensureModel({ ...ggufSpec, fileName: '../x.gguf' }, null, opts), 'spec_invalid', 'A traversal GGUF name');

  // Ollama through the server; key matches the scanner's.
  const pulled = await ensureModel({ store: 'ollama', name: 'library/qwen2.5:7b' }, { kind: 'app', id: 'openshorts' }, opts);
  assert(pulled.key === 'ollama:qwen2.5:7b' && counts.pull === 1, 'Ollama pull key or count is wrong.');
  await ensureModel({ store: 'ollama', name: 'qwen2.5:7b' }, null, opts);
  assert(counts.pull === 1, 'A present Ollama model was pulled again.');

  // Delete policy.
  const { ModelInUseError } = await import('../lib/models/delete');
  let inUse: unknown;
  await deleteModel('hf:org/tiny').catch((error) => { inUse = error; });
  assert(inUse instanceof ModelInUseError && inUse.consumers.length === 2, 'A claimed model was deleted without force.');
  assert(fs.existsSync(repoDir), 'A refused delete removed files.');
  const forced = await deleteModel('hf:org/tiny', { force: true });
  assert(!fs.existsSync(repoDir) && forced.freedBytes === weights.length + config.length, 'Forced delete did not remove the repo.');
  assert(!ledger.readModelLedger()['hf:org/tiny'], 'Deleted model kept its ledger claims.');

  await ledger.releaseModelConsumer('ollama:qwen2.5:7b', { kind: 'app', id: 'openshorts' });
  await deleteModel('ollama:qwen2.5:7b', opts);
  assert(!fs.existsSync(path.join(ollamaRoot, 'manifests', 'registry.ollama.ai', 'library', 'qwen2.5', '7b')), 'Ollama delete did not go through the server.');

  // App-private copies stay; LM Studio's store is refused.
  const privateHub = path.join(process.env.CORTEX_APPS_ROOT!, 'shorts', 'data', 'hub', 'models--org--private', 'blobs');
  fs.mkdirSync(privateHub, { recursive: true });
  fs.writeFileSync(path.join(privateHub, 'b'), Buffer.alloc(10));
  await rejects(deleteModel('hf:org/private', { force: true }), 'delete_nothing_shared', 'Deleting an app-private-only model');
  assert(fs.existsSync(path.join(privateHub, 'b')), 'An app-private copy was deleted.');
  const lmFile = path.join(home, '.lmstudio', 'models', 'pub', 'repo', 'lm.gguf');
  fs.mkdirSync(path.dirname(lmFile), { recursive: true });
  fs.writeFileSync(lmFile, Buffer.alloc(10));
  await rejects(deleteModel('gguf:lm.gguf'), 'delete_path_rejected', "Deleting from LM Studio's store");
  assert(fs.existsSync(lmFile), "LM Studio's file was deleted.");
  await rejects(deleteModel('hf:not/there'), 'model_not_found', 'Deleting a missing model');

  // Route guard.
  const request = (headers: Record<string, string>) => new Request('http://127.0.0.1:3000/api/models', { method: 'DELETE', headers });
  const good = { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000', 'x-cortex-models': '1', 'sec-fetch-site': 'same-origin' };
  assert(isTrustedModelsMutation(request(good)), 'The renderer was refused.');
  assert(!isTrustedModelsMutation(request({ ...good, 'x-cortex-models': '' })), 'A request without the intent header was trusted.');
  assert(!isTrustedModelsMutation(request({ ...good, origin: 'https://evil.example.com' })), 'A cross-origin request was trusted.');
  assert(!isTrustedModelsMutation(request({ ...good, 'sec-fetch-site': 'cross-site' })), 'A cross-site fetch was trusted.');
  assert(!isTrustedModelsMutation(request({ ...good, host: 'evil.example.com', origin: 'http://evil.example.com' })), 'A non-loopback host was trusted.');

  console.log('verify-models-ensure: all checks passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
