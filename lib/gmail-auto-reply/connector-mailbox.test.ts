// @ts-expect-error Bun supplies this module only to the fixture runner.
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { claudeConnectorArgs, parseConnectorTurn } from './connector-agent';
import { createConnectorMailbox, type ConnectorAgent, type ConnectorTask } from './connector-mailbox';
import { createGmailAutoReplyWorker } from './worker';

const account = 'owner@example.com';
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id, threadId: `t-${id}`, labels: ['INBOX'], from: 'Ann <ann@example.com>', subject: 'Price?',
  autoSubmitted: null, precedence: null, listId: null, listUnsubscribe: null, receivedAtMs: 5_000, body: 'How much?', ...extra,
});

function agent(answers: Partial<Record<ConnectorTask, unknown>>, calls: ConnectorTask[] = []): ConnectorAgent {
  return { run: async ({ task }) => { calls.push(task); return answers[task]; } };
}

test('a poll is one batched turn and message reads come from memory', async () => {
  const calls: ConnectorTask[] = [];
  const mailbox = createConnectorMailbox(agent({
    profile: { email: 'Owner@Example.com' },
    inbox: { account: 'Owner@Example.com', messages: [row('a'), row('b', { labels: ['INBOX', 'bad label!'] })] },
  }, calls), () => 10 * 60_000);
  expect(await mailbox.profile()).toMatchObject({ email: account, historyId: String(10 * 60_000), connectionRevision: 'connector' });
  const changes = await mailbox.history(String(1_000), account);
  expect(changes).toEqual({ historyId: String(8 * 60_000), messageIds: ['a', 'b'] });
  expect((await mailbox.message('b', account)).labels).toEqual(['INBOX']);
  expect((await mailbox.message('a', account)).headers).toEqual({ from: 'Ann <ann@example.com>', subject: 'Price?' });
  await expect(mailbox.message('missing', account)).rejects.toMatchObject({ code: 'message_not_found' });
  expect(calls).toEqual(['profile', 'inbox']);
});

test('agent output is validated and a foreign mailbox is refused', async () => {
  const bad = createConnectorMailbox(agent({ inbox: { account, messages: [row('../x')] }, profile: { email: 'not an email' } }));
  await expect(bad.history('1', account)).rejects.toMatchObject({ code: 'connector_invalid_output' });
  await expect(bad.profile()).rejects.toMatchObject({ code: 'gmail_disconnected' });
  const mailbox = createConnectorMailbox(agent({ profile: { email: account }, inbox: { account, messages: [] } }));
  await mailbox.profile();
  await expect(mailbox.history('1', 'other@example.com')).rejects.toMatchObject({ code: 'mailbox_changed' });
});

test('a reply is one send turn addressed from the parsed sender', async () => {
  let prompt = '';
  const mailbox = createConnectorMailbox({
    run: async (input) => {
      if (input.task === 'inbox') return { account, messages: [row('a'), row('x', { from: 'evil <a@b.c> <attacker@example.com>' })] };
      prompt = input.prompt;
      expect(input.task).toBe('send');
      return { sentId: 'sent-1' };
    },
  });
  await mailbox.history('1', account);
  let before = 0;
  const reply = await mailbox.reply({
    message: await mailbox.message('a', account), body: 'It is $25.', outboundMessageId: '<id>', expectedEmail: account,
    connectionRevision: 'connector', beforeSend: () => { before += 1; },
  });
  expect(reply).toEqual({ id: 'sent-1' });
  expect(before).toBe(1);
  expect(prompt).toContain('"to":"ann@example.com"');
  expect(prompt).toContain('"subject":"Re: Price?"');
  await expect(mailbox.reply({
    message: await mailbox.message('x', account), body: 'x', outboundMessageId: '<id>', expectedEmail: account,
    connectionRevision: 'connector', beforeSend: () => undefined,
  })).rejects.toMatchObject({ code: 'unsafe_reply' });
});

const call = (name: string, id = '1') => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name, input: {} }] } });
const output = (id = '1', error = false) => JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content: 'ok' }] } });
const result = (value: unknown) => JSON.stringify({ type: 'result', subtype: 'success', structured_output: value });
const read = (name: string) => [call(name), output()];

