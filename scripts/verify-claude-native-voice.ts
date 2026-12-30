/** Offline regression for the Claude native voice protocol; frame shapes come from live calls. */
import { liveVoiceInsertionIndex, savedVoiceInsertionIndex } from '../lib/voice/history-merge';
import { emptyRealtimeVoiceUiState, realtimeVoiceUiReducer } from '../lib/voice/realtime-ui';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { decryptCookie } from '../packages/claude-voice/cookies.mjs';
import { HOST_MARK } from '../packages/claude-voice/marks.mjs';
import { claudeVoiceSetup, confirmedVoiceCommand, SETUP_MARK } from '../lib/voice/claude-native/call-setup';
import { ClaudeVoiceProtocol, claudeVoiceUrl } from '../lib/voice/claude-native/protocol';
import { voiceProviderOrder } from '../lib/voice/claude-native/provider';
import { parseVoiceCommand } from '../lib/voice/claude-native/voice-command';

for (const [spoken, expected] of [
  ['Stop Jarvis voice', 'end'], ['Stop the Jarvis voice.', 'end'], ['please end the call', 'end'], ['Jarvis, stop voice', 'end'],
  ['Switch to Jarvis Live.', 'jarvis_live'], ['Open Jarvis Live', 'jarvis_live'],
  ['Open checklist live.', 'jarvis_live'], ['Open checklist lib.', 'jarvis_live'], ['Switch to Travis life', 'jarvis_live'],
  ['Switch to the Chavistobo.', 'computer:true:skydive-reverse'], ['Stop Chavis Life.', 'end'], ['Open Chavis Life', 'jarvis_live'],
  ['Close Jarvis Live', 'end'], ['Back to Chavis normal', 'computer:true:cua'],
  ['Sweet to the Javis normal.', 'computer:true:cua'], ['Swish to Chavis turbo', 'computer:true:skydive-reverse'],
  ['Switch to Jarvis Turbo', 'computer:true:skydive-reverse'], ['Back to Jarvis normal.', 'computer:true:cua'],
  ['Turn off Turbo', 'computer:true:cua'],
  ['Turn on computer use', 'computer:true:'],
  ['Switch to DeskDive', 'computer:true:deskdive'], ['Mute the microphone', 'mute_microphone'],
  ['Deafen', 'deafen:true'], ['Unmute the sound', 'deafen:false'],
] as const) {
  const command = parseVoiceCommand(spoken);
  const got = !command ? 'none' : command.kind === 'computer' ? `computer:${command.enabled}:${command.backend ?? ''}`
    : command.kind === 'deafen' ? `deafen:${command.muted}` : command.kind;
  assert.equal(got, expected, spoken);
}
for (const spoken of ['Stop that task now', 'stop', 'Stop the server', 'Add a button to end the call', 'What does stop Jarvis voice do?', 'Explain Jarvis Live', 'Open the checklist', 'What is Jarvis Turbo', 'Explain Jarvis normal', 'Write a doc about Jarvis Turbo please', 'Open JavaScript', 'Close the jobs tab', 'Close it', 'Stop the service', 'Open the live checklist', 'Turn off the server', 'Open the computer folder', 'unmute the mic']) {
  assert.equal(parseVoiceCommand(spoken), null, spoken);
}

assert.deepEqual(voiceProviderOrder('codex', 'auto'), ['codex', 'claude']);
assert.deepEqual(voiceProviderOrder('claude', 'auto'), ['claude', 'codex']);
assert.deepEqual(voiceProviderOrder('claude', 'codex-realtime'), ['claude', 'codex']);
assert.deepEqual(voiceProviderOrder('codex', 'codex-realtime'), ['codex']);
assert.deepEqual(voiceProviderOrder('claude', 'stt-tts'), []);

const url = new URL(claudeVoiceUrl({ orgId: 'org', agentSubject: 'local_x' }));
assert.equal(url.origin, 'wss://claude.ai');
assert.equal(url.searchParams.get('agent_subject'), 'local_x');
assert.ok(url.searchParams.get('capabilities')?.split(',').includes('agent_peer'));
assert.ok(!url.searchParams.get('capabilities')?.includes('tool_approvals'));

const protocol = new ClaudeVoiceProtocol({ name: 'Codex', setup: claudeVoiceSetup('context') });
const peer = (data: Record<string, unknown>) => protocol.receive({ type: 'agent_peer', data });
const sent = (frames: Record<string, unknown>[]) => frames.map((frame) => (frame.data as Record<string, unknown>).type);

assert.deepEqual(sent(protocol.receive({ type: 'session_server_initialized', data: {} }).send), ['agent.hello']);
// The setup turn is typed once; its echo, reply, states and tasks stay hidden.
const setup = claudeVoiceSetup('context');
assert.deepEqual(peer({ type: 'agent.welcome' }).send, [{ type: 'user_message', text: setup, data: { text: setup } }]);
assert.deepEqual(peer({ type: 'agent.welcome' }).send, []);
const chatLine = (speaker: string, text: string) => protocol.receive({ type: 'agent_chat_line', data: { message_uuid: 's', speaker, text } });
assert.ok(setup.startsWith(SETUP_MARK));
assert.deepEqual(chatLine('user', setup).events, []);
assert.equal(chatLine('user', setup).send[0].type, 'agent_chat_line_result');
assert.deepEqual(chatLine('assistant', 'Ready.').events, []);
assert.deepEqual(protocol.receive({ type: 'playback_start' }).events, []);
assert.deepEqual(protocol.receive({ type: 'playback_end' }).events, [{ type: 'ready' }, { type: 'state', state: 'armed' }]);

