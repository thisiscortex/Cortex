import fs from 'fs';
import path from 'path';
import { acquireInstanceLock, readInstanceLock, recordedProcessAlive } from '@/lib/voice/tts-lock';
import {
  POCKET_MODEL_BYTES,
  POCKET_MODEL_KEY,
  POCKET_RELEASE_BYTES,
  pocketVenvDir,
  pocketVenvPython,
  pocketVoiceSupportReason,
  voiceConsentPath,
  voiceTtsLockDir,
} from '@/lib/voice/pocket/manifest';
import { installPocketModel } from '@/lib/voice/pocket/model-install';
import { pocketModelOnDisk, pocketPartialBytes, pocketProfileOnDisk } from '@/lib/voice/pocket/model-files';
import {
  ensurePocketRuntime,
  pocketInstalledPython,
  pocketKitAvailable,
  pocketRuntimeInstalled,
  verifyPocketOffline,
} from '@/lib/voice/pocket/runtime';

/**
 * VoiceModelGate: the single owner of "is the offline Pocket voice there, and
 * if not, get it once". Every entry point (Live voice, read-aloud, TTS route,
 * voice conversion, other apps through the route) asks this module.
 *
 * Exactly-one guarantees (plans/shared-voice-and-runtime-store section 2b):
 *  - in one process: a single in-flight download shared by every caller
 *    (state on globalThis, because Next route bundles duplicate module state);
 *  - across processes: a start-time-checked lock file per model, so a second
 *    Cortex, a dev+packaged pair or an App Store app waits instead of fetching
 *    the same archive again; an interrupted transfer resumes from `.partial`.
 */

export type VoiceModelPhase = 'unsupported' | 'ready' | 'missing' | 'downloading' | 'error';
export type VoiceModelStage = 'waiting' | 'python' | 'packages' | 'model' | 'verifying' | 'finalizing';

export interface VoiceModelState {
  phase: VoiceModelPhase;
  stage?: VoiceModelStage;
  bytesDone: number;
  bytesTotal: number;
  /** Another process owns the transfer; this one is only watching. */
  sharedWithPid?: number;
  /** Bytes of an interrupted transfer that a new download will continue from. */
  resumableBytes: number;
  error?: string;
  errorCode?: string;
  reason?: string;
  consentedAt?: number;
}

interface Flight {
  promise: Promise<VoiceModelState>;
  controller: AbortController;
  stage: VoiceModelStage;
  /** Model bytes (scaled from the archive) so the bar matches the "~230 MB" the user was told. */
  done: number;
  /** Callers that joined an existing flight instead of starting one. */
  joined: number;
}

interface GateGlobal {
  flight: Flight | null;
  lastError: { message: string; code: string } | null;
  starts: number;
}

const GATE_KEY = Symbol.for('cortex.voice.modelGate');
function gate(): GateGlobal {
  const g = globalThis as unknown as Record<symbol, GateGlobal | undefined>;
  return (g[GATE_KEY] ??= { flight: null, lastError: null, starts: 0 });
}

export function voiceModelLockPath(): string {
  return path.join(voiceTtsLockDir(), 'model-pocket.lock');
}

function readConsent(): number | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(voiceConsentPath(), 'utf8')) as { acceptedAt?: number; model?: string };
    return value.model === POCKET_MODEL_KEY && Number.isFinite(value.acceptedAt) ? value.acceptedAt : undefined;
  } catch {
    return undefined;
  }
}

function writeConsent(): number {
  const acceptedAt = Date.now();
  fs.mkdirSync(path.dirname(voiceConsentPath()), { recursive: true, mode: 0o700 });
  fs.writeFileSync(voiceConsentPath(), JSON.stringify({ acceptedAt, model: POCKET_MODEL_KEY }), { mode: 0o600 });
  return acceptedAt;
}

function readyOnDisk(): boolean {
  return pocketModelOnDisk() && pocketProfileOnDisk() && pocketRuntimeInstalled();
}

