import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const app = path.resolve(process.argv[2] || 'dist-electron/mac-arm64/Cortex.app');
const live = process.argv.includes('--live');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-reporting-packaged-'));
fs.chmodSync(root, 0o700);
fs.writeFileSync(path.join(root, '.cortex-release-smoke.json'), JSON.stringify({ pid: process.pid }), { mode: 0o600 });
const listener = net.createServer();
await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
const port = listener.address().port; await new Promise(resolve => listener.close(resolve));
const env = { ...Object.fromEntries(['PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'USER', 'LOGNAME', 'SHELL', '__CF_USER_TEXT_ENCODING']
  .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]])),
  HOME: root, PORT: String(port), CORTEX_PROJECT_DIR: path.join(root, 'state'), CORTEX_DATA_DIR: path.join(root, 'state'),
  CORTEX_MACOS_RELEASE_SMOKE_DIR: root, CORTEX_OBSERVABILITY_RELEASE_SMOKE: '1',
  CORTEX_SENTRY_ENVIRONMENT: 'staging', CORTEX_OBSERVABILITY_SMOKE_LIVE: live ? '1' : '0' };
fs.mkdirSync(env.CORTEX_PROJECT_DIR);
const executable = path.join(app, 'Contents', 'MacOS', fs.readdirSync(path.join(app, 'Contents', 'MacOS'))[0]);
const log = fs.openSync(path.join(root, 'app.log'), 'w');
const child = spawn(executable, [], { env, detached: true, stdio: ['ignore', log, log] });
let spawnError; child.on('error', error => { spawnError = error; });
const resultFile = path.join(root, 'reporting-result.json');
try {
  const deadline = Date.now() + 180000; let result;
  while (Date.now() < deadline) {
    if (spawnError) throw spawnError;
    if (fs.existsSync(resultFile)) {
      try { result = JSON.parse(fs.readFileSync(resultFile, 'utf8')); } catch {}
      if (result?.ok || result?.failure) break;
    }
    if (child.exitCode !== null) throw new Error('Packaged app exited before receipt');
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert(result?.ok, result?.failure || 'Packaged reporting smoke exceeded deadline');
  console.log(JSON.stringify({ ok: result.ok, live, runtimes: result.runtimes, optOut: result.optOut,
    rendererCrash: result.rendererCrash, eventIds: result.events.map(event => ({ id: event.event_id, runtime: event.tags.runtime, operation: event.tags.operation })), evidence: resultFile }));
} catch (error) {
  // Keep local evidence for diagnosis, but never print raw app output.
  console.error(error.message); console.error(`Disposable evidence: ${root}`); process.exitCode = 1;
} finally {
  if (child.pid) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} }
  await new Promise(resolve => setTimeout(resolve, 1500));
  if (child.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }
  fs.closeSync(log);
}
