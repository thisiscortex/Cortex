#!/usr/bin/env node

import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const scratchPath = process.env.CORTEX_CALL_AUDIO_HELPER_SCRATCH_PATH
  || '/private/tmp/cortex-call-audio-helper-verify-build';
const experimentalScratchPath = `${scratchPath}-experimental`;
const experimentalDefine = '-DCORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE';
const token = Buffer.alloc(32, 0x41);
const tokenText = token.toString('base64url');

function executableFor(buildScratchPath) {
  return path.join(
    buildScratchPath,
    'arm64-apple-macosx',
    'debug',
    'cortex-call-audio-helper',
  );
}

function hmac(message) {
  return createHmac('sha256', token).update(message).digest('base64url');
}

function availabilityContractTest() {
  const manifest = readFileSync(path.join(root, 'Package.swift'), 'utf8');
  const processTap = readFileSync(
    path.join(root, 'Sources', 'CortexCallAudioHelper', 'ProcessTap.swift'),
    'utf8',
  );
  const experiment = readFileSync(
    path.join(root, 'Sources', 'CortexCallAudioHelper', 'ExperimentalPhoneOutputCapture.swift'),
    'utf8',
  );
  assert.match(manifest, /\.macOS\(\.v14\)/);
  assert.match(processTap, /@available\(macOS 26\.0, \*\)/);
  assert.match(experiment, /^#if CORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE/m);
}

function build(buildScratchPath, { experimental = false } = {}) {
  const executable = executableFor(buildScratchPath);
  const args = ['build', '--disable-sandbox', '--scratch-path', buildScratchPath];
  if (experimental) args.push('-Xswiftc', experimentalDefine);
  const result = spawnSync('swift', args, {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      CLANG_MODULE_CACHE_PATH: process.env.CLANG_MODULE_CACHE_PATH || '/private/tmp/cortex-call-audio-helper-verify-clang-cache',
      SWIFTPM_MODULECACHE_OVERRIDE: process.env.SWIFTPM_MODULECACHE_OVERRIDE || '/private/tmp/cortex-call-audio-helper-verify-swiftpm-cache',
      XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || '/private/tmp/cortex-call-audio-helper-verify-xdg-cache',
    },
  });
  if (result.status !== 0 || !existsSync(executable)) {
    throw new Error(`Swift helper build failed:\n${result.stdout}\n${result.stderr}`);
  }
  return executable;
}

