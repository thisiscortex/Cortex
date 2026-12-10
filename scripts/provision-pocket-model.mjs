/**
 * Materialize Pocket's separate release-model asset without tracking a 219 MB
 * binary in Git. Local developers reuse an already verified cache; CI uses an
 * HF_TOKEN that has accepted Kyutai's model-access conditions. Every source is
 * checksum-verified before it becomes a release-asset input.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';

export const POCKET_MODEL_VERSION = '39592ff23c9ef80098bb74895d104c26275fe2c9';
export const POCKET_MODEL_SHA256 = '473f47d99560bd50eb8b4509d3cacfe7f316ab20bdca86505403a2e6a936a6e9';
export const POCKET_MODEL_BYTES = 219_029_196;
export const POCKET_TOKENIZER_VERSION = 'd29db7978e464fb90cb3359ee0c69a273b9142cc';
export const POCKET_TOKENIZER_SHA256 = 'd461765ae179566678c93091c5fa6f2984c31bbe990bf1aa62d92c64d91bc3f6';
export const POCKET_TOKENIZER_BYTES = 59_339;
export const POCKET_RELEASE_ASSET = 'Pocket-English-model.tar.gz';

const localCache = path.join(os.homedir(), '.cortex-ai-sessions-w3i', 'voice-tts', 'pocket-cache', 'hub');

const assets = [
  {
    name: 'model.safetensors',
    env: 'CORTEX_POCKET_TTS_MODEL_SOURCE',
    sha256: POCKET_MODEL_SHA256,
    bytes: POCKET_MODEL_BYTES,
    local: path.join(localCache, 'models--kyutai--pocket-tts', 'blobs', POCKET_MODEL_SHA256),
    url: `https://huggingface.co/kyutai/pocket-tts/resolve/${POCKET_MODEL_VERSION}/languages/english/model.safetensors`,
  },
  {
    name: 'tokenizer.model',
    env: 'CORTEX_POCKET_TTS_TOKENIZER_SOURCE',
    sha256: POCKET_TOKENIZER_SHA256,
    bytes: POCKET_TOKENIZER_BYTES,
    local: path.join(localCache, 'models--kyutai--pocket-tts-without-voice-cloning', 'blobs', POCKET_TOKENIZER_SHA256),
    url: `https://huggingface.co/kyutai/pocket-tts-without-voice-cloning/resolve/${POCKET_TOKENIZER_VERSION}/languages/english/tokenizer.model`,
  },
];

function digest(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const source = createReadStream(file);
    source.on('data', (chunk) => hash.update(chunk));
    source.on('error', reject);
    source.on('end', () => resolve(hash.digest('hex')));
  });
}

async function valid(file, asset) {
  try {
    return statSync(file).size === asset.bytes && await digest(file) === asset.sha256;
  } catch {
    return false;
  }
}

async function download(asset, destination) {
  const token = process.env.HF_TOKEN || process.env.HUGGINGFACE_HUB_TOKEN;
  if (!token) {
    throw new Error(
      `Missing ${asset.name}: set ${asset.env} to a verified local file or configure HF_TOKEN for the release build.`,
    );
  }
  const response = await fetch(asset.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok || !response.body) {
    throw new Error(`Could not download Pocket ${asset.name}: HTTP ${response.status}. Confirm HF_TOKEN has accepted Kyutai model access.`);
  }
  await pipeline(Readable.fromWeb(response.body), createWriteStream(destination, { mode: 0o644 }));
}

async function provision(asset, directory) {
  const destination = path.join(directory, asset.name);
  if (await valid(destination, asset)) return destination;
  try { unlinkSync(destination); } catch { /* absent or not yet materialized */ }
  const temporary = path.join(directory, `.${asset.name}.${process.pid}.tmp`);
  try {
    const configured = process.env[asset.env];
    const source = configured || asset.local;
    if (source && await valid(source, asset)) {
      await pipeline(createReadStream(source), createWriteStream(temporary, { mode: 0o644 }));
    } else {
      await download(asset, temporary);
    }
    if (!(await valid(temporary, asset))) {
      throw new Error(`Pocket ${asset.name} failed checksum verification.`);
    }
    renameSync(temporary, destination);
    return destination;
  } finally {
    try { unlinkSync(temporary); } catch { /* atomically renamed or never created */ }
  }
}

export async function ensureReleasePocketModel({ root = process.cwd() } = {}) {
  const directory = path.join(root, 'scripts', 'voice-assets', 'pocket-model');
  mkdirSync(directory, { recursive: true, mode: 0o755 });
  for (const asset of assets) await provision(asset, directory);
  return directory;
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  const directory = await ensureReleasePocketModel();
  console.log(`Pocket release model verified: ${directory}`);
}
