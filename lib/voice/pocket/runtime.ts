import { spawn, type ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ensureManagedPython } from '@/lib/appstore/python-runtime';
import { ensureManagedUv } from '@/lib/appstore/uv-runtime';
import { SCRIPTS_DIR, findPythonBin } from '@/lib/paths';
import { dedupeSharedLibsQuietly, sharedLibsEnvironment } from '@/lib/shared-libs';
import { acquireInstanceLock } from '@/lib/voice/tts-lock';
import { POCKET_TTS_VERSION, pocketModelDir, pocketProfilePath, pocketVenvDir, pocketVenvPython, voiceTtsLockDir, voiceTtsRootIsolated } from './manifest';

/**
 * The Pocket engine: a Python venv holding `pocket-tts==2.1.0` (PyTorch), built
 * on first consent from Cortex's managed uv + Python (lib/appstore/*-runtime.ts,
 * shared with every App Store app) under a cross-process lock. Machines whose
 * installer already provisioned `voice-tts/.venv` (or point
 * CORTEX_VOICE_TTS_PYTHON at a compatible one) keep it: nothing is rebuilt.
 */

type InstalledVoiceComponent = { readonly python: string; readonly script: string };
const { installedVoiceRuntime } = require('../../../electron/voice-runtime-main') as {
  installedVoiceRuntime: (component: 'tts') => InstalledVoiceComponent | null;
};

export class PocketRuntimeError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'PocketRuntimeError';
  }
}

export function pocketScriptPath(): string { return path.join(SCRIPTS_DIR, 'tts_pocket.py'); }

/** The daemon script that goes with `python`: an installed external voice runtime brings its own pinned copy. */
export function pocketScriptFor(python: string): string {
  const external = installedVoiceRuntime('tts');
  return external && external.python === python ? external.script : pocketScriptPath();
}
export function pocketBundledAssetsDir(): string { return path.join(SCRIPTS_DIR, 'voice-assets'); }

/** True when `<venv>/lib/python3.x/site-packages` (or Lib/ on Windows) has the pinned pocket-tts dist-info. No process is spawned. */
export function pocketPackageInstalledFor(python: string): boolean {
  const venv = path.dirname(path.dirname(python));
  const candidates: string[] = [];
  if (process.platform === 'win32') candidates.push(path.join(venv, 'Lib', 'site-packages'));
  else {
    try {
      for (const entry of fs.readdirSync(path.join(venv, 'lib'))) {
        if (/^python3\.\d+$/.test(entry)) candidates.push(path.join(venv, 'lib', entry, 'site-packages'));
      }
    } catch { /* not a venv */ }
  }
  return candidates.some((site) => fs.existsSync(path.join(site, `pocket_tts-${POCKET_TTS_VERSION}.dist-info`)));
}

/** Pythons that may hold pocket-tts, in preference order (same set the provider probes). */
export function pocketPythonCandidates(): string[] {
  const managed = pocketVenvPython();
  // An isolated test tree must never pick up the developer's real venv.
  if (voiceTtsRootIsolated()) return fs.existsSync(managed) ? [managed] : [];
  const configured = process.env.CORTEX_VOICE_TTS_PYTHON?.trim();
  return [...new Set([
    configured && configured !== managed ? configured : undefined,
    installedVoiceRuntime('tts')?.python,
    configured,
    fs.existsSync(managed) ? managed : undefined,
    fs.existsSync(managed) ? undefined : findPythonBin(),
  ].filter((value): value is string => !!value))];
}

export function pocketInstalledPython(): string | null {
  return pocketPythonCandidates().find(pocketPackageInstalledFor) ?? null;
}

export function pocketRuntimeInstalled(): boolean {
  return pocketInstalledPython() !== null;
}

/** Can the bundled daemon script and clone state be found? (A source checkout and a packaged app both have them.) */
export function pocketKitAvailable(): { ok: boolean; reason?: string } {
  const missing = [pocketScriptPath(), path.join(pocketBundledAssetsDir(), 'jarvis-pocket.safetensors'), path.join(pocketBundledAssetsDir(), 'pocket-model', 'english.yaml')]
    .filter((file) => !fs.existsSync(file));
  return missing.length ? { ok: false, reason: 'This Cortex build is missing its voice files. Update Cortex and try again.' } : { ok: true };
}

