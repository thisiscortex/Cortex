import path from 'path';
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import { readInstanceLock, tryAcquireInstanceLock, type InstanceLockResult } from '@/lib/voice/tts-lock';
import {
  POCKET_TTS_VERSION,
  pocketVoiceSupportReason,
  voiceTtsDaemonLockPath,
} from '@/lib/voice/pocket/manifest';
import { pocketModelOnDisk, pocketProfileOnDisk } from '@/lib/voice/pocket/model-files';
import {
  pocketDaemonEnv,
  pocketInstalledPython,
  pocketRuntimeInstalled,
  pocketScriptFor,
} from '@/lib/voice/pocket/runtime';
import {
  CINEMATIC_BRITISH_INSTRUCTION,
  DEFAULT_ELEVENLABS_MODEL,
  DEFAULT_ELEVENLABS_VOICE_ID,
  DEFAULT_VOICE_TTS_VOICE,
} from '@/lib/voice/voice-profile';

/**
 * Server-side TTS provider resolution for Live voice.
 *
 * The local Pocket Jarvis clone (offline, no key) is the default once the
 * user has downloaded it (see lib/voice/model-gate.ts). When hosted keys are
 * present, OpenAI is preferred first so the assistant keeps one voice;
 * ElevenLabs and then local Pocket remain fallbacks. All three yield the same
 * wire format — raw 24 kHz 16-bit mono PCM — so the renderer's PcmPlayer,
 * barge-in, and metrics are provider-agnostic. When no provider produces audio
 * the route returns 204 and the renderer stays silent instead of using
 * OS/browser speech.
 *
 * Override the order with CORTEX_VOICE_TTS_PROVIDER = local | elevenlabs | openai.
 */

export type TtsProviderId = 'local' | 'elevenlabs' | 'openai';

export interface TtsRequest {
  text: string;
  lang?: string;
  /** Free-text delivery guidance. Only OpenAI's model consumes it. */
  instruction?: string;
}

interface LocalTtsDaemon {
  proc: ChildProcessWithoutNullStreams;
  ready: Promise<boolean>;
  readyState: 'warming' | 'ready' | 'failed';
  stderr: string;
  buffer: Buffer;
  onFrame: ((payload: Buffer | null) => void) | null;
  chain: Promise<void>;
  alive: boolean;
  idleShutdown?: boolean;
}

interface TtsProviderRuntimeState {
  localRuntimeId?: string;
  localPython?: string;
  cachedLocal: boolean | null;
  cachedLocalAt: number;
  localProbeInFlight: Promise<boolean> | null;
  daemon: LocalTtsDaemon | null;
  lastLocalFailure: string | null;
  leases?: Map<string, number>;
  revokedLeases?: Map<string, number>;
  activeRequests?: number;
  idleTimer?: ReturnType<typeof setTimeout> | null;
  /** Cross-process "one Pocket daemon" lock, held while this process owns a daemon. */
  daemonLock?: Extract<InstanceLockResult, { acquired: true }> | null;
  /** Pid of another Cortex process that owns the daemon right now. */
  ownedElsewhere?: number | null;
}

type TtsProviderGlobal = typeof globalThis & {
  __cortexVoiceTtsRuntime?: TtsProviderRuntimeState;
};

const LOCAL_RUNTIME_ID = `pocket-tts@${POCKET_TTS_VERSION}`;

// Next compiles route handlers into separate module graphs. Module-level state
// starts one local daemon for /capability and another for /tts, so "ready" can
// be followed by a silent first request. globalThis is shared by those graphs
// within the server process and also survives development hot reloads.
const providerRuntime = globalThis as TtsProviderGlobal;
const runtimeState = providerRuntime.__cortexVoiceTtsRuntime ??= {
  localRuntimeId: LOCAL_RUNTIME_ID,
  cachedLocal: null,
  cachedLocalAt: 0,
  localProbeInFlight: null,
  daemon: null,
  lastLocalFailure: null,
};
// Development hot reload can retain the older process-global object shape.
runtimeState.lastLocalFailure ??= null;
runtimeState.leases ??= new Map();
runtimeState.revokedLeases ??= new Map();
runtimeState.activeRequests ??= 0;
runtimeState.idleTimer ??= null;
runtimeState.daemonLock ??= null;
runtimeState.ownedElsewhere ??= null;
if (runtimeState.localRuntimeId !== LOCAL_RUNTIME_ID) {
  try { runtimeState.daemon?.proc.kill(); } catch { /* already exited */ }
  runtimeState.localRuntimeId = LOCAL_RUNTIME_ID;
  runtimeState.cachedLocal = null;
  runtimeState.cachedLocalAt = 0;
  runtimeState.localProbeInFlight = null;
  runtimeState.localPython = undefined;
  runtimeState.daemon = null;
  runtimeState.lastLocalFailure = null;
}

