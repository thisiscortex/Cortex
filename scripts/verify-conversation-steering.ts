import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runControlledTurn } from '../lib/controlled-turn-runner';
import { readCliSession } from '../lib/sessions';
import { __setTurnEndingsFileForTests } from '../lib/turn-endings';

// Keep durable turn markers written by these fixtures out of the repo's state.
__setTurnEndingsFileForTests(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-turn-endings-')), 'turn-endings.json'));
import { disposeAppServerPool, runAppServerTurn } from '../lib/engines/codex-app-server';
import { runGrokAcpTurn } from '../lib/grok-acp-runner';
import type { NativeSteerTarget } from '../lib/engines/types';
import { interruptErrorFromSignal, isStopInterruptError } from '../lib/interrupt-registry';
import {
  activeRunningTurnSnapshot,
  activeTurnSnapshot,
  controllableTurnIdForSession,
  hasActiveTurnForSession,
  registerActiveTurn,
  requestActiveTurnStop,
  requestTurnSteer,
  TurnControlRequestError,
  unregisterActiveTurn,
} from '../lib/turn-control-registry';

async function verifyRunningTurnDisplayBoundary(): Promise<void> {
  const turnId = 'private-control-id-for-running-display';
  const control = registerActiveTurn({
    turnId,
    provider: 'kimi',
    sessionId: 'private-provider-session',
    label: ' Cortex\nworkspace ',
  });
  try {
    const starting = activeRunningTurnSnapshot();
    assert.equal(starting.length, 1);
    assert.equal(starting[0].provider, 'kimi');
    assert.equal(starting[0].label, 'Cortex workspace');
    assert.equal(starting[0].state, 'starting');
    assert.notEqual(starting[0].id, turnId);
    assert.equal(JSON.stringify(starting).includes('private-provider-session'), false);

    control.beginRun(new AbortController());
    assert.equal(activeRunningTurnSnapshot()[0].state, 'running');
    requestActiveTurnStop(turnId);
    assert.equal(activeRunningTurnSnapshot()[0].state, 'stopping');
  } finally {
    unregisterActiveTurn(turnId);
  }
  assert.deepEqual(activeRunningTurnSnapshot(), []);
}

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function verifyLocalLlmExclusion(): Promise<void> {
  const turnId = 'verify-local-exclusion';
  const control = registerActiveTurn({ turnId, provider: 'local' });
  const controller = new AbortController();
  control.beginRun(controller);

  await assert.rejects(
    requestTurnSteer(turnId, { clientMessageId: 'local-message', message: 'redirect' }),
    (error: unknown) => error instanceof TurnControlRequestError
      && error.status === 422
      && error.code === 'provider_not_supported',
  );
  assert.equal(controller.signal.aborted, false);
  unregisterActiveTurn(turnId);
}

async function verifySafeReadinessBoundary(): Promise<void> {
  const turnId = 'verify-readiness';
  const events: any[] = [];
  let approvalsResolved = 0;
  const control = registerActiveTurn({
    turnId,
    provider: 'claude',
    onEvent: (event) => events.push(event),
    onSteerAccepted: () => { approvalsResolved += 1; },
  });
  const controller = new AbortController();
  control.beginRun(controller);

  const input = { clientMessageId: 'readiness-message', message: 'change direction' };
  const accepted = await requestTurnSteer(turnId, input);
  assert.equal(accepted.disposition, 'queued');
  assert.equal(approvalsResolved, 1);
  assert.equal(controller.signal.aborted, false, 'identity alone must not make a new session safe to kill');

  control.markSessionIdentified('claude-session');
  assert.equal(controller.signal.aborted, false);
  control.markSessionResumable('claude-session');
  assert.equal(controller.signal.aborted, true);
  assert.deepEqual(controller.signal.reason, {
    type: 'cortex-turn-interrupt',
    reason: 'steer',
    clientMessageId: input.clientMessageId,
  });
  assert.equal(activeTurnSnapshot(turnId)?.resumable, true);
  assert.equal(events.some((event) => event.type === 'steer_accepted'), true);
  unregisterActiveTurn(turnId);
}

async function verifyCodexNativeSteer(): Promise<void> {
  const turnId = 'verify-codex-native';
  const events: any[] = [];
  const delivered: any[] = [];
  const control = registerActiveTurn({ turnId, provider: 'codex', onEvent: (event) => events.push(event) });
  const controller = new AbortController();
  control.beginRun(controller);

  const input = { clientMessageId: 'codex-message', message: 'use the other approach' };
  const queued = await requestTurnSteer(turnId, input);
  assert.equal(queued.disposition, 'queued');
  assert.equal(controller.signal.aborted, false, 'Codex startup must never use fallback process interruption');

  control.installNativeSteer({
    threadId: 'thread-1',
    providerTurnId: 'provider-turn-1',
    async steer(steering) { delivered.push(steering); },
  });
  await waitFor(() => events.some((event) => event.type === 'steer_applied'), 'native steer application');
  assert.deepEqual(delivered, [input]);

  const duplicate = await requestTurnSteer(turnId, input);
  assert.equal(duplicate.disposition, 'native');
  assert.deepEqual(delivered, [input], 'idempotent retry must not deliver the message twice');
  assert.equal(controller.signal.aborted, false);
  unregisterActiveTurn(turnId);
}

async function verifyGrokNativeStartupQueue(): Promise<void> {
  const turnId = 'verify-grok-native-startup';
  const events: any[] = [];
  const delivered: any[] = [];
  const control = registerActiveTurn({
    turnId,
    provider: 'grok',
    sessionId: 'existing-grok-session',
    onEvent: (event) => events.push(event),
  });
  const controller = new AbortController();
  control.beginRun(controller, 'existing-grok-session');

  const input = { clientMessageId: 'grok-startup-message', message: 'redirect through ACP' };
  const queued = await requestTurnSteer(turnId, input);
  assert.equal(queued.disposition, 'queued');
  assert.equal(controller.signal.aborted, false, 'Grok startup must wait for ACP instead of interrupting');

  control.installNativeSteer({
    threadId: 'existing-grok-session',
    providerTurnId: 'grok-acp:existing-grok-session',
    async steer(steering) { delivered.push(steering); },
  });
  control.markSessionResumable('existing-grok-session');
  await waitFor(() => events.some((event) => event.type === 'steer_applied'), 'Grok native steer application');
  assert.deepEqual(delivered, [input]);
  assert.equal(controller.signal.aborted, false, 'Installing Grok ACP must not trigger fallback SIGTERM');
  unregisterActiveTurn(turnId);
}

async function verifyCodexAppServerRpc(): Promise<void> {
  if (process.platform === 'win32') return;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-steering-rpc-'));
  const fakeCodex = path.join(tempDir, 'fake-codex');
  const captureFile = path.join(tempDir, 'steer.json');
  fs.writeFileSync(fakeCodex, `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.id === undefined) return;
  if (message.method === 'initialize') return send({ id: message.id, result: {} });
  if (message.method === 'thread/start') return send({ id: message.id, result: { thread: { id: 'rpc-thread' } } });
  if (message.method === 'turn/start') return send({ id: message.id, result: { turn: { id: 'rpc-turn' } } });
  if (message.method === 'turn/steer') {
    fs.writeFileSync(process.env.STEER_CAPTURE, JSON.stringify(message.params));
    send({ id: message.id, result: { turnId: 'rpc-turn' } });
    send({ method: 'item/started', params: { item: { type: 'agentMessage' } } });
    send({ method: 'item/agentMessage/delta', params: { delta: 'steered reply' } });
    send({ method: 'item/completed', params: { item: { type: 'agentMessage', phase: 'final_answer', text: 'steered reply' } } });
    send({ method: 'turn/completed', params: { turn: { status: 'completed' } } });
  }
});
`);
  fs.chmodSync(fakeCodex, 0o755);

  let publishTarget!: (target: NativeSteerTarget) => void;
  const targetReady = new Promise<NativeSteerTarget>((resolve) => { publishTarget = resolve; });
  try {
    const resultPromise = runAppServerTurn({
      binPath: fakeCodex,
      cwd: tempDir,
      prompt: 'original request',
      env: { STEER_CAPTURE: captureFile },
      control: { onNativeSteerReady: publishTarget },
    });
    const target = await targetReady;
    await target.steer({ clientMessageId: 'rpc-client-message', message: 'redirect through RPC' });
    const result = await resultPromise;
    assert.equal(result.sessionId, 'rpc-thread');
    assert.equal(result.reply, 'steered reply');
    assert.deepEqual(JSON.parse(fs.readFileSync(captureFile, 'utf8')), {
      threadId: 'rpc-thread',
      expectedTurnId: 'rpc-turn',
      clientUserMessageId: 'rpc-client-message',
      input: [{ type: 'text', text: 'redirect through RPC', text_elements: [] }],
    });
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function verifyGrokAcpRpc(): Promise<void> {
  if (process.platform === 'win32') return;
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-grok-acp-steering-'));
  const fakeGrok = path.join(tempDir, 'fake-grok');
  const captureFile = path.join(tempDir, 'capture.json');
  fs.writeFileSync(fakeGrok, `#!/usr/bin/env node
const fs = require('node:fs');
const readline = require('node:readline');
const captureFile = process.env.GROK_ACP_CAPTURE;
const state = { args: process.argv.slice(2), prompts: [], cancels: 0, load: null, mode: null };
let activePromptId = null;
const save = () => fs.writeFileSync(captureFile, JSON.stringify(state));
const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const message = JSON.parse(line);
  if (message.method === 'initialize') {
    return send({ id: message.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  }
  if (message.method === 'session/load') {
    state.load = message.params;
    save();
    return send({ id: message.id, result: { sessionId: message.params.sessionId } });
  }
  if (message.method === 'session/set_mode') {
    state.mode = message.params;
    save();
    return send({ id: message.id, result: {} });
  }
  if (message.method === 'session/prompt') {
    state.prompts.push(message.params.prompt[0].text);
    save();
    if (state.prompts.length === 1) {
      activePromptId = message.id;
      send({ method: 'session/update', params: { sessionId: message.params.sessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'original thought' } } } });
      return;
    }
    send({ method: 'session/update', params: { sessionId: message.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'steered ' } } } });
    send({ method: 'session/update', params: { sessionId: message.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'reply' } } } });
    return send({ id: message.id, result: { stopReason: 'end_turn' } });
  }
  if (message.method === 'session/cancel') {
    state.cancels += 1;
    save();
    if (activePromptId !== null) {
      send({ id: activePromptId, result: { stopReason: 'cancelled' } });
      activePromptId = null;
    }
  }
});
`);
  fs.chmodSync(fakeGrok, 0o755);

  const readCapture = (): any | null => {
    try { return JSON.parse(fs.readFileSync(captureFile, 'utf8')); } catch { return null; }
  };
  let publishTarget!: (target: NativeSteerTarget) => void;
  const targetReady = new Promise<NativeSteerTarget>((resolve) => { publishTarget = resolve; });
  try {
    const resultPromise = runGrokAcpTurn({
      binPath: fakeGrok,
      cwd: tempDir,
      sessionId: 'rpc-grok-session',
      prompt: 'original request',
      systemPrompt: 'stable Cortex rules',
      model: 'grok-4.5',
      reasoning: 'high',
      permissionMode: 'full',
      env: { GROK_ACP_CAPTURE: captureFile },
      control: { onNativeSteerReady: publishTarget },
    });
    const target = await targetReady;
    await waitFor(() => readCapture()?.prompts?.length === 1, 'initial Grok ACP prompt');
    await target.steer({ clientMessageId: 'grok-rpc-message', message: 'redirect through ACP' });
    const result = await resultPromise;
    assert.equal(result.sessionId, 'rpc-grok-session');
    assert.equal(result.reply, 'steered reply');

    const capture = readCapture();
    assert.deepEqual(capture.prompts, ['original request', 'redirect through ACP']);
    assert.equal(capture.cancels, 1);
    assert.equal(capture.load._meta.rules, 'stable Cortex rules');
    assert.deepEqual(capture.mode, { sessionId: 'rpc-grok-session', modeId: 'agent' });
    assert.deepEqual(capture.args, [
      'agent',
      '--model',
      'grok-4.5',
      '--reasoning-effort',
      'high',
      '--always-approve',
      'stdio',
    ]);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function verifyFallbackInterruptResume(): Promise<void> {
  const turnId = 'verify-fallback-runner';
  const events: any[] = [];
  const prompts: string[] = [];
  let currentSessionId: string | undefined = 'existing-session';
  let firstRunStarted!: () => void;
  const started = new Promise<void>((resolve) => { firstRunStarted = resolve; });
  const control = registerActiveTurn({
    turnId,
    provider: 'claude',
    sessionId: currentSessionId,
    onEvent: (event) => events.push(event),
  });

  const resultPromise = runControlledTurn({
    control,
    initialPrompt: 'original request',
    getSessionId: () => currentSessionId,
    setSessionId: (sessionId) => { currentSessionId = sessionId; },
    async run({ prompt, signal }) {
      prompts.push(prompt);
      if (prompts.length === 1) {
        firstRunStarted();
        await new Promise<never>((_resolve, reject) => {
          const interrupted = () => reject(interruptErrorFromSignal(signal));
          if (signal.aborted) interrupted();
          else signal.addEventListener('abort', interrupted, { once: true });
        });
      }
      return { slug: 'workspace', sessionId: 'existing-session', reply: 'redirected reply' };
    },
  });

  await started;
  const accepted = await requestTurnSteer(turnId, {
    clientMessageId: 'fallback-message',
    message: 'redirect now',
  });
  assert.equal(accepted.disposition, 'interrupt-resume');

  const result = await resultPromise;
  assert.equal(result.reply, 'redirected reply');
  assert.deepEqual(prompts, ['original request', 'redirect now']);
  assert.equal(events.some((event) => event.type === 'steer_applied'), true);
  unregisterActiveTurn(turnId);
}

async function verifySteerWaitsForRunningTools(): Promise<void> {
  const turnId = 'verify-steer-waits-for-tools';
  const prompts: string[] = [];
  let currentSessionId: string | undefined = 'tool-session';
  let toolsCallback!: (count: number) => void;
  let firstRunStarted!: () => void;
  const started = new Promise<void>((resolve) => { firstRunStarted = resolve; });
  let firstRunAborted = false;
  const control = registerActiveTurn({ turnId, provider: 'claude', sessionId: currentSessionId });
  const resultPromise = runControlledTurn({
    control,
    initialPrompt: 'run the job',
    getSessionId: () => currentSessionId,
    setSessionId: (sessionId) => { currentSessionId = sessionId; },
    async run({ prompt, signal, control: callbacks }) {
      prompts.push(prompt);
      if (prompts.length === 1) {
        toolsCallback = callbacks.onToolsInFlight!;
        toolsCallback(1);
        firstRunStarted();
        await new Promise<never>((_resolve, reject) => {
          const interrupted = () => { firstRunAborted = true; reject(interruptErrorFromSignal(signal)); };
          if (signal.aborted) interrupted();
          else signal.addEventListener('abort', interrupted, { once: true });
        });
      }
      return { slug: 'workspace', sessionId: 'tool-session', reply: 'redirected reply' };
    },
  });
  await started;
  const accepted = await requestTurnSteer(turnId, { clientMessageId: 'steer-during-tool', message: 'also say banana' });
  assert.equal(accepted.disposition, 'interrupt-resume');
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(firstRunAborted, false, 'a running tool must not be killed by a steer');
  toolsCallback(2);
  toolsCallback(1);
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(firstRunAborted, false, 'a tool still running keeps the steer waiting');
  toolsCallback(0);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(firstRunAborted, false, 'the provider gets a moment to record the tool result');
  const result = await resultPromise;
  assert.equal(result.reply, 'redirected reply');
  assert.deepEqual(prompts, ['run the job', 'also say banana']);
  assert.equal(firstRunAborted, true);
  unregisterActiveTurn(turnId);

  // A steer with no tool running redirects at once, and Stop never waits.
  const stopTurnId = 'verify-stop-during-tool';
  let stopRunAborted = false;
  let stopRunStarted!: () => void;
  const stopStarted = new Promise<void>((resolve) => { stopRunStarted = resolve; });
  const stopControl = registerActiveTurn({ turnId: stopTurnId, provider: 'claude', sessionId: 'tool-session-2' });
  const stopResult = runControlledTurn({
    control: stopControl,
    initialPrompt: 'run the job',
    getSessionId: () => 'tool-session-2',
    setSessionId: () => {},
    async run({ signal, control: callbacks }) {
      callbacks.onToolsInFlight!(1);
      stopRunStarted();
      await new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => { stopRunAborted = true; reject(interruptErrorFromSignal(signal)); }, { once: true });
      });
      throw new Error('unreachable');
    },
  });
  await stopStarted;
  await requestTurnSteer(stopTurnId, { clientMessageId: 'steer-then-stop', message: 'never mind' });
  assert.equal(stopRunAborted, false);
  requestActiveTurnStop(stopTurnId);
  await assert.rejects(stopResult, (error) => isStopInterruptError(error));
  assert.equal(stopRunAborted, true, 'Stop kills the running tool at once');
  unregisterActiveTurn(stopTurnId);
}

async function verifyStopIsTerminal(): Promise<void> {
  const turnId = 'verify-stop-terminal';
  let currentSessionId: string | undefined = 'stop-session';
  let runs = 0;
  let stopCleanup = 0;
  let runStarted!: () => void;
  const started = new Promise<void>((resolve) => { runStarted = resolve; });
  const control = registerActiveTurn({
    turnId,
    provider: 'antigravity',
    sessionId: currentSessionId,
    onStopRequested: () => { stopCleanup += 1; },
  });

  const resultPromise = runControlledTurn({
    control,
    initialPrompt: 'keep working',
    getSessionId: () => currentSessionId,
    setSessionId: (sessionId) => { currentSessionId = sessionId; },
    async run({ signal }) {
      runs += 1;
      runStarted();
      return new Promise<never>((_resolve, reject) => {
        const interrupted = () => reject(interruptErrorFromSignal(signal));
        if (signal.aborted) interrupted();
        else signal.addEventListener('abort', interrupted, { once: true });
      });
    },
  });

  await started;
  assert.equal(
    controllableTurnIdForSession('antigravity', 'stop-session'),
    turnId,
    'a reopened view can re-attach Stop to a running turn by its session',
  );
  assert.equal(controllableTurnIdForSession('codex', 'stop-session'), null, 're-attach is scoped to the provider');
  assert.equal(requestActiveTurnStop(turnId), true);
  assert.equal(
    controllableTurnIdForSession('antigravity', 'stop-session'),
    null,
    'a stopping turn is not offered for re-attach, so Stop is not re-armed',
  );
  assert.equal(hasActiveTurnForSession('antigravity', 'stop-session'), true, 'a stopping turn still blocks sends until it ends');
  assert.equal(stopCleanup, 1, 'Stop releases a pending approval/question before aborting the provider');
  assert.equal(requestActiveTurnStop(turnId), true);
  assert.equal(stopCleanup, 1, 'a repeated Stop does not repeat cleanup');
  await assert.rejects(resultPromise, isStopInterruptError);
  assert.equal(runs, 1, 'Stop must never start a replacement provider run');
  unregisterActiveTurn(turnId);
}

// A Cortex Stop kills the Claude CLI before it records an interruption. The
// transcript it leaves "mid-turn" must not lock the session as externally
// active, while a later external write must still be observed.
async function verifyCortexStoppedClaudeResidue(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-residue-'));
  const sessionId = 'claude-residue-session';
  const filePath = path.join(dir, `${sessionId}.jsonl`);
  const userRecord = (text: string) => JSON.stringify({ type: 'user', uuid: crypto.randomUUID(), message: { role: 'user', content: text } });
  try {
    fs.writeFileSync(filePath, `${userRecord('first prompt')}\n`);
    const turnId = 'claude-residue-turn';
    registerActiveTurn({ turnId, provider: 'claude', sessionId });
    assert.equal(readCliSession(filePath).activeTurn, true, 'a running Cortex turn reads as active');
    unregisterActiveTurn(turnId);
    assert.equal(readCliSession(filePath).activeTurn, false, 'residue of a turn Cortex ended does not lock the session');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const later = new Date(Date.now() + 10_000);
    fs.appendFileSync(filePath, `${userRecord('typed in an external CLI')}\n`);
    fs.utimesSync(filePath, later, later);
    assert.equal(readCliSession(filePath).activeTurn, true, 'a later external write is still observed as active');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

try {
  await verifyCortexStoppedClaudeResidue();
  await verifyRunningTurnDisplayBoundary();
  await verifyLocalLlmExclusion();
  await verifySafeReadinessBoundary();
  await verifyCodexNativeSteer();
  await verifyGrokNativeStartupQueue();
  await verifyCodexAppServerRpc();
  await verifyGrokAcpRpc();
  await verifyFallbackInterruptResume();
  await verifySteerWaitsForRunningTools();
  await verifyStopIsTerminal();
} finally {
  disposeAppServerPool();
}

console.log('Conversation steering verification passed.');
