import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeVerifierTempDir } from './lib/verification-platform.mjs';
import { ENGINE_KINDS } from '../lib/engines/types';
import { SESSION_SIDE_CHAT } from '../lib/session-side-chat/capabilities';
import { startClaudeSideChatRunner } from '../lib/session-side-chat/claude-runner';
import { startCodexSideChatRunner } from '../lib/session-side-chat/codex-runner';
import { SIDE_CHAT_HISTORY_LIMITS, SideChatHistory } from '../lib/session-side-chat/history';
import { claudeSideChatMessage, sideChatReplay } from '../lib/session-side-chat/prompts';
import { SIDE_CHATS } from '../lib/session-side-chat/registry';
import {
  interruptSideChat,
  sendSideChatMessage,
  SessionSideChatError,
  startSideChat,
  stopSideChat,
  stopSideChatsForSession,
  updateSideChatSettings,
  type SessionSideChatDeps,
} from '../lib/session-side-chat/service';
import { sideChatToolDetail } from '../lib/session-side-chat/tool-detail';
import { runSideChatAgentTool, SideChatAgentError, validateSideChatAgentTool } from '../lib/session-side-chat/agent';
import { pollSideChatFeed, removeSideChatClient, setSideChatActiveTarget, setSideChatClientTarget, sideChatActiveTarget, subscribeSideChatFeed, type SideChatFeedEvent } from '../lib/session-side-chat/feed';
import { getSideChatEntry, sideChatEntryKey } from '../components/session-side-chat/sessionSideChatStore';
import { applySideChatFeedEvent } from '../components/session-side-chat/useSessionSideChatFeed';
import { useAppStore } from '../lib/stores/app-store';
import { registerApprovalTurn, unregisterApprovalTurn } from '../lib/approval-registry';
import { isActiveAuthorizedTurn, REALTIME_APPROVAL_TURN_PREFIX } from '../lib/cortex-turn-authority';
import { registerActiveTurn, requestActiveTurnStop, unregisterActiveTurn } from '../lib/turn-control-registry';
import type {
  SessionSideChatEvent,
  SessionSideChatRunner,
  SessionSideChatRunnerInput,
  SessionSideChatTurnOutcome,
} from '../lib/session-side-chat/types';
import { decideSideChatTool } from '../scripts/side-chat-guard/policy.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURES = path.join(ROOT, 'fixtures', 'session-side-chat');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-side-chat-'));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const expectCode = (run: () => Promise<unknown>, code: string) =>
  assert.rejects(run, (error: unknown) => error instanceof SessionSideChatError && error.code === code);

// ── Capabilities ──────────────────────────────────────────────────────────
assert.deepEqual(Object.keys(SESSION_SIDE_CHAT).sort(), [...ENGINE_KINDS].sort());
assert.deepEqual(ENGINE_KINDS.filter((kind) => SESSION_SIDE_CHAT[kind]), ['claude', 'codex', 'meta']);

// ── Read guard ────────────────────────────────────────────────────────────
const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
fs.mkdirSync(path.join(repo, 'src'));
fs.writeFileSync(path.join(repo, 'src', 'a.ts'), 'a');
fs.writeFileSync(path.join(tmp, 'outside.txt'), 'x');
// Windows needs Developer Mode or admin for symlinks; skip that one check without it.
let symlinkReady = true;
try {
  fs.symlinkSync(path.join(tmp, 'outside.txt'), path.join(repo, 'escape.txt'));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
  symlinkReady = false;
  console.warn('verify:session-side-chat: symlink escape check skipped (EPERM creating a symlink)');
}
const guard = (toolName: string, toolInput: Record<string, unknown>, platform: NodeJS.Platform = process.platform, root = repo) =>
  decideSideChatTool({ toolName, toolInput, root, platform }).decision;