const OPENAI_TTS_URL = 'https://api.openai.com/v1/audio/speech';
const ELEVENLABS_BASE = 'https://api.elevenlabs.io/v1/text-to-speech';
const configuredLocalResponseTimeout = Number(process.env.CORTEX_VOICE_TTS_LOCAL_RESPONSE_TIMEOUT_MS);
const LOCAL_TIMEOUT_MS = Number.isFinite(configuredLocalResponseTimeout)
  ? Math.max(10_000, configuredLocalResponseTimeout)
  : 45_000;
const configuredDaemonReadyTimeout = Number(process.env.CORTEX_VOICE_TTS_DAEMON_READY_TIMEOUT_MS);
const DAEMON_READY_TIMEOUT_MS = Number.isFinite(configuredDaemonReadyTimeout)
  ? Math.max(15_000, configuredDaemonReadyTimeout)
  : 60_000;
const CAPABILITY_READY_WAIT_MS = Math.max(0, Number(process.env.CORTEX_VOICE_TTS_CAPABILITY_READY_WAIT_MS || 8_000));
const LOCAL_READY_GRACE_MS = Math.max(
  0,
  Number(process.env.CORTEX_VOICE_TTS_LOCAL_READY_GRACE_MS || CAPABILITY_READY_WAIT_MS),
);
const LOCAL_TTS_LEASE_TTL_MS = 3 * 60_000;
const LOCAL_TTS_IDLE_MS = process.env.NODE_ENV === 'test'
  ? Math.max(10, Number(process.env.CORTEX_VOICE_TTS_TEST_IDLE_MS) || 60_000)
  : 60_000;

function cancelLocalTtsIdle() {
  if (runtimeState.idleTimer) clearTimeout(runtimeState.idleTimer);
  runtimeState.idleTimer = null;
}

function scheduleLocalTtsIdle() {
  cancelLocalTtsIdle();
  const daemon = runtimeState.daemon;
  if (!daemon?.alive || daemon.readyState !== 'ready') return;
  const now = Date.now();
  for (const [key, expiresAt] of runtimeState.revokedLeases!) {
    if (expiresAt <= now) runtimeState.revokedLeases!.delete(key);
  }
  for (const [key, expiresAt] of runtimeState.leases!) {
    if (expiresAt <= now) runtimeState.leases!.delete(key);
  }
  if (runtimeState.leases!.size) {
    const nextExpiry = Math.min(...runtimeState.leases!.values());
    runtimeState.idleTimer = setTimeout(scheduleLocalTtsIdle, Math.max(1, nextExpiry - now));
    runtimeState.idleTimer.unref?.();
    return;
  }
  if (runtimeState.activeRequests) return;
  runtimeState.idleTimer = setTimeout(() => {
    runtimeState.idleTimer = null;
    if (runtimeState.daemon !== daemon || !daemon.alive || daemon.onFrame
      || runtimeState.activeRequests || runtimeState.leases!.size) {
      scheduleLocalTtsIdle();
      return;
    }
    daemon.idleShutdown = true;
    try { daemon.proc.stdin.write(`${JSON.stringify({ op: 'close' })}\n`); } catch { /* exited */ }
    daemon.proc.kill();
  }, LOCAL_TTS_IDLE_MS);
  runtimeState.idleTimer.unref?.();
}

