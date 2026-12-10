'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createAiTraderEngine } = require('./ai-trader-engine');

test('dispose waits for the owned child exit and refuses a replacement start while draining', async () => {
  let child; let verified = 0;
  const engine = createAiTraderEngine({ runtimePath: '/fixture/runtime', bridgePath: '/fixture/bridge', verifyRuntime: () => verified++, handleHostRequest: async () => ({}), utilityProcess: { fork() {
    child = new EventEmitter(); child.postMessage = () => {};
    child.kill = () => { child.killCalled = true; return true; };
    queueMicrotask(() => child.emit('message', { type: 'engine-ready', ready: { ready: true } }));
    return child;
  } } });
  await engine.start(); assert.equal(verified, 1);
  let stopped = false; const disposal = engine.dispose().then(() => { stopped = true; });
  assert.equal(child.killCalled, true); assert.equal(stopped, false);
  assert.equal(engine.status().running, true); assert.equal(engine.status().stopping, true);
  await assert.rejects(engine.start(), /still stopping/);
  child.emit('exit', 0); await disposal;
  assert.equal(stopped, true); assert.equal(engine.status().running, false);
});

test('invalid installed payload refuses before spawning a utility process', async () => {
  let forks = 0;
  const engine = createAiTraderEngine({ runtimePath: '/fixture/runtime', bridgePath: '/fixture/bridge', verifyRuntime: () => { throw new Error('digest mismatch'); }, handleHostRequest: async () => ({}), utilityProcess: { fork() { forks++; } } });
  await assert.rejects(engine.start(), /digest mismatch/); assert.equal(forks, 0);
});
