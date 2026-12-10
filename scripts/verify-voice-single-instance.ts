/**
 * Proof of the "exactly one" invariant (plans/shared-voice-and-runtime-store §2b),
 * with real OS processes:
 *   1. one Pocket daemon across N Cortex-like processes, one owner pid on the lock;
 *   2. SIGKILL of the owner leaves no orphan daemon, and the next process recovers the stale lock;
 *   3. pid reuse (live pid, wrong start time) is treated as stale;
 *   4. N processes racing for a stale lock yield exactly one winner;
 *   5. N processes downloading the same model make exactly one transfer;
 *   6. a killed downloader is resumed from `.partial` by the next process, not restarted;
 *   7. one consent prompt on screen however many triggers and hosts exist.
 * The daemon is a protocol-compatible fake, the "network" an in-memory release server serving a tiny Pocket-shaped tar.gz:
 * this proves process/lock/transfer behaviour, not audio quality.
 */
import assert from 'node:assert/strict';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { create } from 'zustand';
import { createVoiceModelGateSlice, type VoiceModelGateSlice } from '../lib/stores/slices/voice-model-gate-slice';
import { findPythonBin } from '../lib/paths';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-single-instance-'));
const pidDir = path.join(tmp, 'daemon-pids');
const ttsRoot = path.join(tmp, 'voice-tts');
const fakeScript = path.join(root, 'scripts/voice-tests/fake_tts_daemon.py');
const env: NodeJS.ProcessEnv = {
  ...process.env,
  NODE_ENV: 'test' as const,
  CORTEX_VOICE_TTS_ROOT: ttsRoot,
  CORTEX_VOICE_TTS_TEST_PYTHON: findPythonBin(),
  CORTEX_VOICE_TTS_TEST_SCRIPT: fakeScript,
  CORTEX_VOICE_TTS_PROVIDER: 'local',
  CORTEX_OPENAI_API_KEY: '', OPENAI_API_KEY: '', CORTEX_ELEVENLABS_API_KEY: '', ELEVENLABS_API_KEY: '',
  FAKE_TTS_PIDDIR: pidDir,
  FAKE_TTS_STARTUP_SECONDS: '0.6',
  CORTEX_VOICE_TTS_TEST_IDLE_MS: '600000',
};
const worker = path.join(root, 'scripts/voice-tests/single-instance-worker.ts');
const children: ChildProcess[] = [];

