import assert from 'node:assert/strict';
import { conversationFolderLabel, conversationTitle, parseConversationDocId } from '../lib/knowledge-graph/conversation-folder';
import { searchConversationDocs } from '../lib/knowledge-graph/search';
import type { KnowledgeGraph } from '../lib/knowledge-graph/types';

const slug = '-Users-me-Projects-app';

assert.deepEqual(parseConversationDocId(`conversation:claude:${slug}/abc`), { provider: 'claude', slug, sessionId: 'abc' });
assert.deepEqual(parseConversationDocId(`conversation-turn:codex:${slug}/abc#4`), { provider: 'codex', slug, sessionId: 'abc' });
assert.equal(parseConversationDocId('file:src/a.ts'), null);

assert.equal(conversationFolderLabel(slug, 'old-name', 'app'), 'app', 'the live label beats a stale stored one');
assert.equal(conversationFolderLabel(slug, 'old-name', undefined), 'old-name', 'an uncataloged project keeps its stored label');
assert.equal(conversationFolderLabel(slug, slug, undefined), undefined, 'a stored slug is not shown as a folder');
assert.equal(conversationFolderLabel(slug, slug.slice(1), undefined), undefined, 'nor is the slug without its leading dash');
assert.equal(conversationFolderLabel(slug, 'old-name', slug), 'old-name', 'a live slug label does not beat a real stored name');
assert.equal(conversationFolderLabel(slug, undefined, undefined), undefined);

const sid = '01a18aaf-238b-7761-a4c5-bdba97ad5000';
const stored = 'You are the Settings session of the Cortex Reflex workspace ...';
assert.equal(conversationTitle(sid, stored, 'Settings'), 'Settings', 'the sidebar name beats the stored first message');
assert.equal(conversationTitle(sid, stored, '  Renamed  '), 'Renamed');
assert.equal(conversationTitle(sid, stored, undefined), stored, 'an uncataloged session keeps its stored title');
assert.equal(conversationTitle(sid, stored, '   '), stored);
assert.equal(conversationTitle(sid, stored, '01a18aaf...'), stored, 'an id placeholder is not a name');
assert.equal(conversationTitle(sid, stored, 'Grok 01a18aaf…'), stored, 'nor a provider-prefixed one');
assert.equal(conversationTitle(sid, stored, 'New Claude chat', ['New Claude chat']), stored, 'nor a default title');

const graph = {
  docs: {
    a: { id: `conversation:claude:${slug}/a`, kind: 'conversation', title: 'Fix login', snippet: 'body', project: 'app' },
    b: { id: 'conversation:claude:-Users-me-Other/b', kind: 'conversation', title: 'Fix login', snippet: 'body' },
  },
} as unknown as KnowledgeGraph;
const folders = searchConversationDocs(graph, 'fix login').matches.map((match) => match.project).sort();
assert.deepEqual(folders, ['app', undefined], 'matches carry the stored project through to the folder lookup');

console.log('Global search folder verification passed.');
