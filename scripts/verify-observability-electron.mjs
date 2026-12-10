import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-observability-electron-'));
const live = process.argv.includes('--live');
const noFaults = process.argv.includes('--no-faults');
const generated = fs.mkdtempSync(path.join(path.resolve('.cortex-run'), 'observability-'));
const env = { ...Object.fromEntries(['PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'USER', 'LOGNAME', 'SHELL', 'TERM', '__CF_USER_TEXT_ENCODING']
  .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]])), CORTEX_OBSERVABILITY_SMOKE_DIR: scratch };
env.CORTEX_OBSERVABILITY_UTILITY_FIXTURE = path.join(generated, 'utility.cjs');
delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_OBSERVABILITY_URL; delete env.ELECTRON_OBSERVABILITY_TOKEN;
function runElectron(args, timeout) {
  const result = spawnSync(require('electron'), args, { env, detached: true, encoding: 'utf8', timeout, killSignal: 'SIGKILL' });
  if (result.pid && process.platform !== 'win32') {
    try { process.kill(-result.pid, 'SIGKILL'); } catch { /* Owned group already exited. */ }
  }
  return result;
}
try {
  const build = spawnSync('bun', ['build', 'scripts/observability/renderer-smoke.ts', '--target=browser', '--minify',
    '--define', 'process.env={"NODE_ENV":"production"}', '--outfile', path.join(scratch, 'renderer.js')], { env, encoding: 'utf8' });
  assert.equal(build.status, 0, build.stderr);
  const settingsBuild = spawnSync('bun', ['build', 'scripts/observability/settings-smoke.tsx', '--target=browser', '--minify',
    '--define', 'process.env={"NODE_ENV":"production"}', '--outdir', scratch, '--entry-naming', 'settings.[ext]'], { env, encoding: 'utf8' });
  assert.equal(settingsBuild.status, 0, settingsBuild.stderr);
  const utilityBuild = spawnSync('bun', ['build', 'scripts/observability/utility-smoke.ts', '--target=node', '--format=cjs',
    '--external=@sentry/nextjs', '--outfile', env.CORTEX_OBSERVABILITY_UTILITY_FIXTURE], { env, encoding: 'utf8' });
  assert.equal(utilityBuild.status, 0, utilityBuild.stderr);
  if (!live && !noFaults) {
    const crash = runElectron([path.resolve('scripts/observability/electron-smoke.cjs'), '--crash-main'], 10000);
    assert(crash.signal || crash.status !== 0, 'Disposable main did not crash');
  }
  const run = runElectron([path.resolve('scripts/observability/electron-smoke.cjs'), ...(live ? ['--live'] : noFaults ? [] : ['--after-crash'])], 30000);
  if (!fs.existsSync(path.join(scratch, 'result.json'))) throw new Error(`Smoke failed before receipt: ${run.stderr.slice(-1800)}`);
  const report = JSON.parse(fs.readFileSync(path.join(scratch, 'result.json'), 'utf8'));
  assert.equal(run.status, 0, JSON.stringify(report)); assert.equal(report.ok, true, JSON.stringify(report));
  // Keep only filtered evidence; raw Electron output may contain the synthetic
  // original errors and is intentionally not printed or uploaded.
  console.log(JSON.stringify({ ...report, reports: undefined, evidence: path.join(scratch, 'result.json') }));
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally { fs.rmSync(generated, { recursive: true, force: true }); }
