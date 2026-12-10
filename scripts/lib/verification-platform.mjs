import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function normalizeLf(value) {
  return String(value).replace(/\r\n?/g, '\n');
}

export function createNodeCliFixture(directory, name, source) {
  const fixture = path.join(directory, `${name}.cjs`);
  fs.writeFileSync(fixture, `'use strict';\n${source}\n`, { mode: 0o700 });
  return { binPath: process.execPath, binArgsPrefix: [fixture], fixture };
}

export async function removeVerifierTempDir(directory, options = {}) {
  const attempts = options.attempts ?? (process.platform === 'win32' ? 8 : 1);
  const delayMs = options.delayMs ?? 75;
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 0 });
      return;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }
  throw lastError;
}

export function browserExecutableCandidates(environment = process.env, platform = process.platform) {
  const candidates = [environment.CHROME_PATH];
  if (platform === 'win32') {
    for (const root of [environment.PROGRAMFILES, environment['PROGRAMFILES(X86)'], environment.LOCALAPPDATA]) {
      if (!root) continue;
      candidates.push(
        path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'),
        path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      );
    }
  } else if (platform === 'darwin') {
    candidates.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }
  return [...new Set(candidates.filter(Boolean))];
}

export function findBrowserExecutable(environment = process.env, platform = process.platform, exists = fs.existsSync) {
  return browserExecutableCandidates(environment, platform).find((candidate) => exists(candidate)) || null;
}

export function gitBashCandidates(environment = process.env, platform = process.platform) {
  if (platform !== 'win32') return ['/bin/bash'];
  const candidates = [environment.GIT_BASH_PATH];
  for (const root of [environment.PROGRAMFILES, environment['PROGRAMFILES(X86)'], environment.LOCALAPPDATA]) {
    if (!root) continue;
    candidates.push(path.win32.join(root, 'Git', 'bin', 'bash.exe'));
  }
  return [...new Set(candidates.filter(Boolean))];
}

export function findGitBash(environment = process.env, platform = process.platform, exists = fs.existsSync) {
  return gitBashCandidates(environment, platform).find((candidate) => exists(candidate)) || null;
}

export function qualifiedPythonForVerifier(environment = process.env, platform = process.platform) {
  const candidates = [];
  if (environment.PYTHON_BIN) candidates.push({ command: environment.PYTHON_BIN, args: [], label: 'PYTHON_BIN' });
  if (platform === 'win32') {
    candidates.push(
      { command: 'py', args: ['-3.12'], label: 'py -3.12' },
      { command: 'python3.12', args: [], label: 'python3.12' },
      { command: 'python3', args: [], label: 'python3' },
      { command: 'python', args: [], label: 'python' },
    );
  } else {
    candidates.push(
      { command: 'python3.12', args: [], label: 'python3.12' },
      { command: 'python3', args: [], label: 'python3' },
      { command: 'python', args: [], label: 'python' },
    );
  }
  const failures = [];
  const probe = 'import json,platform,struct,sys; print(json.dumps({"executable":sys.executable,"version":"%d.%d.%d"%sys.version_info[:3],"architecture":platform.machine(),"bits":struct.calcsize("P")*8}))';
  for (const candidate of candidates) {
    const result = spawnSync(candidate.command, [...candidate.args, '-c', probe], {
      encoding: 'utf8',
      timeout: 10_000,
      windowsHide: true,
    });
    if (result.error) { failures.push(`${candidate.label}: ${result.error.message}`); continue; }
    if (result.status !== 0) { failures.push(`${candidate.label}: exit ${result.status}`); continue; }
    try {
      const metadata = JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
      const [major, minor] = String(metadata.version).split('.').map(Number);
      if (major !== 3 || minor < 10 || minor > 12 || metadata.bits !== 64) {
        failures.push(`${candidate.label}: unsupported ${metadata.version}/${metadata.bits}-bit`);
        continue;
      }
      return { command: metadata.executable || candidate.command, args: [], metadata };
    } catch {
      failures.push(`${candidate.label}: invalid qualification output`);
    }
  }
  throw new Error(`No qualified Python 3.10-3.12 (64-bit) interpreter found. ${failures.join('; ')}`);
}

export function gitIndexMode(repositoryRoot, relativePath) {
  const result = spawnSync('git', ['ls-files', '--stage', '--', relativePath], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
  });
  if (result.status !== 0) throw new Error(`git ls-files failed for ${relativePath}: ${result.stderr}`);
  const mode = result.stdout.trim().match(/^(\d{6})\s/)?.[1];
  if (!mode) throw new Error(`No Git-index mode found for ${relativePath}`);
  return mode;
}

export function assertUnsupportedPlatform(result, expectedCode = 'unsupported_platform') {
  if (!result || result.code !== expectedCode) {
    throw new Error(`Expected ${expectedCode}, received ${JSON.stringify(result)}`);
  }
  return result;
}
// Minimal package consumed by the real AI Trader install-status reader.
export function writeAiTraderMcpInstallFixture(root) {
  const packageRoot = path.join(root, 'appstore', 'ai-trader');
  const current = path.join(packageRoot, 'current');
  fs.mkdirSync(path.join(current, 'runtime', 'js'), { recursive: true });
  const files = {
    'install-state.json': { status: 'installed', packageTrust: 'local-checkout', version: '1.0.0' },
    'current/cortex-app.json': { id: 'ai-trader', version: '1.0.0' },
    'current/ai-trader-runtime.json': { schemaVersion: 1, id: 'ai-trader', hostAbi: 1,
      runtimeDir: 'runtime', runtimeVersion: '1.0.148', files: { 'js/background.js': 'fixture', 'options.html': 'fixture' } },
    'current/runtime/manifest.json': { version: '1.0.148' },
    'current/runtime/js/background.js': '',
    'current/runtime/options.html': '',
  };
  for (const [relative, value] of Object.entries(files)) fs.writeFileSync(path.join(packageRoot, relative), JSON.stringify(value));
}
