import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { browserContextDedupeKey } from '../lib/browser-context-dedupe';
import { browserContextForResumedTurn } from '../lib/memory/delivered';
import { claudeContextUserText, codexContextUserText, withoutHeldBeliefs } from '../lib/memory/delivered';
import { MEMORY_SYSTEM_PROMPT, parseMemoryJson } from '../lib/memory/extractor';
import {
  effectiveStatus,
  isRecallable,
  keywordsFor,
  lexicalScore,
  memoryId,
  normalizeClaim,
  normalizeSubject,
  reconcile,
  retention,
  shouldRetire,
  staleness,
  tokenize,
} from '../lib/memory/score';
import type { MemoryCandidate, MemoryKind, MemoryRecord, MemorySource } from '../lib/memory/types';

/**
 * Verifies long-term memory's scoring and reconciliation — the parts that
 * decide what survives, what needs re-checking, and what happens when the user
 * changes their mind.
 *
 * The regression this locks in above all: a newer claim must never delete or
 * overwrite the belief it replaces. Silent overwrite is what makes a memory
 * system untrustworthy — the user can no longer find out why the agent believed
 * something, or that it ever believed something else.
 *
 * Run: bun scripts/verify-memory.ts
 */

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 0, 1);

const source: MemorySource = {
  providerKind: 'claude',
  slug: '-Users-me-project',
  sessionId: 'session-1',
  timestamp: T0,
};

function record(overrides: Partial<MemoryRecord> = {}): MemoryRecord {
  return {
    id: 'r1',
    scope: 'project',
    projectSlug: '-Users-me-project',
    subject: 'tooling.package-manager',
    kind: 'decision',
    claim: 'Use bun instead of npm in this repo.',
    keywords: ['bun', 'npm', 'tooling', 'package', 'manager'],
    importance: 0.8,
    confidence: 0.9,
    volatility: 0,
    createdAt: T0,
    updatedAt: T0,
    lastRecalledAt: T0,
    recallCount: 0,
    status: 'active',
    sources: [source],
    ...overrides,
  };
}

function candidate(overrides: Partial<MemoryCandidate> = {}): MemoryCandidate {
  return {
    scope: 'project',
    subject: 'tooling.package-manager',
    kind: 'decision' as MemoryKind,
    claim: 'Use bun instead of npm in this repo.',
    importance: 0.8,
    confidence: 0.9,
    volatility: 0,
    ...overrides,
  };
}

// ── Retention decays on the half-life, and usage slows it ───────────────────
{
  const fresh = record();
  const atCreation = retention(fresh, { now: T0 });
  const oneHalfLife = retention(fresh, { now: T0 + 30 * DAY });
  const twoHalfLives = retention(fresh, { now: T0 + 60 * DAY });

  assert.ok(oneHalfLife < atCreation, 'retention must fall as a belief goes unused');
  assert.ok(twoHalfLives < oneHalfLife, 'decay must keep compounding');

  // The decay term halves exactly; the usage term is 0 here, so the whole
  // score halves too.
  assert.ok(
    Math.abs(oneHalfLife - atCreation / 2) < 1e-9,
    `one half-life must halve retention, got ${atCreation} -> ${oneHalfLife}`,
  );

  // A shorter configured half-life must decay faster at the same instant.
  assert.ok(
    retention(fresh, { now: T0 + 30 * DAY, halfLifeDays: 7 }) < oneHalfLife,
    'halfLifeDays must actually be honoured',
  );

  // A belief that keeps proving useful outlives one that does not.
  const used = record({ recallCount: 10 });
  assert.ok(
    retention(used, { now: T0 + 60 * DAY }) > retention(fresh, { now: T0 + 60 * DAY }),
    'recall count must slow decay',
  );
}

