import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { transcribeBrainMedia } from '../lib/perspectives/media';
import assert from 'node:assert/strict';
import { createBrainBuildJobs } from '../lib/perspectives/jobs';
import { validateBrainBuild, type buildBrain } from '../lib/perspectives/build';
import { scanYoutubeChannel } from '../lib/perspectives/youtube';

const authority = { sessionId: 'fixture-session', turnId: 'turn-1', isActive: () => true };
const args = { requestId: 'fixture-1', kind: 'manual', categories: ['operators'], sources: [{ transcript: 'Evidence and trade-offs. '.repeat(30) }] };
assert.throws(() => validateBrainBuild({ ...args, categories: [] }), /category/);
assert.throws(() => validateBrainBuild({ ...args, kind: 'youtube', channelUrl: '@fixture', videoIds: [] }), /videos/);
let calls = 0;
const jobs = createBrainBuildJobs((async (_input, options) => {
  calls++;
  await new Promise<void>((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(options.signal!.reason), { once: true }));
  throw new Error('unreachable');
}) as typeof buildBrain);
const first = jobs.start(authority, args);
assert.equal(jobs.start(authority, args).jobId, first.jobId);
assert.throws(() => jobs.start(authority, { ...args, name: 'changed' }), /conflicts/);
assert.throws(() => jobs.read({ ...authority, sessionId: 'other' }, { jobId: first.jobId }), /not found/);
assert.throws(() => jobs.start({ ...authority, isActive: () => false }, args), /active/);
await Promise.resolve();
assert.equal(calls, 1);
assert.equal(jobs.cancel(authority, { jobId: first.jobId }).status, 'cancelled');
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(jobs.read(authority, { jobId: first.jobId }).status, 'cancelled');
assert.equal(jobs.start(authority, args).jobId, first.jobId, 'retrying a cancelled request must not duplicate work');
const failed = createBrainBuildJobs(async () => { throw new Error('fixture compiler error'); });
const failure = failed.start(authority, args);
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(failed.read(authority, { jobId: failure.jobId }).status, 'failed');
assert.equal(failed.read(authority, { jobId: failure.jobId }).error, 'Brain build failed. Check provider availability.');