test('the CLI turn must really use the Gmail connector, and only within its task', () => {
  const lines = (...rows: string[]) => rows.join('\n');
  expect(parseConnectorTurn(lines(...read('mcp__claude_ai_Gmail__search_threads'), result({ ok: 1 })), 'inbox')).toEqual({ ok: 1 });
  // An answer with no Gmail call is the model's invention, even if it looks right.
  expect(() => parseConnectorTurn(result({ email: 'a@b.co' }), 'profile')).toThrow('gmail_connector_unavailable');
  expect(() => parseConnectorTurn(lines(call('mcp__claude_ai_Gmail__get_profile'), output('1', true), result({})), 'profile')).toThrow('gmail_connector_unavailable');
  const needsAuth = JSON.stringify({ type: 'system', subtype: 'init', mcp_servers: [{ name: 'claude.ai Gmail', status: 'needs-auth' }] });
  expect(() => parseConnectorTurn(lines(needsAuth, call('ToolSearch'), output(), result({ email: 'x@y.co' })), 'profile')).toThrow('gmail_connector_needs_auth');
  expect(parseConnectorTurn(lines(call('ToolSearch', 't'), output('t'), ...read('mcp__claude_ai_Gmail__get_profile'), result({ ok: 1 })), 'profile')).toEqual({ ok: 1 });
  expect(() => parseConnectorTurn(lines(...read('Bash'), result({})), 'inbox')).toThrow('connector_tool_rejected');
  // Reading turns cannot send, reply, draft or change anything.
  for (const tool of ['send_message', 'reply', 'forward', 'create_draft', 'trash_thread', 'label_message']) {
    expect(() => parseConnectorTurn(lines(...read(`mcp__claude_ai_Gmail__${tool}`), result({})), 'inbox')).toThrow('connector_tool_rejected');
  }
  expect(parseConnectorTurn(lines(...read('mcp__claude_ai_Gmail__list_labels'), result({ ok: 1 })), 'inbox')).toEqual({ ok: 1 });
  // A send turn makes exactly one reply, and nothing else beyond reading.
  expect(parseConnectorTurn(lines(...read('mcp__claude_ai_Gmail__reply'), result({ sentId: 's' })), 'send')).toEqual({ sentId: 's' });
  expect(() => parseConnectorTurn(lines(...read('mcp__claude_ai_Gmail__get_message'), result({ sentId: 's' })), 'send')).toThrow('connector_send_failed');
  expect(() => parseConnectorTurn(lines(call('mcp__claude_ai_Gmail__reply'), output('1', true), ...read('mcp__claude_ai_Gmail__get_message'), result({})), 'send')).toThrow('connector_send_failed');
  expect(() => parseConnectorTurn(lines(call('mcp__claude_ai_Gmail__reply', 'a'), output('a'), call('mcp__claude_ai_Gmail__reply', 'b'), output('b'), result({})), 'send')).toThrow('connector_tool_rejected');
  for (const tool of ['forward', 'create_draft', 'trash_message', 'mark_thread_spam']) {
    expect(() => parseConnectorTurn(lines(...read(`mcp__claude_ai_Gmail__${tool}`), result({})), 'send')).toThrow('connector_tool_rejected');
  }
  // The command line allows each turn its tools by name, and denies the rest.
  const arg = (args: string[], flag: string) => (args[args.indexOf(flag) + 1] ?? '').split(',');
  const base = { schema: {}, model: 'm', reasoning: 'low', settings: '{}' };
  const readArgs = claudeConnectorArgs('inbox', base);
  expect(arg(readArgs, '--allowedTools')).toContain('mcp__claude_ai_Gmail__search_threads');
  expect(arg(readArgs, '--allowedTools')).not.toContain('mcp__claude_ai_Gmail__reply');
  expect(arg(readArgs, '--disallowedTools')).toEqual(expect.arrayContaining(['mcp__claude_ai_Gmail__reply', 'mcp__claude_ai_Gmail__send_message']));
  const sendArgs = claudeConnectorArgs('send', base);
  expect(arg(sendArgs, '--allowedTools')).toContain('mcp__claude_ai_Gmail__reply');
  expect(arg(sendArgs, '--allowedTools')).not.toContain('mcp__claude_ai_Gmail__send_message');
  expect(arg(sendArgs, '--disallowedTools')).toEqual(expect.arrayContaining(['mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__forward']));
  expect(arg(sendArgs, '--disallowedTools')).not.toContain('mcp__claude_ai_Gmail__reply');
});

