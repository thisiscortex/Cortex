const { randomUUID, createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const tar = require('tar');

const execFileAsync = promisify(execFile);
const MODEL_RELEASE_URL = 'https://github.com/thisiscortex/pocket-tts-model-weight-dist/releases/download/pocket-tts-v2.1.0-english-1/Pocket-English-model.tar.gz';
const MODEL_RELEASE_BYTES = 174919339;
const MODEL_RELEASE_SHA256 = 'f860e83a96349ea3d7cae1be278cc13af45a88f4be65eab2157d0030bb089dea';
const MODEL_FILES = Object.freeze({
  'model.safetensors': '473f47d99560bd50eb8b4509d3cacfe7f316ab20bdca86505403a2e6a936a6e9',
  'tokenizer.model': 'd461765ae179566678c93091c5fa6f2984c31bbe990bf1aa62d92c64d91bc3f6',
});
const JARVIS_SHA256 = '3df5a2355cb6fa1fda5408d9099000ea966b741730ee320f6e6aadd4d7df75e5';

async function sha256(file) {
  const digest = createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => digest.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return digest.digest('hex');
}

async function modelReady(root) {
  for (const [name, expected] of Object.entries(MODEL_FILES)) {
    const file = path.join(root, name);
    try {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || await sha256(file) !== expected) return false;
    } catch { return false; }
  }
  return true;
}

function allowedModelReleaseUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (
      url.hostname === 'github.com' && url.pathname.startsWith('/thisiscortex/pocket-tts-model-weight-dist/releases/download/')
      || ['release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(url.hostname)
    );
  } catch { return false; }
}