/** A lease belongs to one active renderer voice session, never a transcript. */
export function updateLocalTtsLease(action: 'keepalive' | 'release', leaseId: string): boolean {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(leaseId)) return false;
  const now = Date.now();
  for (const [key, expiresAt] of runtimeState.revokedLeases!) {
    if (expiresAt <= now) runtimeState.revokedLeases!.delete(key);
  }
  if (action === 'keepalive') {
    if (runtimeState.revokedLeases!.has(leaseId)) return false;
    if (!runtimeState.leases!.has(leaseId) && runtimeState.leases!.size >= 16) return false;
    runtimeState.leases!.set(leaseId, now + LOCAL_TTS_LEASE_TTL_MS);
  } else {
    runtimeState.leases!.delete(leaseId);
    // A delayed capability GET must not resurrect a stopped voice session.
    if (runtimeState.revokedLeases!.size >= 64) {
      const oldest = runtimeState.revokedLeases!.keys().next().value;
      if (oldest) runtimeState.revokedLeases!.delete(oldest);
    }
    runtimeState.revokedLeases!.set(leaseId, now + LOCAL_TTS_LEASE_TTL_MS);
  }
  scheduleLocalTtsIdle();
  return true;
}

// Windows Python defaults to cp1252 stdio and crashes on non-Latin-1 text.
const PY_ENV: NodeJS.ProcessEnv =
  process.platform === 'win32'
    ? { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' }
    : process.env;

function openAiKey(): string | undefined {
  return process.env.CORTEX_OPENAI_API_KEY || process.env.OPENAI_API_KEY || undefined;
}

function elevenLabsKey(): string | undefined {
  return process.env.CORTEX_ELEVENLABS_API_KEY || process.env.ELEVENLABS_API_KEY || undefined;
}

/**
 * Test builds may substitute a protocol-compatible fake daemon so the
 * single-instance guarantees can be exercised without a 2.5 GB model.
 */
function testDaemon(): { python: string; script: string } | null {
  if (process.env.NODE_ENV !== 'test') return null;
  const python = process.env.CORTEX_VOICE_TTS_TEST_PYTHON;
  const script = process.env.CORTEX_VOICE_TTS_TEST_SCRIPT;
  return python && script && path.isAbsolute(script) ? { python, script } : null;
}

function localTtsLaunch(): { python: string; script: string } {
  const python = runtimeState.localPython || pocketInstalledPython() || '';
  return testDaemon() ?? { python, script: pocketScriptFor(python) };
}

/** Cached probe: are the Pocket venv, model and cloned-voice state all on disk?
 *  Positive results are cached for the process; negatives expire so a finished
 *  download is picked up without a full restart. */
const LOCAL_NEGATIVE_TTL_MS = 30_000;

export function localTtsAvailable(): Promise<boolean> {
  if (runtimeState.cachedLocal === true) return Promise.resolve(true);
  if (
    runtimeState.cachedLocal === false
    && Date.now() - runtimeState.cachedLocalAt < LOCAL_NEGATIVE_TTL_MS
  ) {
    return Promise.resolve(false);
  }
  if (!runtimeState.localProbeInFlight) {
    runtimeState.localProbeInFlight = probeLocal().then((value) => {
      runtimeState.cachedLocal = value;
      runtimeState.cachedLocalAt = Date.now();
      runtimeState.localProbeInFlight = null;
      if (!value && !runtimeState.lastLocalFailure) {
        runtimeState.lastLocalFailure = pocketVoiceSupportReason()
          ?? 'The offline voice is not downloaded yet. Choose it from the Live voice prompt to download it once (about 230 MB).';
      }
      return value;
    });
  }
  return runtimeState.localProbeInFlight;
}

/** Reread an explicitly installed local runtime without restarting Next. */
export async function refreshLocalTtsAvailability(): Promise<void> {
  await runtimeState.localProbeInFlight?.catch(() => {});
  if (localTtsDaemonReady()) return;
  runtimeState.cachedLocal = null;
  runtimeState.cachedLocalAt = 0;
  runtimeState.localPython = undefined;
  runtimeState.lastLocalFailure = null;
  runtimeState.ownedElsewhere = null;
}

export function hostedPcmProviderConfigured(): boolean {
  return !!(elevenLabsKey() || openAiKey());
}

export type LocalTtsRuntimeState = 'ready' | 'warming' | 'unavailable';

export function localTtsRuntimeStatus(): { state: LocalTtsRuntimeState; reason: string } {
  const unsupported = pocketVoiceSupportReason();
  if (unsupported && !testDaemon()) return { state: 'unavailable', reason: unsupported };
  if (localTtsDaemonReady()) {
    return { state: 'ready', reason: 'The local Pocket Jarvis voice is ready.' };
  }
  const daemon = runtimeState.daemon;
  if (daemon?.alive && !daemon.proc.killed && daemon.readyState === 'warming') {
    return {
      state: 'warming',
      reason: 'Pocket is loading the local model and cloned voice. Spoken replies will turn on automatically.',
    };
  }
  if (runtimeState.ownedElsewhere) {
    return {
      state: 'unavailable',
      reason: `The Pocket voice is already running in another Cortex process (pid ${runtimeState.ownedElsewhere}); only one copy of the model is kept in memory.`,
    };
  }
  if (runtimeState.lastLocalFailure) {
    return { state: 'unavailable', reason: runtimeState.lastLocalFailure };
  }
  if (runtimeState.cachedLocal === false) {
    return {
      state: 'unavailable',
      reason: 'The offline voice is not downloaded yet. Choose it from the Live voice prompt to download it once (about 230 MB).',
    };
  }
  return {
    state: 'warming',
    reason: 'Pocket is preparing the local Jarvis voice. Spoken replies will turn on automatically.',
  };
}

/** Filesystem-only: no Python is started just to learn whether the voice is installed. */
async function probeLocal(): Promise<boolean> {
  if (testDaemon()) return true;
  if (pocketVoiceSupportReason()) return false;
  if (!(pocketRuntimeInstalled() && pocketModelOnDisk() && pocketProfileOnDisk())) return false;
  runtimeState.localPython = pocketInstalledPython() ?? undefined;
  return !!runtimeState.localPython;
}

/** True when at least one PCM provider can currently produce audio. Drives the
 *  capability route's `tts`/`duplex` so the mic is only kept open for barge-in
 *  when playback is actually AEC-observable PCM. */
export async function anyPcmProviderAvailable(): Promise<boolean> {
  return hostedPcmProviderConfigured() || localTtsDaemonReady();
}

/** Used before arming Live voice. Without the browser fallback, a cold Pocket
 * daemon should delay "Voice ready" briefly instead of making the first answer
 * text-only. */
export async function waitForPcmProviderReady(timeoutMs = CAPABILITY_READY_WAIT_MS): Promise<boolean> {
  if (hostedPcmProviderConfigured()) return true;
  if (localTtsDaemonReady()) return true;
  if (!(await localTtsAvailable())) return false;

  const warm = warmLocalDaemon().then(() => localTtsDaemonReady(), () => false);
  if (timeoutMs <= 0) return warm;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      warm,
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(localTtsDaemonReady()), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Preferred provider order. Local Pocket is the default no-key provider. When keys
 *  are configured, OpenAI (steered to the original British persona) is primary
 *  so the assistant keeps one consistent voice; ElevenLabs "George" and local
 *  Pocket remains a fallback. Override with CORTEX_VOICE_TTS_PROVIDER: set it to
 *  `elevenlabs` for the strongest British accent if OpenAI's is not convincing. */
function resolveOrder(): TtsProviderId[] {
  const hosted: TtsProviderId[] = [];
  if (openAiKey()) hosted.push('openai');
  if (elevenLabsKey()) hosted.push('elevenlabs');
  const base: TtsProviderId[] = hosted.length ? [...hosted, 'local'] : ['local'];

  const override = (process.env.CORTEX_VOICE_TTS_PROVIDER || '').trim().toLowerCase();
  if (override === 'local' || override === 'elevenlabs' || override === 'openai') {
    // Honor the explicit choice first, then keep the rest as graceful fallback.
    return [override, ...base.filter((id) => id !== override)];
  }
  return base;
}

/**
 * Try each provider in order; return the first that yields a PCM stream, else
 * null. The returned stream is raw 24 kHz 16-bit mono PCM.
 */
export async function synthesizePcm(
  req: TtsRequest,
): Promise<{ stream: ReadableStream<Uint8Array>; provider: TtsProviderId } | null> {
  const text = req.text.trim();
  if (!text) return null;
  for (const id of resolveOrder()) {
    const stream = await providerStream(id, { ...req, text });
    if (stream) return { stream, provider: id };
  }
  return null;
}

function providerStream(id: TtsProviderId, req: TtsRequest): Promise<ReadableStream<Uint8Array> | null> {
  if (id === 'local') return localStream(req);
  if (id === 'elevenlabs') return elevenLabsStream(req);
  return openAiStream(req);
}

async function openAiStream(req: TtsRequest): Promise<ReadableStream<Uint8Array> | null> {
  const key = openAiKey();
  if (!key) return null;
  const response = await fetch(OPENAI_TTS_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: process.env.CORTEX_VOICE_TTS_MODEL || 'gpt-4o-mini-tts',
      voice: process.env.CORTEX_VOICE_TTS_VOICE || DEFAULT_VOICE_TTS_VOICE,
      input: req.text.slice(0, 4096),
      instructions: (req.instruction?.trim() || CINEMATIC_BRITISH_INSTRUCTION).slice(0, 1200),
      response_format: 'pcm',
      stream_format: 'audio',
    }),
  }).catch(() => null);
  if (!response?.ok || !response.body) return null;
  return response.body;
}