// ── Constraints never age out; ordinary facts do ────────────────────────────
{
  const constraint = record({ kind: 'constraint', claim: 'Never create branches; work on main.' });
  const fact = record({ kind: 'fact', importance: 0.3, confidence: 0.4 });
  const farFuture = { now: T0 + 3650 * DAY };

  assert.equal(shouldRetire(constraint, farFuture), false, 'a hard constraint must never self-retire');
  assert.ok(retention(constraint, farFuture) >= 0.4, 'the constraint floor must hold after ten years');
  assert.equal(shouldRetire(fact, farFuture), true, 'a weak, unused fact must eventually retire');

  const preference = record({ kind: 'preference', claim: 'Prefers Vietnamese replies.' });
  assert.equal(shouldRetire(preference, farFuture), false, 'a stated preference must not self-retire');
}

// ── Staleness drives the recheck flag ───────────────────────────────────────
{
  const stable = record({ volatility: 0 });
  assert.equal(staleness(stable, { now: T0 + 3650 * DAY }), 0, 'zero volatility can never go stale');
  assert.equal(effectiveStatus(stable, { now: T0 + 3650 * DAY }), 'active');

  const volatile = record({ kind: 'fact', volatility: 1, claim: 'The dev server runs on port 3100.' });
  assert.ok(staleness(volatile, { now: T0 + 30 * DAY }) < 1, 'inside the window it is still trusted');
  assert.equal(effectiveStatus(volatile, { now: T0 + 30 * DAY }), 'active');
  assert.ok(staleness(volatile, { now: T0 + 90 * DAY }) >= 1, 'past the window it is overdue');
  assert.equal(effectiveStatus(volatile, { now: T0 + 90 * DAY }), 'needs_recheck');

  // Crucially, a stale belief is still recalled — it is shown with a warning
  // rather than dropped, so the model confirms instead of silently forgetting.
  assert.equal(isRecallable(volatile, { now: T0 + 90 * DAY }), true, 'stale beliefs must still be injected');

  // Half the volatility, twice as long to go stale.
  const halfVolatile = record({ volatility: 0.5 });
  assert.ok(staleness(halfVolatile, { now: T0 + 90 * DAY }) < 1);
  assert.ok(staleness(halfVolatile, { now: T0 + 130 * DAY }) >= 1);

  // Terminal states are not re-derived from the clock.
  assert.equal(effectiveStatus(record({ status: 'retired', volatility: 1 }), { now: T0 + 900 * DAY }), 'retired');
  assert.equal(effectiveStatus(record({ status: 'superseded', volatility: 1 }), { now: T0 + 900 * DAY }), 'superseded');
}

// ── Contradiction: supersede, never overwrite ───────────────────────────────
{
  const first = reconcile([], candidate(), source, '-Users-me-project', { now: T0 });
  assert.equal(first.records.length, 1);
  assert.equal(first.record.status, 'active');
  assert.equal(first.conflict, undefined);
  assert.equal(first.reinforced, false);

  const reversal = candidate({ claim: 'Go back to npm; bun broke the postinstall.' });
  const second = reconcile(first.records, reversal, source, '-Users-me-project', { now: T0 + DAY });

  assert.equal(second.records.length, 2, 'the old belief must still be on disk, not replaced');
  const old = second.records.find((r) => r.id === first.record.id)!;
  const fresh = second.records.find((r) => r.id === second.record.id)!;

  assert.equal(old.status, 'superseded', 'the older claim must be marked, not deleted');
  assert.equal(old.supersededBy, fresh.id, 'and must point at what replaced it');
  assert.equal(fresh.status, 'active');
  assert.ok(old.conflictsWith?.includes(fresh.id), 'conflict pointers must be two-way');
  assert.ok(fresh.conflictsWith?.includes(old.id), 'conflict pointers must be two-way');
  assert.ok(old.claim.includes('bun instead of npm'), 'the superseded claim text must survive verbatim');

  assert.ok(second.conflict, 'a conflict entry must be emitted for the log');
  assert.equal(second.conflict!.previousId, old.id);
  assert.equal(second.conflict!.nextId, fresh.id);
  // Subjects are normalized to a dotted key, so "package-manager" and
  // "package manager" name the same topic and still collide.
  assert.equal(second.conflict!.subject, 'tooling.package.manager');

  // Only the winner is eligible for injection.
  assert.equal(isRecallable(fresh, { now: T0 + DAY }), true);
  assert.equal(isRecallable(old, { now: T0 + DAY }), false, 'a superseded belief must never be recalled');
}

