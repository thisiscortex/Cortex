import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(process.cwd(), 'public', 'default-perspectives');
const registryFile = path.join(root, 'profiles.json');
const avatarDir = path.join(root, 'avatars');
const MAX_BYTES = 1024 * 1024;
const SOURCE_HOST = 'brains.ceo';

type Registry = {
  schemaVersion: number;
  source: { repository: string; commit: string };
  perspectives: Array<{ manifest: { id: string; avatarFile?: string; avatarVersion?: number } }>;
};

function avatarType(bytes: Uint8Array): { extension: 'jpg' | 'png' | 'webp'; mimeType: string } | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { extension: 'jpg', mimeType: 'image/jpeg' };
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return { extension: 'png', mimeType: 'image/png' };
  if (Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF' && Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP') {
    return { extension: 'webp', mimeType: 'image/webp' };
  }
  return null;
}

const registry = JSON.parse(fs.readFileSync(registryFile, 'utf8')) as Registry;
assert.equal(registry.schemaVersion, 1);
assert.equal(registry.perspectives.length, 68);
fs.mkdirSync(avatarDir, { recursive: true });

const avatars = [];
for (const entry of registry.perspectives) {
  assert(entry.manifest.id.startsWith('brain-'));
  const slug = entry.manifest.id.slice('brain-'.length);
  const sourceUrl = new URL(`/media/${slug}/photo.jpg`, `https://${SOURCE_HOST}`);
  const response = await fetch(sourceUrl, { redirect: 'error', headers: { 'User-Agent': 'Cortex-Perspective-Importer/1.0' } });
  assert.equal(response.status, 200, `Avatar fetch failed for ${slug}: ${response.status}`);
  assert.equal(new URL(response.url).hostname, SOURCE_HOST, `Avatar redirected away from ${SOURCE_HOST}.`);
  const contentLength = Number(response.headers.get('content-length'));
  assert(!Number.isFinite(contentLength) || contentLength <= MAX_BYTES, `Avatar is too large for ${slug}.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  assert(bytes.length > 0 && bytes.length <= MAX_BYTES, `Avatar is empty or too large for ${slug}.`);
  const type = avatarType(bytes);
  assert(type, `Avatar has an unsupported file signature for ${slug}.`);
  const file = `${slug}.${type.extension}`;
  fs.writeFileSync(path.join(avatarDir, file), bytes);
  entry.manifest.avatarFile = `avatar.${type.extension}`;
  entry.manifest.avatarVersion = 1;
  avatars.push({
    id: entry.manifest.id,
    file: `avatars/${file}`,
    sourceUrl: sourceUrl.toString(),
    mimeType: type.mimeType,
    bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex'),
  });
}

for (const file of fs.readdirSync(avatarDir)) {
  if (!avatars.some((avatar) => path.basename(avatar.file) === file)) fs.unlinkSync(path.join(avatarDir, file));
}
fs.writeFileSync(registryFile, `${JSON.stringify(registry, null, 2)}\n`);
fs.writeFileSync(path.join(root, 'avatars.json'), `${JSON.stringify({
  schemaVersion: 1,
  source: { repository: registry.source.repository, commit: registry.source.commit, host: SOURCE_HOST },
  avatars,
}, null, 2)}\n`);
console.log(`Imported ${avatars.length} default Perspective avatars from ${SOURCE_HOST}.`);