for (const [line, expected] of [
  ['Opening Jarvis Live.', 'jarvis_live'], ['switching to turbo', 'computer'], ['Ending the call.', 'end'],
] as const) assert.equal(confirmedVoiceCommand(line)?.kind, expected, line);
for (const line of ['Jarvis Live is a screen-aware panel.', 'Opening Jarvis Live would show your screen.', 'Ready.', 'Do you want me to end the call?']) {
  assert.equal(confirmedVoiceCommand(line), null, line);
}

const read = protocol.receive({ type: 'agent_chat_read', read_id: 4 });
assert.deepEqual(read.send, [{ type: 'agent_chat_rows', data: { read_id: 4, outcome: 'read', rows: [] } }]);
const line = protocol.receive({ type: 'agent_chat_line', data: { message_uuid: 'm1', speaker: 'user', text: 'hi' } });
assert.deepEqual(line.events, [{ type: 'line', role: 'user', text: 'hi', id: 'm1' }]);
assert.equal(line.send[0].type, 'agent_chat_line_result');

const task = { type: 'agent.task', seq: 1, task_id: 't1', text: 'create hello.txt' };
const first = peer(task);
assert.deepEqual(sent(first.send), ['agent.ack', 'agent.accepted']);
assert.deepEqual(first.events, [{ type: 'task', taskId: 't1', text: 'create hello.txt' }]);
// A replayed frame is acknowledged again but never runs the work twice.
assert.deepEqual(peer(task).events, []);

assert.ok(protocol.status('t1', 'Waiting'));
const result = protocol.result('t1', 'done', 'x'.repeat(7_000));
assert.equal(((result?.data as { text: string }).text).length, 6_000);
assert.equal(protocol.result('t1', 'done', 'again'), null);

peer({ type: 'agent.task', seq: 2, task_id: 't2', text: 'long work' });
const stop = peer({ type: 'agent.stop', seq: 3, task_id: 't2' });
assert.deepEqual(stop.events, [{ type: 'task_stop', taskId: 't2' }]);
assert.deepEqual(sent(stop.send), ['agent.ack', 'agent.result']);

assert.deepEqual(protocol.receive({ type: 'server_interrupt' }).events, [{ type: 'state', state: 'capturing' }]);
assert.deepEqual(protocol.receive({ type: 'playback_start' }).events, [{ type: 'state', state: 'speaking' }]);
assert.equal(protocol.receive({ type: 'error', message: 'nope' }).events[0].type, 'error');

// Lines said after a delegated turn must land below its reply, not above it.
let ui = realtimeVoiceUiReducer(emptyRealtimeVoiceUiState(0), { kind: 'call_started' });
for (const [seq, role, text, spokenAt] of [[1, 'assistant', 'Let me check that.', 2_000], [2, 'user', 'Open Jarvis Live.', 9_000]] as const) {
  ui = realtimeVoiceUiReducer(ui, { kind: 'normalized', event: { type: 'transcript_done', role, text, seq, spokenAt } });
}
assert.deepEqual(ui.turns.map((turn) => turn.spokenAt), [2_000, 9_000]);
const chat = [{ role: 'user' as const, text: 'look', timestamp: 1_000 }, { role: 'assistant' as const, text: 'done', timestamp: 5_000 }];
assert.deepEqual(ui.turns.map((turn) => savedVoiceInsertionIndex(chat, turn.spokenAt!)), [1, 2]);

const delegated = [{ role: 'user' as const, text: 'read it', voice: true, timestamp: 2_500 }, { role: 'assistant' as const, text: 'done', timestamp: 5_000 }];
assert.equal(liveVoiceInsertionIndex(delegated, 'assistant', 2_000), 1);
assert.equal(liveVoiceInsertionIndex(delegated, 'user', 2_000), 0);

// A mid-call host instruction is spoken to, never shown as the caller's words.
const spoken = protocol.say('Greet the caller.');
assert.equal((spoken.data as { text: string }).text, `${HOST_MARK} Greet the caller.`);
assert.deepEqual(chatLine('user', spoken.text as string).events, []);
assert.equal(new URL(claudeVoiceUrl({ orgId: 'o', agentSubject: 'a', voice: 'airy' })).searchParams.get('voice'), 'airy');

// Chromium cookie values: AES-128-CBC with an optional host hash in front.
const host = '.claude.ai';
for (const prefix of [Buffer.alloc(0), createHash('sha256').update(host).digest()]) {
  const cipher = createCipheriv('aes-128-cbc', pbkdf2Sync('pw', 'saltysalt', 1003, 16, 'sha1'), Buffer.alloc(16, ' '));
  const sealed = Buffer.concat([Buffer.from('v10'), cipher.update(Buffer.concat([prefix, Buffer.from('value-1')])), cipher.final()]);
  assert.equal(decryptCookie(sealed, 'pw', host), 'value-1');
}

console.log('claude native voice protocol: ok');