async function elevenLabsStream(req: TtsRequest): Promise<ReadableStream<Uint8Array> | null> {
  const key = elevenLabsKey();
  if (!key) return null;
  const voiceId = process.env.CORTEX_ELEVENLABS_VOICE_ID || DEFAULT_ELEVENLABS_VOICE_ID;
  const model = process.env.CORTEX_ELEVENLABS_MODEL || DEFAULT_ELEVENLABS_MODEL;
  // ElevenLabs streams PCM natively when output_format=pcm_24000.
  const url = `${ELEVENLABS_BASE}/${encodeURIComponent(voiceId)}/stream?output_format=pcm_24000`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: req.text.slice(0, 4096), model_id: model }),
  }).catch(() => null);
  if (!response?.ok || !response.body) return null;
  return response.body;
}

/**
 * Persistent, warm Pocket TTS daemon.
 *
 * The Pocket model and reusable clone prompt are loaded once per machine: the
 * daemon is guarded by a cross-process lock (voice-tts/.daemon.lock, owner pid
 * plus OS start time), so a second Cortex process never starts another ~2.5 GB
 * copy. Frames are produced per synthesized utterance.
 *
 * Protocol (see scripts/tts_pocket.py): requests are newline JSON on the
 * daemon's stdin; responses are length-framed PCM on its stdout — repeated
 * [uint32 BE len][PCM] frames terminated by a [uint32 BE 0] frame. Readiness is
 * the line "READY" on stderr. Requests are serialized (one turn's chunks are
 * already sequential) so a single active frame consumer owns stdout at a time.
 */
