import assert from 'node:assert/strict';
import type { ChatMessage, MessageImage } from '../lib/types';
import { normalizeCodexTranscriptLines } from '../lib/session-transcripts/codex-parser';
import { assistantTurnContent } from '../components/chat/composites/TurnActivityDisclosure';

/**
 * A turn's result shows the images it generated — like Codex, every image
 * generation item in the turn — and not the images the model only inspected.
 */

const row = (over: Partial<ChatMessage>): ChatMessage => ({ role: 'assistant', text: '', ...over } as ChatMessage);
const img = (url: string, generated?: boolean): MessageImage => ({ name: url, url, ...(generated ? { generated } : {}) });
const tool = (name: string, input: unknown) => ({ toolUses: [{ name, input }] as ChatMessage['toolUses'] });
const urls = (messages: ChatMessage[]) => assistantTurnContent(messages).images.map((image) => image.url);

// Codex rollout: the parser reads `image_gen.generation` items from their saved
// file, and ignores the same image echoed back as code-mode tool output.
const turnId = 'turn-1';
const line = (type: string, payload: Record<string, unknown>) => JSON.stringify({ timestamp: '2026-09-23T10:46:20.000Z', type, payload });
const generation = (id: string, over: Record<string, unknown> = {}) => line('event_msg', {
  type: 'item_completed',
  turn_id: turnId,
  item: { type: 'Extension', kind: 'image_gen.generation', id, status: 'completed', result: 'QUFB', savedPath: `/tmp/gen/${id}.png`, failure: null, ...over },
});
const toolOutput = (callId: string, url: string) => line('response_item', {
  type: 'custom_tool_call_output',
  call_id: callId,
  output: [{ type: 'input_text', text: 'Script completed' }, { type: 'input_image', image_url: url, detail: 'high' }],
});
const exec = (callId: string, input: string) => line('response_item', { type: 'custom_tool_call', call_id: callId, name: 'exec', input, status: 'completed' });
const parsed = normalizeCodexTranscriptLines([
  line('event_msg', { type: 'task_started', turn_id: turnId }),
  line('response_item', { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'improve this icon' }] }),
  exec('c1', 'await tools.view_image({path:"/tmp/upload.png"});'),
  line('event_msg', { type: 'item_completed', turn_id: turnId, item: { type: 'ImageView', id: 'v1', path: 'file:///tmp/upload.png' } }),
  toolOutput('c1', 'data:image/png;base64,VVBMT0FE'),
  exec('c2', 'await tools.image_gen__imagegen({prompt:"draft"});'),
  generation('gen-1'),
  toolOutput('c2', 'data:image/png;base64,R0VOMQ=='),
  exec('c3', 'await tools.image_gen__imagegen({prompt:"refine"});'),
  generation('gen-2'),
  toolOutput('c3', 'data:image/png;base64,R0VOMg=='),
  exec('c4', 'await tools.image_gen__imagegen({prompt:"fails"});'),
  generation('gen-3', { status: 'failed', failure: 'blocked', savedPath: null }),
  exec('c5', 'await tools.view_image({path:"/tmp/final.png"});'),
  toolOutput('c5', 'data:image/png;base64,RklOQUw='),
  line('response_item', { type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Improved the icon.\n\n- [PNG](/tmp/final.png)' }] }),
  line('event_msg', { type: 'task_complete', turn_id: turnId }),
]);
const turn = parsed.messages.filter((message) => message.role === 'assistant') as ChatMessage[];
assert.deepEqual(urls(turn), [
  `/api/local-file?path=${encodeURIComponent('/tmp/gen/gen-1.png')}`,
  `/api/local-file?path=${encodeURIComponent('/tmp/gen/gen-2.png')}`,
]);

// Without a saved file, the base64 result is the image.
const inline = normalizeCodexTranscriptLines([generation('gen-4', { savedPath: undefined })]);
assert.deepEqual(inline.messages.flatMap((message) => message.images || []), [
  { name: 'Generated image', url: 'data:image/png;base64,QUFB', generated: true },
]);

// Named image tools (Claude/MCP) carry their output on the same row.
assert.deepEqual(urls([
  row({ ...tool('generate_image', { prompt: 'a' }), images: [img('a')] }),
  row({ ...tool('Read', { file_path: '/tmp/x.png' }), images: [img('read')] }),
  row({ ...tool('generate_image', { prompt: 'b' }), images: [img('b')] }),
  row({ text: 'done' }),
]), ['a', 'b']);

// Screenshots and viewed images stay in the activity timeline.
assert.deepEqual(urls([
  row(tool('screenshot', {})),
  row({ images: [img('shot')] }),
  row({ text: 'Here it is.' }),
]), []);

// Images on the final answer itself are always shown.
assert.deepEqual(urls([
  row({ images: [img('gen', true)] }),
  row({ text: 'Attached.', images: [img('answer')] }),
]), ['gen', 'answer']);

console.log('turn result images: ok');
