import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_WEB_ARTIFACT_BYTES,
  readWebArtifact,
  registerWebArtifact,
  resetWebArtifactsForTests,
} from '../lib/web-artifacts/registry';
import { POST } from '../app/api/web-artifacts/route';
import { GET } from '../app/api/web-artifacts/[id]/route';
import { resolveWindowOpenTarget } from '../electron/external-link-routing.js';
import { latestHtmlArtifact, withHtmlArtifacts } from '../components/web-artifacts/LatestHtmlArtifact';

const document = (label: string) => `<!doctype html><html><head><title>${label}</title></head><body><script>document.body.dataset.ready='1'</script><p>${label}</p></body></html>`;

resetWebArtifactsForTests();
const first = registerWebArtifact(document('First'), 'chatgpt:conversation:message', 'First\npreview');
assert.equal(first.title, 'First preview');
assert.equal(registerWebArtifact(document('First'), 'chatgpt:conversation:message').id, first.id, 'same message and bytes must be stable');
assert.notEqual(registerWebArtifact(document('First'), 'chatgpt:other:message').id, first.id, 'conversation identity isolates artifacts');
assert.match(readWebArtifact(first.id)?.html || '', /dataset\.ready/);
assert.throws(() => registerWebArtifact('<main>fragment</main>', 'message'), /complete HTML document/);
assert.throws(() => registerWebArtifact(`<!doctype html><html><body>${'x'.repeat(MAX_WEB_ARTIFACT_BYTES)}</body></html>`, 'message'), /too large/);

const foreign = await POST(new Request('http://localhost:31000/api/web-artifacts', {
  method: 'POST',
  headers: { origin: 'https://evil.example' },
  body: JSON.stringify({ html: document('Foreign'), messageId: 'foreign' }),
}));
assert.equal(foreign.status, 403);

const registered = await POST(new Request('http://localhost:31000/api/web-artifacts', {
  method: 'POST',
  headers: { origin: 'http://127.0.0.1:31000' },
  body: JSON.stringify({ html: document('Body Fat Calculator'), messageId: 'chatgpt:body-fat:answer', title: 'Body Fat Calculator' }),
}));
assert.equal(registered.status, 200);
const body = await registered.json() as { id: string };
const rendered = await GET(new Request(`http://localhost:31000/api/web-artifacts/${body.id}`), { params: Promise.resolve({ id: body.id }) });
assert.equal(rendered.status, 200);
assert.match(rendered.headers.get('content-security-policy') || '', /sandbox allow-scripts/);
assert.match(rendered.headers.get('content-security-policy') || '', /connect-src 'none'/);
assert.doesNotMatch(rendered.headers.get('content-security-policy') || '', /https:/, 'preview must not make remote requests');
assert.equal(await rendered.text(), document('Body Fat Calculator'));
const inlineRendered = await GET(new Request(`http://localhost:31000/api/web-artifacts/${body.id}?inline=1`), { params: Promise.resolve({ id: body.id }) });
assert.match(await inlineRendered.text(), /cortex:web-artifact-size/);
assert.equal(inlineRendered.headers.get('content-security-policy'), rendered.headers.get('content-security-policy'), 'inline dimensions must not widen the sandbox');
assert.equal(resolveWindowOpenTarget(`http://127.0.0.1:31000/api/web-artifacts/${body.id}`, { internalBrowserAvailable: true }), 'internal');

const extracted = latestHtmlArtifact([
  { role: 'user', text: 'Make a calculator' },
  { role: 'assistant', text: `Save this:\n\n\`\`\`html\n${document('Body Fat Calculator')}\n\`\`\`` },
  { role: 'assistant', text: 'Download [index.html](sandbox:/mnt/data/index.html)' },
]);
assert.equal(extracted?.html, document('Body Fat Calculator'), 'HTML survives when a later assistant message is the visible final answer');
assert.equal(latestHtmlArtifact([{ role: 'assistant', text: `\`\`\`html\n${document('First')}\n\`\`\`\n\n\`\`\`html\n${document('Second')}\n\`\`\`` }])?.html,
  document('Second'), 'the newest complete fence wins without merging separate documents');
assert.equal(latestHtmlArtifact([{ role: 'user', text: `\`\`\`html\n${document('User')}\n\`\`\`` }]), null, 'user code must never execute');
const versioned = withHtmlArtifacts([
  { role: 'user', text: 'Version one' },
  { role: 'assistant', text: `\`\`\`html\n${document('Version 1')}\n\`\`\`` },
  { role: 'assistant', text: 'Version one is ready.' },
  { role: 'user', text: 'Update it' },
  { role: 'assistant', text: `\`\`\`html\n${document('Version 2')}\n\`\`\`` },
  { role: 'assistant', text: 'Version two is ready.' },
])!;
assert.equal(versioned[2].webArtifact?.html, document('Version 1'));
assert.equal(versioned[5].webArtifact?.html, document('Version 2'));

const evictedCandidate = registerWebArtifact(document('Entry 0'), 'message:0').id;
for (let index = 1; index < 65; index += 1) registerWebArtifact(document(`Entry ${index}`), `message:${index}`);
assert.equal(readWebArtifact(evictedCandidate), null, 'the oldest snapshot must leave the 64-entry cache');
assert.equal(readWebArtifact(registerWebArtifact(document('Entry 64'), 'message:64').id)?.title, 'Website preview');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
for (const popup of [
  'components/web-conversations/ClaudePopup.tsx',
  'components/WebConversationPopup.tsx',
]) assert.match(read(popup), /<WebArtifactBoundary owner=/, `${popup} must isolate remote Markdown and bind artifact ownership`);
// ChatGPT's side chat and main view share one wrapper around that boundary.
assert.match(read('components/web-conversations/ChatGptTranscript.tsx'), /<WebArtifactBoundary owner=/, 'ChatGPT transcripts must isolate remote Markdown and bind artifact ownership');
for (const surface of ['components/web-conversations/ChatGptPopup.tsx', 'components/chat/ChatShell.tsx']) {
  assert.match(read(surface), /<ChatGptTranscript source=/, `${surface} must render ChatGPT through the shared wrapper`);
}
assert.match(read('components/web-artifacts/WebArtifactContext.tsx'), /MarkdownPathContext\.Provider value=\{undefined\}/, 'remote popup must not inherit a local cwd');
assert.match(read('components/web-artifacts/HtmlArtifactPreview.tsx'), /expanded \? <iframe/, 'website iframe must stay collapsed until Preview is clicked');
assert.match(read('components/chat/composites/MessageRow.tsx'), /<MessageHtmlArtifact artifact=\{last\.webArtifact\}/, 'grouped assistant turns must own their artifact card');
assert.doesNotMatch(read('components/web-conversations/ChatGptPopup.tsx'), /web-chat-popup-artifact/, 'artifact card must not stick to the popup composer');
assert.match(read('components/web-artifacts/web-artifact.module.css'), /height:\s*220px/, 'expanded preview must stay height-bounded');
for (const popup of [
  'components/web-conversations/ChatGptTranscript.tsx',
  'components/web-conversations/ClaudePopup.tsx',
  'components/WebConversationPopup.tsx',
]) assert.match(read(popup), /withHtmlArtifacts/, `${popup} must attach hidden intermediate HTML to its final turn message`);

resetWebArtifactsForTests();
console.log('verify-web-artifacts: PASS');
