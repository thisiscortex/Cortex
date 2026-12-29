/** Offline regression for the Claude native voice protocol; frame shapes come from live calls. */
import assert from 'node:assert/strict';
import { ClaudeVoiceProtocol, claudeVoiceUrl } from '../lib/voice/claude-native/protocol';
import { voiceProviderOrder } from '../lib/voice/claude-native/provider';

assert.deepEqual(voiceProviderOrder('auto', 'claude', 'auto'), ['claude', 'codex']);
assert.deepEqual(voiceProviderOrder('auto', 'codex', 'auto'), ['codex', 'claude']);
assert.deepEqual(voiceProviderOrder('claude', 'codex', 'auto'), ['claude', 'codex']);
assert.deepEqual(voiceProviderOrder('codex', 'claude', 'codex-realtime'), ['codex', 'claude']);
assert.deepEqual(voiceProviderOrder('auto', 'claude', 'codex-realtime'), ['codex']);
assert.deepEqual(voiceProviderOrder('claude', 'claude', 'stt-tts'), []);
assert.deepEqual(voiceProviderOrder('auto', 'grok', 'auto'), ['codex']);

const url = new URL(claudeVoiceUrl({ orgId: 'org', agentSubject: 'local_x' }));
assert.equal(url.origin, 'wss://claude.ai');
assert.equal(url.searchParams.get('agent_subject'), 'local_x');
assert.ok(url.searchParams.get('capabilities')?.split(',').includes('agent_peer'));
assert.ok(!url.searchParams.get('capabilities')?.includes('tool_approvals'));

const protocol = new ClaudeVoiceProtocol({ name: 'Codex', note: 'note' });
const peer = (data: Record<string, unknown>) => protocol.receive({ type: 'agent_peer', data });
const sent = (frames: Record<string, unknown>[]) => frames.map((frame) => (frame.data as Record<string, unknown>).type);

assert.deepEqual(sent(protocol.receive({ type: 'session_server_initialized', data: {} }).send), ['agent.hello']);
assert.deepEqual(sent(peer({ type: 'agent.welcome' }).send), ['agent.message']);

const read = protocol.receive({ type: 'agent_chat_read', read_id: 4 });
assert.deepEqual(read.send, [{ type: 'agent_chat_rows', data: { read_id: 4, outcome: 'read', rows: [] } }]);
const line = protocol.receive({ type: 'agent_chat_line', data: { message_uuid: 'm1', speaker: 'user', text: 'hi' } });
assert.deepEqual(line.events, [{ type: 'line', role: 'user', text: 'hi' }]);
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

console.log('claude native voice protocol: ok');