assert.equal(guard('Read', { file_path: path.join(repo, 'src', 'a.ts') }), 'allow');
assert.equal(guard('Read', { file_path: 'src/a.ts', offset: 1, limit: 5 }), 'allow');
assert.equal(guard('Read', { file_path: path.join(repo, 'new-file.ts') }), 'allow', 'a missing file inside the root is still inside');
assert.equal(guard('Read', { file_path: path.join(tmp, 'outside.txt') }), 'deny');
assert.equal(guard('Read', { file_path: '../outside.txt' }), 'deny');
if (symlinkReady) assert.equal(guard('Read', { file_path: path.join(repo, 'escape.txt') }), 'deny', 'symlink escape');
assert.equal(guard('Read', { file_path: '/proc/self/environ' }, 'linux', '/'), 'deny');
assert.equal(guard('Read', { file_path: '/dev/fd/0' }, 'linux', '/'), 'deny');
assert.equal(guard('Read', { file_path: '~/.ssh/id_rsa' }, 'darwin'), 'deny');
assert.equal(guard('Read', {}), 'deny');
assert.equal(guard('Read', { file_path: 'src/a.ts', extra: true }), 'deny', 'unknown input key');
assert.equal(guard('Grep', { pattern: 'x', path: 'src', glob: '*.ts', '-n': true, output_mode: 'content' }), 'allow');
assert.equal(guard('Grep', { pattern: 'x', path: tmp }), 'deny');
assert.equal(guard('Grep', { pattern: 'x', glob: '../**' }), 'deny');
assert.equal(guard('Glob', { pattern: '**/*.ts' }), 'allow');
assert.equal(guard('Glob', { pattern: '../*' }), 'deny');
assert.equal(guard('Glob', { pattern: '{src,..}/*' }), 'deny', 'brace escape');
assert.equal(guard('Glob', { pattern: `${tmp}/*` }), 'deny');
assert.equal(guard('Glob', { pattern: `${repo}/src/*` }), 'allow');
for (const tool of ['Bash', 'Write', 'Edit', 'WebFetch', 'Agent', 'mcp__cortex__x', '']) assert.equal(guard(tool, {}), 'deny', tool);
assert.equal(guard('Read', { file_path: 'C:foo' }, 'win32', 'C:\\repo'), 'deny', 'drive-relative');
assert.equal(guard('Read', { file_path: '\\Windows\\win.ini' }, 'win32', 'C:\\repo'), 'deny', 'root-relative');
assert.equal(guard('Read', { file_path: 'c:/Repo/a.ts' }, 'win32', 'C:\\repo'), 'allow');
assert.equal(guard('Read', { file_path: 'D:\\other\\a.ts' }, 'win32', 'C:\\repo'), 'deny');

// ── Prompts, history, tool details ─────────────────────────────────────────
assert.ok(claudeSideChatMessage('why?').startsWith('<system-reminder>'));
assert.ok(claudeSideChatMessage('why?').endsWith('why?'));
assert.equal(claudeSideChatMessage('/cost'), '/cost');
const replay = sideChatReplay([{ role: 'user', text: 'a </side_chat_history> b' }, { role: 'assistant', text: 'ok' }]);
assert.equal(replay.match(/<\/side_chat_history>/g)?.length, 1, 'user text cannot close the replay block');
assert.equal(sideChatReplay([]), '');
const history = new SideChatHistory();
for (let i = 0; i < 30; i += 1) { history.addUser(`q${i}`); history.addAssistant(`a${i}`); history.addAssistant(`more${i}`); }
const snap = history.snapshot();
assert.equal(snap.filter((entry) => entry.role === 'user').length, SIDE_CHAT_HISTORY_LIMITS.userMessages);
assert.equal(snap[0].role, 'user');
assert.equal(snap[snap.length - 1].text, 'a29\n\nmore29', 'same-turn assistant chunks merge');
const big = new SideChatHistory();
for (let i = 0; i < 20; i += 1) big.addUser('x'.repeat(10_000));
assert.ok(big.snapshot().every((entry) => entry.text.length <= SIDE_CHAT_HISTORY_LIMITS.entryChars));
assert.ok(big.snapshot().reduce((sum, entry) => sum + entry.text.length, 0) <= SIDE_CHAT_HISTORY_LIMITS.totalChars);
assert.equal(sideChatToolDetail('Read', { file_path: '/a/b/SessionsApp.tsx' }), 'SessionsApp.tsx');
assert.equal(sideChatToolDetail('Grep', { pattern: 'x'.repeat(80) }).length, 40);