// ── Restating the same claim reinforces rather than duplicating ─────────────
{
  const first = reconcile([], candidate({ confidence: 0.6 }), source, '-Users-me-project', { now: T0 });
  const again = reconcile(
    first.records,
    candidate({ confidence: 0.7 }),
    { ...source, sessionId: 'session-2' },
    '-Users-me-project',
    { now: T0 + 5 * DAY },
  );

  assert.equal(again.records.length, 1, 'the same claim must not create a second record');
  assert.equal(again.reinforced, true);
  assert.equal(again.conflict, undefined, 'agreeing with yourself is not a contradiction');
  assert.ok(again.record.confidence > first.record.confidence, 'repetition must raise confidence');
  assert.equal(again.record.sources.length, 2, 'both sessions must be traceable');
  assert.equal(again.record.updatedAt, T0 + 5 * DAY, 'reconfirmation must reset the recheck clock');
}

// ── Scope isolation ────────────────────────────────────────────────────────
{
  // The same subject in a different scope is a different belief, not a rival.
  const projectClaim = reconcile([], candidate(), source, '-Users-me-project', { now: T0 });
  const globalClaim = reconcile(
    projectClaim.records,
    candidate({ scope: 'global', claim: 'Prefers bun everywhere.' }),
    source,
    '-Users-me-project',
    { now: T0 },
  );
  assert.equal(globalClaim.conflict, undefined, 'a global belief must not supersede a project one');
  assert.equal(globalClaim.records.length, 2);

  // Ids are stable across calls and scope-sensitive.
  assert.equal(
    memoryId('project', '-Users-me-project', 'tooling.package-manager', 'Use bun instead of npm in this repo.'),
    memoryId('project', '-Users-me-project', 'Tooling.Package-Manager', '  use BUN instead of npm in this repo  '),
    'ids must be insensitive to case, spacing and subject punctuation',
  );
  assert.notEqual(
    memoryId('project', '-Users-me-project', 'tooling.package-manager', 'Use bun.'),
    memoryId('global', undefined, 'tooling.package-manager', 'Use bun.'),
  );
  assert.equal(normalizeSubject('Tooling / Package Manager!'), 'tooling.package.manager');
  assert.equal(normalizeSubject('   '), 'general');
}

