import path from 'node:path';
import { transcribeBrainMedia } from './media';
import { createHash, randomUUID } from 'node:crypto';
import { PERSPECTIVE_ID_RE, normalizePerspectiveIdentityName } from './types';
import { BrainBuildError, buildBrain, validateBrainBuild, type BrainBuildInput, type PreparedBrainBuildInput, type BrainBuildPhase } from './build';
import type { YoutubeTranscriptProgress } from './youtube';

export interface BrainBuildAuthority { sessionId: string; turnId: string; isActive: () => boolean; ownerKey?: string; source?: 'ui' | 'mcp' }
export interface BrainBuildSnapshot {
  jobId: string; requestId: string; source: 'ui' | 'mcp'; kind: 'build' | 'media';
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  phase: BrainBuildPhase; createdAt: number; updatedAt: number;
  inputKind?: BrainBuildInput['kind'] | 'media';
  name?: string;
  progress?: YoutubeTranscriptProgress;
  perspective?: Awaited<ReturnType<typeof buildBrain>>['perspective'];
  text?: string;
  failures?: Array<{ videoId: string; error: string }>; error?: string;
}
export interface PreparedBrainBuild { input: PreparedBrainBuildInput; origin: { id: string; revision: number; sourceIds: string[] } }
interface Job { owner: string; digest: string; snapshot: BrainBuildSnapshot; controller: AbortController }
const MAX_JOBS = 100;
const MAX_ACTIVE = 2;
const RETENTION_MS = 24 * 60 * 60 * 1000;
const BUILD_TIMEOUT_MS = 10 * 60 * 1000;