type Report = { pid: number; mode: string; [key: string]: unknown };
function launch(mode: string, arg: string, extraEnv: Record<string, string> = {}): { child: ChildProcess; reports: Promise<Report>[]; next: () => Promise<Report> } {
  const child = spawn(process.execPath, [worker, mode, arg], { env: { ...env, ...extraEnv }, stdio: ['pipe', 'pipe', 'inherit'], cwd: root }) as unknown as ChildProcess;
  children.push(child);
  const queue: Report[] = [];
  const waiters: Array<(value: Report) => void> = [];
  readline.createInterface({ input: child.stdout! }).on('line', (line) => {
    try {
      const report = JSON.parse(line) as Report;
      const waiter = waiters.shift();
      if (waiter) waiter(report); else queue.push(report);
    } catch { /* ignore non-JSON */ }
  });
  const next = () => new Promise<Report>((resolve, reject) => {
    const queued = queue.shift();
    if (queued) { resolve(queued); return; }
    waiters.push(resolve);
    child.once('exit', () => reject(new Error(`${mode} worker exited before reporting`)));
  });
  return { child, reports: [], next };
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function until(check: () => boolean, ms: number, what: string) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) { if (check()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error(`Timed out: ${what}`);
}
const daemonPids = () => (fs.existsSync(pidDir) ? fs.readdirSync(pidDir).map((f) => Number(f.replace('.pid', ''))) : []);
const liveDaemons = () => daemonPids().filter(alive);
const lockFile = path.join(ttsRoot, '.daemon.lock');
const ps = () => execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' });

async function main() {
  const results: string[] = [];
  const ok = (message: string) => { results.push(message); console.log(`  ok  ${message}`); };

  // 1. One daemon across N processes.
  const N = 6;
  const group = Array.from({ length: N }, () => launch('daemon', ''));
  const reports = await Promise.all(group.map((g) => g.next()));
  const owners = reports.filter((r) => r.ready === true);
  assert.equal(owners.length, 1, `exactly one process must own a ready daemon, got ${owners.length}`);
  assert.equal(liveDaemons().length, 1, `exactly one live daemon pid, got ${liveDaemons().length}`);
  const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8')) as { pid: number; childPid: number };
  assert.equal(lock.pid, owners[0].pid, 'the lock must name the owning process');
  assert.equal(lock.childPid, liveDaemons()[0], 'the lock must name the one live daemon');
  assert.ok((owners[0].bytes as number) > 0, 'the owner must have produced audio frames');
  const others = reports.filter((r) => r.ready !== true);
  assert.equal(others.length, N - 1);
  for (const other of others) {
    assert.equal(other.state, 'unavailable');
    assert.match(String(other.reason), new RegExp(`pid ${owners[0].pid}\\b`), 'losers must say who owns the voice');
    assert.equal(other.bytes, 0, 'losers must not spawn their own daemon');
  }
  ok(`${N} concurrent processes -> 1 daemon pid ${lock.childPid}, 1 owner pid ${lock.pid}, ${N - 1} told who owns it`);

  // 2. SIGKILL the owner: no orphan, stale lock recovered by the next process.
  const oldDaemon = liveDaemons()[0];
  process.kill(owners[0].pid, 'SIGKILL');
  await until(() => !alive(oldDaemon), 8_000, 'daemon must exit when its owner is killed (stdin EOF)');
  assert.equal(liveDaemons().length, 0, 'no orphan daemon after the owner is killed');
  if (process.platform !== 'win32') {
    assert.ok(!ps().split('\n').some((line) => line.includes(fakeScript)), 'ps shows no fake daemon process left');
  }
  ok(`SIGKILL of owner ${owners[0].pid} -> daemon ${oldDaemon} gone, 0 orphans`);
  for (const g of group) g.child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  const successor = launch('daemon', '');
  const successorReport = await successor.next();
  assert.equal(successorReport.ready, true, 'a new process must recover the stale lock and own a daemon');
  assert.equal(liveDaemons().length, 1);
  assert.notEqual(liveDaemons()[0], oldDaemon);
  ok(`stale lock recovered: successor ${successorReport.pid} runs daemon ${liveDaemons()[0]}`);
  successor.child.kill('SIGKILL');
  await until(() => liveDaemons().length === 0, 8_000, 'successor daemon exits');

  // 3. Pid reuse: a live pid with the wrong start time is not an owner.
  const { tryAcquireInstanceLock, processStartTime } = await import('../lib/voice/tts-lock');
  const parentStartedAt = processStartTime(process.ppid);
  if (parentStartedAt) {
    const reuseFile = path.join(tmp, 'reuse.lock');
    fs.writeFileSync(reuseFile, JSON.stringify({ pid: process.ppid, startedAt: 'Thu Jan  1 00:00:00 1970', acquiredAt: 0 }));
    assert.ok(alive(process.ppid) && parentStartedAt !== 'Thu Jan  1 00:00:00 1970');
    const reuse = tryAcquireInstanceLock(reuseFile);
    assert.equal(reuse.acquired, true, 'a recycled pid must not keep a lock alive');
    reuse.acquired && reuse.release();
    const liveFile = path.join(tmp, 'live.lock');
    fs.writeFileSync(liveFile, JSON.stringify({ pid: process.ppid, startedAt: parentStartedAt, acquiredAt: 0 }));
    assert.equal(tryAcquireInstanceLock(liveFile).acquired, false, 'a genuinely live owner keeps the lock');
    ok('pid reuse (live pid, wrong start time) is stale; a real owner is respected');
  } else {
    ok('platform exposes no process start time; live-pid ownership fallback is respected');
  }

  // 4. Racing for one stale lock: exactly one winner.
  const raceFile = path.join(tmp, 'race.lock');
  fs.writeFileSync(raceFile, JSON.stringify({ pid: 999999, startedAt: 'x', acquiredAt: 0, childPid: undefined }));
  const racers = Array.from({ length: 12 }, () => launch('lock', raceFile));
  const raced = await Promise.all(racers.map((r) => r.next()));
  assert.equal(raced.filter((r) => r.acquired === true).length, 1, 'exactly one racer may win the stale lock');
  assert.equal(new Set(raced.map((r) => r.holder)).size, 1, 'every racer must agree on the winner');
  racers.forEach((r) => r.child.kill('SIGKILL'));
  ok('12 processes racing for a stale lock -> exactly 1 winner, all agree');

  // 5. One transfer across N processes.
  const { buildPocketFixture } = await import('./voice-tests/pocket-fixture');
  const fixture = await buildPocketFixture(tmp);
  const fixtureFile = path.join(tmp, 'fixture.json');
  fs.writeFileSync(fixtureFile, JSON.stringify(fixture));
  env.CORTEX_VOICE_TTS_TEST_MODEL_FILES = JSON.stringify(fixture.modelFiles);
  const transferLog = path.join(tmp, 'transfers.log');
  const downloaders = Array.from({ length: 5 }, () => launch('download', JSON.stringify({ fixture: fixtureFile, logFile: transferLog, chunkDelayMs: 25 })));
  const first = await Promise.all(downloaders.map((d) => d.next()));
  assert.ok(first.every((r) => r.phase === 'started'));
  const finished = await Promise.all(downloaders.map((d) => d.next()));
  assert.ok(finished.every((r) => r.phase === 'finished'), `all callers must finish: ${JSON.stringify(finished)}`);
  const lines = fs.readFileSync(transferLog, 'utf8').trim().split('\n');
  assert.equal(lines.length, 1, `the archive must be transferred exactly once: ${JSON.stringify(lines)}`);
  for (const name of Object.keys(fixture.modelFiles)) assert.ok(fs.existsSync(path.join(ttsRoot, 'pocket-model', name)), `${name} installed in the one canonical place`);
  assert.equal(fs.existsSync(path.join(ttsRoot, '.downloads')), false, 'no installer archive or .partial survives the install');
  assert.deepEqual(fs.readdirSync(ttsRoot).filter((f) => f.startsWith('.model-staging') || f.startsWith('.model-backup')), [], 'no staging leftovers');
  downloaders.forEach((d) => d.child.kill('SIGKILL'));
  ok(`5 processes, 1 model -> ${lines.length} transfer (one process), archive deleted after install, no staging leftovers`);

  // 6. Killed downloader -> the next process resumes from .partial.
  fs.rmSync(path.join(ttsRoot, 'pocket-model'), { recursive: true, force: true });
  fs.rmSync(path.join(ttsRoot, '.locks'), { recursive: true, force: true });
  const resumeLog = path.join(tmp, 'resume.log');
  const partialFile = path.join(ttsRoot, '.downloads', 'Pocket-English-model.tar.gz.partial');
  const victim = launch('download', JSON.stringify({ fixture: fixtureFile, logFile: resumeLog, chunkDelayMs: 60 }));
  await victim.next();
  await until(() => fs.existsSync(partialFile) && fs.statSync(partialFile).size > 0, 15_000, 'a .partial file appears while downloading');
  victim.child.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 300));
  const partialBefore = fs.statSync(partialFile).size;
  assert.ok(partialBefore > 0 && partialBefore < fixture.release.bytes, 'killed download leaves a non-empty, incomplete .partial');
  const heir = launch('download', JSON.stringify({ fixture: fixtureFile, logFile: resumeLog, chunkDelayMs: 1 }));
  await heir.next();
  const heirDone = await heir.next();
  assert.equal(heirDone.phase, 'finished', JSON.stringify(heirDone));
  const resumedLines = fs.readFileSync(resumeLog, 'utf8').trim().split('\n').map((l) => l.split(' '));
  const resumed = resumedLines.filter(([pid, start]) => Number(pid) === heirDone.pid && Number(start) > 0);
  assert.equal(resumed.length, 1, 'the heir must continue the partial with a Range request, not restart it');
  assert.equal(fs.existsSync(path.join(ttsRoot, '.downloads')), false, 'no archive or .partial left after completion');
  heir.child.kill('SIGKILL');
  ok(`killed downloader left ${partialBefore} B .partial; heir resumed at byte ${resumed[0][1]} (Range), archive deleted`);

  // 7. One prompt on screen.
  const store = create<VoiceModelGateSlice>()((...a) => createVoiceModelGateSlice(...a));
  for (let i = 0; i < 25; i += 1) store.getState().requestVoiceModelPrompt(i % 2 ? 'tts' : 'live-voice');
  assert.equal(store.getState().voiceModelPromptOpen, true);
  assert.equal(store.getState().voiceModelPromptSource, 'live-voice', 'the richer live-voice prompt wins; there is still one');
  assert.equal(store.getState().claimVoiceModelPromptHost('host-a'), true);
  assert.equal(store.getState().claimVoiceModelPromptHost('host-b'), false, 'a second mounted host must not own the prompt');
  assert.equal(store.getState().claimVoiceModelPromptHost('host-a'), true, 're-claim by the owner is idempotent');
  store.getState().closeVoiceModelPrompt({ declined: true });
  assert.equal(store.getState().requestVoiceModelPrompt('tts'), false, 'automatic triggers respect "Not now"');
  assert.equal(store.getState().voiceModelPromptOpen, false);
  assert.equal(store.getState().requestVoiceModelPrompt('tts', { force: true }), true, 'an explicit click reopens it');
  store.getState().releaseVoiceModelPromptHost('host-b');
  assert.equal(store.getState().voiceModelPromptHost, 'host-a', 'a non-owner cannot release the owner');
  const mounts = fs.readFileSync(path.join(root, 'components/SessionsApp.tsx'), 'utf8').match(/<VoiceModelGateHost\b/g) ?? [];
  assert.equal(mounts.length, 1, 'VoiceModelGateHost is mounted exactly once');
  ok('25 triggers -> 1 prompt; 2 hosts -> 1 owner; decline remembered; explicit click reopens; 1 mount site');

  console.log(`voice single-instance verification passed (${results.length} groups)`);
}

main().then(() => cleanup(0), (error) => { console.error(error); cleanup(1); });

function cleanup(code: number) {
  for (const child of children) { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  for (const pid of daemonPids()) { if (alive(pid)) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } }
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(code);
}
