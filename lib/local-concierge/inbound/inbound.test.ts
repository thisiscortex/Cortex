import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { afterEach, describe, test } from 'node:test';
import {
  recordInboundCallResult,
  revokeInboundCallResult,
} from '@/lib/voice/inbound-call-result';
import { listInboundCallNotes, readInboundCallNote, renderInboundCallNote, writeInboundCallNote } from './notes';
import { listWindowsInboundCallNotes, readWindowsInboundCallNote } from './windows/notes';
import { resolveInboundCallTransition } from './state-machine';
import { LocalConciergeInboundCallManager } from './manager';
import { createInboundCallMediaOwner } from './media-owner';

const sessionId = 'inbound-00000000-0000-4000-8000-000000000001';
const createdAt = '2026-08-19T07:32:11.000Z';
const temporaryDirectories: string[] = [];
const generatedNoteFiles: string[] = [];

afterEach(() => {
  revokeInboundCallResult(sessionId);
  for (const file of generatedNoteFiles.splice(0)) fs.rmSync(file, { force: true });
  for (const directory of temporaryDirectories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

function result() {
  return recordInboundCallResult({
    sessionId,
    outcome: 'completed',
    callerName: 'Ava "Example"',
    callbackNumber: '+1 555 010 1234',
    purpose: 'Ask about a renewal',
    details: ['Needs an answer by Friday'],
    followUps: ['Review the renewal request'],
    urgency: 'soon',
    summary: 'Caller requested a renewal update.',
    createdAt: Date.parse(createdAt),
  });
}

describe('inbound call state and notes', () => {
  test('allows only the explicit inbound lifecycle', () => {
    let status = 'armed' as const;
    for (const event of ['ring_detected', 'answer_issued', 'connected', 'begin_wrap_up', 'complete'] as const) {
      status = resolveInboundCallTransition({ status, event }).to as typeof status;
    }
    assert.equal(status, 'completed');
    assert.throws(() => resolveInboundCallTransition({ status: 'armed', event: 'complete' }));
  });

  test('keeps model fields bounded and preserves only the first completion', () => {
    const first = result();
    const duplicate = recordInboundCallResult({
      ...first,
      summary: 'A later tool delivery must not overwrite the first result.',
    });
    assert.equal(duplicate.summary, first.summary);
    assert.throws(() => recordInboundCallResult({
      ...first,
      sessionId: 'inbound-00000000-0000-4000-8000-000000000002',
      purpose: 'bad\u0000data',
    }));
  });

  test('writes an atomic private note with escaped frontmatter and redacted transcript', () => {
    const notesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-inbound-note-'));
    temporaryDirectories.push(notesDir);
    const file = writeInboundCallNote({
      sessionId,
      receivedAt: createdAt,
      completedAt: '2026-08-19T07:35:15.000Z',
      result: result(),
      notesDir,
      transcript: [
        { role: 'caller', at: createdAt, text: 'My card is 4111 1111 1111 1111 and my PIN is 1234.' },
        { role: 'cortex', at: createdAt, text: 'I cannot take sensitive details.' },
      ],
    });
    const contents = fs.readFileSync(file, 'utf8');
    assert.match(contents, /caller_name: "Ava \\\"Example\\\""/);
    assert.match(contents, /\[redacted\]/);
    assert.doesNotMatch(contents, /4111 1111 1111 1111/);
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      assert.equal(fs.statSync(notesDir).mode & 0o777, 0o700);
    }
  });

  test('lists and reads only private regular inbound-call Markdown notes', () => {
    const notesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-inbound-note-history-'));
    temporaryDirectories.push(notesDir);
    const file = writeInboundCallNote({
      sessionId,
      receivedAt: createdAt,
      completedAt: '2026-08-19T07:35:15.000Z',
      result: result(),
      notesDir,
      transcript: [],
    });
    fs.writeFileSync(path.join(notesDir, 'not-an-inbound-note.md'), 'not listed');
    fs.writeFileSync(path.join(notesDir, '2026-08-19-0732-inbound-00000000-0000-4000-8000-000000000002.txt'), 'not listed');

    assert.deepEqual(listInboundCallNotes({ notesDir }), [{
      fileName: path.basename(file),
      path: file,
      updatedAt: fs.lstatSync(file).mtime.toISOString(),
    }]);
    const detail = readInboundCallNote({ fileName: path.basename(file), notesDir });
    assert.equal(detail.fileName, path.basename(file));
    assert.match(detail.content, /## Summary/);
    assert.throws(() => readInboundCallNote({ fileName: '../outside.md', notesDir }));
  });

  test('lists and reads only Windows Call Assistant reports from its platform directory', () => {
    const notesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-windows-inbound-note-history-'));
    temporaryDirectories.push(notesDir);
    const older = path.join(notesDir, '202608200930-winin-000000000000000000000001.md');
    const newer = path.join(notesDir, '202608201015-winin-000000000000000000000002.md');
    fs.writeFileSync(older, '---\nplatform: windows\n---\n\n# Older call\n');
    fs.writeFileSync(newer, '---\nplatform: windows\n---\n\n# Newer call\n');
    fs.utimesSync(older, new Date('2026-08-20T09:30:00.000Z'), new Date('2026-08-20T09:30:00.000Z'));
    fs.utimesSync(newer, new Date('2026-08-20T10:15:00.000Z'), new Date('2026-08-20T10:15:00.000Z'));
    fs.writeFileSync(path.join(notesDir, '2026-08-20-1015-inbound-macos.md'), 'not a Windows report');
    fs.writeFileSync(path.join(notesDir, '202608201015-winin-000000000000000000000003.txt'), 'wrong extension');

    assert.deepEqual(listWindowsInboundCallNotes({ notesDir }).map((note) => note.fileName), [
      path.basename(newer),
      path.basename(older),
    ]);
    const detail = readWindowsInboundCallNote({ fileName: path.basename(newer), notesDir });
    assert.equal(detail.fileName, path.basename(newer));
    assert.match(detail.content, /# Newer call/);
    assert.throws(() => readWindowsInboundCallNote({ fileName: '../outside.md', notesDir }));
    assert.throws(() => readWindowsInboundCallNote({ fileName: path.basename(older), notesDir: path.join(notesDir, 'missing') }));
  });

  test('does not let model text forge headings', () => {
    const rendered = renderInboundCallNote({
      sessionId,
      receivedAt: createdAt,
      completedAt: '2026-08-19T07:32:12.000Z',
      result: { ...result(), purpose: 'normal text', summary: 'summary' },
      transcript: [],
    });
    assert.match(rendered, /## Transcript/);
  });

  test('arms a connected call only after the server media owner returns a one-use bootstrap', async () => {
    let settings = { inboundCallAssistantArmed: false } as any;
    let watchCount = 0;
    let readinessCalls = 0;
    let attachedSession = '';
    const manager = new LocalConciergeInboundCallManager({
      enabled: () => true,
      loadSettings: () => settings,
      saveSettings: (next) => (settings = next),
      randomId: () => '00000000-0000-4000-8000-000000000001',
      canAttachVoice: () => true,
      nativeBridge: {
        readiness: async () => {
          readinessCalls += 1;
          return { readyForAutomated: false };
        },
        watchInbound: async () => watchCount++ === 0 ? { state: 'ringing' as const } : await new Promise<never>(() => {}),
        answer: async () => ({ state: 'connected' }),
        hangup: async () => ({ state: 'ended' }),
      } as any,
      onConnected: async (session) => {
        attachedSession = session.id;
        return { mediaBootstrap: 'bcrmb1_test_bootstrap' };
      },
      onCompleted: async () => {},
    });
    await manager.arm('http://127.0.0.1:3000');
    for (let i = 0; i < 20 && !manager.pending(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(attachedSession.startsWith('inbound-'), true);
    assert.equal(readinessCalls, 0, 'arming must not run a Phone/media readiness probe');
    assert.deepEqual(manager.pending(), {
      sessionId: attachedSession,
      mediaBootstrap: 'bcrmb1_test_bootstrap',
    });
    await manager.disarm();
  });

  test('requires visible operator confirmation before a caller-ended cleanup releases the native route', async () => {
    let settings = { inboundCallAssistantArmed: true } as any;
    const completions: Array<{ nativeEndObserved: boolean; operatorConfirmedEnd: boolean }> = [];
    const manager = new LocalConciergeInboundCallManager({
      enabled: () => true,
      loadSettings: () => settings,
      saveSettings: (next) => (settings = next),
      randomId: () => '00000000-0000-4000-8000-000000000001',
      canAttachVoice: () => true,
      nativeBridge: {
        watchInbound: async () => ({ state: 'ringing' as const }),
        answer: async () => ({ state: 'connected' }),
        status: async () => ({ active: true, state: 'connected', operation: null }),
      } as any,
      onConnected: async () => ({ mediaBootstrap: 'bcrmb1_test_bootstrap' }),
      onCompleted: async (_session, options) => { completions.push(options); },
    });

    await manager.arm('http://127.0.0.1:3100');
    await new Promise((resolve) => setImmediate(resolve));
    const connected = manager.state().session;
    assert.equal(connected?.status, 'connected');
    const released = await manager.confirmCallerEnded(connected!.id);
    generatedNoteFiles.push(...released.audit.flatMap((entry) => entry.notePath ? [entry.notePath] : []));
    assert.deepEqual(completions, [{ nativeEndObserved: false, operatorConfirmedEnd: true }]);
    assert.equal(released.session?.status, 'armed');
  });

  test('operator-confirmed cleanup releases the retained audio route even if Realtime stop already failed', async () => {
    const calls: string[] = [];
    const owner = createInboundCallMediaOwner({
      adapter: {
        prepare: async () => ({ nativeRouteDigest: 'route', nativeReceiptDigest: 'receipt' }),
        startMuted: async () => ({ muted: true, mediaBootstrap: 'bcrmb1_test_bootstrap' }),
        stop: async () => { calls.push('stop'); throw new Error('already stopped'); },
      } as any,
      bridge: () => ({
        releaseInbound: async () => { calls.push('release'); return { state: 'ended' }; },
        hangup: async () => { calls.push('hangup'); return { state: 'ended' }; },
      } as any),
    });
    const session = {
      id: sessionId,
      rendererOrigin: 'http://127.0.0.1:3100',
      operation: {
        operationId: 'inbound-op-00000000-0000-4000-8000-000000000001',
        campaignId: 'inbound-session-00000000-0000-4000-8000-000000000001',
        attemptId: 'inbound-attempt-00000000-0000-4000-8000-000000000001',
        candidateId: 'inbound-caller-00000000-0000-4000-8000-000000000001',
      },
    } as any;

    await owner.attach(session);
    await owner.complete(session, { nativeEndObserved: false, operatorConfirmedEnd: true });
    assert.deepEqual(calls, ['stop', 'release']);
  });

  test('re-arms after the native controller observes the caller end the answered call', async () => {
    let settings = { inboundCallAssistantArmed: false } as any;
    let watchCount = 0;
    let statusCalls = 0;
    let completedWithNativeEnd = false;
    const manager = new LocalConciergeInboundCallManager({
      enabled: () => true,
      loadSettings: () => settings,
      saveSettings: (next) => (settings = next),
      randomId: () => '00000000-0000-4000-8000-000000000001',
      canAttachVoice: () => true,
      nativeBridge: {
        readiness: async () => ({ readyForAutomated: false }),
        watchInbound: async () => watchCount++ === 0 ? { state: 'ringing' as const } : await new Promise<never>(() => {}),
        answer: async () => ({ state: 'connected' }),
        status: async () => {
          statusCalls += 1;
          return {
            protocolVersion: 1,
            active: false,
            blocksNewCalls: false,
            state: 'idle',
            sequence: 0,
            operation: null,
            blocker: null,
            dialMode: null,
          };
        },
        hangup: async () => ({ state: 'ended' }),
      } as any,
      onConnected: async () => ({ mediaBootstrap: 'bcrmb1_test_bootstrap' }),
      onCompleted: async (_session, options) => {
        completedWithNativeEnd = options.nativeEndObserved;
      },
    });
    await manager.arm('http://127.0.0.1:3000');
    for (let i = 0; i < 20 && !completedWithNativeEnd; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    generatedNoteFiles.push(...manager.state().audit.flatMap((entry) => entry.notePath ? [entry.notePath] : []));
    assert.equal(statusCalls > 0, true);
    assert.equal(completedWithNativeEnd, true);
    assert.equal(manager.pending(), null);
    assert.equal(manager.state().session?.status, 'armed');
    await manager.disarm();
  });
});