function run(command: string, args: string[], signal: AbortSignal | undefined, timeoutMs: number, env?: NodeJS.ProcessEnv): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new PocketRuntimeError('Cancelled.', 'cancelled')); return; }
    let child: ChildProcess;
    try {
      child = spawn(command, args, {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: { ...(env ?? process.env), VIRTUAL_ENV: '', PYTHONDONTWRITEBYTECODE: '1' },
        windowsHide: true,
      });
    } catch (error) {
      reject(new PocketRuntimeError(error instanceof Error ? error.message : 'spawn failed', 'pocket_spawn_failed'));
      return;
    }
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => { stderr = `${stderr}${chunk.toString('utf8')}`.slice(-2_000); });
    const onAbort = () => { try { child.kill('SIGTERM'); } catch { /* gone */ } };
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(onAbort, timeoutMs);
    timer.unref?.();
    child.once('error', (error) => { clearTimeout(timer); reject(new PocketRuntimeError(error.message, 'pocket_spawn_failed')); });
    child.once('exit', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) reject(new PocketRuntimeError('Cancelled.', 'cancelled'));
      else if (code === 0) resolve();
      else reject(new PocketRuntimeError(`${path.basename(command)} exited with code ${code}. ${stderr.trim().split('\n').slice(-2).join(' ')}`.trim(), 'pocket_install_failed'));
    });
  });
}

async function installVenv(signal: AbortSignal | undefined, onStage: (stage: 'python' | 'packages') => void): Promise<void> {
  onStage('python');
  const [uv, python] = await Promise.all([ensureManagedUv(), ensureManagedPython()]);
  onStage('packages');
  fs.rmSync(pocketVenvDir(), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(pocketVenvDir()), { recursive: true, mode: 0o700 });
  // One uv wheel cache for every Cortex-launched uv, hardlinked into the venv (lib/shared-libs).
  const env = { ...process.env, ...sharedLibsEnvironment() };
  await run(uv.uv, ['venv', '--python', python.pythonBin, pocketVenvDir()], signal, 5 * 60_000, env);
  await run(uv.uv, ['pip', 'install', '--python', pocketVenvPython(), `pocket-tts==${POCKET_TTS_VERSION}`], signal, 30 * 60_000, env);
}

/**
 * Idempotent; the cross-process lock makes a second caller wait and then find
 * it ready. Does NOT touch the model (that is model-install.ts).
 */
export async function ensurePocketRuntime(options: {
  signal?: AbortSignal;
  onStage?: (stage: 'waiting' | 'python' | 'packages') => void;
} = {}): Promise<void> {
  if (pocketRuntimeInstalled()) return;
  const lock = await acquireInstanceLock(path.join(voiceTtsLockDir(), 'pocket-runtime.lock'), {
    label: 'pocket-runtime',
    signal: options.signal,
    onWaiting: () => options.onStage?.('waiting'),
  });
  try {
    if (pocketRuntimeInstalled()) return;
    await installVenv(options.signal, (stage) => options.onStage?.(stage));
    if (!pocketRuntimeInstalled()) throw new PocketRuntimeError('pocket-tts did not install into the voice environment.', 'pocket_install_failed');
    // Share byte-identical native dependencies with the other voice venvs; best effort, never fails the install.
    if (!voiceTtsRootIsolated()) await dedupeSharedLibsQuietly();
  } finally {
    lock.release();
  }
}

/** Environment for `tts_pocket.py` so every path (also a test root) is explicit and offline. */
export function pocketDaemonEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return {
    ...base,
    HF_HUB_OFFLINE: '1',
    TRANSFORMERS_OFFLINE: '1',
    CORTEX_VOICE_TTS_POCKET_MODEL_DIR: pocketModelDir(),
    CORTEX_VOICE_TTS_POCKET_STATE: pocketProfilePath(),
    CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR: pocketBundledAssetsDir(),
  };
}

/** Offline end-to-end check: provisions the clone state and loads the model (what the installers run). */
export async function verifyPocketOffline(python: string, signal?: AbortSignal): Promise<void> {
  await run(python, [pocketScriptPath(), '--prepare', '--check'], signal, 180_000, pocketDaemonEnv(process.env));
}