/** Cheap, side-effect-free truth about the voice. Safe to call on every capability read. */
export async function voiceTtsState(): Promise<VoiceModelState> {
  const unsupported = pocketVoiceSupportReason();
  const base = { bytesTotal: POCKET_MODEL_BYTES, consentedAt: readConsent() };
  if (unsupported) return { ...base, phase: 'unsupported', bytesDone: 0, resumableBytes: 0, reason: unsupported };

  const g = gate();
  if (g.flight) return { ...base, phase: 'downloading', stage: g.flight.stage, bytesDone: g.flight.done, resumableBytes: 0 };
  if (readyOnDisk()) return { ...base, phase: 'ready', bytesDone: POCKET_MODEL_BYTES, resumableBytes: 0 };

  const partial = Math.round((pocketPartialBytes() / POCKET_RELEASE_BYTES) * POCKET_MODEL_BYTES);
  const holder = readInstanceLock(voiceModelLockPath());
  if (holder && holder.pid !== process.pid && recordedProcessAlive(holder.pid, holder.startedAt)) {
    return { ...base, phase: 'downloading', stage: 'model', bytesDone: partial, sharedWithPid: holder.pid, resumableBytes: 0 };
  }
  if (g.lastError) {
    return { ...base, phase: 'error', bytesDone: partial, resumableBytes: partial, error: g.lastError.message, errorCode: g.lastError.code };
  }
  const kit = pocketKitAvailable();
  return { ...base, phase: 'missing', bytesDone: partial, resumableBytes: partial, ...(kit.ok ? {} : { reason: kit.reason }) };
}

export interface StartDownloadOptions {
  /** The caller must have shown the consent prompt; the route passes the user's explicit yes. */
  consent: boolean;
  fetchImpl?: typeof fetch;
  /** Replaceable so tests need neither uv, PyPI nor torch. */
  ensureRuntime?: typeof ensurePocketRuntime;
  /** Replaceable so tests need no Python; production runs `tts_pocket.py --prepare --check`. */
  verifyOffline?: () => Promise<void>;
  /** Tests substitute a tiny archive; production always uses the pinned release. */
  release?: { url: string; bytes: number; sha256: string };
}

export class VoiceModelGateError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'VoiceModelGateError';
  }
}

const RETRYABLE = new Set(['download_timeout', 'download_failed', 'download_resume_unsupported', 'download_http_error']);

/** Removes the Cortex-managed venv (never a user-configured Python) so the next ensure rebuilds it. */
function removeBrokenManagedVenv(): boolean {
  const managed = pocketVenvPython();
  const python = pocketInstalledPython();
  if (!python || path.resolve(python) !== path.resolve(managed)) return false;
  fs.rmSync(pocketVenvDir(), { recursive: true, force: true });
  return true;
}

async function runDownload(flight: Flight, options: StartDownloadOptions): Promise<void> {
  const { signal } = flight.controller;
  const lock = await acquireInstanceLock(voiceModelLockPath(), {
    label: 'voice-model', signal, onWaiting: () => { flight.stage = 'waiting'; },
  });
  try {
    const archiveBytes = options.release?.bytes ?? POCKET_RELEASE_BYTES;
    for (let attempt = 0; ; attempt += 1) {
      try {
        await installPocketModel({
          signal, fetchImpl: options.fetchImpl, release: options.release,
          onStage: (stage) => { flight.stage = stage; },
          onProgress: (done) => { flight.done = Math.min(POCKET_MODEL_BYTES, Math.round((done / archiveBytes) * POCKET_MODEL_BYTES)); },
        });
        break;
      } catch (error) {
        const code = (error as { code?: string }).code ?? '';
        if (signal.aborted || attempt >= 2 || !RETRYABLE.has(code)) throw error;
      }
    }
    flight.done = POCKET_MODEL_BYTES;
    await (options.ensureRuntime ?? ensurePocketRuntime)({ signal, onStage: (stage) => { flight.stage = stage; } });
    flight.stage = 'verifying';
    const verify = async () => {
      if (options.verifyOffline) { await options.verifyOffline(); return; }
      const python = pocketInstalledPython();
      if (!python) throw new VoiceModelGateError('The voice engine is not installed.', 'pocket_install_failed');
      await verifyPocketOffline(python, signal);
    };
    try {
      await verify();
    } catch (error) {
      // "Installed" is judged by pocket-tts' dist-info, which uv writes before every dependency has landed,
      // so a build killed halfway leaves a venv that looks complete but cannot import. Rebuild it once.
      if (signal.aborted || !removeBrokenManagedVenv()) throw error;
      flight.stage = 'packages';
      await (options.ensureRuntime ?? ensurePocketRuntime)({ signal, onStage: (stage) => { flight.stage = stage; } });
      flight.stage = 'verifying';
      await verify();
    }
    flight.stage = 'finalizing';
  } finally {
    lock.release();
  }
}