// ── Retrieval must work in whatever language the user actually speaks ───────
{
  // The graph's tokenizer splits on [^a-z0-9] and would shred these into
  // fragments; memory's must not.
  assert.deepEqual(tokenize('Toujours préférer bun, jamais npm'), ['toujours', 'préférer', 'bun', 'jamais', 'npm']);

  const french = record({
    claim: 'Toujours travailler sur la branche main, ne pas créer de nouvelle branche.',
    keywords: ['branche', 'main', 'branch', 'worktree'],
  });
  const hit = lexicalScore(new Set(tokenize('créer une nouvelle branche')), french);
  const miss = lexicalScore(new Set(tokenize('configuration webpack comment')), french);
  assert.ok(hit > 0, 'an on-topic query must match');
  assert.ok(hit > miss, 'and must outrank an unrelated one');

  // The regression this locks in: scripts written without spaces used to
  // collapse to ONE token per sentence, so a Japanese or Chinese belief could
  // only ever be matched by a byte-identical sentence — retrieval was zero.
  for (const sentence of ['開発サーバーはポート3100で動作します', '开发服务器运行在端口3100']) {
    assert.ok(tokenize(sentence).length > 5, `"${sentence}" must not collapse to a single token`);
  }

  // Embedded numbers survive whole inside an unsegmented run, so a port or
  // version number stays exactly searchable.
  assert.ok(tokenize('開発サーバーはポート3100で動作します').includes('3100'));

  // Characters catalogued as Common but belonging to a script in practice must
  // not split a word: サーバー has to yield bigrams spanning the ー marks.
  assert.ok(
    tokenize('サーバー').includes('サー') && tokenize('サーバー').includes('バー'),
    'the prolonged sound mark must stay inside the word',
  );

  // Thai combining vowel signs are marks, not letters — splitting on
  // non-letters would cut words apart mid-syllable.
  assert.ok(tokenize('เซิร์ฟเวอร์').length > 3, 'Thai must survive its own vowel marks');

  // End to end, per script: an on-topic query outranks an off-topic one.
  const cases: Array<[string, string, string, string]> = [
    ['Japanese', '開発サーバーはポート3100で動作します', 'サーバーのポートは？', 'デプロイの手順'],
    ['Chinese', '开发服务器运行在端口3100', '服务器端口是多少', '怎么部署'],
    ['Thai', 'เซิร์ฟเวอร์ทำงานที่พอร์ต 3100', 'พอร์ตของเซิร์ฟเวอร์', 'วิธีติดตั้ง'],
    ['Korean', '개발 서버는 3100 포트에서 실행됩니다', '서버는 어느 포트에서 실행되나요', '배포 방법'],
    ['Arabic', 'الخادم يعمل على المنفذ 3100', 'ما هو منفذ الخادم', 'كيف يتم النشر'],
  ];
  for (const [language, claim, onTopic, offTopic] of cases) {
    const stored = record({ claim, keywords: keywordsFor({ subject: 'dev.server-port', claim }) });
    const near = lexicalScore(new Set(tokenize(onTopic)), stored);
    const far = lexicalScore(new Set(tokenize(offTopic)), stored);
    assert.ok(near > 0, `${language}: an on-topic query must match`);
    assert.ok(near > far, `${language}: on-topic must outrank off-topic (${near} vs ${far})`);
  }
}

// ── Extractor output is parsed defensively ─────────────────────────────────
{
  const good = parseMemoryJson(`Sure, here you go:
    {"memories":[
      {"scope":"project","subject":"tooling.package-manager","kind":"decision","claim":"Use bun instead of npm.","why":"npm broke postinstall","importance":0.9,"confidence":0.95,"volatility":0}
    ]}`);
  assert.equal(good.length, 1);
  assert.equal(good[0].kind, 'decision');
  assert.equal(good[0].why, 'npm broke postinstall');

  // Anything malformed yields nothing rather than a guess.
  assert.deepEqual(parseMemoryJson('no json at all'), []);
  assert.deepEqual(parseMemoryJson('{"memories":[{"claim":"missing subject and kind"}]}'), []);
  assert.deepEqual(parseMemoryJson('{"memories":[{"subject":"a.b","kind":"nonsense","claim":"a valid looking claim"}]}'), []);
  assert.deepEqual(parseMemoryJson('{"memories":[{"subject":"a.b","kind":"fact","claim":"short"}]}'), [], 'trivially short claims are noise');

  // Out-of-range and missing scores are clamped to something usable.
  const clamped = parseMemoryJson('{"memories":[{"subject":"a.b","kind":"fact","claim":"The API listens on port 8080.","importance":9,"confidence":-3}]}');
  assert.equal(clamped.length, 1);
  assert.equal(clamped[0].importance, 1);
  assert.equal(clamped[0].confidence, 0);
  assert.ok(clamped[0].volatility > 0, 'facts default to non-zero volatility so they get re-checked');

  // A bad scope falls back to project rather than leaking into global memory.
  const scoped = parseMemoryJson('{"memories":[{"scope":"everywhere","subject":"a.b","kind":"fact","claim":"The API listens on port 8080."}]}');
  assert.equal(scoped[0].scope, 'project');

  // The cap holds even when the model ignores it.
  const many = parseMemoryJson(JSON.stringify({
    memories: Array.from({ length: 20 }, (_, i) => ({
      subject: `topic.${i}`, kind: 'fact', claim: `A distinct claim number ${i} worth keeping.`,
    })),
  }));
  assert.equal(many.length, 5, 'at most five candidates per extraction');

  // Duplicates within one extraction collapse.
  const dupes = parseMemoryJson(JSON.stringify({
    memories: [
      { subject: 'a.b', kind: 'fact', claim: 'The API listens on port 8080.' },
      { subject: 'a.b', kind: 'fact', claim: 'the api listens on port 8080.' },
    ],
  }));
  assert.equal(dupes.length, 1);
}