test('switching source resets the account and is refused while running', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cortex-gmail-source-'));
  try {
    const gmail = createConnectorMailbox(agent({ profile: { email: account }, inbox: { account, messages: [] } }));
    const worker = createGmailAutoReplyWorker({ statePath: join(dir, 'state.json'), gmail, classify: async () => ({ outcome: 'skip', reason: 'x' }) });
    expect((await worker.state()).source).toBe('google');
    await expect(worker.setSource('mail')).rejects.toMatchObject({ code: 'invalid_source' });
    expect((await worker.setSource('connector')).source).toBe('connector');
    expect((await worker.linkAccount(account, 'connector')).account).toBe(account);
    await worker.saveRules([{ id: 'r', text: 'Reply.' }]);
    await worker.enable();
    await expect(worker.setSource('google')).rejects.toMatchObject({ code: 'stop_before_switching' });
    await worker.stop();
    expect(await worker.setSource('google')).toMatchObject({ source: 'google', account: null });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('provider failures become stable codes', async () => {
  const { connectorFailure } = await import('./connector-agent');
  const { AiTraderInferenceError } = await import('../ai-trader-inference/errors');
  expect(connectorFailure(new AiTraderInferenceError('signed_out', 'x')).code).toBe('connector_provider_signed_out');
  expect(connectorFailure(new AiTraderInferenceError('timeout', 'x')).code).toBe('connector_timeout');
  expect(connectorFailure(new Error('boom')).code).toBe('connector_failed');
});

test('a Codex turn must use only Gmail app tools allowed for its task', async () => {
  const { parseCodexConnectorTurn } = await import('./connector-agent');
  const done = (item: Record<string, unknown>) => JSON.stringify({ type: 'item.completed', item });
  const tool = (name: string, server = 'codex_apps') => done({ type: 'mcp_tool_call', server, tool: name });
  const answer = (value: unknown) => done({ type: 'agent_message', text: JSON.stringify(value) });
  const end = JSON.stringify({ type: 'turn.completed' });
  expect(parseCodexConnectorTurn([tool('gmail_search_emails'), answer({ a: 1 }), end].join('\n'), 'inbox')).toEqual({ a: 1 });
  expect(() => parseCodexConnectorTurn([answer({}), end].join('\n'), 'inbox')).toThrow('gmail_connector_unavailable');
  expect(() => parseCodexConnectorTurn([tool('calendar_list'), answer({}), end].join('\n'), 'inbox')).toThrow('connector_tool_rejected');
  expect(() => parseCodexConnectorTurn([tool('gmail_send_email'), answer({}), end].join('\n'), 'inbox')).toThrow('connector_tool_rejected');
  expect(() => parseCodexConnectorTurn([tool('gmail_create_draft'), answer({}), end].join('\n'), 'send')).toThrow('connector_tool_rejected');
  expect(() => parseCodexConnectorTurn([tool('gmail_get_message'), answer({}), end].join('\n'), 'send')).toThrow('connector_send_failed');
  expect(() => parseCodexConnectorTurn([tool('gmail_send_email'), tool('gmail_send_email'), answer({}), end].join('\n'), 'send')).toThrow('connector_tool_rejected');
  expect(() => parseCodexConnectorTurn([done({ type: 'command_execution' }), answer({}), end].join('\n'), 'inbox')).toThrow('connector_tool_rejected');
  expect(parseCodexConnectorTurn([tool('gmail_send_email'), answer({ sentId: 'd' }), end].join('\n'), 'send')).toEqual({ sentId: 'd' });
});

test('a Codex warning item is ignored but a failed turn is not', async () => {
  const { parseCodexConnectorTurn } = await import('./connector-agent');
  const warning = JSON.stringify({ type: 'item.completed', item: { type: 'error', message: 'metadata missing' } });
  const tool = JSON.stringify({ type: 'item.completed', item: { type: 'mcp_tool_call', server: 'codex_apps', tool: 'gmail_get_profile' } });
  const answer = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: '{"email":"a@b.co"}' } });
  const end = JSON.stringify({ type: 'turn.completed' });
  expect(parseCodexConnectorTurn([warning, tool, answer, end].join('\n'), 'profile')).toEqual({ email: 'a@b.co' });
  expect(() => parseCodexConnectorTurn([warning, JSON.stringify({ type: 'turn.failed' })].join('\n'), 'profile')).toThrow('connector_failed');
});

