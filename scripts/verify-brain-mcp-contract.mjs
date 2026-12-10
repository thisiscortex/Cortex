import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BRAIN_TOOLS, CORE_TOOL_NAMES, callCoreTool } from './cortex-mcp/core-tools.mjs';
import { validateCortexTool } from '../lib/cortex-tools/contract.ts';
const valid = {
  brain_list: { query: 'builder', category: 'ai-builders', builtIn: true }, brain_read: { id: 'example' },
  brain_editor_read: { id: 'example' }, brain_editor_save: { id: 'example', revision: 1, fileId: 'perspective.md', content: '# Edited reasoning' },
  brain_update: { id: 'example', revision: 1, name: 'New name' }, brain_delete: { id: 'example' },
  brain_duplicate: { id: 'example' }, brain_avatar_get: { id: 'example' },
  brain_avatar_set: { id: 'example', mimeType: 'image/png', dataBase64: 'aGVsbG8=' },
  brain_selection_get: { provider: 'codex', slug: 'project', conversationId: 'session' },
  brain_selection_set: { provider: 'codex', slug: 'project', conversationId: 'session', ref: null },
  brain_preferences_get: {}, brain_preferences_set: { pinnedIds: ['example'], view: 'categories' },
  brain_youtube_scan: { channelUrl: 'https://www.youtube.com/@example' },
  brain_youtube_resolve: { url: 'https://youtu.be/12345678901' },
  brain_build_start: { requestId: 'build-1', kind: 'manual', categories: ['thinkers'], sources: [{ title: 'Source', transcript: 'a'.repeat(200) }] },
  brain_rebuild_start: { id: 'example', requestId: 'rebuild-1' }, brain_media_transcribe: { requestId: 'media-1', filePath: '/tmp/example.mp4' },
  brain_build_status: { jobId: 'job-1' }, brain_build_cancel: { jobId: 'job-1' },
};
assert.equal(BRAIN_TOOLS.length, Object.keys(valid).length);
for (const schema of BRAIN_TOOLS) {
  assert(CORE_TOOL_NAMES.has(schema.name));
  assert.equal(schema.inputSchema.additionalProperties, false);
  assert.deepEqual(validateCortexTool({ tool: schema.name, arguments: valid[schema.name] }).args, valid[schema.name]);
  assert.throws(() => validateCortexTool({ tool: schema.name, arguments: { ...valid[schema.name], unexpected: true } }));
  if (schema.inputSchema.required.length) assert.throws(() => validateCortexTool({ tool: schema.name, arguments: {} }));
}
for (const args of [
  { ...valid.brain_build_start, sources: [{ title: 'Short', transcript: 'a' }] },
  { ...valid.brain_build_start, categories: ['unknown'] },
  { ...valid.brain_build_start, kind: 'youtube' },
  { ...valid.brain_build_start, kind: 'manual', videoIds: ['12345678901'] },
]) assert.throws(() => validateCortexTool({ tool: 'brain_build_start', arguments: args }));
for (const args of [
  { id: 'example', fileId: '../manifest.json' }, { id: 'example', fileId: 'transcript:-1' },
  { id: 'example', fileId: 'perspective.md', limit: 16385 }, { id: 'example', offset: 1 },
]) assert.throws(() => validateCortexTool({ tool: 'brain_editor_read', arguments: args }));
assert.deepEqual(validateCortexTool({ tool: 'brain_duplicate', arguments: { id: 'example', revision: 1 } }).args, { id: 'example', revision: 1 });
assert.deepEqual(validateCortexTool({ tool: 'brain_rebuild_start', arguments: { id: 'example', revision: 1, sourceIds: ['source-1'], requestId: 'rebuild-explicit' } }).args.sourceIds, ['source-1']);
assert.throws(() => validateCortexTool({ tool: 'brain_rebuild_start', arguments: { id: 'example', sourceIds: [], requestId: 'rebuild-empty' } }));
const videoBuild = { requestId: 'video-1', kind: 'youtube-video', categories: ['thinkers'], videoUrl: 'https://youtu.be/12345678901', videoIds: ['12345678901'] };
assert.deepEqual(validateCortexTool({ tool: 'brain_build_start', arguments: videoBuild }).args, videoBuild);
for (const patch of [
  { videoUrl: 'https://example.com/watch?v=12345678901' },
  { videoIds: ['98765432109'] }, { channelUrl: '@example' },
  { sources: [{ title: 'Manual', transcript: 'a'.repeat(200) }] },
]) assert.throws(() => validateCortexTool({ tool: 'brain_build_start', arguments: { ...videoBuild, ...patch } }));
for (const args of [{}, { url: '' }, { url: 'x'.repeat(2049) }, { url: 'https://youtu.be/12345678901', channelUrl: '@example' }]) {
  assert.throws(() => validateCortexTool({ tool: 'brain_youtube_resolve', arguments: args }));
}
assert.throws(() => validateCortexTool({ tool: 'brain_selection_set', arguments: { ...valid.brain_selection_set, ref: { id: '../escape', revision: 1 } } }));
for (const fields of [
  { historyLimit: 0 }, { historyLimit: 101 }, { historyLimit: 1.5 },
  { historyAfter: -1 }, { historyBefore: Number.MAX_SAFE_INTEGER + 1 },
  { historyCursor: '../escape' }, { historyCursor: '' },
]) assert.throws(() => validateCortexTool({ tool: 'brain_selection_get', arguments: { ...valid.brain_selection_get, ...fields } }));
const historyRead = { ...valid.brain_selection_get, historyAfter: 0, historyBefore: 1000, historyLimit: 50, historyCursor: 'fixture:10' };
assert.deepEqual(validateCortexTool({ tool: 'brain_selection_get', arguments: historyRead }).args, historyRead);
assert.throws(() => validateCortexTool({ tool: 'brain_preferences_set', arguments: { pinnedIds: ['example', 'example'] } }));
assert.deepEqual(validateCortexTool({ tool: 'brain_build_status', arguments: {} }).args, {});
let sent;
const result = await callCoreTool('brain_read', valid.brain_read, { capability: 'cap', turnId: 'turn', request: async (url, options) => { sent = { url, options }; return { ok: true, brain: { id: 'example' } }; } });
assert.equal(sent.url, '/api/cortex-tools');
assert.equal(sent.options.headers['X-Cortex-Capability'], 'cap');
assert.equal(sent.options.headers['X-Cortex-Turn-Id'], 'turn');
assert.deepEqual(JSON.parse(sent.options.body), { tool: 'brain_read', arguments: valid.brain_read });
assert.equal(result.structuredContent.brain.id, 'example');
const route = fs.readFileSync(new URL('../app/api/cortex-tools/route.ts', import.meta.url), 'utf8');
assert(route.includes("['brain_build_start', 'brain_avatar_set'].includes(body?.tool)"));
assert(route.includes("tool.startsWith('brain_') ? await controlBrains(tool, args, authority)"));
console.log(`Brain MCP contract: ${BRAIN_TOOLS.length} tools, strict validation and authenticated transport passed.`);
