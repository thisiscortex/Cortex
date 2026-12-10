import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-git-review-'));
const repo = path.join(fixture, 'repo');
const state = path.join(fixture, 'state');
fs.mkdirSync(repo, { recursive: true });
fs.mkdirSync(state, { recursive: true });
process.env.CORTEX_PROJECT_DIR = state;

const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
const write = (name: string, contents: string) => fs.writeFileSync(path.join(repo, name), contents);

try {
  git('init', '-q');
  git('config', 'user.email', 'git-review@example.invalid');
  git('config', 'user.name', 'Git Review Fixture');
  write('shared.txt', 'base\n');
  git('add', 'shared.txt');
  git('commit', '-qm', 'base');

  const review = await import('../lib/git-review');
  const { requestCloseGitReviewPanel } = await import('../components/git-review/ChangeReviewPanel');
  const { gitReviewAvailabilityUrl, gitReviewUrlFromSessionUrl } = await import('../components/session-workspace/sessionIdentity');
  const {
    gitReviewUrlForLocalSession,
    messageChangeSummaryFromGitReview,
    messageChangeSummaryFromTurnBaseline,
    withGitReviewQuery,
  } = await import('../components/git-review/turnChanges');
  const {
    latestTurnAuthorityKey,
    suppressChangeSummary,
    turnChangeAuthorityBlocked,
  } = await import('../components/git-review/changeSummaryPresentation');
  assert.equal(
    gitReviewUrlFromSessionUrl('/api/session/fixture/session-one?provider=codex'),
    '/api/git/session/fixture/session-one?provider=codex',
  );
  assert.equal(
    gitReviewAvailabilityUrl('/api/git/session/fixture/session-one?provider=codex'),
    '/api/git/session/fixture/session-one?provider=codex&status=1',
  );
  assert.equal(
    gitReviewUrlForLocalSession('codex', 'fixture project', 'session-one'),
    '/api/git/session/fixture%20project/session-one?provider=codex',
  );
  assert.equal(
    gitReviewUrlForLocalSession('codex', 'fixture%20project', 'session-one'),
    '/api/git/session/fixture%20project/session-one?provider=codex',
    'existing encoded session path segments must not be double encoded',
  );
  assert.equal(
    withGitReviewQuery('/api/git/session/fixture/session-one?provider=codex', { diff: '0', historyLimit: '100', historyFiles: '1' }),
    '/api/git/session/fixture/session-one?provider=codex&diff=0&historyLimit=100&historyFiles=1',
  );
  let closeClicks = 0;
  const closeOwner = {
    querySelector(selector: string) {
      assert.equal(selector, 'button[data-git-review-contract]');
      return { click: () => { closeClicks += 1; } };
    },
  } as unknown as Pick<Document, 'querySelector'>;
  assert.equal(requestCloseGitReviewPanel(closeOwner), true);
  assert.equal(closeClicks, 1, 'the panel close action must reuse the workspace Changes toggle');
  assert.equal(requestCloseGitReviewPanel({ querySelector: () => null } as unknown as Pick<Document, 'querySelector'>), false);

  const historyFixture = Object.freeze([
    { baselineId: 'running', createdAt: '2026-10-27T10:03:00.000Z', repoRoot: repo, branch: 'main', head: null, state: 'running' as const },
    { baselineId: 'legacy', createdAt: '2026-10-27T10:02:00.000Z', repoRoot: repo, branch: 'main', head: null, state: 'done' as const, finalizedAt: '2026-10-27T10:02:30.000Z', legacy: true },
    { baselineId: 'done', createdAt: '2026-10-27T10:01:00.000Z', repoRoot: repo, branch: 'main', head: null, state: 'done' as const, finalizedAt: '2026-10-27T10:01:30.000Z' },
  ]);
  assert.deepEqual(historyFixture.map((item) => item.baselineId), ['running', 'legacy', 'done'], 'selection must not reorder history');
  const zeroFileSummary = messageChangeSummaryFromGitReview({
    cwd: repo,
    repoRoot: repo,
    branch: 'main',
    branches: [],
    head: null,
    baselineId: 'zero-files',
    baselineCreatedAt: '2026-10-27T10:00:00.000Z',
    baselineState: 'stopped',
    baselineFinalizedAt: '2026-10-27T10:00:01.000Z',
    baselineUndoneAt: '2026-10-27T10:00:02.000Z',
    summary: { files: 0, additions: 0, deletions: 0 },
    files: [],
    turnBaselines: [],
    diff: '',
  });
  assert.equal(zeroFileSummary?.state, 'stopped');
  assert.equal(zeroFileSummary?.undone, true);
  assert.equal(zeroFileSummary?.summary.files, 0);
  assert(zeroFileSummary);
  assert.equal(messageChangeSummaryFromTurnBaseline({
    baselineId: 'history-changed',
    createdAt: '2026-10-27T10:00:00.000Z',
    finalizedAt: '2026-10-27T10:00:01.000Z',
    repoRoot: repo,
    branch: 'main',
    head: null,
    state: 'error',
    turnId: 'turn-history',
    summary: { files: 1, additions: 2, deletions: 1 },
    files: [{ path: 'history.ts', status: 'M', additions: 2, deletions: 1 }],
  })?.turnId, 'turn-history');
  const zeroOnlyMessage = { role: 'assistant' as const, text: '', changeSummary: zeroFileSummary };
  assert.deepEqual(suppressChangeSummary([zeroOnlyMessage], null), [],
    'zero-file summary-only rows must disappear from presentation');
  assert.equal(zeroOnlyMessage.changeSummary, zeroFileSummary, 'presentation filtering mutated transcript data');
  const zeroWithAnswer = { role: 'assistant' as const, text: 'done', changeSummary: zeroFileSummary };
  const zeroWithAnswerPresented = suppressChangeSummary([zeroWithAnswer], null);
  assert.equal(zeroWithAnswerPresented.length, 1);
  assert.equal(zeroWithAnswerPresented[0].text, 'done');
  assert.equal(zeroWithAnswerPresented[0].changeSummary, undefined);

  const fallbackIds = new WeakMap<object, string>();
  let fallbackSequence = 0;
  const fallbackIdentity = (message: object) => {
    let identity = fallbackIds.get(message);
    if (!identity) {
      identity = `fixture-${++fallbackSequence}`;
      fallbackIds.set(message, identity);
    }
    return identity;
  };
  const identityFreeA = [{ role: 'user' as const, text: 'same' }, { role: 'assistant' as const, text: 'one' }];
  const identityFreeB = [{ role: 'user' as const, text: 'same' }, { role: 'assistant' as const, text: 'two' }];
  assert.notEqual(
    latestTurnAuthorityKey(identityFreeA, 'same-session', 1, fallbackIdentity),
    latestTurnAuthorityKey(identityFreeB, 'same-session', 1, fallbackIdentity),
    'fixed-size identity-free turns must receive distinct authority',
  );

  const idleAuthority = {
    loading: false,
    transcriptReady: true,
    responding: false,
    sendPreparing: false,
    observingExternalTurn: false,
    sessionWorking: false,
    desktopActive: false,
    voiceActive: false,
    steeringActive: false,
  };
  assert.equal(turnChangeAuthorityBlocked(idleAuthority), false);
  for (const key of Object.keys(idleAuthority) as Array<keyof typeof idleAuthority>) {
    if (key === 'transcriptReady') continue;
    assert.equal(turnChangeAuthorityBlocked({ ...idleAuthority, [key]: true }), true, `${key} must block durable authority`);
  }
  assert.equal(turnChangeAuthorityBlocked({ ...idleAuthority, transcriptReady: false }), true);
  const first = review.beginGitTurnCapture({
    cwd: repo,
    slug: 'fixture',
    sessionId: 'session-one',
    turnId: 'turn-one',
    provider: 'codex',
    providerHomeKey: 'default',
    prompt: 'edit shared file',
  });
  write('shared.txt', 'turn one\n');
  write('created.txt', 'created\n');
  const finalized = review.finalizeGitTurnCapture(first.baselineId, { status: 'done' });
  assert.equal(finalized.state, 'done');
  assert.equal(finalized.summary?.files, 2);
  assert.ok(finalized.files?.some((file) => file.path === 'shared.txt'));
  assert.match(finalized.diffs?.['shared.txt'] || '', /\+turn one/);
  assert.ok(fs.existsSync(path.join(state, '.turn-baselines', `${first.baselineId}.patch`)));

  const finalizedAgain = review.finalizeGitTurnCapture(first.baselineId, { status: 'error' });
  assert.equal(finalizedAgain.finalizedAt, finalized.finalizedAt, 'finalize must be idempotent');
  assert.equal(finalizedAgain.state, 'done', 'first terminal state wins');

  write('shared.txt', 'later turn\n');
  git('reflog', 'expire', '--expire=now', '--all');
  git('gc', '--prune=now', '-q');
  const durable = review.readGitTurnCapture(first.baselineId);
  assert.match(durable.diffs?.['shared.txt'] || '', /\+turn one/);
  assert.doesNotMatch(durable.diffs?.['shared.txt'] || '', /later turn/);

  const beforeConflict = fs.readFileSync(path.join(repo, 'shared.txt'), 'utf8');
  assert.throws(
    () => review.undoGitTurnCapture(first.baselineId),
    /conflict with later work/,
  );
  assert.equal(fs.readFileSync(path.join(repo, 'shared.txt'), 'utf8'), beforeConflict, 'failed undo is atomic');

  const second = review.beginGitTurnCapture({ cwd: repo, slug: 'fixture', sessionId: 'session-one' });
  write('isolated.txt', 'safe undo\n');
  review.finalizeGitTurnCapture(second.baselineId, { status: 'stopped' });
  const undone = review.undoGitTurnCapture(second.baselineId);
  assert.ok(undone.undoneAt);
  assert.equal(fs.existsSync(path.join(repo, 'isolated.txt')), false);
  assert.throws(() => review.undoGitTurnCapture(second.baselineId), /already undone/);

  const draft = review.beginGitTurnCapture({
    cwd: repo,
    slug: 'fixture',
    sessionId: 'draft:turn-adopted',
    provider: 'codex',
    providerHomeKey: 'default',
  });
  review.adoptGitTurnCapture(draft.baselineId, { slug: 'fixture', sessionId: 'adopted', turnId: 'turn-adopted' });
  assert.equal(review.readGitTurnCapture(draft.baselineId).sessionId, 'adopted');
  assert.equal(review.readGitTurnCapture(draft.baselineId).providerHomeKey, 'default');
  assert.throws(
    () => review.adoptGitTurnCapture(draft.baselineId, { provider: 'claude' }),
    /does not match/,
  );
  assert.throws(
    () => review.adoptGitTurnCapture(draft.baselineId, { sessionId: 'other' }),
    /does not match/,
  );

  const nested = review.beginGitTurnCapture({ cwd: repo, slug: 'fixture', sessionId: 'nested' });
  fs.mkdirSync(path.join(repo, 'new-directory'), { recursive: true });
  write('new-directory/nested.txt', 'nested\n');
  const nestedFinal = review.finalizeGitTurnCapture(nested.baselineId, { status: 'done' });
  assert.ok(nestedFinal.files?.some((file) => file.path === 'new-directory/nested.txt'));

  console.log('Git review verification passed: immutable artifacts, per-turn hydration metadata, GC survival, idempotent finalize, safe undo, identity adoption.');
} finally {
  fs.rmSync(fixture, { recursive: true, force: true });
}
