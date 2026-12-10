import assert from 'node:assert/strict';
import { extractHeuristic } from '../lib/knowledge-graph/extractor';
import type { IndexedDoc } from '../lib/knowledge-graph/types';

/**
 * Verifies the offline heuristic extractor — the "Local parser" option for
 * knowledge graphs.
 *
 * The regression this locks in: extraction used to be a hard-coded dictionary
 * of ~37 software technologies plus code-shaped patterns (file extensions,
 * /api/ routes, PascalCase declarations). A conversation about anything else
 * matched none of them and produced a single entity — the project path — so the
 * graph for it was one meaningless node.
 *
 * Run: bun scripts/verify-heuristic-extraction.ts
 */

function doc(kind: IndexedDoc['kind'], title: string, snippet: string, project = 'demo'): IndexedDoc {
  return { id: `${kind}:test`, kind, title, snippet, project, timestamp: 0 };
}

const names = (d: IndexedDoc) => new Set(extractHeuristic(d).map((e) => e.name));

// Prose on a non-software subject yields its actual concepts, not nothing.
{
  const careers = doc('conversation', 'Career question', [
    'Most paths to CEO run through one of two routes. Get good at one thing first,',
    'then climb: Software Engineer, Staff Engineer, Engineering Manager,',
    'Director of Engineering, VP Engineering, CTO, then COO or CEO.',
    'Own a P&L as a GM. A CEO is judged on P&L, not on being a strong IC.',
  ].join(' '));

  const found = names(careers);
  for (const expected of ['CEO', 'P&L', 'CTO', 'COO', 'Software Engineer', 'Director of Engineering']) {
    assert.ok(found.has(expected), `expected concept "${expected}", got: ${[...found].join(', ')}`);
  }
  assert.ok(found.size >= 8, `expected a useful set of concepts, got ${found.size}`);
}

// Sentence-opening capitals are not concepts — otherwise every sentence's first
// word becomes an entity and the graph fills with noise.
{
  const chatty = doc('conversation', 'Chat', [
    'Good question. Since you asked, here is the answer. Great — that works.',
    'Thanks for checking. Sorry about that. Ready when you are.',
  ].join(' '));
  const found = names(chatty);
  for (const noise of ['Good', 'Since', 'Great', 'Thanks', 'Sorry', 'Ready', 'Here']) {
    assert.ok(!found.has(noise), `sentence-opener "${noise}" must not be an entity`);
  }
}

// Ordinary words written in caps for emphasis are not acronyms.
{
  const emphasised = doc('conversation', 'Emphasis', 'Pick path A **OR** path B. IF you can, DO both. WE will see.');
  const found = names(emphasised);
  for (const noise of ['OR', 'IF', 'DO', 'WE']) {
    assert.ok(!found.has(noise), `emphasis word "${noise}" must not be an entity`);
  }
}

// The technology dictionary and code-shaped signals still work — the prose pass
// is additive, not a replacement.
{
  const technical = doc('conversation', 'Stack', 'We run TypeScript on Next.js with Postgres behind /api/knowledge-graph, see indexer.ts.');
  const found = names(technical);
  for (const expected of ['TypeScript', 'Next.js', 'PostgreSQL', '/api/knowledge-graph', 'indexer.ts']) {
    assert.ok(found.has(expected), `expected "${expected}", got: ${[...found].join(', ')}`);
  }
}

// Source code is unchanged: it keeps its component/file extraction and does NOT
// gain prose concepts, which on code would be identifier noise.
{
  const code = doc('source_code', 'widget.tsx', 'export function WidgetPanel() { return <DataTable />; }');
  const entities = extractHeuristic(code);
  const found = new Set(entities.map((e) => e.name));
  assert.ok(found.has('WidgetPanel') && found.has('DataTable'), 'components must still be extracted');
  assert.ok(!entities.some((e) => e.type === 'concept'), 'code docs must not get prose concepts');
}

console.log('verify-heuristic-extraction: OK');
