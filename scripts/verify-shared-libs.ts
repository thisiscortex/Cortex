/**
 * Verifier for lib/shared-libs (content-addressed hardlink dedupe). Real files, real processes:
 * fixtures, mmap survival, concurrent dedupes, SIGKILL mid-run, and a real `pip install --force-reinstall`.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { dedupeRoots } from '../lib/shared-libs/dedupe';
import { sharedLibsEnvironment } from '../lib/shared-libs/environment';
import { TEMP_MARK } from '../lib/shared-libs/scan';
import { findPythonBin } from '../lib/paths';

const repo = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-shared-libs-'));
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-shared-libs-outside-'));
const KB = 1024;
const MIN = 64 * KB;
let counter = 0;
const children: ChildProcess[] = [];

const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// On Windows Node exposes the NTFS file ID through `ino`; bigint avoids losing
// precision for large IDs.  On POSIX this remains the ordinary inode proof.
const ino = (file: string) => fs.lstatSync(file, { bigint: true }).ino;
const testPython = findPythonBin();
const venvPython = (venv: string) => process.platform === 'win32'
  ? path.join(venv, 'Scripts', 'python.exe')
  : path.join(venv, 'bin', 'python3');
const blob = (seed: number, size = 256 * KB): Buffer => Buffer.concat(Array.from({ length: size / 32 }, (_, i) => crypto.createHash('sha256').update(`${seed}:${i}`).digest()));
function fixture(): { root: string; store: string; write: (rel: string, data: Buffer, mode?: number) => string } {
  counter += 1;
  const root = path.join(tmp, `case${counter}`, 'roots');
  const store = path.join(tmp, `case${counter}`, 'store');
  fs.mkdirSync(root, { recursive: true });
  return {
    root, store,
    write: (rel, data, mode = 0o644) => {
      const file = path.join(root, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data, { mode });
      fs.chmodSync(file, mode);
      return file;
    },
  };
}
const SITE = 'lib/python3.11/site-packages';
const roots = (f: { root: string }, ...names: string[]) => names.map((n) => ({ label: n, path: path.join(f.root, n) }));

async function main(): Promise<void> {
  const torch = blob(1, 512 * KB);
  const numpy = blob(2);

  // 1. duplicates across two fake venvs become one inode; store read-only; bytes saved are real.
  {
    const f = fixture();
    const a = f.write(`A/${SITE}/torch/lib/libtorch_cpu.dylib`, torch, 0o755);
    const b = f.write(`B/${SITE}/torch/lib/libtorch_cpu.dylib`, torch, 0o755);
    const c = f.write(`B/${SITE}/numpy/_multiarray_umath.so`, numpy);
    const d = f.write(`A/${SITE}/numpy/_multiarray_umath.so`, numpy);
    const dry = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: true, storeDir: f.store, minBytes: MIN });
    assert.equal(dry.bytesSaved, torch.length + numpy.length, 'dry run predicts the saving');
    assert.equal(fs.existsSync(f.store), false, 'dry run creates no store');
    assert.notEqual(ino(a), ino(b), 'dry run changed nothing');
    const r = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: false, storeDir: f.store, minBytes: MIN });
    assert.equal(r.status, 'done');
    assert.equal(ino(a), ino(b)); assert.equal(ino(c), ino(d));
    assert.equal(fs.lstatSync(a).nlink, 3, 'two paths + the store entry');
    assert.equal(r.bytesSaved, torch.length + numpy.length);
    assert.equal(sha(a), crypto.createHash('sha256').update(torch).digest('hex'));
    assert.equal(fs.lstatSync(a).mode & 0o222, 0, 'canonical file has no write bit');
    if (process.platform !== 'win32') {
      assert.equal(fs.lstatSync(a).mode & 0o111, 0o111, 'POSIX executable bit preserved');
    } else {
      assert.equal(ino(a), ino(b), 'NTFS File ID proves both paths share the canonical file');
      assert.equal(sha(a), sha(b), 'NTFS hardlinks retain byte identity');
    }
    // 2. idempotent
    const again = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: false, storeDir: f.store, minBytes: MIN });
    assert.equal(again.relinked, 0); assert.equal(again.bytesSaved, 0); assert.equal(again.groups.length, 0);
    // a later install of the same bytes elsewhere joins the existing store entry
    const e = f.write(`C/${SITE}/torch/lib/libtorch_cpu.dylib`, torch, 0o755);
    const joined = await dedupeRoots(roots(f, 'A', 'B', 'C'), { dryRun: false, storeDir: f.store, minBytes: MIN });
    assert.equal(ino(e), ino(a)); assert.equal(joined.bytesSaved, torch.length);
    // deleting every venv leaves an unreferenced store entry, which the next run prunes
    for (const p of [a, b, e]) fs.rmSync(p);
    fs.rmSync(path.dirname(path.dirname(path.dirname(path.dirname(path.dirname(c))))), { recursive: true, force: true });
    fs.rmSync(path.join(f.root, 'A'), { recursive: true, force: true });
    fs.rmSync(path.join(f.root, 'C'), { recursive: true, force: true });
    for (const entry of fs.readdirSync(path.join(f.store, crypto.createHash('sha256').update(torch).digest('hex').slice(0, 2)))) {
      fs.utimesSync(path.join(f.store, crypto.createHash('sha256').update(torch).digest('hex').slice(0, 2), entry), new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
    }
    const pruned = await dedupeRoots([], { dryRun: false, storeDir: f.store, minBytes: MIN });
    assert.ok(pruned.pruned.length >= 1, 'unreferenced store entries are pruned');
  }

  // 3. same name/size, different content is never merged; exec bit splits identity; weights only in `all` roots
  {
    const f = fixture();
    const x = blob(10); const y = blob(11);
    assert.equal(x.length, y.length);
    const a = f.write(`A/${SITE}/m/libx.dylib`, x); const b = f.write(`B/${SITE}/m/libx.dylib`, y);
    const p = f.write('A/prog.so', blob(12)); const q = f.write('B/prog.so', blob(12), 0o755);
    const w1 = f.write('A/model.safetensors', blob(13)); const w2 = f.write('B/model.safetensors', blob(13));
    const r = await dedupeRoots([{ label: 'A', path: path.join(f.root, 'A'), kinds: 'native' }, { label: 'B', path: path.join(f.root, 'B'), kinds: 'native' }], { dryRun: false, storeDir: f.store, minBytes: MIN });
    assert.notEqual(ino(a), ino(b)); assert.equal(sha(a), crypto.createHash('sha256').update(x).digest('hex')); assert.equal(sha(b), crypto.createHash('sha256').update(y).digest('hex'));
    if (process.platform === 'win32') {
      assert.equal(ino(p), ino(q), 'NTFS has no POSIX executable-bit identity; byte-identical native files merge');
    } else {
      assert.notEqual(ino(p), ino(q), 'executable and non-executable copies stay separate');
    }
    assert.notEqual(ino(w1), ino(w2), 'weights are not merged in a native-only root');
    assert.equal(r.relinked, process.platform === 'win32' ? 1 : 0);
    const all = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: false, storeDir: f.store, minBytes: MIN });
    assert.equal(ino(w1), ino(w2), 'weights merge in an `all` root'); assert.equal(all.relinked, 1);
  }

  // 4. signed bundle skipped, symlinks never followed, nothing outside the roots is touched
  {
    const f = fixture();
    const data = blob(20);
    const real = f.write(`A/${SITE}/n/libz.dylib`, data);
    const inBundle = f.write('B/Voicebox.app/Contents/Frameworks/libz.dylib', data);
    const twin = f.write(`B/${SITE}/n/libz.dylib`, data);
    const outsideFile = path.join(outside, 'libz.dylib'); fs.writeFileSync(outsideFile, data);
    const outsideIno = ino(outsideFile);
    fs.symlinkSync(outsideFile, path.join(f.root, 'B/escape.dylib'));
    fs.symlinkSync(outside, path.join(f.root, 'B/escape-dir'));
    const bundleIno = ino(inBundle);
    const r = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: false, storeDir: f.store, minBytes: MIN });
    assert.equal(ino(real), ino(twin)); assert.equal(ino(inBundle), bundleIno, 'bundle file untouched');
    assert.notEqual(ino(inBundle), ino(real));
    assert.equal(ino(outsideFile), outsideIno); assert.equal(fs.lstatSync(outsideFile).nlink, 1, 'outside file never linked');
    assert.ok(fs.lstatSync(path.join(f.root, 'B/escape.dylib')).isSymbolicLink());
    assert.ok(r.skipped.some((s) => s.reason === 'signed app bundle'));
  }

  // 5. other volume: a link that fails with EXDEV skips and reports, copies nothing, leaves no temp
  {
    const f = fixture();
    const data = blob(30);
    const a = f.write(`A/${SITE}/n/libv.so`, data); const b = f.write(`B/${SITE}/n/libv.so`, data);
    const exdev = () => { throw Object.assign(new Error('cross-device link'), { code: 'EXDEV' }); };
    const r = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: false, storeDir: f.store, minBytes: MIN, linkImpl: exdev });
    assert.notEqual(ino(a), ino(b)); assert.equal(r.relinked, 0); assert.equal(r.bytesSaved, 0);
    assert.ok(r.skipped.some((s) => /cross-volume/.test(s.reason)));
    assert.equal(sha(a), sha(b));
    const stray = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.name.includes(TEMP_MARK) || e.name.startsWith('.tmp-')).map((e) => e.name);
    assert.deepEqual(stray(f.root), []); assert.deepEqual(stray(f.store), []);
  }

  // 6. replace-while-mapped: a process holding the old file mmapped keeps reading the right bytes
  {
    const f = fixture();
    const data = blob(40, 1024 * KB);
    const a = f.write(`A/${SITE}/n/libm.dylib`, data); const b = f.write(`B/${SITE}/n/libm.dylib`, data);
    const reader = spawn(testPython, ['-c', [
      'import mmap,sys,hashlib',
      'f=open(sys.argv[1],"rb"); m=mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ)',
      'print("MAPPED",flush=True); sys.stdin.readline()',
      'print("SHA",hashlib.sha256(m[:]).hexdigest(),flush=True)',
    ].join('\n'), b], { stdio: ['pipe', 'pipe', 'inherit'] });
    children.push(reader);
    const lines = readline.createInterface({ input: reader.stdout! })[Symbol.asyncIterator]();
    assert.equal((await lines.next()).value, 'MAPPED');
    const mappedIno = ino(b);
    const r = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: false, storeDir: f.store, minBytes: MIN });
    if (process.platform === 'win32') {
      assert.equal(r.relinked, 0, 'NTFS refuses replacement while the mapped file handle is open');
      assert.equal(ino(b), mappedIno, 'the locked path remains on its original File ID');
      assert.ok(r.skipped.length > 0, 'the in-use Windows file is reported, not copied or removed');
    } else {
      assert.equal(r.relinked, 1);
      assert.notEqual(ino(b), mappedIno, 'the path now points at the shared inode');
    }
    reader.stdin!.write('go\n');
    const out = (await lines.next()).value as string;
    assert.equal(out, `SHA ${crypto.createHash('sha256').update(data).digest('hex')}`, 'mapped old inode still readable');
    if (process.platform === 'win32') {
      await new Promise((resolve) => reader.once('exit', resolve));
      const converged = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: false, storeDir: f.store, minBytes: MIN });
      assert.equal(converged.relinked, 1, 'a rerun converges after the Windows handle closes');
    }
    assert.equal(ino(a), ino(b));
  }

  // 7. concurrent dedupes (real processes) -> exactly one runs
  {
    const f = fixture();
    for (let i = 0; i < 6; i += 1) { const d = blob(50 + i); f.write(`A/${SITE}/p${i}/lib${i}.so`, d); f.write(`B/${SITE}/p${i}/lib${i}.so`, d); }
    const results = await Promise.all(Array.from({ length: 4 }, () => runWorker(f, 150)));
    const done = results.filter((r) => r.result.status === 'done');
    assert.equal(done.length, 1, `exactly one dedupe ran, got ${results.map((r) => r.result.status).join(',')}`);
    assert.equal(results.filter((r) => r.result.status === 'already-running').length, 3);
    assert.equal(done[0].result.relinked, 6);
    for (let i = 0; i < 6; i += 1) assert.equal(ino(path.join(f.root, `A/${SITE}/p${i}/lib${i}.so`)), ino(path.join(f.root, `B/${SITE}/p${i}/lib${i}.so`)));
  }

  // 8. SIGKILL mid-run: every path still exists with the right bytes; a rerun converges and recovers the stale lock
  {
    const f = fixture();
    const expected = new Map<string, string>();
    for (let i = 0; i < 8; i += 1) {
      const d = blob(70 + i);
      for (const side of ['A', 'B']) { const p = f.write(`${side}/${SITE}/q${i}/lib${i}.so`, d); expected.set(p, crypto.createHash('sha256').update(d).digest('hex')); }
    }
    const config = path.join(path.dirname(f.root), 'config.json');
    fs.writeFileSync(config, JSON.stringify({ roots: roots(f, 'A', 'B'), storeDir: f.store, delayMs: 400, minBytes: MIN }));
    const child = spawn(process.execPath, [path.join(repo, 'scripts/shared-libs-tests/worker.ts'), 'dedupe', config], { stdio: ['ignore', 'pipe', 'inherit'], cwd: repo });
    children.push(child);
    await new Promise<void>((resolve) => {
      let seen = 0;
      readline.createInterface({ input: child.stdout! }).on('line', (line) => { if (line === 'templinked' && (seen += 1) === 4) { child.kill('SIGKILL'); resolve(); } });
    });
    await new Promise((resolve) => child.once('exit', resolve));
    for (const [file, hash] of expected) { assert.ok(fs.existsSync(file), `${file} survived the kill`); assert.equal(sha(file), hash, 'bytes intact after kill'); }
    const rerun = await dedupeRoots(roots(f, 'A', 'B'), { dryRun: false, storeDir: f.store, minBytes: MIN });
    assert.equal(rerun.status, 'done', 'stale lock of the killed run is recovered');
    for (const [file, hash] of expected) assert.equal(sha(file), hash);
    for (let i = 0; i < 8; i += 1) assert.equal(ino(path.join(f.root, `A/${SITE}/q${i}/lib${i}.so`)), ino(path.join(f.root, `B/${SITE}/q${i}/lib${i}.so`)));
    const strays = fs.readdirSync(f.root, { recursive: true }).filter((n) => String(n).includes(TEMP_MARK));
    assert.deepEqual(strays, [], 'no leftover temp links after the converging run');
  }

  // 9. pip/uv safety: a real `pip install --force-reinstall` into one hardlinked venv does not touch the other
  await pipCase();

  // 10. environment: shared uv cache + hardlink mode, explicit values win
  {
    const env = sharedLibsEnvironment({});
    assert.match(env.UV_CACHE_DIR, /shared-libs[\\/]uv-cache$/); assert.equal(env.UV_LINK_MODE, 'hardlink');
    assert.deepEqual(sharedLibsEnvironment({ UV_CACHE_DIR: '/mine', UV_LINK_MODE: 'copy' }), {});
  }
  console.log('verify-shared-libs: OK');
}

async function runWorker(f: { root: string; store: string }, delayMs: number): Promise<{ result: { status: string; relinked: number } }> {
  const config = path.join(path.dirname(f.root), 'config.json');
  fs.writeFileSync(config, JSON.stringify({ roots: roots(f, 'A', 'B'), storeDir: f.store, delayMs, minBytes: MIN }));
  const child = spawn(process.execPath, [path.join(repo, 'scripts/shared-libs-tests/worker.ts'), 'dedupe', config], { stdio: ['ignore', 'pipe', 'inherit'], cwd: repo });
  children.push(child);
  let result: { status: string; relinked: number } | null = null;
  readline.createInterface({ input: child.stdout! }).on('line', (line) => { if (line.startsWith('RESULT ')) result = JSON.parse(line.slice(7)); });
  await new Promise((resolve) => child.once('exit', resolve));
  assert.ok(result, 'worker reported a result');
  return { result: result! };
}

async function pipCase(): Promise<void> {
  const python = spawnSync(testPython, ['-c', 'import venv,ensurepip'], { encoding: 'utf8' });
  if (python.status !== 0) { console.log('verify-shared-libs: SKIP pip case (python3 venv/ensurepip unavailable)'); return; }
  const dir = path.join(tmp, 'pip');
  fs.mkdirSync(dir, { recursive: true });
  const wheels: string[] = [];
  for (const version of ['1.0', '2.0']) {
    const wheel = path.join(dir, `tinynative-${version}-py3-none-any.whl`);
    execFileSync(testPython, ['-c', [
      'import sys,zipfile',
      'out,v,seed=sys.argv[1:4]',
      'z=zipfile.ZipFile(out,"w",zipfile.ZIP_STORED)',
      'import hashlib',
      'data=b"".join(hashlib.sha256((seed+str(i)).encode()).digest() for i in range(24576))',
      'z.writestr("tinynative/__init__.py","")',
      'z.writestr("tinynative/_native.so",data)',
      'd="tinynative-%s.dist-info/"%v',
      'z.writestr(d+"METADATA","Metadata-Version: 2.1\\nName: tinynative\\nVersion: %s\\n"%v)',
      'z.writestr(d+"WHEEL","Wheel-Version: 1.0\\nGenerator: t\\nRoot-Is-Purelib: true\\nTag: py3-none-any\\n")',
      'z.writestr(d+"RECORD","tinynative/__init__.py,,\\ntinynative/_native.so,,\\n%sMETADATA,,\\n%sWHEEL,,\\n%sRECORD,,\\n"%(d,d,d))',
      'z.close()',
    ].join('\n'), wheel, version, version === '1.0' ? 'same' : 'changed']);
    wheels.push(wheel);
  }
  const venvs = ['a', 'b'].map((n) => path.join(dir, n));
  const native = (v: string) => execFileSync(venvPython(v), ['-c', 'import tinynative,os;print(os.path.join(os.path.dirname(tinynative.__file__),"_native.so"))'], { encoding: 'utf8' }).trim();
  const pip = (v: string, ...args: string[]) => execFileSync(venvPython(v), ['-m', 'pip', '--disable-pip-version-check', 'install', '--no-index', '--no-deps', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  for (const v of venvs) { execFileSync(testPython, ['-m', 'venv', v], { stdio: 'ignore' }); pip(v, wheels[0]); }
  const [a, b] = venvs.map(native);
  const before = sha(a);
  const store = path.join(dir, 'store');
  const r = await dedupeRoots(venvs.map((p) => ({ label: p, path: p })), { dryRun: false, storeDir: store, minBytes: MIN });
  assert.equal(r.relinked, 1, 'the pip-installed copies were hardlinked'); assert.equal(ino(a), ino(b));
  pip(venvs[0], '--force-reinstall', wheels[0]);
  assert.equal(sha(b), before, 'force-reinstall of the same wheel leaves the shared file intact');
  assert.equal(fs.lstatSync(b).nlink, 2, 'venv a gave up its link (pip unlinks before it writes)');
  pip(venvs[1], '--force-reinstall', wheels[0]);
  await dedupeRoots(venvs.map((p) => ({ label: p, path: p })), { dryRun: false, storeDir: store, minBytes: MIN });
  assert.equal(ino(a), ino(b));
  pip(venvs[0], '--force-reinstall', wheels[1]);
  assert.notEqual(sha(a), before, 'venv a now has the new version');
  assert.equal(sha(b), before, 'venv b still has the old bytes: pip never wrote through the hardlink');
  assert.equal(fs.statSync(path.join(store, fs.readdirSync(store)[0], fs.readdirSync(path.join(store, fs.readdirSync(store)[0]))[0])).size, fs.statSync(b).size);
}

try {
  await main();
} finally {
  for (const child of children) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
}