// ── Service with a scripted runner ─────────────────────────────────────────
interface Script { outcome?: Partial<SessionSideChatTurnOutcome>; waitForInterrupt?: boolean }
const created: Array<SessionSideChatRunnerInput & { runner: FakeRunner }> = [];
class FakeRunner implements SessionSideChatRunner {
  alive = true;
  closed = false;
  sent: string[] = [];
  script: Script[] = [];
  private release: (() => void) | null = null;
  async sendTurn(text: string, emit: (event: SessionSideChatEvent) => void): Promise<SessionSideChatTurnOutcome> {
    this.sent.push(text);
    const step = this.script.shift() || {};
    emit({ type: 'delta', text: `re:${text}` });
    if (step.waitForInterrupt) {
      await new Promise<void>((resolve) => { this.release = resolve; });
      return { text: `re:${text}`, interrupted: true };
    }
    return { text: `re:${text}`, interrupted: false, ...step.outcome };
  }
  async interrupt() { this.release?.(); }
  close() { this.closed = true; this.alive = false; }
  isAlive() { return this.alive; }
}
const deps = (extra: Partial<SessionSideChatDeps> = {}): SessionSideChatDeps => ({
  createRunner: async (input) => {
    const runner = new FakeRunner();
    created.push({ ...input, runner });
    return runner;
  },
  resolveCwd: () => repo,
  hasHistory: (_provider, _slug, sessionId) => sessionId !== 'empty',
  ...extra,
});
const collect = () => {
  const events: SessionSideChatEvent[] = [];
  return { events, emit: (event: SessionSideChatEvent) => { events.push(event); } };
};

await expectCode(() => startSideChat({ provider: 'local', slug: 's', sessionId: 'p1' }, deps()), 'unsupported');
await expectCode(() => startSideChat({ provider: 'claude', slug: 's', sessionId: 'import:x' }, deps()), 'unsupported');
await expectCode(() => startSideChat({ provider: 'claude', slug: 's', sessionId: '../x y' }, deps()), 'unsupported');
await expectCode(() => startSideChat({ provider: 'claude', slug: 's', sessionId: 'empty' }, deps()), 'no_history');
await expectCode(() => startSideChat({ provider: 'claude', slug: 's', sessionId: 'p1', model: 'x; rm' }, deps()), 'invalid');
await expectCode(() => startSideChat({ provider: 'claude', slug: 's', sessionId: 'p1' }, deps({ resolveCwd: () => null })), 'invalid');
await expectCode(() => startSideChat({ provider: 'claude', slug: 's', sessionId: 'p1' }, deps({
  createRunner: async () => { throw new Error('Claude CLI is not logged in'); },
})), 'failed');
await expectCode(() => startSideChat({ provider: 'claude', slug: 's', sessionId: 'p1' }, deps({
  createRunner: async () => { throw Object.assign(new Error('Sign in to Claude'), { status: 401 }); },
})), 'setup_required');
assert.equal(SIDE_CHATS.size, 0, 'a failed start leaves nothing registered');

const { sideChatId } = await startSideChat({ provider: 'claude', slug: 's', sessionId: 'p1', model: 'opus', effort: 'high' }, deps());
assert.equal(created[0].cwd, repo);
assert.equal(created[0].model, 'opus');
assert.equal(created[0].effort, 'high');
const target = { provider: 'claude' as const, sessionId: 'p1', sideChatId };

// Multi-turn on one runner.
for (const text of ['one', 'two']) {
  const { events, emit } = collect();
  await sendSideChatMessage({ ...target, text }, emit, deps());
  assert.deepEqual(events.map((event) => event.type), ['delta', 'assistant', 'turn_end']);
}
assert.deepEqual(created[0].runner.sent, ['one', 'two']);
assert.equal(created.length, 1);

// Validation and stale ids.
await expectCode(() => sendSideChatMessage({ ...target, text: '  ' }, () => {}, deps()), 'invalid');
await expectCode(() => sendSideChatMessage({ ...target, text: 'x'.repeat(20_001) }, () => {}, deps()), 'too_long');
await expectCode(() => sendSideChatMessage({ ...target, sideChatId: 'stale', text: 'hi' }, () => {}, deps()), 'not_running');

