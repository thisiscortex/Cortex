import assert from 'node:assert/strict';
import {
  anonymizedLabels,
  calculateAggregateRankings,
  parseRankingFromText,
} from '../lib/council/rankings';
import { normalizeCouncilSettings } from '../lib/settings';
import { buildCouncilMermaid, buildCouncilUiHtml, renderCouncilMarkdown, type CouncilUiInput } from '../lib/council/ui';
import type { CouncilMember, CouncilStage2Result } from '../lib/council/types';

function verifyLabels(): void {
  assert.deepEqual(anonymizedLabels(3), ['A', 'B', 'C']);
  assert.deepEqual(anonymizedLabels(0), []);
}

function verifyParseRanking(): void {
  // Well-formed numbered list after the marker.
  assert.deepEqual(
    parseRankingFromText('Some prose...\n\nFINAL RANKING:\n1. Response C\n2. Response A\n3. Response B'),
    ['Response C', 'Response A', 'Response B'],
  );

  // Marker present but ranking not numbered — fall back to label order in section.
  assert.deepEqual(
    parseRankingFromText('critique\nFINAL RANKING:\nResponse B then Response A'),
    ['Response B', 'Response A'],
  );

  // No marker at all — scan whole text for labels in order.
  assert.deepEqual(
    parseRankingFromText('I prefer Response A over Response B honestly.'),
    ['Response A', 'Response B'],
  );

  // No labels anywhere — empty list, never throws.
  assert.deepEqual(parseRankingFromText('no ranking here'), []);

  // Prose before the marker mentioning labels must not leak into the ranking.
  assert.deepEqual(
    parseRankingFromText('Response A is great and Response B is ok.\nFINAL RANKING:\n1. Response B\n2. Response A'),
    ['Response B', 'Response A'],
  );
}

function verifyAggregate(): void {
  const members: CouncilMember[] = [
    { id: 'm-a', provider: 'claude', model: 'sonnet' },
    { id: 'm-b', provider: 'codex', model: 'gpt' },
    { id: 'm-c', provider: 'grok', model: 'grok' },
  ];
  const labelToMemberId = {
    'Response A': 'm-a',
    'Response B': 'm-b',
    'Response C': 'm-c',
  };
  // Two reviewers. A: ranks (1,2) -> avg 1.5; B: (2,3) -> 2.5; C: (3,1) -> 2.0.
  const stage2: CouncilStage2Result[] = [
    {
      memberId: 'm-a', provider: 'claude', model: 'sonnet', ranking: '',
      parsedRanking: ['Response A', 'Response B', 'Response C'],
    },
    {
      memberId: 'm-b', provider: 'codex', model: 'gpt', ranking: '',
      parsedRanking: ['Response C', 'Response A', 'Response B'],
    },
  ];
  const agg = calculateAggregateRankings(stage2, labelToMemberId, members);
  assert.deepEqual(agg.map((e) => e.memberId), ['m-a', 'm-c', 'm-b']);
  assert.equal(agg[0].averageRank, 1.5);
  assert.equal(agg[1].averageRank, 2);
  assert.equal(agg[2].averageRank, 2.5);
  assert.equal(agg[0].rankingsCount, 2);

  // Unknown labels and unknown members are ignored, never crash.
  const noisy = calculateAggregateRankings(
    [{ memberId: 'x', provider: 'kimi', model: 'k', ranking: '', parsedRanking: ['Response Z'] }],
    labelToMemberId,
    members,
  );
  assert.deepEqual(noisy, []);
}

function verifySettingsNormalization(): void {
  // Only valid EngineKinds survive; order follows ENGINE_KINDS; dupes removed.
  const s = normalizeCouncilSettings({ members: ['grok', 'bogus', 'claude', 'claude'], chairman: 'codex' });
  assert.deepEqual(s.members, ['claude', 'grok']);
  assert.equal(s.chairman, 'codex');

  // Garbage in -> safe defaults out.
  const empty = normalizeCouncilSettings(undefined);
  assert.deepEqual(empty.members, []);
  assert.equal(empty.chairman, null);

  const badChairman = normalizeCouncilSettings({ members: [], chairman: 'nope' });
  assert.equal(badChairman.chairman, null);
}

