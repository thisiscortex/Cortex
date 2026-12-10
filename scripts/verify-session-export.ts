#!/usr/bin/env bun
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildSessionTranscriptExport,
  renderSessionTranscriptMarkdown,
} from '../lib/session-export';
import type { Conversation } from '../lib/types';

const conversation: Conversation = {
  title: 'Price check',
  activeTurn: false,
  revision: 'fixture-r1',
  messages: [
    {
      role: 'user',
      text: [
        '--- CORTEX_RUNTIME_MEMORY_START ---',
        'hidden canary',
        '--- CORTEX_RUNTIME_MEMORY_END ---',
        '',
        'Read the BTC price',
      ].join('\n'),
      timestamp: '2026-08-06T10:00:00.000Z',
    },
    {
      role: 'assistant',
      text: 'Opening the browser.',
      thinking: 'private reasoning canary',
      toolUses: [{
        name: 'browser_navigate',
        input: {
          url: 'https://example.test/?token=secret-query&safe=yes',
          authorization: 'Bearer secret-header',
          command: 'curl -H "Authorization: Bearer secret-command" https://example.test',
        },
      }],
      timestamp: '2026-08-06T10:00:01.000Z',
    },
    {
      role: 'assistant',
      text: 'BTC is $64,000.',
      phase: 'final_answer',
      model: 'fixture-model',
      images: [{ name: 'chart.png', url: 'data:image/png;base64,secret-image' }],
      timestamp: '2026-08-06T10:00:02.000Z',
    },
    { role: 'user', text: 'Now check ETH', timestamp: '2026-08-06T10:01:00.000Z' },
    { role: 'assistant', text: 'ETH is $3,000.', timestamp: '2026-08-06T10:01:01.000Z' },
  ],
};

const full = buildSessionTranscriptExport({
  conversation,
  provider: 'claude',
  projectSlug: 'fixture-project',
  sessionId: 'fixture-session',
  exportedAt: '2026-08-06T11:00:00.000Z',
});
assert.equal(full.turns.length, 2);
assert.equal(full.snapshot.sourceMessageCount, conversation.messages.length);
assert.deepEqual(full.turns.map((turn) => turn.index), [0, 1]);
const serialized = JSON.stringify(full);
assert.doesNotMatch(serialized, /hidden canary|private reasoning canary|secret-query|secret-header|secret-command|secret-image/);
assert.match(serialized, /browser_navigate/);
assert.match(serialized, /Read the BTC price/);
assert.match(serialized, /BTC is \$64,000/);
assert.match(serialized, /embedded media omitted/);
const firstTypes = full.turns[0].events.map((event) => event.type);
assert.deepEqual(firstTypes, ['user_instruction', 'assistant_update', 'tool_call', 'final_answer', 'image_result']);

const selected = buildSessionTranscriptExport({
  conversation,
  provider: 'claude',
  projectSlug: 'fixture-project',
  sessionId: 'fixture-session',
  turnIndex: 1,
  exportedAt: '2026-08-06T11:00:00.000Z',
});
assert.equal(selected.turns.length, 1);
assert.equal(selected.turns[0].index, 1);
assert.doesNotMatch(JSON.stringify(selected), /BTC is/);
const selectedByTimestamp = buildSessionTranscriptExport({
  conversation,
  provider: 'claude',
  projectSlug: 'fixture-project',
  sessionId: 'fixture-session',
  turnTimestamp: '2026-08-06T10:01:00.000Z',
  exportedAt: '2026-08-06T11:00:00.000Z',
});
assert.equal(selectedByTimestamp.scope.kind, 'turn');
assert.equal(selectedByTimestamp.scope.kind === 'turn' ? selectedByTimestamp.scope.turnIndex : -1, 1);
assert.match(JSON.stringify(selectedByTimestamp), /Now check ETH/);
const activeSnapshot = buildSessionTranscriptExport({
  conversation: { ...conversation, activeTurn: true },
  provider: 'claude',
  projectSlug: 'fixture-project',
  sessionId: 'fixture-session',
  exportedAt: '2026-08-06T11:00:00.000Z',
});
assert.equal(activeSnapshot.snapshot.activeTurn, true);
assert.equal(activeSnapshot.turns.at(-1)?.events.at(-1)?.type, 'assistant_update');
assert.match(activeSnapshot.warnings.join('\n'), /snapshot of an active turn/);
const longConversation: Conversation = {
  title: 'Long transcript fixture',
  messages: Array.from({ length: 320 }, (_, turn) => ([
    { role: 'user' as const, text: `historical user turn ${turn}`, timestamp: turn * 2 },
    { role: 'assistant' as const, text: `historical answer ${turn}`, timestamp: turn * 2 + 1 },
  ])).flat(),
};
const longExport = buildSessionTranscriptExport({
  conversation: longConversation,
  provider: 'grok',
  projectSlug: 'long-project',
  sessionId: 'long-session',
  exportedAt: '2026-08-06T11:00:00.000Z',
});
assert.equal(longExport.snapshot.sourceMessageCount, 640);
assert.equal(longExport.turns.length, 320, 'full export must not inherit a 240-message UI window');
assert.match(JSON.stringify(longExport.turns.at(-1)), /historical answer 319/);
assert.throws(() => buildSessionTranscriptExport({
  conversation,
  provider: 'claude',
  projectSlug: 'fixture-project',
  sessionId: 'fixture-session',
  turnIndex: 9,
}), RangeError);

const markdown = renderSessionTranscriptMarkdown(full);
assert.ok(markdown.indexOf('### User instruction') < markdown.indexOf('### Action: browser_navigate'));
assert.ok(markdown.indexOf('### Action: browser_navigate') < markdown.indexOf('### Final answer'));

const route = fs.readFileSync('app/api/session/[slug]/[sessionId]/export/route.ts', 'utf8');
const sessionContextMenu = fs.readFileSync('components/session-workspace/SessionContextMenu.tsx', 'utf8');
const messageRow = fs.readFileSync('components/chat/composites/MessageRow.tsx', 'utf8');
const engineTypes = fs.readFileSync('lib/engines/types.ts', 'utf8');
const grokStore = fs.readFileSync('lib/grok-store.ts', 'utf8');
const kimiStore = fs.readFileSync('lib/kimi-store.ts', 'utf8');
const antigravityStore = fs.readFileSync('lib/antigravity-store.ts', 'utf8');
assert.match(route, /Content-Disposition/);
assert.match(route, /readSession\(slug, sessionId, \{ full: true \}\)/,
  'full-session export must bypass provider UI history windows');
assert.match(engineTypes, /readSession\(slug: string, sessionId: string, options\?: ReadSessionOptions\)/,
  'the engine contract must make full-history reads explicit and additive');
assert.match(grokStore, /options\.full \? transcript : transcript\.slice\(-MAX_MESSAGES\)/,
  'Grok export must retain its complete parsed transcript while UI reads stay capped');
assert.match(kimiStore, /options\.full \? transcript : transcript\.slice\(-MAX_MESSAGES\)/,
  'Kimi export must retain its complete parsed transcript while UI reads stay capped');
assert.match(antigravityStore, /messages: full \? messages : messages\.slice\(-MAX_MESSAGES\)/,
  'writable Antigravity export must bypass the UI tail window');
assert.match(antigravityStore, /messages: full \? parsed\.messages : parsed\.messages\.slice\(0, MAX_MESSAGES\)/,
  'imported Antigravity export must bypass the UI head window');
assert.match(sessionContextMenu, /t\('exportTranscript'\)/);
assert.match(messageRow, /t\('exportThisTurn'\)/);
console.log('session transcript export verification passed');