// Busy while a turn runs; interrupt ends it; disconnect is not a stop.
created[0].runner.script.push({ waitForInterrupt: true });
let delivered = 0;
const running = sendSideChatMessage({ ...target, text: 'long' }, () => { delivered += 1; }, deps());
await sleep(5);
await expectCode(() => sendSideChatMessage({ ...target, text: 'again' }, () => {}, deps()), 'busy');
await interruptSideChat(target);
await running;
assert.ok(delivered > 0);
assert.equal(SIDE_CHATS.get('claude:p1')?.id, sideChatId, 'side chat survives an interrupt');

const disconnected = collect();
let open = true;
await sendSideChatMessage({ ...target, text: 'while away' }, (event) => { if (open) disconnected.emit(event); open = false; }, deps());
assert.ok(SIDE_CHATS.get('claude:p1')!.history.snapshot().some((entry) => entry.text === 're:while away'), 'reply kept after disconnect');

// Respawn with replay after a poisoned or crashed fork.
created[0].runner.script.push({ outcome: { error: 'API Error', respawn: true } });
const poisoned = collect();
await sendSideChatMessage({ ...target, text: 'poison' }, poisoned.emit, deps());
assert.equal((poisoned.events.at(-1) as { error?: string }).error, 'API Error');
assert.ok(created[0].runner.closed);
const after = collect();
await sendSideChatMessage({ ...target, text: 'after' }, after.emit, deps());
assert.equal(created.length, 2, 'a new fork was spawned');
assert.ok(created[1].replay?.includes('<side_chat_history>'));
assert.ok(created[1].replay?.includes('User: one') && created[1].replay?.includes('Assistant: re:one'));
assert.ok(!created[1].replay?.includes('User: after'), 'the new message is sent, not replayed');
assert.deepEqual(created[1].runner.sent, ['after']);

// Model/effort changes respawn a Claude fork (with replay) before the next message.
updateSideChatSettings({ ...target, model: 'opus', effort: 'high' });
assert.equal(created.length, 2, 'unchanged settings do not respawn');
updateSideChatSettings({ ...target, model: 'sonnet', effort: 'low' });
assert.throws(() => updateSideChatSettings({ ...target, model: 'bad model' }), SessionSideChatError);
await sendSideChatMessage({ ...target, text: 'switched' }, () => {}, deps());
assert.equal(created.length, 3);
assert.equal(created[2].model, 'sonnet');
assert.equal(created[2].effort, 'low');
assert.ok(created[2].replay?.includes('User: after'));
assert.ok(created[1].runner.closed);
created[1] = created[2];

// Guard breach stops the side chat.
created[1].runner.script.push({ outcome: { guardBreach: true } });
const breach = collect();
await sendSideChatMessage({ ...target, text: 'breach' }, breach.emit, deps());
assert.deepEqual(breach.events.at(-1), { type: 'closed', reason: 'guard_breach' });
assert.ok(created[1].runner.closed);
assert.equal(SIDE_CHATS.has('claude:p1'), false);
await expectCode(() => sendSideChatMessage({ ...target, text: 'hi' }, () => {}, deps()), 'not_running');

// Restart replaces; stop is idempotent; parent delete closes.
const first = await startSideChat({ provider: 'codex', slug: 's', sessionId: 'p2' }, deps());
const second = await startSideChat({ provider: 'codex', slug: 's', sessionId: 'p2' }, deps());
assert.ok(created.at(-2)!.runner.closed, 'starting again stops the previous side chat');
await expectCode(() => sendSideChatMessage({ provider: 'codex', sessionId: 'p2', sideChatId: first.sideChatId, text: 'x' }, () => {}, deps()), 'not_running');
stopSideChat({ provider: 'codex', sessionId: 'p2', sideChatId: first.sideChatId });
assert.equal(SIDE_CHATS.get('codex:p2')?.id, second.sideChatId, 'a stale stop does not close the new side chat');
stopSideChatsForSession('codex', 'p2');
assert.ok(created.at(-1)!.runner.closed);
assert.equal(SIDE_CHATS.has('codex:p2'), false);
stopSideChat({ provider: 'codex', sessionId: 'p2', sideChatId: second.sideChatId });