/** Separate stores support isolated verification without invoking paid inference. */
export function createBrainBuildJobs(run: typeof buildBrain = buildBrain, media: typeof transcribeBrainMedia = transcribeBrainMedia) {
  const jobs = new Map<string, Job>();
  const view = (job: Job): BrainBuildSnapshot => JSON.parse(JSON.stringify(job.snapshot));
  function active(authority: BrainBuildAuthority) {
    if (!authority.sessionId || !authority.turnId || !authority.isActive()) throw new Error('Brain build requires an active session turn.');
  }
  function owned(authority: BrainBuildAuthority, args: Record<string, unknown>) {
    const job = typeof args.jobId === 'string' ? jobs.get(args.jobId) : undefined;
    if (!job || job.owner !== (authority.ownerKey ?? authority.sessionId)) throw new Error('Brain build job not found.');
    return job;
  }
  function trim() {
    for (const [id, job] of jobs) if (!['queued', 'running'].includes(job.snapshot.status) && Date.now() - job.snapshot.updatedAt > RETENTION_MS) jobs.delete(id);
    if (jobs.size >= MAX_JOBS) throw new Error('Brain build history is full. Retry after completed jobs expire.');
  }
  function start(authority: BrainBuildAuthority, args: Record<string, unknown>, prepared?: PreparedBrainBuild) {
    active(authority);
    if (typeof args.requestId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(args.requestId)) throw new Error('A valid requestId is required.');
    let input: BrainBuildInput | PreparedBrainBuildInput | { kind: 'media'; filePath: string };
    if (prepared) {
      const { origin } = prepared;
      const value = prepared.input;
      if (value.kind !== 'manual' || !PERSPECTIVE_ID_RE.test(origin.id) || !Number.isSafeInteger(origin.revision) || origin.revision < 1
        || !Array.isArray(value.sources) || value.sources.length < 1 || value.sources.length > 20
        || !Array.isArray(origin.sourceIds) || origin.sourceIds.length !== value.sources.length
        || normalizePerspectiveIdentityName(value.name) !== value.name || !value.name) throw new BrainBuildError('Invalid prepared Brain snapshot.', 400);
      let characters = 0;
      for (const [index, source] of value.sources.entries()) {
        if (typeof source.id !== 'string' || !source.id || source.id.length > 512 || /[\x00-\x1f\x7f]/.test(source.id)
          || source.id !== origin.sourceIds[index] || !['youtube', 'manual'].includes(source.kind)
          || typeof source.title !== 'string' || !source.title.trim() || source.title.length > 300
          || typeof source.transcript !== 'string' || source.transcript.trim().length < 200 || Buffer.byteLength(source.transcript) > 128 * 1024
          || source.url !== undefined && (typeof source.url !== 'string' || source.url.length > 2048 || /[\x00-\x1f\x7f]/.test(source.url))) throw new BrainBuildError('Invalid prepared Brain source.', 400);
        characters += source.transcript.trim().length;
      }
      if (new Set(origin.sourceIds).size !== origin.sourceIds.length) throw new BrainBuildError('Prepared Brain source IDs must be unique.', 400);
      if (characters > 180_000) throw new BrainBuildError('Selected sources exceed the 180000-character build budget. Choose fewer sources.', 413);
      const normalized = validateBrainBuild({ kind: 'manual', name: value.name, categories: value.categories, sources: value.sources });
      if (JSON.stringify(normalized.categories) !== JSON.stringify(value.categories)) throw new BrainBuildError('Invalid prepared Brain categories.', 400);
      input = { kind: 'manual', name: value.name, categories: [...value.categories], sources: value.sources.map(source => ({ ...source, transcript: source.transcript.trim() })) };
    } else if (args.kind === 'media') {
      if (typeof args.filePath !== 'string' || !path.isAbsolute(args.filePath) || args.filePath.includes('\0') || args.filePath.length > 4096
        || !['.txt', '.md', '.srt', '.vtt', '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.webm', '.mp4', '.mov', '.mkv'].includes(path.extname(args.filePath).toLowerCase())) throw new Error('A valid absolute transcript or media filePath is required.');
      input = { kind: 'media', filePath: args.filePath };
    } else input = validateBrainBuild(args);
    const digest = createHash('sha256').update(JSON.stringify(prepared ? { input, origin: prepared.origin } : input)).digest('hex');
    for (const job of jobs.values()) {
      if (job.owner === (authority.ownerKey ?? authority.sessionId) && job.snapshot.requestId === args.requestId) {
        if (job.digest !== digest) throw new Error('Brain build requestId conflicts with a different request.');
        return view(job);
      }
    }
    trim();
    if ([...jobs.values()].filter(job => ['queued', 'running'].includes(job.snapshot.status)).length >= MAX_ACTIVE) throw new Error('Two Brain builds are already active.');
    const now = Date.now();
    const job: Job = { owner: authority.ownerKey ?? authority.sessionId, digest, controller: new AbortController(), snapshot: { jobId: randomUUID(), requestId: args.requestId, source: authority.source ?? 'mcp', kind: input.kind === 'media' ? 'media' : 'build', status: 'queued', phase: 'queued', createdAt: now, updatedAt: now } };
    job.snapshot.inputKind = input.kind;
    if (input.kind !== 'media') job.snapshot.name = input.name.slice(0, 100);
    if (input.kind === 'youtube' || input.kind === 'youtube-video') {
      job.snapshot.progress = { total: input.videoIds.length, processed: 0, succeeded: 0, failed: 0 };
    }
    jobs.set(job.snapshot.jobId, job);
    queueMicrotask(async () => {
      if (!authority.isActive()) {
        job.snapshot.status = 'cancelled'; job.snapshot.updatedAt = Date.now();
        job.controller.abort(new Error('Brain build authority is no longer active.'));
      }
      if (job.controller.signal.aborted) return;
      job.snapshot.status = 'running';
      const timer = setTimeout(() => job.controller.abort(new Error('Brain build timed out.')), BUILD_TIMEOUT_MS);
      timer.unref?.();
      // An originating turn losing authority must stop work, including publication.
      const lease = setInterval(() => { if (!authority.isActive()) job.controller.abort(new Error('Brain build authority is no longer active.')); }, 500);
      lease.unref?.();
      try {
        const isActive = () => authority.isActive() && !job.controller.signal.aborted;
        const result = input.kind === 'media'
          ? await media({ filePath: input.filePath }, { ...authority, isActive })
          : await run(input, {
            signal: job.controller.signal, canPublish: isActive,
            onPhase: phase => { if (isActive()) { job.snapshot.phase = phase; job.snapshot.updatedAt = Date.now(); } },
            onProgress: progress => { if (isActive()) { job.snapshot.progress = { ...progress }; job.snapshot.updatedAt = Date.now(); } },
          });
        job.controller.signal.throwIfAborted();
        if (!authority.isActive()) throw new Error('Brain build authority is no longer active.');
        Object.assign(job.snapshot, result, { status: 'completed', phase: 'done' });
      } catch (error) {
        if (!['cancelled'].includes(job.snapshot.status)) {
          job.snapshot.status = job.controller.signal.aborted ? 'cancelled' : 'failed';
          job.snapshot.error = job.controller.signal.aborted ? 'Brain operation cancelled or timed out.'
            : error instanceof BrainBuildError ? error.message.slice(0, 500) : 'Brain build failed. Check provider availability.';
        }
      } finally {
        clearTimeout(timer); clearInterval(lease); job.snapshot.updatedAt = Date.now();
      }
    });
    return view(job);
  }
  function read(authority: BrainBuildAuthority, args: Record<string, unknown>) { return view(owned(authority, args)); }
  function cancel(authority: BrainBuildAuthority, args: Record<string, unknown>) {
    active(authority);
    const job = owned(authority, args);
    if (['queued', 'running'].includes(job.snapshot.status)) {
      job.snapshot.status = 'cancelled'; job.snapshot.updatedAt = Date.now();
      job.controller.abort(new Error('Brain build cancelled.'));
    }
    return view(job);
  }
  function list(authority: BrainBuildAuthority) {
    active(authority);
    return [...jobs.values()].filter(job => job.owner === (authority.ownerKey ?? authority.sessionId))
      .sort((a, b) => b.snapshot.createdAt - a.snapshot.createdAt).slice(0, 10)
      .map(job => { const snapshot = view(job); delete snapshot.text; return snapshot; });
  }
  return { start, startPrepared: (authority: BrainBuildAuthority, requestId: string, prepared: PreparedBrainBuild) => start(authority, { requestId }, prepared), read, cancel, list };
}

declare global { var __cortexBrainBuildJobs: ReturnType<typeof createBrainBuildJobs> | undefined }
const shared = () => globalThis.__cortexBrainBuildJobs ??= createBrainBuildJobs();
export const startPreparedBrainBuild = (authority: BrainBuildAuthority, requestId: string, prepared: PreparedBrainBuild) => shared().startPrepared(authority, requestId, prepared);
export const startBrainBuild = (authority: BrainBuildAuthority, args: Record<string, unknown>) => shared().start(authority, args);
export const startBrainMedia = (authority: BrainBuildAuthority, args: Record<string, unknown>) => shared().start(authority, { ...args, kind: 'media' });
export const readBrainBuild = (authority: BrainBuildAuthority, args: Record<string, unknown>) => shared().read(authority, args);
export const cancelBrainBuild = (authority: BrainBuildAuthority, args: Record<string, unknown>) => shared().cancel(authority, args);

export const listBrainBuilds = (authority: BrainBuildAuthority) => shared().list(authority);