/** Qualify one app-bundled Jarvis profile and the separate public Pocket model. */
async function provisionPocketVoice(runtime, options = {}) {
  const root = options.root || path.join(os.homedir(), '.cortex-ai-sessions-w3i', 'voice-tts');
  const bundledAssets = options.bundledAssets;
  if (!bundledAssets || !path.isAbsolute(bundledAssets)) throw new Error('A fixed bundled voice asset directory is required');
  const bundledState = path.join(bundledAssets, 'jarvis-pocket.safetensors');
  const sourceStat = fs.lstatSync(bundledState);
  if (!sourceStat.isFile() || sourceStat.isSymbolicLink() || await sha256(bundledState) !== JARVIS_SHA256) {
    throw new Error('Bundled Jarvis voice identity did not match this Cortex build');
  }
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  const rootStat = fs.lstatSync(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()
    || (typeof process.getuid === 'function' && rootStat.uid !== process.getuid())) {
    throw new Error('Pocket runtime root has an unsafe owner or type');
  }
  const modelRoot = path.join(root, 'pocket-model');
  const profile = path.join(root, 'profiles', 'jarvis', 'pocket.safetensors');
  for (const directory of [modelRoot, path.join(root, 'profiles'), path.dirname(profile)]) {
    if (!fs.existsSync(directory)) continue;
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Pocket model/profile directory has an unsafe type');
  }
  const scratch = path.join(root, `.model-staging-${randomUUID()}`);
  const downloaded = path.join(scratch, 'pocket-model.tar.gz');
  const candidate = path.join(scratch, 'model');
  let backup = null;
  fs.mkdirSync(candidate, { recursive: true, mode: 0o700 });
  try {
    if (!(await modelReady(modelRoot))) {
      const response = await (options.fetchImpl || fetch)(MODEL_RELEASE_URL, { redirect: 'follow', signal: options.signal });
      if (!response.ok || !response.body || !allowedModelReleaseUrl(response.url)) {
        throw new Error('Pocket model release is unavailable from its reviewed repository');
      }
      let received = 0;
      let lastReported = 0;
      const digest = createHash('sha256');
      await pipeline(
        Readable.fromWeb(response.body),
        new Transform({ transform(chunk, _encoding, callback) {
          received += chunk.length;
          if (received > MODEL_RELEASE_BYTES) return callback(new Error('Pocket model archive exceeded its pinned size'));
          digest.update(chunk);
          if (received - lastReported >= 1024 * 1024 || received === MODEL_RELEASE_BYTES) {
            lastReported = received;
            options.onProgress?.({ stage: 'model_download', component: 'tts', receivedBytes: received, totalBytes: MODEL_RELEASE_BYTES });
          }
          callback(null, chunk);
        } }),
        fs.createWriteStream(downloaded, { flags: 'wx', mode: 0o600 }),
      );
      if (received !== MODEL_RELEASE_BYTES || digest.digest('hex') !== MODEL_RELEASE_SHA256) {
        throw new Error('Pocket model archive failed exact byte and SHA-256 verification');
      }
      const seen = new Set();
      await tar.t({ file: downloaded, strict: true, onReadEntry(entry) {
        const name = String(entry.path || '').replace(/^\.\//, '').replace(/\/+$/, '');
        // The existing macOS model release carries two AppleDouble metadata
        // sidecars. They contain no weights and are ignored during extraction.
        if (name.startsWith('._') && Object.hasOwn(MODEL_FILES, name.slice(2))
          && entry.type === 'File' && entry.size <= 1024) return;
        if (entry.type !== 'File' || !Object.hasOwn(MODEL_FILES, name) || seen.has(name)) {
          throw new Error('Pocket model archive has unexpected contents');
        }
        seen.add(name);
      } });
      if (seen.size !== 2) throw new Error('Pocket model archive is incomplete');
      await tar.x({ file: downloaded, cwd: candidate, strict: true, preservePaths: false,
        filter: (name) => !path.posix.basename(name).startsWith('._') });
      options.onProgress?.({ stage: 'model_verify', component: 'tts' });
      if (!(await modelReady(candidate))) throw new Error('Pocket model file hashes did not match');
      if (fs.existsSync(modelRoot)) {
        if (fs.lstatSync(modelRoot).isSymbolicLink()) throw new Error('Pocket model root must not be a symlink');
        backup = path.join(root, `.model-backup-${randomUUID()}`);
        fs.renameSync(modelRoot, backup);
      }
      try { fs.renameSync(candidate, modelRoot); }
      catch (error) { if (backup) fs.renameSync(backup, modelRoot); throw error; }
    }
    options.onProgress?.({ stage: 'profile_verify', component: 'tts' });
    const profileDir = path.dirname(profile);
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    if (fs.existsSync(profile) && (fs.lstatSync(profile).isSymbolicLink() || await sha256(profile) !== JARVIS_SHA256)) {
      throw new Error('Existing Jarvis voice profile differs; it was preserved');
    }
    const configDir = runtime.assetsDir || path.join(runtime.root, 'runtime', 'voice-assets');
    await execFileAsync(runtime.python, [runtime.script, '--prepare', '--check'], {
      env: {
        ...process.env,
        HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1', PYTHONDONTWRITEBYTECODE: '1',
        CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR: configDir,
        CORTEX_VOICE_TTS_POCKET_BUNDLED_STATE: bundledState,
        CORTEX_VOICE_TTS_POCKET_MODEL_DIR: modelRoot,
        CORTEX_VOICE_TTS_POCKET_STATE: profile,
      },
      timeout: 120_000,
      maxBuffer: 16 * 1024,
    }).catch(() => { throw new Error('Pocket model and voice profile failed their offline PCM check'); });
    options.onProgress?.({ stage: 'ready', component: 'tts' });
    if (backup) fs.rmSync(backup, { recursive: true, force: true });
    return { state: 'ready' };
  } catch (error) {
    if (backup && fs.existsSync(backup)) {
      if (fs.existsSync(modelRoot)) fs.rmSync(modelRoot, { recursive: true, force: true });
      fs.renameSync(backup, modelRoot);
    }
    throw error;
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

module.exports = { MODEL_RELEASE_BYTES, MODEL_RELEASE_SHA256, allowedModelReleaseUrl, modelReady, provisionPocketVoice };
