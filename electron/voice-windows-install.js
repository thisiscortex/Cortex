'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { provisionPocketVoice } = require('./voice-pocket-install');

const PACKAGE = 'pocket-tts==2.1.0';
const VERSION_PROBE = 'import json,sys; print(json.dumps(list(sys.version_info[:2]))); sys.exit(0 if (3,10)<=sys.version_info[:2]<(3,13) else 1)';
const PACKAGE_PROBE = 'import importlib.metadata as m,sys; assert m.version("pocket-tts")=="2.1.0"; import torch; from pocket_tts import TTSModel';

function regularDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()
    || (typeof process.getuid === 'function' && stat.uid !== process.getuid())) {
    throw new Error('The managed voice directory has an unsafe owner or type.');
  }
}

/** Drain package output privately; only fixed milestones reach the renderer. */
function runPython(executable, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', PIP_DISABLE_PIP_VERSION_CHECK: '1',
        ...options.env },
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output = (output + chunk).slice(-8192); });
    child.stderr.on('data', () => {});
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const timer = setTimeout(() => {
      if (child.pid) {
        const stop = spawn('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        stop.once('error', () => {});
      }
      finish(new Error('The local voice runtime step timed out. Retry setup.'));
    }, options.timeoutMs || 30000);
    child.once('error', () => finish(new Error('The selected Python runtime could not start.')));
    child.once('close', (code) => finish(null, { code, output }));
  });
}

/** Fixed Windows Pocket repair; it never updates the application or base Python. */
async function installWindowsPocketVoice({ scriptsDir, candidates = [], root,
  onProgress, run = runPython, provision = provisionPocketVoice } = {}) {
  const voiceRoot = root || path.join(os.homedir(), '.cortex-ai-sessions', 'voice-tts');
  if (!path.isAbsolute(scriptsDir || '') || !path.isAbsolute(voiceRoot)) {
    throw new Error('The managed voice paths must be absolute.');
  }
  regularDirectory(voiceRoot);
  const venv = path.join(voiceRoot, '.venv');
  if (fs.existsSync(venv)) regularDirectory(venv);
  const python = path.join(venv, 'Scripts', 'python.exe');
  const bundledAssets = path.join(scriptsDir, 'voice-assets');
  const script = path.join(scriptsDir, 'tts_pocket.py');
  const progress = (stage) => onProgress?.({ stage, component: 'tts' });
  const usable = async (file) => {
    try {
      if ((await run(file, ['-c', VERSION_PROBE])).code !== 0) return false;
      return (await run(file, ['-c', PACKAGE_PROBE])).code === 0;
    } catch { return false; }
  };
  const qualify = (file) => provision({ python: file, script, root: voiceRoot, assetsDir: bundledAssets }, {
    root: voiceRoot, bundledAssets, onProgress,
    signal: AbortSignal.timeout(15 * 60000),
  });
  progress('runtime_prepare');
  if (fs.existsSync(python) && await usable(python)) {
    const result = await qualify(python);
    return { ...result, platform: 'win32' };
  }

  let base = null;
  const choices = [...candidates, ...['-3.12', '-3.11', '-3.10'].map((version) => ({ executable: 'py', args: [version] }))];
  for (const candidate of choices) {
    try {
      if ((await run(candidate.executable, [...candidate.args, '-c', VERSION_PROBE], { timeoutMs: 3000 })).code === 0) {
        base = candidate; break;
      }
    } catch { /* a missing, Store-alias, or incompatible candidate is not Python */ }
  }
  if (!base) throw new Error('Local voice needs a working Python 3.10–3.12 installation. Install Python 3.12, then retry.');
  // PyTorch ships long header names. Keep the temporary prefix short enough
  // for hosts whose Python/pip still enforce Windows' legacy path limit.
  const stage = path.join(voiceRoot, `.venv-s-${randomUUID().slice(0, 8)}`);
  const backup = path.join(voiceRoot, `.venv-backup-${randomUUID()}`);
  const stagedPython = path.join(stage, 'Scripts', 'python.exe');
  const removeOwned = (directory) => {
    if (path.dirname(path.resolve(directory)) !== path.resolve(voiceRoot)
      || !path.basename(directory).startsWith('.venv-')) throw new Error('Unsafe voice cleanup path.');
    fs.rmSync(directory, { recursive: true, force: true });
  };
  let promoted = false;
  let saved = false;
  try {
    if ((await run(base.executable, [...base.args, '-m', 'venv', stage], { timeoutMs: 120000 })).code !== 0) {
      throw new Error('Could not prepare the managed local voice Python environment.');
    }
    progress('package');
    if ((await run(stagedPython, ['-m', 'pip', 'install', '--no-compile', '--upgrade', PACKAGE], { timeoutMs: 15 * 60000 })).code !== 0) {
      throw new Error('Could not install the local voice engine. Check the network and available disk space, then retry.');
    }
    await qualify(stagedPython);
    if (fs.existsSync(venv)) { fs.renameSync(venv, backup); saved = true; }
    try { fs.renameSync(stage, venv); promoted = true; }
    catch (error) { if (saved) { fs.renameSync(backup, venv); saved = false; } throw error; }
    progress('profile_verify');
    await qualify(python);
    if (saved) { try { removeOwned(backup); } catch { /* an old native DLL can keep its rollback copy locked */ } }
    progress('ready');
    return { state: 'ready', platform: 'win32' };
  } catch (error) {
    if (promoted) {
      const failed = path.join(voiceRoot, `.venv-failed-${randomUUID()}`);
      fs.renameSync(venv, failed);
      if (saved) fs.renameSync(backup, venv);
      removeOwned(failed);
    }
    throw error;
  } finally { if (fs.existsSync(stage)) removeOwned(stage); }
}

module.exports = { installWindowsPocketVoice, runPython };
