'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { Worker } = require('node:worker_threads');
test('independent observer detects blocked main and suppresses suspend and opt-out', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-observability-health-'));
  const worker = new Worker(path.resolve('electron/observability/health-worker.js'), { workerData: {
    directory, config: { configured: true, release: 'cortex@dev+local', environment: 'staging', dist: 'test' },
    defaultEnabled: true, thresholdMs: 400,
  } });
  t.after(async () => { await worker.terminate(); fs.rmSync(directory, { recursive: true, force: true }); });
  await new Promise((resolve, reject) => { worker.once('online', resolve); worker.once('error', reject); });
  worker.postMessage('pause'); await new Promise(resolve => setTimeout(resolve, 700));
  const queue = path.join(directory, 'queue');
  const reports = () => fs.existsSync(queue) ? fs.readdirSync(queue).filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(fs.readFileSync(path.join(queue, name), 'utf8')).payload.event) : [];
  assert.equal(reports().length, 0);
  worker.postMessage('resume'); await new Promise(resolve => setTimeout(resolve, 30));
  const end = Date.now() + 900; while (Date.now() < end) { /* deliberate isolated main stall */ }
  assert(reports().some(event => event.tags.operation === 'event_loop_block'));
  worker.postMessage('beat'); await new Promise(resolve => setTimeout(resolve, 30));
  assert(reports().some(event => event.tags.operation === 'recovered'));
  fs.writeFileSync(path.join(directory, 'preferences.json'), JSON.stringify({ schemaVersion: 1, enabled: false }));
  const count = reports().length; await new Promise(resolve => setTimeout(resolve, 700));
  assert.equal(reports().length, count);
});
