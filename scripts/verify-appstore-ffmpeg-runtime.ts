import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { FFMPEG_TARGETS, ensureManagedFfmpeg, findManagedFfmpeg, ManagedFfmpegError, type FfmpegTarget } from '../lib/appstore/ffmpeg-runtime';
import { appStoreNodeEnvironment } from '../lib/appstore/node-runtime';

// 1. Apple Silicon, Intel Mac and Windows x64 are all pinned, https only, sha256 each.
assert.deepEqual(Object.keys(FFMPEG_TARGETS).sort(), ['darwin-arm64', 'darwin-x64', 'win32-x64']);
for (const target of Object.values(FFMPEG_TARGETS)) {
  for (const archive of target.archives) {
    assert.match(archive.url, /^https:\/\//);
    assert.match(archive.sha256, /^[0-9a-f]{64}$/);
  }
  const names = target.archives.flatMap((a) => Object.keys(a.entries));
  assert(names.some((n) => n.startsWith('ffmpeg')) && names.some((n) => n.startsWith('ffprobe')), 'both ffmpeg and ffprobe are provided');
}
await assert.rejects(() => ensureManagedFfmpeg({ platform: 'linux', arch: 'x64', dataDir: os.tmpdir() }), (e: unknown) => e instanceof ManagedFfmpegError && e.code === 'ffmpeg_unsupported_platform');

const live = process.argv.includes('--live');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-ffmpeg-runtime-'));
try {
  if (live) {
    const progress: string[] = [];
    const results = await Promise.all([1, 2, 3].map(() => ensureManagedFfmpeg({ dataDir: root, onProgress: (m) => progress.push(m) })));
    assert.equal(new Set(results.map((r) => r.ffmpeg)).size, 1);
    assert.equal(progress.filter((m) => m.startsWith('Downloading')).length, FFMPEG_TARGETS[`${process.platform}-${process.arch}`].archives.length, 'downloaded once, not three times');
    for (const bin of [results[0].ffmpeg, results[0].ffprobe]) {
      const v = spawnSync(bin, ['-version'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } as unknown as NodeJS.ProcessEnv });
      assert.equal(v.status, 0, v.stderr);
    }
    // real job: encode 1s of generated video+audio with libx264/aac, then probe it.
    const out = path.join(root, 'job.mp4');
    const job = spawnSync(results[0].ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=d=1:s=160x90:r=10', '-f', 'lavfi', '-i', 'sine=d=1', '-af', 'loudnorm', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', out], { encoding: 'utf8' });
    assert.equal(job.status, 0, job.stderr.slice(-400));
    const probe = spawnSync(results[0].ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' });
    assert(Number(probe.stdout.trim()) > 0.5, `probe duration ${probe.stdout}`);
    // the app environment puts it on PATH so a bare `ffmpeg` resolves with no system install
    const env = appStoreNodeEnvironment({ PATH: '/usr/bin:/bin', CORTEX_DATA_DIR: root } as unknown as NodeJS.ProcessEnv);
    assert.equal(env.PATH?.split(path.delimiter)[0], results[0].binDir);
    assert.equal(env.CORTEX_APPSTORE_FFMPEG, results[0].ffmpeg);
    const bare = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8', env });
    assert.equal(bare.status, 0);
    assert(fs.existsSync(path.join(results[0].root, 'NOTICE.txt')));
    console.log(`Managed FFmpeg downloaded once for 3 concurrent callers; libx264/aac/loudnorm job and ffprobe ran; bare ffmpeg resolves from the app PATH.`);
  } else {
    // Offline: local server returns a zip shaped like the pinned archive.
    const key = `${process.platform}-${process.arch}`;
    if (process.platform !== 'win32') {
      const src = path.join(root, 'src'); fs.mkdirSync(src);
      fs.writeFileSync(path.join(src, 'ffmpeg'), '#!/bin/sh\necho ffmpeg\n', { mode: 0o755 });
      fs.writeFileSync(path.join(src, 'ffprobe'), '#!/bin/sh\necho ffprobe\n', { mode: 0o755 });
      const zip = (name: string) => { const z = path.join(root, `${name}.zip`); spawnSync('/usr/bin/zip', ['-q', '-j', z, path.join(src, name)]); return fs.readFileSync(z); };
      const bodies: Record<string, Buffer> = { '/ffmpeg.zip': zip('ffmpeg'), '/ffprobe.zip': zip('ffprobe') };
      const server = http.createServer((req, res) => { const b = bodies[req.url ?? '']; if (!b) { res.statusCode = 404; res.end(); } else res.end(b); }).listen(0, '127.0.0.1');
      await new Promise((r) => server.once('listening', r));
      const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
      const override = (wrong = false): FfmpegTarget => ({
        id: 'test', version: 'test', source: 'test', licenseUrl: 'test',
        archives: [
          { url: `${base}/ffmpeg.zip`, sha256: wrong ? '0'.repeat(64) : sha(bodies['/ffmpeg.zip']), entries: { ffmpeg: 'ffmpeg' } },
          { url: `${base}/ffprobe.zip`, sha256: sha(bodies['/ffprobe.zip']), entries: { ffprobe: 'ffprobe' } },
        ],
      });
      try {
        await assert.rejects(() => ensureManagedFfmpeg({ dataDir: root, targetOverride: override(true), skipQualification: true }), (e: unknown) => e instanceof ManagedFfmpegError && /checksum/.test((e as Error).message));
        assert.equal(findManagedFfmpeg({ dataDir: root, targetOverride: override() }), null, 'a bad checksum leaves nothing installed');
        assert.deepEqual(fs.readdirSync(path.join(root, 'runtimes', 'ffmpeg')), [], 'no staging leftovers');
        const ok = await ensureManagedFfmpeg({ dataDir: root, targetOverride: override(), skipQualification: true });
        assert(fs.statSync(ok.ffmpeg).isFile() && fs.statSync(ok.ffprobe).isFile());
        assert(fs.existsSync(path.join(ok.root, 'NOTICE.txt')), 'GPL notice written');
        // a binary that is not a real ffmpeg fails qualification
        const bad = { ...override(), id: 'test2' };
        await assert.rejects(() => ensureManagedFfmpeg({ dataDir: root, targetOverride: bad }), (e: unknown) => e instanceof ManagedFfmpegError && e.code === 'ffmpeg_invalid');
      } finally { server.close(); }
    }
    void key;
    console.log('Managed FFmpeg pins (arm64, x64, win32-x64), unsupported platform, checksum rejection, install layout, GPL notice and qualification failure passed. Run with --live for the real download.');
  }
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