/**
 * Begin (or join) the one download. Resolves when the voice is usable.
 * Rejects with VoiceModelGateError on cancel/failure; the error is also
 * readable from `voiceTtsState()` until the next start.
 */
export function startVoiceModelDownload(options: StartDownloadOptions): Promise<VoiceModelState> {
  const unsupported = pocketVoiceSupportReason();
  if (unsupported) return Promise.reject(new VoiceModelGateError(unsupported, 'unsupported_platform'));
  if (!options.consent) return Promise.reject(new VoiceModelGateError('The offline voice downloads only after you agree.', 'consent_required'));
  const g = gate();
  if (g.flight) {
    g.flight.joined += 1;
    return g.flight.promise;
  }
  if (!options.verifyOffline) {
    const kit = pocketKitAvailable();
    if (!kit.ok) {
      g.lastError = { message: kit.reason ?? 'Voice files are missing.', code: 'pocket_kit_missing' };
      return Promise.reject(new VoiceModelGateError(g.lastError.message, g.lastError.code));
    }
  }
  writeConsent();
  g.lastError = null;
  g.starts += 1;
  const flight = { stage: 'waiting', done: 0, joined: 0, controller: new AbortController() } as Flight;
  flight.promise = runDownload(flight, options).then(
    () => { if (g.flight === flight) g.flight = null; return voiceTtsState(); },
    (error: unknown) => {
      if (g.flight === flight) g.flight = null;
      const code = flight.controller.signal.aborted ? 'cancelled' : (error as { code?: string }).code ?? 'download_failed';
      if (code !== 'cancelled') g.lastError = { message: error instanceof Error ? error.message : 'The voice download failed.', code };
      throw new VoiceModelGateError(code === 'cancelled' ? 'Download cancelled. It will resume where it stopped.' : g.lastError!.message, code);
    },
  );
  // The route observes state through polling; an unobserved rejection must not crash the server.
  flight.promise.catch(() => undefined);
  g.flight = flight;
  return flight.promise;
}

export function cancelVoiceModelDownload(): boolean {
  const flight = gate().flight;
  if (!flight) return false;
  flight.controller.abort();
  return true;
}

/** Test visibility: how many downloads this process actually started and joined. */
export function voiceModelGateCounters(): { starts: number; joined: number } {
  const g = gate();
  return { starts: g.starts, joined: g.flight?.joined ?? 0 };
}

/** Typed result for entry points that need the voice and do not have it. */
export interface NeedsVoiceModel {
  error: 'needs_voice_model';
  localVoice: VoiceModelPhase;
  reason?: string;
  sizeBytes: number;
}

export async function needsVoiceModelResult(): Promise<NeedsVoiceModel | null> {
  const state = await voiceTtsState();
  if (state.phase === 'ready') return null;
  return { error: 'needs_voice_model', localVoice: state.phase, reason: state.reason ?? state.error, sizeBytes: POCKET_MODEL_BYTES };
}
