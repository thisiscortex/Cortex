import assert from 'node:assert/strict';
import { searchConversationDocs } from '../lib/knowledge-graph/search';
import type { KnowledgeGraph } from '../lib/knowledge-graph/types';
import { excerptAroundMatch, searchHighlightTerms, splitHighlightSegments } from '../lib/search-highlight';

const marked = (text: string, query: string) =>
  splitHighlightSegments(text, query).filter((segment) => segment.match).map((segment) => segment.text);

assert.deepEqual(searchHighlightTerms('  fix login '), ['fix login', 'login', 'fix'], 'phrase first, then its words');
assert.deepEqual(searchHighlightTerms('a'), ['a'], 'a one-letter query is still the phrase');
assert.deepEqual(searchHighlightTerms('a bug'), ['a bug', 'bug'], 'one-letter words alone are noise');
assert.deepEqual(searchHighlightTerms('   '), []);

assert.deepEqual(marked('Fix LOGIN flow, then login again', 'login'), ['LOGIN', 'login'], 'every match, keeping its case');
assert.deepEqual(marked('fix login and fix the login page', 'fix login'), ['fix login', 'fix', 'login'], 'phrase beats its words');
assert.deepEqual(marked('fix\n  login', 'fix login'), ['fix\n  login'], 'the phrase spans any whitespace');
assert.deepEqual(marked('Fix ERREUR de connexion', 'erreur'), ['ERREUR'], 'non-ASCII case folds');
assert.deepEqual(marked('cost is $5.00 (or c++)', '$5.00'), ['$5.00'], 'regex characters are literal');
assert.deepEqual(marked('cost is 5x0', '5.0'), [], 'a dot is not a wildcard');
assert.deepEqual(splitHighlightSegments('abc', ''), [{ text: 'abc', match: false }], 'no query, no marks');
assert.deepEqual(splitHighlightSegments('', 'abc'), []);
assert.equal(splitHighlightSegments('one two one', 'one').map((segment) => segment.text).join(''), 'one two one', 'segments rebuild the text');

const filler = 'word '.repeat(100);
const far = `${filler}the needle is here ${filler}`;
const excerpt = excerptAroundMatch(far, 'needle', 240);
assert.ok(excerpt.startsWith('…'), 'a late match shows the excerpt was cut');
assert.ok(excerpt.indexOf('needle') > 0 && excerpt.indexOf('needle') <= 41, 'the match sits near the start');
assert.ok(excerpt.length <= 240);
assert.ok(/^…word /.test(excerpt), 'the cut lands on a word boundary');
assert.equal(excerptAroundMatch(`needle ${filler}`, 'needle', 20), `needle ${filler}`.slice(0, 20), 'an early match keeps the start');
assert.equal(excerptAroundMatch(filler, 'absent', 20), filler.slice(0, 20), 'no match keeps the start');
assert.ok(excerptAroundMatch(`${filler}alpha beta`, 'beta alpha', 240).includes('alpha'), 'words are the fallback for a missing phrase');
const emojiStart = `${'x'.repeat(58)}${'😀'.repeat(1)}${'y'.repeat(40)} needle`;
assert.ok(!/^…[\uDC00-\uDFFF]/.test(excerptAroundMatch(emojiStart, 'needle', 240)), 'a surrogate pair is not split');

const graph = {
  docs: {
    a: { id: 'conversation:claude:-Users-me-app/a', kind: 'conversation', title: 'Long chat', snippet: far },
  },
} as unknown as KnowledgeGraph;
const [match] = searchConversationDocs(graph, 'needle').matches;
assert.ok(match.snippet.includes('needle'), 'a match past the old 240-character cut reaches the result');
assert.ok(match.snippet.length <= 240);

console.log('Global search highlight verification passed.');