// ── Non-Latin claims survive the extractor's parser intact ─────────────────
{
  const parsed = parseMemoryJson(JSON.stringify({
    memories: [
      { scope: 'project', subject: 'dev.server-port', kind: 'fact', claim: '開発サーバーはポート3100で動作します。', volatility: 0.8 },
      { scope: 'global', subject: 'user.language', kind: 'preference', claim: 'Réponds-moi en français.', importance: 0.9 },
    ],
  }));
  assert.equal(parsed.length, 2, 'non-Latin claims must parse');
  assert.equal(parsed[0].claim, '開発サーバーはポート3100で動作します。', 'the claim must be stored verbatim, not transliterated');
  assert.equal(parsed[1].claim, 'Réponds-moi en français.');

  // Ids are content-addressed over normalized text, so the same claim in the
  // same language is one record no matter how it is spaced, cased, or
  // punctuated. The trailing-space case is a regression guard: stripping
  // sentence-final punctuation before trimming left "x." and "  x.  " as two
  // separate beliefs, which then looked like the user contradicting himself.
  assert.equal(
    memoryId('global', undefined, 'user.language', 'Réponds-moi en français'),
    memoryId('global', undefined, 'user.language', '  réponds-moi en FRANÇAIS.  '),
  );
  // Sentence-final punctuation is not ASCII-only.
  assert.equal(normalizeClaim('開発サーバーはポート3100で動作します。'), normalizeClaim('開発サーバーはポート3100で動作します'));
  assert.equal(normalizeClaim('هل الخادم يعمل؟'), normalizeClaim('هل الخادم يعمل'));
}

// ── The extraction prompt must not degrade into phrase matching ────────────
{
  // These rules are the whole reason an intent stated in any language, in any
  // wording, gets recorded. A future edit that drops them would silently make
  // memory English- and phrase-shaped again, with no test failing elsewhere.
  assert.match(MEMORY_SYSTEM_PROMPT, /language the user themselves used/i, 'claims must be stored in the user\'s own language');
  assert.match(MEMORY_SYSTEM_PROMPT, /never from trigger phrases/i, 'intent must be judged from meaning, not keywords');
  assert.match(MEMORY_SYSTEM_PROMPT, /may be in any language/i, 'the transcript language must be explicitly unconstrained');
  assert.match(MEMORY_SYSTEM_PROMPT, /"subject".*Always write it in English/s, 'subject stays a canonical key so topics collide across languages');
}

