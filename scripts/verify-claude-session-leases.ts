import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  bindClaudeSessionLease,
  claudeSessionLeaseHandle,
  clearClaudeLeaseTurn,
  codexAppApprovalReference,
  codexSessionLeaseHandle,
  recordClaudeLeaseTurn,
  resolveCodexAppApprovalReference,
  resolveCodexLeaseTurn,
  resolveCodexScopedLease,
} from '../lib/codex-session-leases';
import { POST as postHook } from '../app/api/approvals/hook/route';
import { POST as postQuestion } from '../app/api/questions/request/route';
import { POST as postResolve } from '../app/api/codex-lease/resolve/route';
import { registerApprovalTurn, resolvePending, resolveQuestionAnswers, unregisterApprovalTurn } from '../lib/approval-registry';
import { changedSpawnInputs } from '../lib/engines/claude-turn-metrics';
import { runClaudeTurn } from '../lib/engines/claude';
import { createNodeCliFixture, removeVerifierTempDir } from './lib/verification-platform.mjs';

const noMeta = { threadId: '', providerTurnId: '' };

// A session keeps one lease across turns, and a new session binds the id the CLI assigned.
const draft = claudeSessionLeaseHandle(undefined);
assert.notEqual(claudeSessionLeaseHandle(undefined).token, draft.token, 'each new session gets its own lease');
bindClaudeSessionLease(draft.token, 'session-a');
assert.deepEqual(claudeSessionLeaseHandle('session-a'), draft, 'the bound draft serves the session’s later turns');
bindClaudeSessionLease(draft.token, 'session-other');
assert.notEqual(claudeSessionLeaseHandle('session-other').token, draft.token, 'a bound lease cannot be rebound');

// Authority exists only while a turn runs on the lease.
const reference = codexAppApprovalReference(draft);
const credentials = { crm: { token: 'crm-token', sessionId: 'session-a', turnId: 'turn-1' }, concierge: { token: 'concierge-token' } };
assert.equal(resolveCodexLeaseTurn({ lease: draft.token, ...noMeta }), null, 'no turn runs yet');
assert.equal(resolveCodexScopedLease({ lease: draft.scoped.crm, ...noMeta }), null);
assert.equal(resolveCodexAppApprovalReference(reference), null);
recordClaudeLeaseTurn(draft.token, 'turn-1', credentials);
assert.equal(resolveCodexLeaseTurn({ lease: draft.token, ...noMeta }), 'turn-1');
assert.equal(resolveCodexAppApprovalReference(reference), 'turn-1');
assert.deepEqual(resolveCodexScopedLease({ lease: draft.scoped.crm, ...noMeta }), { scope: 'crm', turnId: 'turn-1', credentials: credentials.crm });
assert.deepEqual(resolveCodexScopedLease({ lease: draft.scoped.concierge, ...noMeta })?.credentials, credentials.concierge, 'a scope reads only its own credentials');
assert.deepEqual(resolveCodexScopedLease({ lease: draft.scoped.cortex, ...noMeta })?.credentials, {});
assert.equal(resolveCodexScopedLease({ lease: draft.scoped['app-approval'], ...noMeta }), null, 'the approval scope never reads credentials');
assert.equal(resolveCodexScopedLease({ lease: draft.token, ...noMeta }), null, 'the process lease is not a scoped lease');
assert.equal(resolveCodexLeaseTurn({ lease: 'f'.repeat(64), ...noMeta }), null, 'an unknown lease is refused');

clearClaudeLeaseTurn(draft.token, 'turn-stale');
assert.equal(resolveCodexLeaseTurn({ lease: draft.token, ...noMeta }), 'turn-1', 'clearing a stale turn leaves the running one');
clearClaudeLeaseTurn(draft.token, 'turn-1');
assert.equal(resolveCodexLeaseTurn({ lease: draft.token, ...noMeta }), null, 'a finished turn is refused');
assert.equal(resolveCodexScopedLease({ lease: draft.scoped.crm, ...noMeta }), null);
assert.equal(resolveCodexAppApprovalReference(reference), null);

// Claude and Codex leases never mix, and a Codex call still has to name its turn.
const codex = codexSessionLeaseHandle('session-a');
assert.notEqual(codex.token, draft.token, 'the same id selects a different lease per provider');
assert.equal(resolveCodexLeaseTurn({ lease: codex.token, ...noMeta }), null);
assert.equal(resolveCodexScopedLease({ lease: codex.scoped.crm, ...noMeta }), null);

// The resolve route answers a Claude child that sends only its lease.
const resolve = (lease: string) => postResolve(new Request('http://127.0.0.1:3000/api/codex-lease/resolve', { method: 'POST', body: JSON.stringify({ lease }) }));
assert.equal((await resolve(draft.scoped.crm)).status, 403, 'no running turn');
recordClaudeLeaseTurn(draft.token, 'turn-2', credentials);
assert.deepEqual(await (await resolve(draft.scoped.crm)).json(), { turnId: 'turn-2', credentials: credentials.crm });
assert.equal((await resolve(codex.scoped.crm)).status, 403, 'a Codex lease without a turn stays refused');