export function localTtsDaemonReady(): boolean {
  const daemon = runtimeState.daemon;
  return !!daemon && daemon.alive && !daemon.proc.killed && daemon.readyState === 'ready';
}

function parseFrames(d: LocalTtsDaemon): void {
  for (;;) {
    if (d.buffer.length < 4) return;
    const len = d.buffer.readUInt32BE(0);
    if (len === 0) {
      d.buffer = d.buffer.subarray(4);
      const cb = d.onFrame;
      d.onFrame = null;
      cb?.(null); // end-of-response
      continue;
    }
    if (d.buffer.length < 4 + len) return;
    const payload = Buffer.from(d.buffer.subarray(4, 4 + len));
    d.buffer = d.buffer.subarray(4 + len);
    d.onFrame?.(payload);
  }
}

function daemonEnv(): NodeJS.ProcessEnv {
  // Model, tokenizer and cloned-voice state come from the single canonical
  // voice-tts directory, with every network path off.
  return pocketDaemonEnv(PY_ENV);
}

function releaseDaemonLock(): void {
  try { runtimeState.daemonLock?.release(); } catch { /* best effort */ }
  runtimeState.daemonLock = null;
}

let exitHookInstalled = false;
function installExitHook(): void {
  if (exitHookInstalled) return;
  exitHookInstalled = true;
  // Normal exits release the lock and stop the child; a crash is recovered by the next owner.
  process.once('exit', () => {
    try { runtimeState.daemon?.proc.kill('SIGTERM'); } catch { /* gone */ }
    releaseDaemonLock();
  });
}