test('the Codex turn keeps apps and the code-mode host on, and the rest off', async () => {
  const { codexConnectorArgs } = await import('./connector-agent');
  const args = codexConnectorArgs({ schemaPath: '/tmp/s.json', model: 'm', reasoning: 'low' }).join(' ');
  expect(args).toContain('features.apps=true');
  expect(args).toContain('apps._default.destructive_enabled=false');
  const sendArgs = codexConnectorArgs({ schemaPath: '/tmp/s.json', model: 'm', reasoning: 'low', task: 'send' }).join(' ');
  expect(sendArgs).toContain('apps._default.default_tools_approval_mode="approve"');
  expect(sendArgs).toContain('apps._default.destructive_enabled=true');
  expect(args).not.toContain('approval_mode');
  expect(args).not.toContain('features.code_mode_host=false');
  expect(args).toContain('features.shell_tool=false');
  expect(args).toContain('mcp_servers={}');
});

test('the account remembers the provider it was linked through', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cortex-gmail-linked-'));
  try {
    const gmail = createConnectorMailbox(agent({ profile: { email: account }, inbox: { account, messages: [] } }));
    const worker = createGmailAutoReplyWorker({ statePath: join(dir, 'state.json'), gmail, classify: async () => ({ outcome: 'skip', reason: 'x' }) });
    await worker.setSource('connector');
    expect((await worker.linkAccount(account, 'connector', 'codex')).connectorProvider).toBe('codex');
    expect((await worker.state()).connectorProvider).toBe('codex');
    await worker.setSource('google');
    expect((await worker.state()).connectorProvider).toBeNull();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an inbox turn doubles as the profile check, and reset forces a fresh one', async () => {
  const calls: ConnectorTask[] = [];
  let clock = 0;
  const mailbox = createConnectorMailbox(agent({ profile: { email: account }, inbox: { account, messages: [row('a')] } }, calls), () => clock);
  await mailbox.profile();                       // enable: no inbox yet, so a real profile turn
  await mailbox.history('1', account);           // tick 1
  clock += 3 * 60_000;
  await mailbox.profile();                       // tick 2: answered by the last inbox turn
  await mailbox.history('1', account);
  expect(calls).toEqual(['profile', 'inbox', 'inbox']);
  clock += 11 * 60_000;                          // a stale answer is not trusted
  await mailbox.profile();
  expect(calls).toEqual(['profile', 'inbox', 'inbox', 'profile']);
  mailbox.reset();
  await mailbox.profile();
  expect(calls.filter((task) => task === 'profile').length).toBe(3);
  await expect(mailbox.message('a', account)).rejects.toMatchObject({ code: 'message_not_found' });
});

test('an inbox turn from another mailbox is refused before any message is returned', async () => {
  const mailbox = createConnectorMailbox(agent({ inbox: { account: 'other@example.com', messages: [row('a')] } }));
  await expect(mailbox.history('1', account)).rejects.toMatchObject({ code: 'mailbox_changed' });
  await expect(mailbox.message('a', account)).rejects.toMatchObject({ code: 'message_not_found' });
  const silent = createConnectorMailbox(agent({ inbox: { messages: [row('a')] } }));
  await expect(silent.history('1', account)).rejects.toMatchObject({ code: 'gmail_disconnected' });
});