// Idle TTL.
await startSideChat({ provider: 'meta', slug: 's', sessionId: 'p3' }, deps({ idleMs: 20 }));
await sleep(60);
assert.equal(SIDE_CHATS.has('meta:p3'), false, 'idle side chat closed');
assert.ok(created.at(-1)!.runner.closed);

// ── Agent tools (Cortex MCP side_chat_*, used by Jarvis voice) ──────────────
{
  const expectAgent = (run: () => Promise<unknown>, code: string) =>
    assert.rejects(run, (error: unknown) => error instanceof SideChatAgentError && error.code === code, code);
  const feed: SideChatFeedEvent[] = [];
  const unsubscribe = subscribeSideChatFeed((event) => { feed.push(event); applySideChatFeedEvent(event); });

  // Shown session per window: a window without a session never erases another's;
  // the most recently focused window that shows one wins; a closed window drops out.
  const a = { provider: 'claude' as const, slug: 's', sessionId: 'win-a' };
  const b = { provider: 'codex' as const, slug: 's', sessionId: 'win-b' };
  setSideChatClientTarget('window-a1', a, true);
  setSideChatClientTarget('window-b1', null, true);
  assert.equal(sideChatActiveTarget()?.sessionId, 'win-a', 'a window with no session does not erase another');
  setSideChatClientTarget('window-b1', b, false);
  assert.equal(sideChatActiveTarget()?.sessionId, 'win-b', 'b was focused more recently');
  setSideChatClientTarget('window-a1', a, true);
  assert.equal(sideChatActiveTarget()?.sessionId, 'win-a', 'focusing a makes it the default');
  setSideChatClientTarget('window-b1', b, false);
  assert.equal(sideChatActiveTarget()?.sessionId, 'win-a', 'an unfocused report keeps its old rank');
  removeSideChatClient('window-a1');
  assert.equal(sideChatActiveTarget()?.sessionId, 'win-b', 'a closed window drops out');
  removeSideChatClient('window-b1');
  assert.equal(sideChatActiveTarget(), null);

  // Contract.
  assert.throws(() => validateSideChatAgentTool({ tool: 'side_chat_ask', arguments: {} }), SideChatAgentError);
  assert.throws(() => validateSideChatAgentTool({ tool: 'side_chat_ask', arguments: { question: 'x', extra: 1 } }), SideChatAgentError);
  assert.throws(() => validateSideChatAgentTool({ tool: 'side_chat_ask', arguments: { question: 'x', waitMs: 40_001 } }), SideChatAgentError);
  assert.throws(() => validateSideChatAgentTool({ tool: 'side_chat_nope', arguments: {} }), SideChatAgentError);
  assert.equal(validateSideChatAgentTool({ tool: 'side_chat_status', arguments: {} }).tool, 'side_chat_status');

  // No session shown and none named.
  setSideChatActiveTarget(null);
  await expectAgent(() => runSideChatAgentTool('side_chat_ask', { question: 'hi' }, deps()), 'no_active_session');
  await expectAgent(() => runSideChatAgentTool('side_chat_status', { provider: 'claude' }, deps()), 'invalid_arguments');
  await expectAgent(() => runSideChatAgentTool('side_chat_open', { provider: 'local', slug: 's', conversationId: 'x' }, deps()), 'unsupported');

  // Ask the shown session: starts a fork, opens the panel, mirrors into the store.
  const shown = { provider: 'claude' as const, slug: 's', sessionId: 'agent-1', model: 'opus', effort: 'high' };
  setSideChatClientTarget('window-test1', shown, true);
  assert.deepEqual(pollSideChatFeed('window-test1', null).events, [], 'the first poll never replays');
  useAppStore.getState().setSessionSideChatTarget(shown);
  const before = created.length;
  const answer = await runSideChatAgentTool('side_chat_ask', { question: 'what changed?' }, deps());
  assert.equal(answer.state, 'completed');
  assert.equal(answer.answer, 're:what changed?');
  assert.equal(answer.panel, 'shown');
  assert.equal(created.length, before + 1);
  assert.equal(created.at(-1)!.model, 'opus', 'the fork follows the composer model');
  assert.deepEqual(feed.map((event) => event.kind).slice(0, 3), ['started', 'open', 'user'], 'the fork exists before the panel opens');
  const polled = pollSideChatFeed('window-test1', 0);
  assert.equal(polled.known, true);
  assert.deepEqual(polled.events.map((event) => event.kind), feed.map((event) => event.kind), 'a poll returns the queued actions in order');
  assert.deepEqual(pollSideChatFeed('window-test1', polled.seq).events, [], 'delivered actions are not repeated');
  assert.equal(pollSideChatFeed('window-unknown1', null).known, false, 'an unknown window is asked to report its session');
  removeSideChatClient('window-unknown1');
  assert.equal(useAppStore.getState().sessionSideChatOpen, true);
  const key = sideChatEntryKey('claude', 'agent-1');
  let entry = getSideChatEntry(key);
  assert.equal(entry.sideChatId, answer.sideChatId);
  assert.equal(entry.status, 'ready');
  assert.deepEqual(entry.messages.map((message) => [message.role, message.text, !!message.streaming]), [
    ['user', 'what changed?', false], ['assistant', 're:what changed?', false],
  ]);

  // A second question reuses the same fork; status reads the last exchange.
  const again = await runSideChatAgentTool('side_chat_ask', { question: 'and why?', openPanel: false }, deps());
  assert.equal(again.sideChatId, answer.sideChatId);
  assert.equal(again.panel, 'not_requested');
  assert.equal(created.length, before + 1);
  const status = await runSideChatAgentTool('side_chat_status', {}, deps());
  assert.equal(status.running, true);
  assert.deepEqual((status.lastExchange as { answer: string }).answer, 're:and why?');

  // A reply that outlives waitMs keeps running and is readable later; busy and interrupt.
  created.at(-1)!.runner.script.push({ waitForInterrupt: true });
  const pending = await runSideChatAgentTool('side_chat_ask', { question: 'slow', waitMs: 10 }, deps());
  assert.equal(pending.state, 'running');
  assert.equal(getSideChatEntry(key).status, 'streaming');
  await expectAgent(() => runSideChatAgentTool('side_chat_ask', { question: 'more' }, deps()), 'busy');
  assert.equal((await runSideChatAgentTool('side_chat_interrupt', {}, deps())).interrupted, true);
  await sleep(5);
  assert.equal(((await runSideChatAgentTool('side_chat_status', {}, deps())).lastExchange as { state: string }).state, 'interrupted');
  assert.equal(getSideChatEntry(key).status, 'ready');
  assert.equal((await runSideChatAgentTool('side_chat_interrupt', {}, deps())).interrupted, false);

  // Open adopts a running fork; a named session works without the workspace.
  useAppStore.getState().closeSessionSideChat();
  const opened = await runSideChatAgentTool('side_chat_open', { prefill: 'quote' }, deps());
  assert.equal(opened.panel, 'shown');
  assert.equal(useAppStore.getState().sessionSideChatOpen, true);
  assert.equal(useAppStore.getState().sessionSideChatPrefill?.text, 'quote');
  assert.equal((feed.at(-1) as { sideChatId?: string }).sideChatId, answer.sideChatId);
  const named = await runSideChatAgentTool('side_chat_ask', { provider: 'codex', slug: 's', conversationId: 'agent-2', question: 'hi' }, deps());
  assert.equal(named.state, 'completed');
  assert.equal(named.panel, 'not_shown', 'a session not on screen gets no panel');
  await expectAgent(() => runSideChatAgentTool('side_chat_ask', { provider: 'claude', slug: 's', conversationId: 'empty', question: 'hi' }, deps()), 'no_history');

  // Stop ends the fork, clears the store and closes the panel.
  const stopped = await runSideChatAgentTool('side_chat_stop', {}, deps());
  assert.equal(stopped.stopped, true);
  assert.equal(SIDE_CHATS.has('claude:agent-1'), false);
  assert.equal(getSideChatEntry(key).sideChatId, null);
  assert.equal(getSideChatEntry(key).messages.length, 0);
  assert.equal(useAppStore.getState().sessionSideChatOpen, false);
  assert.equal((await runSideChatAgentTool('side_chat_stop', {}, deps())).stopped, false, 'stop is idempotent');
  stopSideChatsForSession('codex', 'agent-2');
  unsubscribe();
  removeSideChatClient('window-test1');
  setSideChatActiveTarget(null);
}