let release: (() => void) | undefined;
const success = createBrainBuildJobs(async (_input, options) => {
  options?.onProgress?.({ total: 2, processed: 2, succeeded: 1, failed: 1 });
  options?.onPhase?.('compiling');
  await new Promise<void>(resolve => { release = resolve; });
  return { perspective: { schemaVersion: 1, id: 'fixture', name: 'Fixture', summary: '', revision: 1, createdAt: '', updatedAt: '', sourceCount: 1, categories: ['operators'], domains: [], principles: [], calibration: { question: '', expectedAnswerPoints: [] } }, failures: [{ videoId: 'fixture0000', error: 'No caption' }] };
});
const completed = success.start(authority, { requestId: 'youtube-progress', kind: 'youtube', name: 'Progress fixture', categories: ['operators'], channelUrl: '@fixture', videoIds: ['fixture0000', 'fixture0001'] });
assert.equal(completed.inputKind, 'youtube');
assert.equal(completed.name, 'Progress fixture');
assert.deepEqual(completed.progress, { total: 2, processed: 0, succeeded: 0, failed: 0 });
await Promise.resolve();
assert.equal(success.read(authority, { jobId: completed.jobId }).phase, 'compiling');
assert.deepEqual(success.read(authority, { jobId: completed.jobId }).progress, { total: 2, processed: 2, succeeded: 1, failed: 1 });
release!();
await new Promise(resolve => setTimeout(resolve, 0));
const result = success.read(authority, { jobId: completed.jobId });
assert.equal(result.status, 'completed');
assert.equal(result.perspective?.id, 'fixture');
assert.equal(result.failures?.length, 1);
assert.deepEqual(result.progress, { total: 2, processed: 2, succeeded: 1, failed: 1 });
assert.equal(success.cancel(authority, { jobId: completed.jobId }).status, 'completed');
result.perspective!.name = 'mutated';
assert.equal(success.read(authority, { jobId: completed.jobId }).perspective?.name, 'Fixture');
let reportProgress: NonNullable<Parameters<typeof buildBrain>[1]>['onProgress'];
const progressJobs = createBrainBuildJobs((async (_input, options) => {
  reportProgress = options?.onProgress;
  await new Promise<void>((_resolve, reject) => options?.signal?.addEventListener('abort', () => reject(options.signal!.reason), { once: true }));
  throw new Error('unreachable');
}) as typeof buildBrain);
const cancelledProgress = progressJobs.start(authority, { requestId: 'cancel-progress', kind: 'youtube-video', categories: ['operators'], videoUrl: 'https://youtu.be/fixture0000', videoIds: ['fixture0000'] });
await Promise.resolve();
progressJobs.cancel(authority, { jobId: cancelledProgress.jobId });
reportProgress?.({ total: 1, processed: 1, succeeded: 1, failed: 0 });
assert.deepEqual(progressJobs.read(authority, { jobId: cancelledProgress.jobId }).progress, { total: 1, processed: 0, succeeded: 0, failed: 0 }, 'late progress must not mutate a cancelled operation');
await new Promise(resolve => setTimeout(resolve, 0));
let active = true;
const revoked = createBrainBuildJobs(async () => { throw new Error('must not execute'); });
const revocation = revoked.start({ ...authority, isActive: () => active }, args);
active = false;
await Promise.resolve();
assert.equal(revoked.read(authority, { jobId: revocation.jobId }).status, 'cancelled');

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async (_url, init) => {
    assert(init?.signal);
    return new Response(new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('<script>'));
      init.signal!.addEventListener('abort', () => controller.error(init.signal!.reason), { once: true });
    } }));
  };
  const controller = new AbortController();
  const pending = scanYoutubeChannel('@fixture', controller.signal);
  setTimeout(() => controller.abort(new Error('fixture cancelled during response body')), 5);
  await assert.rejects(pending, /fixture cancelled/);
} finally { globalThis.fetch = originalFetch; }
const temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'brain-media-test-')));
try {
  const file = path.join(temporary, 'fixture.txt');
  fs.writeFileSync(file, 'Evidence-backed transcript');
  assert.deepEqual(await transcribeBrainMedia({ filePath: file }, authority), { text: 'Evidence-backed transcript' });
  // Supported text paths are explicit inputs, not confined to the project root.
  const markdown = path.join(temporary, 'source.md');
  fs.writeFileSync(markdown, '# External authorized source\nEvidence from a user-supplied file.');
  assert.equal((await transcribeBrainMedia({ filePath: markdown }, authority)).text, '# External authorized source\nEvidence from a user-supplied file.');
  const guide = fs.readFileSync(path.join(process.cwd(), 'cortex-skills/brains/SKILL.md'), 'utf8');
  assert.match(guide, /not restricted to the project directory/);
  assert.match(guide, /user explicitly supplied or authorized/);
  const mediaJobs = createBrainBuildJobs();
  const mediaArgs = { requestId: 'media-text', kind: 'media', filePath: file };
  const mediaJob = mediaJobs.start(authority, mediaArgs);
  assert.equal(mediaJobs.start(authority, mediaArgs).jobId, mediaJob.jobId);
  assert(!JSON.stringify(mediaJob).includes(file), 'receipts must not expose media paths');
  await new Promise(resolve => setTimeout(resolve, 0));
  const mediaResult = mediaJobs.read(authority, { jobId: mediaJob.jobId });
  assert.equal(mediaResult.status, 'completed');
  assert.equal(mediaResult.text, 'Evidence-backed transcript');
  assert.equal(mediaResult.perspective, undefined);
  assert.throws(() => mediaJobs.start(authority, { ...mediaArgs, filePath: file + '.mp3' }), /conflicts/);
  let mediaCalls = 0;
  const queuedMedia = createBrainBuildJobs(undefined, async () => { mediaCalls++; return { text: 'must not publish' }; });
  const queuedJob = queuedMedia.start(authority, { ...mediaArgs, requestId: 'queued-media' });
  assert.equal(queuedMedia.cancel(authority, { jobId: queuedJob.jobId }).status, 'cancelled');
  await Promise.resolve();
  assert.equal(mediaCalls, 0, 'cancelling queued media prevents transcriber launch');
  let finishMedia: (() => void) | undefined;
  let mediaAuthority: typeof authority | undefined;
  const runningMedia = createBrainBuildJobs(undefined, async (_args, auth) => {
    mediaAuthority = auth;
    await new Promise<void>(resolve => { finishMedia = resolve; });
    return { text: 'must not publish after cancellation' };
  });
  const runningJob = runningMedia.start(authority, { ...mediaArgs, requestId: 'running-media' });
  await Promise.resolve();
  assert.equal(runningMedia.read(authority, { jobId: runningJob.jobId }).status, 'running');
  assert.equal(runningMedia.cancel(authority, { jobId: runningJob.jobId }).status, 'cancelled');
  assert.equal(mediaAuthority!.isActive(), false, 'cancel revokes transcription authority');
  finishMedia!();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(runningMedia.read(authority, { jobId: runningJob.jobId }).text, undefined);

  await assert.rejects(transcribeBrainMedia({ filePath: 'relative.txt' }, authority), /absolute/);
  await assert.rejects(transcribeBrainMedia({ filePath: path.join(temporary, 'script.sh') }, authority), /Unsupported/);
  await assert.rejects(transcribeBrainMedia({ filePath: temporary }, authority), /Unsupported/);
  fs.writeFileSync(file, 'x'.repeat(129 * 1024));
  await assert.rejects(transcribeBrainMedia({ filePath: file }, authority), /size limit/);
  if (process.platform !== 'win32') {
    fs.symlinkSync(file, path.join(temporary, 'linked.txt'));
    await assert.rejects(transcribeBrainMedia({ filePath: path.join(temporary, 'linked.txt') }, authority), /without symlinks/);
  }
} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
console.log('Brain build validation, idempotency, ownership, cancellation and body-abort verification passed.');
