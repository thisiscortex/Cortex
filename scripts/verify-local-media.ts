import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GET } from '../app/api/local-file/route';
const root = fs.mkdtempSync(path.join(process.platform === 'darwin' ? '/tmp' : os.tmpdir(), 'cortex-media-'));
try {
  const file = path.join(root, 'test.mp4'); fs.writeFileSync(file, '0123456789');
  const get = (range?: string, target = file) => GET(new Request('http://localhost/api/local-file?path=' + encodeURIComponent(target), { headers: range ? { Range: range } : {} }));
  const whole = await get(); assert.equal(whole.status, 200); assert.equal(await whole.text(), '0123456789');
  const suffix = await get('bytes=-3'); assert.equal(suffix.status, 206); assert.equal(await suffix.text(), '789');
  const oversized = await get('bytes=6-999'); assert.equal(oversized.status, 206); assert.equal(await oversized.text(), '6789');
  assert.equal((await get('bytes=10-')).status, 416);
  assert.equal((await get('bytes=-0')).status, 416);
  assert.equal((await get('bytes=-')).status, 416);
  const escaped = path.join(root, 'escape.mp4'); fs.symlinkSync('/etc/hosts', escaped);
  assert.equal((await get(undefined, escaped)).status, 403);
  console.log('Local media PASS: /tmp canonical path, full bytes, suffix/open/oversized ranges, invalid ranges and symlink escape denial.');
} finally { fs.rmSync(root, { recursive: true, force: true }); }