// ── MCP turn authority (typed turns and realtime voice executor turns) ─────
{
  const send = () => {};
  // A typed turn: one id for the approval and the active turn.
  registerApprovalTurn({ turnId: 'typed-1', sessionId: 'auth-s1', send });
  assert.equal(isActiveAuthorizedTurn('typed-1', 'auth-s1'), false, 'no running turn yet');
  registerActiveTurn({ turnId: 'typed-1', provider: 'claude', sessionId: 'auth-s1' });
  assert.equal(isActiveAuthorizedTurn('typed-1', 'auth-s1'), true);
  assert.equal(isActiveAuthorizedTurn('typed-1', 'auth-other'), false, 'bound to the capability session');
  requestActiveTurnStop('typed-1');
  assert.equal(isActiveAuthorizedTurn('typed-1', 'auth-s1'), false, 'a stopping turn has no authority');
  unregisterActiveTurn('typed-1');
  unregisterApprovalTurn('typed-1', 'deny');

  // A realtime voice call: the MCP carries the call's approval id; the executor
  // turn runs under its own id for the same durable session.
  const callTurn = `${REALTIME_APPROVAL_TURN_PREFIX}auth-s2:call-1`;
  registerApprovalTurn({ turnId: callTurn, sessionId: 'auth-s2', send });
  assert.equal(isActiveAuthorizedTurn(callTurn, 'auth-s2'), false, 'an idle call has no executor turn');
  registerActiveTurn({ turnId: 'voice-turn-1', provider: 'claude', sessionId: 'auth-s2' });
  assert.equal(isActiveAuthorizedTurn(callTurn, 'auth-s2'), true, 'the running voice executor turn authorizes the call id');
  assert.equal(isActiveAuthorizedTurn('not-realtime:auth-s2', 'auth-s2'), false);
  requestActiveTurnStop('voice-turn-1');
  assert.equal(isActiveAuthorizedTurn(callTurn, 'auth-s2'), false, 'Stop revokes it');
  unregisterActiveTurn('voice-turn-1');
  unregisterApprovalTurn(callTurn, 'deny');
  assert.equal(isActiveAuthorizedTurn(callTurn, 'auth-s2'), false, 'an ended call has no authority');
}