function verifyCouncilUi(): void {
  const input: CouncilUiInput = {
    operationId: 'op-1',
    question: 'Top 10 keywords for "AI <agents>" [2026] | best; #1?',
    roster: [
      { id: 'm-a', provider: 'claude', model: 'opus' },
      { id: 'm-b', provider: 'codex', model: 'gpt' },
      { id: 'm-c', provider: 'grok', model: 'grok' },
    ],
    chairman: { id: 'm-b', provider: 'codex', model: 'gpt' },
    answers: [
      { memberId: 'm-a', response: '[Trends](https://trends.google.com) [bad](javascript:alert(1))\n## Top picks\n1. **specialty coffee Da Lat**\n2. `specialty` <script>alert(1)</script>' },
      { memberId: 'm-b', response: 'x'.repeat(5000) },
    ],
    critiques: [{ memberId: 'm-a', provider: 'claude', model: 'opus', ranking: 'FINAL RANKING:\n1. Response B' }],
    labelToMemberId: { 'Response A': 'm-a', 'Response B': 'm-b' },
    aggregateRankings: [
      { memberId: 'm-b', provider: 'codex', model: 'gpt', averageRank: 1, rankingsCount: 2 },
      { memberId: 'm-a', provider: 'claude', model: 'opus', averageRank: 2, rankingsCount: 2 },
    ],
  };
  const diagram = buildCouncilMermaid(input);
  assert.ok(diagram.startsWith('flowchart LR'));
  // Model names are user-reachable text: they can never close a label or inject Mermaid/HTML syntax.
  const hostile = buildCouncilMermaid({ ...input, roster: [{ id: 'm-a', provider: 'claude', model: 'x"] --> Q[<img src=x>|; #1' }] });
  const memberLine = hostile.split('\n').find((line) => line.startsWith('    m0['))!;
  assert.ok(!/[<>|;"\[\]]/.test(memberLine.slice(8, -2).replace(/#\d+;/g, '').replace(/<br\/>/g, '')), memberLine);
  assert.ok(!diagram.includes('keywords'), 'the question stays out of the diagram');
  assert.match(diagram, /m2\["Grok<br\/>grok<br\/>no answer"\]/, 'a member that never answered is shown, not dropped');
  assert.match(diagram, /class m2 failed/);
  assert.match(diagram, /rm1\["#35;1 Codex<br\/>avg 1\.00 · 2 votes"\]/);
  assert.match(diagram, /class rm1 top/);
  assert.match(diagram, /C\[\["Chairman<br\/>Codex<br\/>gpt"\]\]/);
  assert.ok(!diagram.includes('rm2'), 'an unranked member has no leaderboard node');

  const html = buildCouncilUiHtml(input);
  assert.ok(!html.includes('<agents>'), 'question text is HTML-escaped');
  assert.match(html, /2\/3 members answered · chaired by Codex · gpt/);
  assert.match(html, /script\.src = '\/api\/mcp-ui\/vendor\/mermaid'/);
  assert.match(html, /ui-size-change/);
  // The Council page's answer and ranking stages, with every roster member as a tab and a failed one marked.
  assert.match(html, /Member answers<\/h2><span class="count">2 responded/);
  assert.equal((html.match(/class="tab /g) ?? []).length, 3);
  assert.match(html, /class="tab p-grok failed"[^>]*>.*Grok<span class="tab-err">failed/);
  assert.match(html, /<span class="medal medal-1">#1<\/span>.*Codex <span class="faint">· gpt/);
  assert.match(html, /Reviewer critiques \(1\)/);
  assert.ok(!html.includes('Chairman synthesis'), 'the chat reply carries the synthesis, not the page');
  // Model output is escaped Markdown: no markup injection, only http(s) links, long answers capped.
  assert.ok(!html.includes('<script>alert(1)'), 'answer HTML is escaped');
  assert.match(html, /<strong>specialty coffee Da Lat<\/strong>/);
  assert.match(html, /<a href="https:\/\/trends\.google\.com" target="_blank" rel="noopener noreferrer">Trends<\/a>/);
  assert.ok(!html.includes('href="javascript:'), 'only http(s) links become anchors');
  assert.ok(!html.includes('x'.repeat(3001)) && html.includes('Shortened here'), 'long answers are capped');
  assert.ok(html.length < 40_000, `page stays small (${html.length})`);

  assert.equal(
    renderCouncilMarkdown('| k | v |\n|---|---|\n| a | **b** |\n\n- one\n- two\n\n```\n<b>x</b>\n```'),
    '<div class="tbl"><table><thead><tr><th>k</th><th>v</th></tr></thead><tbody><tr><td>a</td><td><strong>b</strong></td></tr></tbody></table></div><ul><li>one</li><li>two</li></ul><pre><code>&lt;b&gt;x&lt;/b&gt;</code></pre>',
  );

  const unranked = buildCouncilMermaid({ ...input, aggregateRankings: [] });
  assert.match(unranked, /rnone --> C/);
}

verifyLabels();
verifyCouncilUi();
verifyParseRanking();
verifyAggregate();
verifySettingsNormalization();
console.log('verify-council: all assertions passed');