// Questions and approval hooks reach the running turn through the lease.
const sent: any[] = [];
registerApprovalTurn({ turnId: 'turn-2', sessionId: 'session-a', send: (event) => sent.push(event) });
const waitFor = async (matches: (event: any) => boolean, label: string) => {
  for (let attempt = 0; attempt < 100 && !sent.some(matches); attempt += 1) {
    await new Promise((done) => setTimeout(done, 10));
  }
  const found = sent.find(matches);
  assert.ok(found, `${label} reaches the running turn`);
  return found;
};
const questions = [{ header: 'Color', question: 'Choose a color', options: [{ label: 'Blue' }, { label: 'Green' }] }];
const answered = postQuestion(new Request('http://127.0.0.1:3000/api/questions/request', { method: 'POST', body: JSON.stringify({ lease: draft.token, questions }) }));
assert.equal(resolveQuestionAnswers((await waitFor((event) => event.kind === 'question', 'a question')).id, { 0: ['Blue'] }), 'resolved');
assert.deepEqual(await (await answered).json(), { answers: { 0: ['Blue'] } });

const hook = (turnId: string) => postHook(new Request(`http://127.0.0.1:3000/api/approvals/hook?${new URLSearchParams({ turnId, mode: 'default' })}`, {
  method: 'POST',
  body: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'touch /tmp/never-run' }, cwd: os.tmpdir() }),
}));
const decision = async (response: Response) => (await response.json()).hookSpecificOutput.permissionDecision;
const pendingHook = hook(reference);
assert.equal(resolvePending((await waitFor((event) => event.kind !== 'question' && typeof event.id === 'string' && event.type !== 'approval_resolved', 'an approval')).id, 'allow'), true);
assert.equal(await decision(await pendingHook), 'allow');
unregisterApprovalTurn('turn-2');
clearClaudeLeaseTurn(draft.token, 'turn-2');
assert.equal(await decision(await hook(reference)), 'deny', 'with no running turn the hook denies');
const refused = await postQuestion(new Request('http://127.0.0.1:3000/api/questions/request', { method: 'POST', body: JSON.stringify({ lease: draft.token, questions }) }));
assert.equal(refused.status, 400, 'with no running turn no question is asked');
const codexRefused = await postQuestion(new Request('http://127.0.0.1:3000/api/questions/request', { method: 'POST', body: JSON.stringify({ lease: codex.token, questions }) }));
assert.equal(codexRefused.status, 400, 'a Codex lease without a turn asks no question');

// Spawn inputs: name changes, hide values.
assert.deepEqual(changedSpawnInputs(new Map([['a', '1'], ['b', '2'], ['gone', '3']]), new Map([['a', '1'], ['b', '9'], ['new', '4']])), ['b', 'gone', 'new']);

// A real run: two turns of one session spawn with the same inputs and hold no turn id.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-claude-leases-'));
const argvLog = path.join(root, 'argv.jsonl');
const fixture = createNodeCliFixture(root, 'claude-leases', String.raw`
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'auth') { process.stdout.write(JSON.stringify({ loggedIn: true }) + '\n'); process.exit(0); }
fs.appendFileSync(${JSON.stringify(argvLog)}, JSON.stringify({ args, env: { turn: process.env.APPROVAL_TURN_ID ?? null } }) + '\n');
const at = args.indexOf('--resume');
const id = at < 0 ? 'fixture-lease-session' : args[at + 1];
process.stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: id }) + '\n');
process.stdout.write(JSON.stringify({ type: 'result', session_id: id, result: 'ok' }) + '\n');
`);
const logs: string[] = [];
const consoleInfo = console.info;
console.info = (...items: unknown[]) => { logs.push(items.join(' ')); };
try {
  const cwd = path.join(root, 'project');
  fs.mkdirSync(cwd);
  const turn = (sessionId: string | undefined, approvalTurnId: string, prompt: string) => runClaudeTurn({
    cwd,
    sessionId,
    prompt,
    permissionMode: 'default',
    approvalTurnId,
    approvalBaseUrl: 'http://127.0.0.1:3000',
    onApproval: async () => 'allow',
  }, { ...fixture, systemPromptSnapshotSupport: true });
  const first = await turn(undefined, 'turn-live-1', 'first');
  await turn(first.sessionId, 'turn-live-2', 'second');
  await turn(first.sessionId, 'turn-live-3', 'third');

  const metrics = logs.filter((line) => line.startsWith('[claude-turn-metrics]')).map((line) => JSON.parse(line.slice(line.indexOf('{'))));
  assert.equal(metrics.length, 3);
  assert.deepEqual(metrics[2].spawnInputsChanged, [], 'consecutive turns of a session spawn with the same inputs');

  const runs = fs.readFileSync(argvLog, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  for (const run of runs) {
    const joined = run.args.join(' ');
    assert.ok(!/turn-live-\d/.test(joined), 'no turn id in the CLI arguments');
    assert.equal(run.env.turn, null, 'no turn id in the CLI environment');
    assert.match(joined, /codex-lease%3A|codex-lease:/, 'the hook URL holds the lease reference');
  }
  const withoutResume = (args: string[]) => args.filter((arg, index) => arg !== '--resume' && args[index - 1] !== '--resume');
  assert.deepEqual(withoutResume(runs[1].args), withoutResume(runs[2].args), 'identical CLI arguments across turns');

  const lease = claudeSessionLeaseHandle(first.sessionId);
  assert.equal(resolveCodexLeaseTurn({ lease: lease.token, ...noMeta }), null, 'the lease holds no turn after the run ends');
} finally {
  console.info = consoleInfo;
  await removeVerifierTempDir(root);
}

console.log('Claude session lease verification passed.');