function startDaemon(): LocalTtsDaemon | null {
  // One daemon per machine. Take the cross-process lock before spawning anything.
  const lock = tryAcquireInstanceLock(voiceTtsDaemonLockPath(), 'pocket-daemon');
  if (!lock.acquired) {
    runtimeState.ownedElsewhere = lock.holder.pid || null;
    return null;
  }
  runtimeState.ownedElsewhere = null;
  runtimeState.daemonLock = lock;
  installExitHook();
  const { python, script } = localTtsLaunch();
  const proc = spawn(python, [script, '--daemon'], {
    env: daemonEnv(),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  }) as ChildProcessWithoutNullStreams;
  if (proc.pid) lock.setChild(proc.pid);

  let resolveReady!: (v: boolean) => void;
  const readyPromise = new Promise<boolean>((resolve) => { resolveReady = resolve; });
  runtimeState.lastLocalFailure = null;
  const d: LocalTtsDaemon = {
    proc,
    ready: readyPromise,
    readyState: 'warming',
    stderr: '',
    buffer: Buffer.alloc(0),
    onFrame: null,
    chain: Promise.resolve(),
    alive: true,
  };
  const readyTimer = setTimeout(() => {
    d.readyState = 'failed';
    runtimeState.lastLocalFailure = 'Pocket did not finish loading its local model and cloned Jarvis voice in time. Retry Live voice; the model stays cached.';
    resolveReady(false);
    try { proc.kill(); } catch { /* already exited */ }
  }, DAEMON_READY_TIMEOUT_MS);
  readyTimer.unref?.();

  proc.stdout.on('data', (chunk: Buffer) => {
    d.buffer = Buffer.concat([d.buffer, chunk]);
    parseFrames(d);
  });
  proc.stderr.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    d.stderr = `${d.stderr}${text}`.slice(-4_096);
    if (text.includes('READY')) {
      d.readyState = 'ready';
      runtimeState.lastLocalFailure = null;
      clearTimeout(readyTimer);
      resolveReady(true);
      scheduleLocalTtsIdle();
    }
  });
  const die = () => {
    d.alive = false;
    d.readyState = 'failed';
    if (runtimeState.daemon === d) cancelLocalTtsIdle();
    if (runtimeState.daemonLock === lock) releaseDaemonLock();
    clearTimeout(readyTimer);
    resolveReady(false);
    d.onFrame?.(null); // unblock any in-flight request
    if (d.idleShutdown) runtimeState.lastLocalFailure = null;
    else runtimeState.lastLocalFailure ||= safeLocalTtsFailure(d.stderr);
    if (runtimeState.daemon === d) runtimeState.daemon = null;
  };
  proc.on('error', die);
  proc.on('exit', die);
  return d;
}

function safeLocalTtsFailure(stderr: string): string {
  const lower = stderr.toLowerCase();
  if (lower.includes('out of memory')) {
    return 'Pocket ran out of memory while loading or speaking. Close memory-heavy apps, then retry Live voice.';
  }
  if (lower.includes('release pocket model') || lower.includes('release pocket tokenizer') || lower.includes('checksum does not match')) {
    return 'The Pocket model is missing or corrupted. Download the voice again from the Live voice prompt.';
  }
  if (lower.includes('clone is missing') || lower.includes('safetensors') || lower.includes('audio prompt')) {
    return 'The reusable Pocket Jarvis voice clone is unavailable or incompatible. Download the voice again from the Live voice prompt.';
  }
  if (lower.includes('no module named') || lower.includes('not installed') || lower.includes('is required; found')) {
    return 'The Pocket voice engine is incomplete. Download the voice again from the Live voice prompt to repair it.';
  }
  return 'Pocket could not load the local model or reusable Jarvis voice. Retry Live voice, or download the voice again from its prompt.';
}

