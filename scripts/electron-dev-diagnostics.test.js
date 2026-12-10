'use strict';
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('development monitor records bounded frames without error contents or changing error handling', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dev-diagnostics-'));
  try {
    const file = path.join(root, 'errors.jsonl');
    const child = spawnSync(process.execPath, ['--require', path.join(__dirname, 'electron-dev-diagnostics.cjs'), '-e', `
      let failures=0;
      process.on('uncaughtException',error=>{if(typeof error.stack!=='string')process.exit(99);if(++failures===20)process.exit(17);});
      for(let i=0;i<20;i++)setImmediate(()=>{throw Object.assign(new Error('secret-fixture-never-log'),{code:'E_FIXTURE'});});
    `], { env: { ...process.env, CORTEX_DEV_DIAGNOSTIC_FILE: file }, timeout: 4000 });
    assert.equal(child.status, 17, 'the pre-existing handler must still receive every failure');
    const text = fs.readFileSync(file, 'utf8');
    const records = text.trim().split('\n').map(JSON.parse);
    assert.equal(records.length, 16);
    assert.equal(text.includes('secret-fixture-never-log'), false);
    assert(records.every(record => record.code === 'E_FIXTURE' && record.frames.length <= 12 && /^[a-f0-9]{64}$/.test(record.messageDigest)));
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// Runs a child with a Next-like `uncaughtException` handler that logs every
// failure, detaches the reader of its stdout/stderr, then reports how many
// exceptions reached the handler. The child's own output is dead by then, so
// it reports through a file.
function runWithDeadStdio({ guard, childBody }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-dev-stdio-'));
  const report = path.join(root, 'report.json');
  const args = [
    ...(guard ? ['--require', path.join(__dirname, 'electron-dev-diagnostics.cjs')] : []),
    '-e', `
      const fs = require('node:fs');
      const seen = [];
      process.on('uncaughtException', (reason) => { seen.push(reason && reason.code); console.error(reason); });
      const tick = setInterval(() => console.log('GET /api/session/activity 200 in 30ms'), 20);
      ${childBody}
      setTimeout(() => {
        clearInterval(tick);
        fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify({
          total: seen.length,
          epipe: seen.filter((code) => code === 'EPIPE').length,
          fixture: seen.filter((code) => code === 'E_REAL_FAILURE').length,
        }));
        process.exit(0);
      }, 800);
    `,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, CORTEX_DEV_DIAGNOSTIC_FILE: '' },
    });
    // Whatever was reading the dev server's output goes away.
    setTimeout(() => { child.stdout.destroy(); child.stderr.destroy(); }, 120);
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('child did not exit')); }, 10_000);
    child.on('exit', () => {
      clearTimeout(timer);
      try { resolve(JSON.parse(fs.readFileSync(report, 'utf8'))); }
      catch (error) { reject(error); }
      finally { fs.rmSync(root, { recursive: true, force: true }); }
    });
  });
}

test('a dead stdout/stderr does not turn into an uncaughtException loop', async () => {
  const unguarded = await runWithDeadStdio({ guard: false, childBody: '' });
  // Control: without the guard the loop is real, which is what this protects against.
  assert(unguarded.epipe > 100, `expected a runaway EPIPE loop without the guard, saw ${unguarded.epipe}`);

  const guarded = await runWithDeadStdio({ guard: true, childBody: '' });
  assert.equal(guarded.epipe, 0, 'a dead log stream must never surface as an exception');
  assert.equal(guarded.total, 0);
});

test('the stdio guard does not swallow real failures', async () => {
  const guarded = await runWithDeadStdio({
    guard: true,
    childBody: `setTimeout(() => { throw Object.assign(new Error('real'), { code: 'E_REAL_FAILURE' }); }, 400);`,
  });
  assert.equal(guarded.fixture, 1, 'an unrelated exception must still reach the existing handler');
  assert.equal(guarded.epipe, 0);
});
