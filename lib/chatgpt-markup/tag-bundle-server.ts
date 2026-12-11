import { execFile } from 'node:child_process';
import { createPublicKey, verify } from 'node:crypto';
import path from 'node:path';
import { promisify } from 'node:util';
import { atomicWriteJson, readBoundedFile } from '../appstore/fs';
import { ghEnv } from '../builder/gh-cli';
import { CORTEX_DATA_DIR, findGhBin } from '../paths';
import { parseTagBundle, type TagBundle } from './tag-aliases';

const maxBytes = 32_768;
const cache = path.join(CORTEX_DATA_DIR, 'chatgpt-markdown', 'tag-bundle.json');
const publicKey = createPublicKey({ key: Buffer.from('MCowBQYDK2VwAyEAjrBOh8ZI4magiD5BDt5+p3p+/XkCQOH/z6aSGiRm0+E=', 'base64'), format: 'der', type: 'spki' });
const exec = promisify(execFile);
let startupLoad: Promise<TagBundle | null> | undefined;

export function verifySignedTagBundle(envelope: unknown, key = publicKey): TagBundle {
  const item = envelope as { payload?: unknown; signature?: unknown } | null;
  if (!item || typeof item.payload !== 'string' || item.payload.length > maxBytes ||
    typeof item.signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(item.signature) ||
    !verify(null, Buffer.from(item.payload), key, Buffer.from(item.signature, 'base64url'))) {
    throw new Error('Invalid ChatGPT tag bundle signature');
  }
  return parseTagBundle(JSON.parse(item.payload));
}

async function readRemote(): Promise<string> {
  const hosted = process.env.CORTEX_CHATGPT_TAG_BUNDLE_URL;
  if (hosted) {
    const url = new URL(hosted);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid bundle URL');
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000), redirect: 'error', cache: 'no-store' });
    if (!response.ok || !response.body) throw new Error('Bundle download failed');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) throw new Error('Bundle too large');
        chunks.push(value);
      }
      return Buffer.concat(chunks).toString('utf8');
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  const result = await exec(findGhBin(), ['api', '--hostname', 'github.com', '-H',
    'Accept: application/vnd.github.raw+json',
    'repos/thisiscortex/cortex-markdown/contents/bundles/chatgpt-tags.json?ref=main'],
  { encoding: 'utf8', env: ghEnv(), timeout: 8_000, maxBuffer: maxBytes, windowsHide: true });
  return result.stdout;
}

async function loadTagBundle(): Promise<TagBundle | null> {
  let active: TagBundle | null = null;
  try {
    active = verifySignedTagBundle(JSON.parse(readBoundedFile(cache, maxBytes)?.toString('utf8') ?? 'null'));
  } catch { /* No valid cached bundle. Built-in tags remain available. */ }
  try {
    const envelope: unknown = JSON.parse(await readRemote());
    const candidate = verifySignedTagBundle(envelope);
    if (!active || candidate.version > active.version) {
      atomicWriteJson(cache, envelope);
      active = candidate;
    }
  } catch { /* Keep the last verified bundle after download or cache errors. */ }
  return active;
}

export function loadTagBundleOnce() {
  startupLoad ??= loadTagBundle();
  return startupLoad;
}