function ensureDaemon(): LocalTtsDaemon | null {
  const daemon = runtimeState.daemon;
  if (daemon && daemon.alive && !daemon.proc.killed) return daemon;
  runtimeState.daemon = startDaemon();
  return runtimeState.daemon;
}

/** Preload the local model so first use and hosted-provider fallback stay fast. */
export async function warmLocalDaemon(): Promise<void> {
  if (!(await localTtsAvailable())) return;
  try { await ensureDaemon()?.ready; } catch { /* best effort */ }
}

async function localStream(req: TtsRequest): Promise<ReadableStream<Uint8Array> | null> {
  if (!(await localTtsAvailable())) return null;
  const d = ensureDaemon();
  if (!d) return null;
  if (!(await localReadyWithin(d, LOCAL_READY_GRACE_MS)) || !d.alive || d.proc.killed) return null;
  runtimeState.activeRequests = (runtimeState.activeRequests || 0) + 1;
  cancelLocalTtsIdle();

  return new Promise<ReadableStream<Uint8Array> | null>((resolveStream) => {
    // Serialize requests: the next chunk waits until this one's frames are fully
    // drained from the shared stdout, then releases the chain.
    d.chain = d.chain.then(() => new Promise<void>((release) => {
      if (!d.alive || d.proc.killed) {
        runtimeState.activeRequests = Math.max(0, (runtimeState.activeRequests || 0) - 1);
        scheduleLocalTtsIdle();
        resolveStream(null); release(); return;
      }
      let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
      let cancelled = false;
      let finished = false;
      let receivedBytes = 0;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try { controller?.close(); } catch { /* already closed */ }
        runtimeState.activeRequests = Math.max(0, (runtimeState.activeRequests || 0) - 1);
        scheduleLocalTtsIdle();
        release();
      };
      const timer = setTimeout(() => {
        // Once a framed response times out, this stdout stream can no longer be
        // assigned safely: late frames would otherwise reach the next request's
        // callback. Retire the daemon and let the next request start a clean one.
        d.onFrame = null;
        d.alive = false;
        d.readyState = 'failed';
        runtimeState.lastLocalFailure = 'Pocket timed out while producing speech. Retry Live voice.';
        if (runtimeState.daemon === d) runtimeState.daemon = null;
        try { d.proc.kill(); } catch { /* already exited */ }
        finish();
      }, LOCAL_TIMEOUT_MS);
      const stream = new ReadableStream<Uint8Array>({
        start(c) { controller = c; },
        cancel() { cancelled = true; },
      });
      d.onFrame = (payload) => {
        if (payload === null) {
          if (receivedBytes === 0 && !cancelled) {
            d.alive = false;
            d.readyState = 'failed';
            runtimeState.lastLocalFailure = safeLocalTtsFailure(d.stderr);
            if (runtimeState.daemon === d) runtimeState.daemon = null;
            try { d.proc.kill(); } catch { /* already exited */ }
          }
          finish();
          return;
        }
        receivedBytes += payload.length;
        if (!cancelled) { try { controller?.enqueue(new Uint8Array(payload)); } catch { /* closed */ } }
      };
      try {
        d.proc.stdin.write(`${JSON.stringify({ text: req.text, lang: req.lang || 'en' })}\n`);
      } catch {
        d.onFrame = null;
        d.alive = false;
        d.readyState = 'failed';
        runtimeState.lastLocalFailure = 'Pocket stopped before it could produce speech. Retry Live voice.';
        if (runtimeState.daemon === d) runtimeState.daemon = null;
        try { d.proc.kill(); } catch { /* already exited */ }
        resolveStream(null);
        finish();
        return;
      }
      resolveStream(stream);
    }));
  });
}

function localReadyWithin(d: LocalTtsDaemon, timeoutMs: number): Promise<boolean> {
  if (d.readyState === 'ready') return Promise.resolve(true);
  if (d.readyState === 'failed' || !d.alive || d.proc.killed) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    timer.unref?.();
    d.ready.then((ready) => {
      clearTimeout(timer);
      resolve(ready);
    }, () => {
      clearTimeout(timer);
      resolve(false);
    });
  });
}