// ── A resumed turn resends only the beliefs its context no longer holds ────
{
  const a = '- [preference] Use bun.';
  const b = '- [constraint] Never force-push. — agreed earlier';
  const block = (...records: string[]) => ['<cortex_memory>', 'Stored beliefs.', '', ...records, '</cortex_memory>'].join('\n');
  const jsonl = (...rows: unknown[]) => rows.map((row) => JSON.stringify(row)).join('\n');
  const user = (uuid: string, parentUuid: string | null, content: string) =>
    ({ type: 'user', uuid, parentUuid, message: { role: 'user', content } });
  const claude = (...rows: unknown[]) => withoutHeldBeliefs(block(a, b), claudeContextUserText(jsonl(...rows)));

  assert.equal(claude(), block(a, b), 'an empty history gets everything');
  assert.equal(claude(user('1', null, block(a, b))), '', 'held beliefs are not sent again');
  assert.equal(claude(user('1', null, block(a))), block(b), 'only the belief that is new is sent');
  assert.equal(claude(user('1', null, block('- [preference] Use bun. — reworded', b))), block(a), 'a changed belief is sent again');
  assert.equal(
    claude(user('1', null, block(a, b)), { type: 'system', subtype: 'compact_boundary', uuid: '2', parentUuid: null }, user('3', '2', 'go on')),
    block(a, b),
    'compaction drops what came before it',
  );
  assert.equal(
    claude(user('1', null, 'hi'), user('2', '1', block(a, b)), user('3', '1', 'rewound')),
    block(a, b),
    'a turn abandoned by a rewind holds nothing',
  );
  assert.equal(
    claude({ ...user('1', null, block(a, b)), isSidechain: true }),
    block(a, b),
    'a sub-agent holding the beliefs does not count',
  );

  const item = (text: string) => ({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
  const sent = { type: 'response_item', payload: item(block(a, b)) };
  const codex = (...rows: unknown[]) => withoutHeldBeliefs(block(a, b), codexContextUserText(jsonl(...rows)));
  assert.equal(codex(sent), '');
  assert.equal(codex(sent, { type: 'compacted', payload: { replacement_history: [] } }), block(a, b));
  assert.equal(codex(sent, { type: 'compacted', payload: { replacement_history: [item(block(a))] } }), block(b));
  assert.equal(codex(sent, { type: 'event_msg', payload: { type: 'thread_rolled_back' } }), block(a, b));
}

// ── Browser context is re-attached for a real change, not for background traffic
{
  const context = (url: string, events: number, warning = 'Recent console warnings/errors: none recorded.') => [
    'Current internal browser page:',
    `URL: ${url}`,
    'Native webview diagnostics context:',
    `Network request memory: ${events} retained event(s). These entries persist across navigations.`,
    `Console memory: ${events} retained event(s).`,
    events ? 'Recent network events:' : 'Recent network events: none recorded.',
    ...Array.from({ length: events }, (_, index) => `- #${index} [request] GET ${url}ping`),
    warning,
  ].join('\n');
  const key = browserContextDedupeKey;
  assert.equal(key(context('http://a.test/', 3)), key(context('http://a.test/', 9)));
  assert.equal(key(context('http://a.test/', 0)), key(context('http://a.test/', 9)));
  assert.notEqual(key(context('http://a.test/', 3)), key(context('http://b.test/', 3)), 'navigation re-attaches');
  assert.notEqual(
    key(context('http://a.test/', 3)),
    key(context('http://a.test/', 3, 'Recent console warnings/errors:\n- [error] boom')),
    'a new console error re-attaches',
  );
}

// ── Withheld browser context comes back once the conversation no longer holds it
{
  const slug = '-tmp-cortex-verify-browser-context';
  const sessionId = '00000000-0000-4000-8000-0000000b0c57';
  const dir = path.join(os.homedir(), '.claude', 'projects', slug);
  const withheld = 'Cortex internal browser context:\nURL: http://a.test/';
  assert.equal(await browserContextForResumedTurn(withheld, { provider: 'claude', slug, sessionId: 'missing' }), '', 'unreadable keeps the renderer decision');
  assert.equal(await browserContextForResumedTurn(withheld, { provider: 'kimi', slug, sessionId }), '');
  assert.equal(await browserContextForResumedTurn('', { provider: 'claude', slug, sessionId }), '');
  fs.mkdirSync(dir, { recursive: true });
  try {
    const file = path.join(dir, `${sessionId}.jsonl`);
    const rows: any[] = [{ type: 'user', uuid: 'a', parentUuid: null, message: { content: `${withheld}\n\nhello` } }];
    const write = () => fs.writeFileSync(file, rows.map((row) => JSON.stringify(row)).join('\n'));
    write();
    assert.equal(await browserContextForResumedTurn(withheld, { provider: 'claude', slug, sessionId }), '', 'still held');
    rows.push({ type: 'system', subtype: 'compact_boundary', uuid: 'b', parentUuid: 'a' });
    write();
    assert.equal(await browserContextForResumedTurn(withheld, { provider: 'claude', slug, sessionId }), withheld, 'compacted away');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log('verify-memory: OK');