// ── Claude runner against a fake CLI ───────────────────────────────────────
const claudeRecord = path.join(tmp, 'claude.ndjson');
const claudeLaunch = { binPath: process.execPath, binArgsPrefix: [path.join(FIXTURES, 'fake-claude.mjs')], skipLoginCheck: true };
process.env.FAKE_CLAUDE_RECORD = claudeRecord;
const claude = await startClaudeSideChatRunner({ provider: 'claude', sessionId: 'parent-1', cwd: repo, model: 'opus', effort: 'low', replay: 'REPLAYED' }, claudeLaunch);
const turn = async (text: string) => {
  const { events, emit } = collect();
  const outcome = await claude.sendTurn(text, emit);
  return { events, outcome };
};
const t1 = await turn('hello');
assert.equal(t1.outcome.text, 'echo: hello');
assert.equal(t1.events.filter((event) => event.type === 'delta').map((event) => (event as { text: string }).text).join(''), 'echo: hello');
const records = fs.readFileSync(claudeRecord, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const argv: string[] = records[0].argv;
for (const flag of ['-p', '--fork-session', '--no-session-persistence', '--strict-mcp-config', '--include-partial-messages']) assert.ok(argv.includes(flag), flag);
assert.equal(argv[argv.indexOf('--resume') + 1], 'parent-1');
assert.equal(argv[argv.indexOf('--tools') + 1], 'Read,Grep,Glob');
assert.equal(argv[argv.indexOf('--input-format') + 1], 'stream-json');
assert.equal(argv[argv.indexOf('--permission-mode') + 1], 'default');
assert.equal(argv[argv.indexOf('--model') + 1], 'opus');
assert.equal(argv[argv.indexOf('--effort') + 1], 'low');
assert.ok(!argv.some((arg) => arg.includes('dangerously')));
assert.deepEqual(JSON.parse(argv[argv.indexOf('--mcp-config') + 1]), { mcpServers: {} });
assert.ok(argv[argv.indexOf('--settings') + 1].includes('/api/session-side-chat/guard'));
assert.equal(records[0].root, repo);
assert.equal(fs.realpathSync(records[0].cwd), fs.realpathSync(repo));
assert.ok(records[1].content.startsWith('<system-reminder>') && records[1].content.includes('REPLAYED'), 'first message carries replay');
const t2 = await turn('again');
assert.ok(!fs.readFileSync(claudeRecord, 'utf8').trim().split('\n').at(-1)!.includes('REPLAYED'), 'replay is sent once');
assert.equal(t2.outcome.text, 'echo: again');
const tool = await turn('TOOL please');
assert.deepEqual(tool.events.find((event) => event.type === 'tool_use'), { type: 'tool_use', tool: 'Read', detail: 'SessionsApp.tsx' });
assert.equal(tool.outcome.text, 'echo: TOOL please');
assert.equal(tool.outcome.guardBreach, undefined);
const slow = claude.sendTurn('SLOW', () => {});
await sleep(80);
await claude.interrupt();
const slowOutcome = await slow;
assert.equal(slowOutcome.interrupted, true);
assert.ok(slowOutcome.text.length > 0);
assert.ok(claude.isAlive(), 'interrupt keeps the process');
assert.equal((await turn('after interrupt')).outcome.text, 'echo: after interrupt');
assert.equal((await turn('BREACH')).outcome.guardBreach, true);
const poison = await turn('POISON');
assert.equal(poison.outcome.respawn, true);
assert.match(poison.outcome.error || '', /non-empty/);
const crash = await turn('CRASH');
assert.equal(crash.outcome.respawn, true);
assert.ok(crash.outcome.error);
assert.equal(claude.isAlive(), false);
assert.equal((await claude.sendTurn('x', () => {})).respawn, true);
claude.close();

// ── Codex runner against a fake app-server ─────────────────────────────────
const appRecord = path.join(tmp, 'app.ndjson');
process.env.FAKE_APP_SERVER_RECORD = appRecord;
const codex = await startCodexSideChatRunner(
  { provider: 'codex', sessionId: 'parent-thread', cwd: repo, model: 'gpt-x', effort: 'medium', replay: 'REPLAYED' },
  { binPath: process.execPath, binArgsPrefix: [path.join(FIXTURES, 'fake-app-server.mjs')] },
);
const codexTurn = async (text: string) => {
  const { events, emit } = collect();
  const outcome = await codex.sendTurn(text, emit);
  return { events, outcome };
};
const c1 = await codexTurn('hello');
assert.equal(c1.outcome.text, 'echo: hello', 'notifications for other threads are ignored');
const appRequests = fs.readFileSync(appRecord, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
const fork = appRequests.find((entry) => entry.method === 'thread/fork').params;
assert.equal(fork.threadId, 'parent-thread');
assert.equal(fork.ephemeral, true);
assert.equal(fork.sandbox, 'read-only');
assert.equal(fork.approvalPolicy, 'never');
assert.equal(fork.model, 'gpt-x');
assert.equal(fs.realpathSync(fork.cwd), fs.realpathSync(repo));
assert.match(fork.developerInstructions, /reference only/);
const start = appRequests.find((entry) => entry.method === 'turn/start').params;
assert.equal(start.threadId, 'fork-thread');
assert.equal(start.effort, 'medium');
assert.ok(start.input[0].text.startsWith('REPLAYED'));
const c2 = await codexTurn('CMD please');
assert.deepEqual(c2.events.find((event) => event.type === 'tool_use'), { type: 'tool_use', tool: 'command', detail: 'cat notes.txt' });
const failed = await codexTurn('FAIL');
assert.equal(failed.outcome.error, 'model failed');
const codexSlow = codex.sendTurn('SLOW', () => {});
await sleep(80);
await codex.interrupt();
assert.equal((await codexSlow).interrupted, true);
assert.equal((await codexTurn('after')).outcome.text, 'echo: after');
codex.close();
assert.equal(codex.isAlive(), false);

await removeVerifierTempDir(tmp);
console.log('verify:session-side-chat passed');
process.exit(0);
