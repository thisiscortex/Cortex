const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const testRoot = process.env.NODE_ENV === 'test' && path.isAbsolute(process.env.CORTEX_VOICE_TEST_RUNTIME_ROOT || '')
  ? process.env.CORTEX_VOICE_TEST_RUNTIME_ROOT : null;
const VOICE_RUNTIME_ROOT = testRoot || path.join(os.homedir(), '.cortex-ai-sessions', 'voice-runtime');
const ENTRYPOINTS = Object.freeze({ stt: 'stt_daemon.py', tts: 'tts_pocket.py' });
let systemVersion;

function currentMacosVersion() {
  if (process.platform !== 'darwin') return '';
  if (systemVersion !== undefined) return systemVersion;
  try {
    systemVersion = typeof process.getSystemVersion === 'function'
      ? process.getSystemVersion()
      : execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8', timeout: 2_000 }).trim();
  } catch { systemVersion = ''; }
  return systemVersion;
}

function regularInside(root, relative, maxBytes, executable = false) {
  const pathname = path.join(root, relative);
  const stat = fs.lstatSync(pathname);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes
    || (executable && (stat.mode & 0o111) === 0)) return null;
  const real = fs.realpathSync(pathname);
  return real.startsWith(`${root}${path.sep}`) ? real : null;
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Verify only an already installed immutable voice component. No network or model startup. */
function installedVoiceRuntime(component, options = {}) {
  if (!(component in ENTRYPOINTS)) return null;
  const base = options.root || VOICE_RUNTIME_ROOT;
  const target = path.join(base, component, 'current');
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const version = options.macosVersion === undefined ? currentMacosVersion() : options.macosVersion;
  if (platform !== 'darwin' || arch !== 'arm64') return null;
  try {
    const rootStat = fs.lstatSync(target);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return null;
    const root = fs.realpathSync(target);
    const manifestFile = regularInside(root, 'manifest.json', 8 * 1024);
    if (!manifestFile) return null;
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const major = Number(String(version).split('.')[0]);
    const required = Number(String(manifest.minimumMacos).split('.')[0]);
    if (manifest.schemaVersion !== 1 || manifest.id !== 'cortex-voice-runtime'
      || manifest.component !== component || !/^0\.\d+\.\d+$/.test(manifest.version)
      || !Number.isSafeInteger(major) || !Number.isSafeInteger(required)
      || required < 14 || required > major
      || manifest.target !== `darwin-arm64-macos${required}`
      || manifest.python !== 'python/bin/python3.12'
      || manifest.script !== `runtime/${ENTRYPOINTS[component]}`
      || !/^[a-f0-9]{64}$/.test(manifest.scriptSha256)
      || !/^[a-f0-9]{64}$/.test(manifest.lockSha256)
      || manifest.modelIncluded !== false || manifest.voiceCloneIncluded !== false) return null;
    const python = regularInside(root, manifest.python, 100 * 1024 * 1024, true);
    const script = regularInside(root, manifest.script, 2 * 1024 * 1024);
    const lock = regularInside(root, 'requirements.lock.txt', 512 * 1024);
    if (!python || !script || !lock || sha256(script) !== manifest.scriptSha256
      || sha256(lock) !== manifest.lockSha256) return null;
    return { component, version: manifest.version, root, python, script, target: manifest.target };
  } catch { return null; }
}

module.exports = { VOICE_RUNTIME_ROOT, installedVoiceRuntime };