function selfTest(executable) {
  const result = spawnSync(executable, ['--self-test'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout.trim());
  assert.equal(response.ok, true);
  assert.equal(response.protocol, 'cortex-call-audio-helper-v1');
  assert.equal(response.pcmPersistence, 'none');
  assert.equal(response.mediaState, 'inactive');
  assert.equal(response.strictRequestShape, 'enforced');
  assert.equal(response.duplicateJSONMembers, 'rejected');
  assert.equal(response.numericBoolean, 'rejected');
  assert.equal(response.validRequestShape, 'accepted');
  assert.equal(response.tone.frequencyHz, 997);
  assert.equal(response.tone.frameCount, 4800);
}

function defaultBuildRejectsExperimentalCommands(executable) {
  for (const command of [
    '--experimental-phone-output-plan',
    '--experimental-phone-output-activate',
  ]) {
    const result = spawnSync(executable, [command], { encoding: 'utf8' });
    assert.equal(result.status, 64, `default helper unexpectedly accepted ${command}: ${result.stdout}${result.stderr}`);
    assert.match(result.stderr, /Usage:/);
    assert.equal(result.stdout.trim(), '');
  }
}

function importedCoreAudioActivationSymbols(executable) {
  const result = spawnSync('nm', ['-u', executable], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

function defaultBinaryHasNoTapActivationSymbols(executable) {
  const symbols = importedCoreAudioActivationSymbols(executable);
  assert.doesNotMatch(symbols, /_AudioHardware(?:Create|Destroy)(?:ProcessTap|AggregateDevice)/);
}

function experimentalBinaryHasGatedObjectActivationSymbols(executable) {
  const symbols = importedCoreAudioActivationSymbols(executable);
  assert.match(symbols, /_AudioHardwareCreateProcessTap/);
  assert.match(symbols, /_AudioHardwareDestroyProcessTap/);
  assert.match(symbols, /_AudioHardwareCreateAggregateDevice/);
  assert.match(symbols, /_AudioHardwareDestroyAggregateDevice/);
  assert.match(symbols, /_AudioDeviceCreateIOProcIDWithBlock/);
  assert.match(symbols, /_AudioDeviceStart/);
  assert.match(symbols, /_AudioDeviceStop/);
}

function experimentalPlanSelfTest(executable) {
  const result = spawnSync(executable, ['--experimental-phone-output-plan'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout.trim());
  assert.equal(response.ok, true);
  assert.equal(response.experimentalBuild, true);
  assert.equal(response.activationGate, 'CORTEX_CALL_AUDIO_LIVE_CAPTURE=1');
  assert.equal(response.phoneLaunch, 'not_requested');
  assert.equal(response.mediaState, 'inactive');
  assert.equal(response.pcmPersistence, 'none');
}

function experimentalBuildRejectsObjectActivation(executable) {
  const result = spawnSync(executable, ['--experimental-phone-output-activate'], { encoding: 'utf8' });
  assert.equal(result.status, 64, result.stderr);
  assert.match(result.stderr, /Usage:/);
  assert.equal(result.stdout.trim(), '');
}

function canonicalJSON(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  switch (typeof value) {
    case 'boolean':
    case 'number':
    case 'string':
      return JSON.stringify(value);
    case 'object': {
      const entries = Object.keys(value)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${canonicalJSON(value[key])}`);
      return `{${entries.join(',')}}`;
    }
    default:
      throw new Error(`unsupported response JSON type: ${typeof value}`);
  }
}

function expectedResponseProof(response, session) {
  const payload = Object.hasOwn(response, 'result')
    ? canonicalJSON(response.result)
    : Object.hasOwn(response, 'error')
      ? response.error.code
      : '';
  const digest = createHash('sha256').update(payload).digest('base64url');
  const status = response.ok ? 'ok' : 'error';
  const id = response.id == null ? '' : response.id;
  return hmac(
    `cortex-call-audio-helper/v1|response|${id}|${session.sessionId}|${session.serverNonce}|${status}|${digest}`,
  );
}

function assertResponseProof(response, session) {
  assert.ok(session, 'an authenticated response needs a session');
  assert.match(response.proof, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(response.proof, expectedResponseProof(response, session));
}

async function strictProtocolTest(executable) {
  const child = spawn(executable, ['--stdio'], {
    env: { ...process.env, CORTEX_CALL_AUDIO_HELPER_TOKEN: tokenText },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffered = '';
  const received = [];
  let failure = null;
  const seen = [];
  const complete = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('stdio verifier timed out')), 5_000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffered += chunk;
      for (;;) {
        const newline = buffered.indexOf('\n');
        if (newline < 0) return;
        const line = buffered.slice(0, newline);
        buffered = buffered.slice(newline + 1);
        if (!line) continue;
        received.push(JSON.parse(line));
        try {
          advance();
        } catch (error) {
          failure = error;
          reject(error);
        }
      }
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (failure) return;
      if (code !== 0) reject(new Error(`stdio helper exited ${code ?? signal}`));
    });
    function finish() {
      clearTimeout(timeout);
      child.stdin.end();
      resolve();
    }
    function send(object) {
      child.stdin.write(`${JSON.stringify(object)}\n`);
    }
    function sendRaw(line) {
      child.stdin.write(`${line}\n`);
    }
    const nonce = Buffer.alloc(32, 0x42).toString('base64url');
    let session = null;
    const request = (id, op, extra = {}) => {
      assert.ok(session, 'a session is required for authenticated requests');
      const argument = op === 'mute' ? (extra.muted ? 'true' : 'false') : '-';
      return {
        version: 1,
        id,
        op,
        sessionId: session.sessionId,
        serverNonce: session.serverNonce,
        ...extra,
        proof: hmac(`cortex-call-audio-helper/v1|request|${id}|${op}|${session.sessionId}|${session.serverNonce}|${argument}`),
      };
    };
    function advance() {
      const response = received.at(-1);
      seen.push(response);
      const responseSession = session
        || (response.ok && response.result?.sessionId ? response.result : null);
      if (responseSession) {
        assertResponseProof(response, responseSession);
      } else {
        assert.equal(response.proof, undefined);
      }
      switch (seen.length) {
        case 1:
          assert.equal(response.ok, false);
          assert.equal(response.error.code, 'session_required');
          send({
            version: 1,
            id: 'hello-1',
            op: 'hello',
            clientNonce: nonce,
            proof: hmac(`cortex-call-audio-helper/v1|hello|hello-1|${nonce}`),
          });
          break;
        case 2:
          assert.equal(response.ok, true);
          session = response.result;
          assert.match(session.sessionId, /^[A-Za-z0-9_-]{43}$/);
          assert.match(session.serverNonce, /^[A-Za-z0-9_-]{43}$/);
          {
            const duplicate = request('duplicate-json-1', 'probe');
            // `JSONSerialization` alone would retain one of these equivalent
            // keys.  The helper must reject the raw line before it authenticates
            // an ambiguous object; the signed error has a null request ID.
            sendRaw(JSON.stringify(duplicate).replace(
              '"id":"duplicate-json-1"',
              '"id":"duplicate-json-1","\\u0069d":"shadow-id"',
            ));
          }
          break;
        case 3:
          assert.equal(response.ok, false);
          assert.equal(response.id, null);
          assert.equal(response.error.code, 'invalid_request');
          // This framing error has no trustworthy request ID, but after hello
          // it must still be signed with the established session rather than
          // silently degrading to an unsigned parser response.
          sendRaw('x'.repeat(16 * 1024 + 1));
          break;
        case 4:
          assert.equal(response.ok, false);
          assert.equal(response.id, null);
          assert.equal(response.error.code, 'invalid_request');
          send(request('probe-1', 'probe'));
          break;
        case 5:
          assert.equal(response.ok, true);
          assert.equal(response.result.mediaState, 'inactive');
          send(request('self-test-1', 'self_test'));
          break;
        case 6:
          assert.equal(response.ok, true);
          assert.equal(response.result.tone.frequencyHz, 997);
          assert.equal(response.result.tone.frameCount, 4800);
          assert.equal(response.result.pcmPersistence, 'none');
          send(request('prepare-1', 'prepare'));
          break;
        case 7:
          assert.equal(response.ok, true);
          assert.equal(response.result.routeState, 'prepared');
          send(request('prepare-1', 'prepare'));
          break;
        case 8:
          assert.equal(response.ok, false);
          assert.equal(response.error.code, 'replay_detected');
          send(request('connect-1', 'connect'));
          break;
        case 9:
          assert.equal(response.ok, false);
          assert.equal(response.error.code, 'media_relay_unavailable');
          send(request('mute-1', 'mute', { muted: false }));
          break;
        case 10:
          assert.equal(response.ok, true);
          assert.equal(response.result.desiredMuted, false);
          send(request('teardown-1', 'teardown'));
          break;
        case 11:
          assert.equal(response.ok, true);
          assert.equal(response.result.routeState, 'idle');
          assert.equal(response.result.desiredMuted, true);
          finish();
          break;
        default:
          throw new Error('helper emitted an unexpected response');
      }
    }
    // This well-shaped request is intentionally unauthenticated. It verifies
    // that a host cannot bypass `hello` by inventing a session.
    send({
      version: 1,
      id: 'pre-hello-1',
      op: 'probe',
      sessionId: randomBytes(32).toString('base64url'),
      serverNonce: randomBytes(32).toString('base64url'),
      proof: randomBytes(32).toString('base64url'),
    });
  });
  await complete;
}

try {
  availabilityContractTest();
  const defaultExecutable = build(scratchPath);
  selfTest(defaultExecutable);
  defaultBuildRejectsExperimentalCommands(defaultExecutable);
  defaultBinaryHasNoTapActivationSymbols(defaultExecutable);
  await strictProtocolTest(defaultExecutable);
  const experimentalExecutable = build(experimentalScratchPath, { experimental: true });
  experimentalPlanSelfTest(experimentalExecutable);
  experimentalBuildRejectsObjectActivation(experimentalExecutable);
  experimentalBinaryHasGatedObjectActivationSymbols(experimentalExecutable);
  console.log('PASS: the default helper has no Core Audio activation symbols; strict authenticated stdio verifies response HMACs and duplicate JSON rejection; the experimental helper contains public tap/aggregate/IOProc activation behind compile and runtime gates and performs no activation during its plan self-test.');
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
}
