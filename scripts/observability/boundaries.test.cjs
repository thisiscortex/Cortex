'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { installConsoleErrorBoundary, installIpcErrorBoundary } = require('../../electron/observability/boundaries');
test('handled error logging preserves output/return and reports only app code, without log strings', () => {
  const printed = []; const reported = [];
  const logger = { error(...args) { printed.push(args); return 'original'; } };
  const restore = installConsoleErrorBoundary(error => reported.push(error), logger);
  const cause = new TypeError('synthetic private');
  const call = vm.runInThisContext('(logger, cause) => logger.error("synthetic private log", cause)', { filename: '/repo/lib/settings.ts' });
  assert.equal(call(logger, cause), 'original');
  assert.equal(printed[0][0], 'synthetic private log'); assert.equal(printed[0][1], cause);
  assert.equal(reported.length, 1); assert.equal(reported[0], cause); restore();
});
test('IPC observes thrown errors and failed DTOs without inspecting payload or changing return/throw', async () => {
  const handlers = new Map(); const reports = [];
  const ipc = { handle(channel, handler) { assert.equal(this, ipc); handlers.set(channel, handler); } };
  const restore = installIpcErrorBoundary(ipc, (error, metadata) => reports.push({ error, metadata }));
  const response = { ok: false, error: 'private credential', result: { private: 'secret' } };
  ipc.handle('fixture:status', () => response);
  assert.equal(await handlers.get('fixture:status')({}), response);
  assert.equal(reports[0].error, undefined); assert.equal(reports[0].metadata.channel, 'fixture:status');
  assert(!JSON.stringify(reports).includes('credential')); assert(!JSON.stringify(reports).includes('secret'));
  const failure = new RangeError('synthetic private'); ipc.handle('fixture:open', () => { throw failure; });
  await assert.rejects(handlers.get('fixture:open')({}), error => error === failure);
  assert.equal(reports[1].error, failure); restore();
});
