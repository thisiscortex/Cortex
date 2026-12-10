#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

process.env.TZ = 'UTC';
const require = createRequire(import.meta.url);
const { createNativeAutomationController, nextOccurrence } = require('../electron/native-automation-main.js');

assert.equal(
  nextOccurrence('RRULE:FREQ=MINUTELY;INTERVAL=5', Date.parse('2026-07-22T09:31:30Z')),
  '2026-07-22T09:35:00.000Z',
);
assert.equal(
  nextOccurrence('BEGIN:VEVENT\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=30\nEND:VEVENT', Date.parse('2026-07-22T09:30:00Z')),
  '2026-07-23T09:30:00.000Z',
);
assert.equal(
  nextOccurrence('BEGIN:VEVENT\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE;BYHOUR=10;BYMINUTE=0\nEND:VEVENT', Date.parse('2026-07-22T10:00:00Z')),
  '2026-07-27T10:00:00.000Z',
);
assert.equal(
  nextOccurrence('BEGIN:VEVENT\nRRULE:FREQ=MONTHLY;BYMONTHDAY=31;BYHOUR=8;BYMINUTE=0\nEND:VEVENT', Date.parse('2026-02-01T00:00:00Z')),
  '2026-03-31T08:00:00.000Z',
);
assert.equal(
  nextOccurrence('BEGIN:VEVENT\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0;UNTIL=20260722T235959Z\nEND:VEVENT', Date.parse('2026-07-22T10:00:00Z')),
  null,
);

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-native-automation-'));
const storePath = path.join(tempDir, 'native-automations.json');
const handlers = new Map();
const ipcMain = { handle(name, handler) { handlers.set(name, handler); } };
let sentPrompt = null;
const requests = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  sentPrompt = body.message;
  requests.push({ url: String(url), body, headers: new Headers(init.headers) });
  return new Response(`${JSON.stringify({ type: 'done', reply: 'ok', sessionId: 'fresh-run-session' })}\n`, { status: 200 });
};

try {
  fs.writeFileSync(storePath, JSON.stringify({
    version: 1,
    tasks: [{
      id: 'due-task', owner: 'native', title: 'Catch up', prompt: 'run recovery',
      provider: 'codex', slug: 'project', sessionId: 'session',
      schedule: 'BEGIN:VEVENT\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0\nEND:VEVENT',
      timezone: 'UTC', isEnabled: true, status: 'idle',
      nextRunTime: new Date(Date.now() - 60_000).toISOString(), lastRunTime: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }, {
      id: 'fresh-task', owner: 'native', title: 'Fresh', prompt: 'start fresh',
      provider: 'codex', slug: 'project', sessionId: 'setup-session', freshSession: true,
      cwd: tempDir, model: 'gpt-5.6-luna', reasoning: 'low',
      schedule: 'RRULE:FREQ=MINUTELY;INTERVAL=5',
      timezone: 'UTC', isEnabled: true, status: 'idle',
      nextRunTime: new Date(Date.now() - 60_000).toISOString(), lastRunTime: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }, {
      id: 'interrupted-task', owner: 'native', title: 'Interrupted', prompt: 'do not duplicate',
      provider: 'claude', slug: 'project', sessionId: 'session-2',
      schedule: 'BEGIN:VEVENT\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0\nEND:VEVENT',
      timezone: 'UTC', isEnabled: true, status: 'running',
      nextRunTime: new Date(Date.now() + 86_400_000).toISOString(), lastRunTime: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }],
  }));

  const controller = createNativeAutomationController({
    ipcMain,
    Notification: class { show() {} },
    projectDir: tempDir,
    getAppUrl: () => 'http://127.0.0.1:3210',
  });
  controller.registerIpc();
  controller.start();
  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.ok(['run recovery', 'start fresh'].includes(sentPrompt), 'missed occurrences should run after relaunch');
  const saved = JSON.parse(fs.readFileSync(storePath, 'utf8')).tasks;
  const recovered = saved.find((task) => task.id === 'due-task');
  assert.equal(recovered.status, 'idle');
  assert.ok(recovered.lastRunTime);
  assert.ok(Date.parse(recovered.nextRunTime) > Date.now());
  const interrupted = saved.find((task) => task.id === 'interrupted-task');
  assert.equal(interrupted.status, 'idle');
  assert.match(interrupted.lastError, /interrupted/i);
  const fresh = saved.find((task) => task.id === 'fresh-task');
  assert.equal(fresh.lastSessionId, 'fresh-run-session');
  const freshRequest = requests.find((request) => request.body.message === 'start fresh');
  assert.equal(freshRequest.url, 'http://127.0.0.1:3210/api/session/new');
  assert.equal(freshRequest.body.cwd, tempDir);
  assert.equal(freshRequest.body.model, 'gpt-5.6-luna');
  assert.equal(freshRequest.headers.get('x-cortex-native-automation'), '1');

  const create = handlers.get('native-automations:create');
  const created = create(null, {
    title: 'Daily summary', prompt: 'Summarize this project', provider: 'grok',
    slug: 'project', sessionId: 'session-3',
    schedule: 'BEGIN:VEVENT\nRRULE:FREQ=DAILY;BYHOUR=11;BYMINUTE=0\nEND:VEVENT',
  });
  assert.equal(created.owner, 'native');
  assert.equal(created.provider, 'grok');
  assert.ok(created.nextRunTime);
  controller.dispose();
} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(tempDir, { recursive: true, force: true });
}

console.log('Native automation verification passed.');
