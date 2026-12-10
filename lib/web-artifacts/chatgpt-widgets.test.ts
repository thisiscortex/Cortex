import { chatGptInlineWidgets } from './chatgpt-widgets';
import { attachChatGptInlineReply, readChatGptInlineReply } from '../../components/web-conversations/chatGptInlineWidgets';
import type { ChatMessage } from '../types';
const { describe, expect, test, afterEach } = require('bun:test');

function reference(index = 0, content = '<style>button{color:blue}</style><button>Counter</button>') {
  const path = `/workspace/qa-${index}.html`;
  return {
    type: 'client_defined_widget', matched_text: `\uE200visualize\uE202${JSON.stringify({ path, mode: 'wide' })}\uE201`,
    data: { widget_type: 'app_block', bundle_version: 1, variant: 'inline', language: 'html', entrypoint: 'index.html', path, content, title: `QA ${index}`, app_block_id: undefined as string | undefined },
  };
}
const project = (refs: ReturnType<typeof reference>[], text = refs.map(ref => ref.matched_text).join('\n\n'), id = 'qa-message') =>
  chatGptInlineWidgets({ parts: [text] }, { content_references: refs }, id);

describe('ChatGPT attached inline HTML', () => {
  test('keeps six fragments under their own prose, wraps fragments and removes only paired widget boxes', () => {
    const refs = Array.from({ length: 6 }, (_, index) => reference(index));
    const raw = refs.map((ref, index) => `## Idea ${index}\n\nProse ${index}\n\n<box>\n${ref.matched_text}\n</box>`).join('\n\n');
    const result = project(refs, raw)!;
    expect(result.artifact.widgets).toHaveLength(6);
    let cursor = -1;
    for (const [index, widget] of result.artifact.widgets!.entries()) {
      expect(widget.html).toStartWith('<!doctype html>');
      expect(widget.html).toContain(refs[index].data.content);
      expect(result.text.indexOf(`Prose ${index}`)).toBeGreaterThan(cursor);
      cursor = result.text.indexOf(widget.marker);
      expect(cursor).toBeGreaterThan(result.text.indexOf(`Prose ${index}`));
    }
    expect(result.text).not.toContain('<box>');
    expect(result.text).not.toContain('visualize');
    expect(project(refs, raw, 'another-turn')!.artifact.widgets![0].marker).not.toBe(result.artifact.widgets![0].marker);
  });
  test('requires attached matching metadata, never treats the remote path as a local file', () => {
    const ref = reference();
    expect(project([ref], 'No marker')).toBeUndefined();
    for (const change of [{ path: '/tmp/local.html' }, { language: 'js' }, { bundle_version: 2 }, { variant: 'fullscreen' }, { entrypoint: 'main.js' }]) {
      expect(project([{ ...ref, data: { ...ref.data, ...change } }])).toBeUndefined();
    }
    expect(project([{ ...ref, type: 'other' }])).toBeUndefined();
    expect(chatGptInlineWidgets(null, null, 'message')).toBeUndefined();
    expect(project([ref, ref])!.artifact.widgets).toHaveLength(1);
    expect(project([ref], ref.matched_text + '\uE200filecite\uE202private-file\uE201')!.text).not.toContain('private-file');
  });
  test('bounds bytes/counts and leaves complete documents intact', () => {
    const full = '<!doctype html><html><body>Français ✓</body></html>';
    expect(project([reference(0, full)])!.artifact.widgets![0].html).toBe(full);
    expect(project([reference(0, 'x'.repeat(512 * 1024))])).toBeUndefined();
    expect(project([reference(0, '\0')])).toBeUndefined();
    expect(project(Array.from({ length: 20 }, (_, i) => reference(i)))!.artifact.widgets).toHaveLength(16);
    expect(project(Array.from({ length: 6 }, (_, i) => reference(i, 'x'.repeat(500 * 1024))))!.artifact.widgets).toHaveLength(4);
  });
  test('binds AppBlock IDs and bytes when matched_text describes a separate source view', () => {
    const html = '<button onclick="this.textContent=1">0</button>';
    const block = `<AppBlock title="Counter" app_block_id="counter" variant="inline">\n${html}\n</AppBlock>`;
    const ref = { ...reference(0, html), matched_text: 'Source view not present in original text', data: { ...reference(0, html).data, app_block_id: 'counter' } };
    const result = project([ref], `## Counter\n\n${block}`)!;
    expect(result.artifact.widgets![0].blockId).toBe('counter');
    expect(result.text).not.toContain('<AppBlock');
    expect(project([{ ...ref, data: { ...ref.data, app_block_id: 'another' } }], block)).toBeUndefined();
    expect(project([{ ...ref, data: { ...ref.data, content: '<button>Different</button>' } }], block)).toBeUndefined();
    const reply: ChatMessage = { role: 'assistant', text: result.text, webArtifact: result.artifact };
    expect(attachChatGptInlineReply([{ role: 'assistant', text: `## Counter\n\n${block}` }], reply)![0].webArtifact).toEqual(result.artifact);
  });
});

describe('fresh reply widget hydration', () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = originalFetch; });
  const inline = project([reference()], `New reply\n\n<box>${reference().matched_text}</box>`)!;
  const reply: ChatMessage = { role: 'assistant', text: inline.text, webArtifact: inline.artifact };
  test('hydrates only the latest matching user turn; failures/abort stay best effort', async () => {
    let messages: ChatMessage[] = [{ role: 'user', text: 'QA prompt' }, reply];
    globalThis.fetch = (async () => Response.json({ messages })) as typeof fetch;
    const signal = new AbortController().signal;
    expect(await readChatGptInlineReply('qa', 'QA prompt', signal)).toEqual(reply);
    expect(await readChatGptInlineReply('qa', 'Different prompt', signal)).toBeUndefined();
    messages = [...messages, { role: 'user', text: 'later' }];
    expect(await readChatGptInlineReply('qa', 'QA prompt', signal)).toBeUndefined();
    globalThis.fetch = (async () => { throw new Error('aborted'); }) as typeof fetch;
    expect(await readChatGptInlineReply('qa', 'QA prompt', signal)).toBeUndefined();
  });
  test('preserves optimistic attachments and refuses a different/unfinished reply', () => {
    const last: ChatMessage = { role: 'assistant', text: 'New reply\n\n<box>\n</box>', images: [{ name: 'qa', url: '/qa.png' }] };
    const updated = attachChatGptInlineReply([last], reply)!;
    expect(updated[0].text).toBe(inline.text);
    expect(updated[0].images).toEqual(last.images);
    const unrelated: ChatMessage[] = [{ role: 'assistant', text: 'unfinished' }];
    expect(attachChatGptInlineReply(unrelated, reply)).toBe(unrelated);
    const only = project([reference()])!;
    expect(attachChatGptInlineReply([{ role: 'user', text: 'QA' }], { role: 'assistant', text: only.text, webArtifact: only.artifact })).toHaveLength(2);
  });
});
