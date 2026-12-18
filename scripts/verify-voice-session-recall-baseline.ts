/**
 * Hermetic text-to-realtime-voice context baseline. This characterizes the
 * provider-owned history available to a resumed durable voice executor.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-voice-recall-baseline-'));
const previousStateRoot = process.env.CORTEX_PROJECT_DIR;
process.env.CORTEX_PROJECT_DIR = path.join(root, 'state');

const sessionId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const unrelatedSessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const cwd = path.join(root, 'project');
const unrelatedCwd = path.join(root, 'other-project');
const targetFile = 'src/billing/retry.ts';
const oldDecision = 'Retry payments only after the provider confirms a transient failure.';
const spokenRequest = 'Explain that retry file to me';

function rolloutPath(sessionsDir: string, id: string): string {
  return path.join(sessionsDir, '2026', '09', `rollout-2026-09-23-${id}.jsonl`);
}

function writeRollout(sessionsDir: string, id: string, project: string, initialAnswer: string): void {
  const file = rolloutPath(sessionsDir, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const records: Record<string, unknown>[] = [
    { type: 'turn_context', payload: { cwd: project, session_id: id, model: 'fixture-model' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Implement ${targetFile}. ${oldDecision}` }] } },
    { type: 'response_item', payload: { role: 'assistant', item: { type: 'function_call', name: 'write_file', input: { path: targetFile } } } },
    { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: initialAnswer }] } },
  ];
  for (let index = 0; index < 48; index += 1) {
    records.push(
      { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `Unrelated task ${index}` }] } },
      { type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: `Finished unrelated task ${index}` }] } },
    );
  }
  fs.writeFileSync(file, `${records.map((record) => JSON.stringify(record)).join('\n')}\n`);
}

try {
  fs.mkdirSync(path.join(cwd, 'src', 'billing'), { recursive: true });
  fs.mkdirSync(unrelatedCwd, { recursive: true });
  fs.writeFileSync(path.join(cwd, targetFile), 'export const retryPolicy = "transient-only";\n');
  for (let index = 0; index < 24; index += 1) {
    fs.writeFileSync(path.join(cwd, `unrelated-${index}.ts`), `export const value = ${index};\n`);
  }
  const sessionsDir = path.join(root, 'codex-home', 'sessions');
  writeRollout(sessionsDir, sessionId, cwd, `Created ${targetFile}. ${oldDecision}`);
  writeRollout(sessionsDir, unrelatedSessionId, unrelatedCwd, 'A different project owns this answer.');

  const [codex, continuity, relay, realtimeSession, executor, browserMemory, surfaceContext] = await Promise.all([
    import('../lib/engines/codex'),
    import('../lib/voice/realtime-continuity'),
    import('../lib/voice/realtime-relay-tools'),
    import('../lib/voice/codex-realtime-session'),
    import('../lib/voice/realtime-executor-context'),
    import('../lib/browser-memory'),
    import('../lib/surface-context'),
  ]);
  const { createVoiceConversationIdentity } = await import('../lib/voice/conversation-identity');
  const { compactRealtimeSessionBusyResult, compactRealtimeSessionRecall } = await import('../lib/voice/realtime-executor-session');
  const reader = codex.createCodexRolloutReader(sessionsDir, 'codex');
  const project = reader.listProjects().find((entry) => entry.sessions.some((session) => session.sessionId === sessionId));
  assert.ok(project, 'the provider catalog must discover the fixture session');
  const history = reader.readSession(project.slug, sessionId);
  assert.ok(history.messages.length > 90, 'the transcript must represent a long text session');
  assert.ok(history.messages.some((message) => message.text.includes(oldDecision)), 'the old decision remains readable from the provider transcript');
  assert.ok(history.messages.some((message) => message.text.includes(targetFile)), 'the old file reference remains readable from the provider transcript');
  assert.ok(history.messages.some((message) => message.toolUses?.some((tool) =>
    tool.name === 'write_file' && (tool.input as { path?: string })?.path === targetFile)),
  'a structured file tool call remains available to a future scoped file-candidate reader');
  assert.equal(reader.getSessionPageSource('wrong-slug', sessionId), null, 'the scoped page source rejects the wrong project');
  assert.ok(reader.readSession('wrong-slug', sessionId).messages.length > 90,
    'readSession alone does not validate project membership; a future voice reader must bind the session first');
  assert.ok(codex.createCodexRolloutReader(sessionsDir, 'codex').readSession(project.slug, sessionId).messages.length > 90,
    'a new reader after process restart can recover the old text transcript');
  const readOnlyRecall = compactRealtimeSessionRecall(history, spokenRequest);
  assert.ok(readOnlyRecall.includes(targetFile), 'query-aware read-only recall must recover an older referenced file');
  assert.ok(readOnlyRecall.includes(oldDecision), 'query-aware read-only recall must recover the related older decision');
  assert.ok(readOnlyRecall.length <= 10_000, 'read-only recall packet stays bounded');
  const busyFallback = compactRealtimeSessionBusyResult(history, spokenRequest, 'open');
  assert.match(busyFallback, /Provider work did not run/);
  assert.ok(busyFallback.includes(targetFile), 'structured busy fallback carries query-aware read-only history');
  assert.match(busyFallback, /Otherwise state clearly that the requested work did not run/);

  continuity.resetRealtimeContinuity();
  const continuityIdentity = createVoiceConversationIdentity({
    productId: 'cortex',
    provider: 'codex',
    providerHomeKey: 'sch1_fixture',
    sessionId,
    cwd,
  });
  assert.deepEqual(continuity.realtimeContinuityItems(continuityIdentity), [],
    'a first voice call after text-only turns has no speech continuity items');
  assert.equal(realtimeSession.realtimeRelayRequest({
    namespace: relay.REALTIME_RELAY_NAMESPACE,
    tool: relay.REALTIME_RELAY_TOOL,
    arguments: { request: spokenRequest },
  }), spokenRequest, 'the host should not rewrite a vague spoken reference');
  assert.equal(realtimeSession.realtimeRelaySessionRecallQuestion({
    namespace: relay.REALTIME_RELAY_NAMESPACE,
    tool: relay.REALTIME_RELAY_SESSION_RECALL_TOOL,
    arguments: { question: spokenRequest },
  }), spokenRequest, 'read-only recall keeps the user question and accepts no session selector');

  const handoff = await executor.realtimeExecutorContext({
    request: spokenRequest,
    origin: 'http://127.0.0.1:3100',
    provider: 'codex',
    cwd,
    voiceModel: 'fixture-fast',
    sessionModel: 'fixture-session',
    signal: new AbortController().signal,
  });
  assert.equal(browserMemory.stripBrowserMemory(surfaceContext.stripSurfaceContext(handoff.prompt)), spokenRequest,
    'the durable prompt keeps the user\'s spoken words');
  assert.equal(handoff.prompt.includes(targetFile), false,
    'the current voice handoff does not inject an old text-session file reference');
  assert.equal(handoff.systemPrompt.includes(targetFile), false,
    'the durable voice instructions do not name the old file');
  assert.equal(handoff.model, 'fixture-fast', 'ordinary voice handoffs currently select the fast model');
  const handoffSource = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'voice', 'codex-realtime-session.ts'), 'utf8');
  assert.match(handoffSource, /run: \(\{ prompt, sessionId, signal, control \}\) => \{\s*const allowed = computerControl && refreshRealtimeComputerControl\(session\);\s*return engine\.runTurn\(\{\s*sessionId,\s*slug: mintExecutorSession && !sessionId \? undefined : session\.slug,\s*cwd: session\.cwd/,
    'the durable executor must run on the selected provider session and project');

  console.log('Voice session recall baseline passed: provider history is readable and the durable voice executor resumes the selected session.');
} finally {
  if (previousStateRoot === undefined) delete process.env.CORTEX_PROJECT_DIR;
  else process.env.CORTEX_PROJECT_DIR = previousStateRoot;
  fs.rmSync(root, { recursive: true, force: true });
}
