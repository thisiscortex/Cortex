// Pure-module proof for the auto-reply guards: the per-contact reply cap that
// stops two bots answering each other, the batcher that turns quick messages
// into one turn, the Claude args that carry the persona on resume, and the
// engine timeout that frees a contact's queue when a CLI hangs. Nothing here
// touches the user's state, a messenger account or a real provider CLI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createReplyLimiter, createMessageBatcher } = require('../bot/shared/reply-guard.js');
const { buildClaudeArgs, createEngine } = require('../bot/shared/engine.js');

let passed = 0;
const check = (name: string, run: () => void | Promise<void>) => Promise.resolve(run()).then(() => { passed += 1; console.log(`ok - ${name}`); });

await check('reply limiter caps per contact and recovers after the window', () => {
  let now = 0;
  const limiter = createReplyLimiter({ max: 3, windowMs: 1000, now: () => now });
  for (let i = 0; i < 3; i += 1) assert.equal(limiter.tryAcquire('a').ok, true);
  const first = limiter.tryAcquire('a');
  assert.equal(first.ok, false); assert.equal(first.firstBlock, true); assert.equal(first.retryInMs, 1000);
  assert.equal(limiter.tryAcquire('a').firstBlock, false, 'a refusal is reported once per run');
  assert.equal(limiter.tryAcquire('b').ok, true, 'other contacts are independent');
  now = 1000;
  assert.equal(limiter.tryAcquire('a').ok, true, 'old replies leave the window');
  for (const bad of [0, -1, Number.NaN]) assert.equal(createReplyLimiter({ max: bad }).limit, 12, String(bad));
});

await check("reply limiter follows the owner's current setting per call", () => {
  let now = 0;
  const limiter = createReplyLimiter({ now: () => now });
  for (let i = 0; i < 2; i += 1) assert.equal(limiter.tryAcquire('a', { max: 2, windowMs: 60_000 }).ok, true);
  const refused = limiter.tryAcquire('a', { max: 2, windowMs: 60_000 });
  assert.equal(refused.ok, false); assert.equal(refused.max, 2); assert.equal(refused.windowMs, 60_000);
  assert.equal(limiter.tryAcquire('a', { max: 5, windowMs: 60_000 }).ok, true, 'raising the cap applies at once');
  now = 30_000;
  assert.equal(limiter.tryAcquire('a', { max: 3, windowMs: 10_000 }).ok, true, 'a shorter window forgets older replies');
});

await check('reply limit settings: shared bounds, worker reader and defaults agree', async () => {
  const limit = await import('../lib/messengers/reply-limit');
  assert.equal(limit.normalizeReplyLimit('maxReplies', 5), 5);
  for (const bad of [0, 101, 2.5, '7', null, undefined]) assert.equal(limit.normalizeReplyLimit('maxReplies', bad), limit.DEFAULT_MAX_REPLIES, String(bad));
  assert.equal(limit.normalizeReplyLimit('windowMinutes', 1440), 1440);
  assert.equal(limit.normalizeReplyLimit('windowMinutes', 1441), limit.DEFAULT_REPLY_WINDOW_MINUTES);
  assert.equal(limit.isValidReplyLimit('maxReplies', 100), true); assert.equal(limit.isValidReplyLimit('maxReplies', 0), false);

  const { createSettingsReader, readReplyLimit } = require('../bot/shared/settings.js');
  const worker = (settings: Record<string, unknown>) => readReplyLimit(settings, 'whatsappMaxReplies', 'whatsappReplyWindowMinutes');
  assert.deepEqual(worker({}), { max: limit.DEFAULT_MAX_REPLIES, windowMs: limit.DEFAULT_REPLY_WINDOW_MINUTES * 60_000 });
  for (const [max, minutes] of [[1, 1], [100, 1440], [0, 0], [101, 1441], [3.5, 'x']] as const) {
    assert.deepEqual(worker({ whatsappMaxReplies: max, whatsappReplyWindowMinutes: minutes }), {
      max: limit.normalizeReplyLimit('maxReplies', max),
      windowMs: limit.normalizeReplyLimit('windowMinutes', minutes) * 60_000,
    }, `worker and UI agree on ${max}/${minutes}`);
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reply-limit-'));
  const settingsFile = path.join(root, 'settings.json');
  const reader = createSettingsReader({
    settingsFile, sessionsFile: path.join(root, 's.json'), promptKey: 'p', providersKey: 'telegramAutoReplyProviders', defaultPrompt: 'd',
    maxRepliesKey: 'telegramMaxReplies', replyWindowKey: 'telegramReplyWindowMinutes',
  });
  fs.writeFileSync(settingsFile, JSON.stringify({ telegramMaxReplies: 4, telegramReplyWindowMinutes: 30, whatsappMaxReplies: 99 }));
  assert.deepEqual(reader.loadSettings().replyLimit, { max: 4, windowMs: 1_800_000 }, 'each messenger reads its own keys');
  fs.writeFileSync(settingsFile, '{ broken');
  assert.deepEqual(reader.loadSettings().replyLimit, worker({}), 'unreadable settings keep the default cap, never no cap');
  fs.rmSync(root, { recursive: true, force: true });
});

await check('batcher merges quick messages and caps the wait', async () => {
  const flushed: Array<[string, string[]]> = [];
  const batcher = createMessageBatcher({ delayMs: 40, maxWaitMs: 100, onFlush: (key: string, items: string[]) => { flushed.push([key, items]); } });
  batcher.push('a', 'one'); batcher.push('b', 'x');
  await new Promise((r) => setTimeout(r, 20));
  batcher.push('a', 'two');
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(flushed.sort(), [['a', ['one', 'two']], ['b', ['x']]]);
  flushed.length = 0;
  for (let i = 0; i < 6; i += 1) { batcher.push('c', String(i)); await new Promise((r) => setTimeout(r, 25)); }
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(flushed.length >= 2, 'a steady stream still flushes by the max wait');
  assert.deepEqual(flushed.flatMap(([, items]) => items), ['0', '1', '2', '3', '4', '5'], 'nothing is lost or reordered');
  assert.equal(batcher.size(), 0);
});

await check('batcher with delay 0 answers each message at once', async () => {
  const seen: string[][] = [];
  const batcher = createMessageBatcher({ delayMs: 0, onFlush: (_key: string, items: string[]) => { seen.push(items); } });
  batcher.push('a', '1'); batcher.push('a', '2');
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(seen, [['1'], ['2']]);
});

await check('Claude args carry the persona on new and resumed turns', () => {
  assert.deepEqual(buildClaudeArgs({ existingSessionId: null, systemPrompt: 'P', message: 'hi', snapshotFlag: true }),
    ['--system-prompt', 'P', '-p', 'hi', '--output-format', 'json']);
  assert.deepEqual(buildClaudeArgs({ existingSessionId: 's1', systemPrompt: 'P', message: 'hi', snapshotFlag: true }),
    ['--resume', 's1', '--system-prompt', 'P', '--system-prompt-snapshot', 'off', '-p', 'hi', '--output-format', 'json']);
  assert.deepEqual(buildClaudeArgs({ existingSessionId: 's1', systemPrompt: 'P', message: 'hi', snapshotFlag: false }),
    ['--resume', 's1', '--system-prompt', 'P', '-p', 'hi', '--output-format', 'json'], 'older CLIs never see the unknown flag');
});

await check('a hung Claude turn times out and the next turn for that contact still runs', async () => {
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoreply-guard-'));
  const fake = path.join(dir, 'claude');
  // --help is quick; a prompt containing "hang" never answers; anything else replies.
  fs.writeFileSync(fake, `#!/bin/sh
case "$*" in *--help*) echo "--system-prompt"; exit 0;; esac
case "$*" in *hang*) exec sleep 30;; esac
echo '{"session_id":"s1","result":"pong"}'
`, { mode: 0o755 });
  const saved: unknown[] = [];
  const events: string[] = [];
  const engine = createEngine({
    root: dir, cwd: dir, claudeBin: fake, codexBin: fake, codexTimeoutMs: 1500, claudeTimeoutMs: 1500,
    sessions: { loadSessions: () => ({}), saveSession: (_k: string, entry: unknown) => saved.push(entry) },
    logEvent: (type: string) => events.push(type),
  });
  const settings = { defaultProvider: 'claude', systemPrompt: 'P' };
  const started = Date.now();
  const hung = engine.askEngine('a', 'A', 'hang', settings, 'claude');
  const next = engine.askEngine('a', 'A', 'ping', settings, 'claude');
  await assert.rejects(hung, /Claude timed out/);
  assert.equal(await next, 'pong', 'the queue is released after the timeout');
  assert.ok(Date.now() - started < 5000, 'bounded by the timeout, not the hung CLI');
  assert.ok(events.includes('engine_timeout'));
  assert.equal(saved.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

await check('isolation: contacts get a plain chat, the accountant only its own folder, full access keeps the old sandbox', () => {
  const { codexIsolationArgs, claudeIsolation, readCarriedCodexConfig } = require('../bot/shared/isolation.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iso-'));
  const configFile = path.join(dir, 'config.toml');
  fs.writeFileSync(configFile, 'model = "gpt-x"\nmodel_reasoning_effort = "high" # note\nservice_tier = "bad value; rm"\n[mcp_servers.secret]\nmodel = "nested"\n');
  assert.deepEqual(readCarriedCodexConfig(configFile), ['-c', 'model="gpt-x"', '-c', 'model_reasoning_effort="high"'], 'only plain top-level keys are carried');
  assert.deepEqual(readCarriedCodexConfig(path.join(dir, 'missing.toml')), []);

  assert.deepEqual(codexIsolationArgs({ fullAccess: true, mode: 'chat', codexBin: '/x/codex' }), ['--sandbox', 'workspace-write']);
  const chat = codexIsolationArgs({ fullAccess: false, mode: 'chat', codexBin: '/x/codex', platform: 'darwin', configFile });
  assert.ok(chat.includes('--ignore-user-config') && !chat.includes('--sandbox'), 'owner config (MCP, plugins) is not loaded');
  for (const feature of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'browser_use', 'computer_use', 'multi_agent', 'memories']) {
    assert.ok(chat.includes(feature), feature);
  }
  const profile = chat.find((arg: string) => arg.startsWith('permissions.cortex_autoreply.filesystem='));
  assert.match(profile, /":project_roots"=\{"\."="read"\}/);
  assert.ok(!profile.includes(`"${os.homedir()}"`), 'the home directory is never readable');
  const workspace = codexIsolationArgs({ fullAccess: false, mode: 'workspace', codexBin: '/x/codex', platform: 'linux', configFile });
  assert.ok(!workspace.includes('shell_tool'), 'the accountant keeps its shell, inside its folder');
  assert.match(workspace.find((arg: string) => arg.startsWith('permissions.')), /":project_roots"=\{"\."="write"\}/);
  const win = codexIsolationArgs({ fullAccess: false, mode: 'chat', codexBin: 'C:\\codex.exe', platform: 'win32', configFile });
  assert.deepEqual(win.slice(-2), ['--sandbox', 'read-only']);
  const winAccountant = codexIsolationArgs({ fullAccess: false, mode: 'workspace', codexBin: 'C:\\codex.exe', platform: 'win32', configFile });
  assert.deepEqual(winAccountant.slice(-2), ['--sandbox', 'read-only']);
  assert.ok(winAccountant.includes('shell_tool') && winAccountant.includes('unified_exec'), 'Windows Accountant fails closed without a filesystem read profile');

  const all = () => true;
  const claudeChat = claudeIsolation({ fullAccess: false, mode: 'chat', supports: all });
  assert.equal(claudeChat.args[claudeChat.args.indexOf('--tools') + 1], '', 'no tools at all');
  assert.ok(claudeChat.args.includes('--restricted') && claudeChat.args.includes('--strict-mcp-config'));
  assert.deepEqual(claudeChat.env, { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1' });
  const claudeBooks = claudeIsolation({ fullAccess: false, mode: 'workspace', supports: all });
  assert.equal(claudeBooks.args[claudeBooks.args.indexOf('--tools') + 1], 'Read,Write,Edit,Grep,Glob');
  assert.equal(claudeBooks.degraded, false);
  assert.equal(claudeIsolation({ fullAccess: false, mode: 'workspace', supports: () => false }).degraded, true, 'an old CLI is reported, not hidden');
  assert.deepEqual(claudeIsolation({ fullAccess: true, mode: 'chat', supports: all }), { args: [], env: {}, degraded: false });
  fs.rmSync(dir, { recursive: true, force: true });
});

await check('legacy full access is always ignored and Local is never an auto-reply provider', () => {
  const { createSettingsReader } = require('../bot/shared/settings.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'full-access-'));
  const settingsFile = path.join(root, 'settings.json');
  const reader = createSettingsReader({
    settingsFile, sessionsFile: path.join(root, 's.json'), promptKey: 'p', providersKey: 'telegramAutoReplyProviders', defaultPrompt: 'd',
    fullAccessKey: 'telegramAutoReplyFullAccess',
  });
  for (const value of [undefined, 'true', 1, false]) {
    fs.writeFileSync(settingsFile, JSON.stringify({ telegramAutoReplyFullAccess: value, whatsappAutoReplyFullAccess: true }));
    assert.equal(reader.loadSettings().fullAccess, false, String(value));
  }
  fs.writeFileSync(settingsFile, '{ broken');
  assert.equal(reader.loadSettings().fullAccess, false);
  const local = { telegramAutoReplyProviders: { local: true }, defaultProvider: 'local' };
  fs.writeFileSync(settingsFile, JSON.stringify(local));
  const events: string[] = [];
  assert.equal(reader.resolveProvider('telegram:1', reader.loadSettings(), (_t: string, data: { reason?: string }) => events.push(data.reason || '')), null);
  assert.deepEqual(events, []);
  fs.writeFileSync(settingsFile, JSON.stringify({ ...local, telegramAutoReplyFullAccess: true }));
  assert.equal(reader.resolveProvider('telegram:1', reader.loadSettings()), null);
  fs.rmSync(root, { recursive: true, force: true });
});

await check('each contact pins every qualified WhatsApp provider independently of the account default', () => {
  const { createSettingsReader } = require('../bot/shared/settings.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'contact-provider-'));
  const settingsFile = path.join(root, 'settings.json');
  const sessionsFile = path.join(root, 'sessions.json');
  fs.writeFileSync(settingsFile, JSON.stringify({
    defaultProvider: 'claude',
    autoReplyProviders: { claude: true, codex: false, grok: false, antigravity: false, meta: false, local: false },
  }));
  fs.writeFileSync(sessionsFile, JSON.stringify({
    '1@c.us': { sessionId: 'claude-1', provider: 'claude', name: 'One' },
    '2@c.us': { sessionId: 'codex-2', provider: 'codex', name: 'Two' },
    '3@c.us': { sessionId: null, provider: 'codex', name: 'Three' },
    '4@c.us': { sessionId: 'grok-4', provider: 'grok', name: 'Four' },
    '5@c.us': { sessionId: 'agy-5', provider: 'antigravity', name: 'Five' },
    '6@c.us': { sessionId: 'muse-6', provider: 'meta', name: 'Six' },
  }));
  const reader = createSettingsReader({
    settingsFile, sessionsFile, promptKey: 'p', providersKey: 'autoReplyProviders', defaultPrompt: 'd',
  });
  const settings = reader.loadSettings();
  assert.equal(reader.resolveProvider('1@c.us', settings), 'claude');
  assert.equal(reader.resolveProvider('2@c.us', settings), 'codex');
  assert.equal(reader.resolveProvider('3@c.us', settings), 'codex');
  assert.equal(reader.resolveProvider('4@c.us', settings), 'grok');
  assert.equal(reader.resolveProvider('5@c.us', settings), 'antigravity');
  assert.equal(reader.resolveProvider('6@c.us', settings), 'meta');
  assert.equal(reader.resolveProvider('7@c.us', settings), 'claude');
  fs.rmSync(root, { recursive: true, force: true });
});

await check('the accountant runs each group in its own folder with the isolation flags', async () => {
  if (process.platform === 'win32') return;
  const { createCompanyEngine } = require('../bot/accountant/engine.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'accountant-iso-'));
  const argsFile = path.join(dir, 'args.txt');
  const fake = path.join(dir, 'codex');
  fs.writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n' "$PWD" "$@" > "${argsFile}"\ncat >/dev/null\necho '{"thread_id":"t1","text":"NO_REPLY"}'\n`, { mode: 0o755 });
  const workdir = path.join(dir, 'companies', 'acme');
  fs.mkdirSync(workdir, { recursive: true });
  const engine = createCompanyEngine({ root: dir, sessionsFile: path.join(dir, 's.json'), claudeBin: fake, codexBin: fake });
  const company = { slug: 'acme', groupId: 'g@g.us', companyName: 'Acme', workdir, agentsPath: path.join(workdir, 'AGENTS.md') };
  assert.equal(await engine.askCompanyEngine(company, 'hi', { defaultProvider: 'codex' }), 'NO_REPLY');
  let seen = fs.readFileSync(argsFile, 'utf8').split('\n');
  assert.equal(fs.realpathSync(seen[0]), fs.realpathSync(workdir), 'the turn runs in the company folder');
  assert.ok(seen.includes('--ignore-user-config') && !seen.includes('workspace-write'));
  assert.ok(seen.some((arg) => arg.includes('":project_roots"={"."="write"}')));
  await engine.askCompanyEngine(company, 'hi', { defaultProvider: 'codex', fullAccess: true });
  seen = fs.readFileSync(argsFile, 'utf8').split('\n');
  assert.ok(seen.includes('--ignore-user-config') && !seen.includes('workspace-write'), 'legacy full access cannot disable isolation');

  const sessionsFile = path.join(dir, 's.json');
  fs.writeFileSync(sessionsFile, JSON.stringify({ [company.groupId]: { provider: 'codex', sessionId: 'old-session' } }));
  await engine.askCompanyEngine(company, 'hi', { defaultProvider: 'codex' });
  seen = fs.readFileSync(argsFile, 'utf8').split('\n');
  assert.equal(seen[seen.indexOf('resume') + 1], 'old-session');
  fs.writeFileSync(sessionsFile, JSON.stringify({
    [company.groupId]: { provider: 'codex', sessionId: null, previousCompanySession: { provider: 'codex', sessionId: 'old-session' } },
  }));
  await engine.askCompanyEngine(company, 'next group message', { defaultProvider: 'codex' });
  seen = fs.readFileSync(argsFile, 'utf8').split('\n');
  assert.ok(!seen.includes('resume') && !seen.includes('old-session'), 'the next turn starts fresh after reset');

  const oldClaude = path.join(dir, 'old-claude');
  fs.writeFileSync(oldClaude, '#!/bin/sh\n[ "$1" = "--help" ] && exit 0\nexit 99\n', { mode: 0o755 });
  const guarded = createCompanyEngine({ root: dir, sessionsFile: path.join(dir, 's.json'), claudeBin: oldClaude, codexBin: fake });
  await assert.rejects(guarded.askCompanyEngine({ ...company, provider: 'claude' }, 'hi'), /requires a Claude CLI with restricted mode/);
  fs.rmSync(dir, { recursive: true, force: true });
});

await check('contact folders: own persona, shared knowledge, and reads only when there are files', async () => {
  const { createContactSpace, contactFolderName } = require('../bot/shared/contact-space.js');
  const hostSide = await import('../lib/messengers/contact-space');
  for (const [key, phone] of [['84901234567@c.us', ''], ['123456@lid', ''], ['123456@lid', '84983520104'], ['telegram:42', ''], ['telegram:42', '+84 90'], ['../x', ''], ['...', '']]) {
    assert.equal(contactFolderName(key, phone), hostSide.contactFolderName(key, phone), `worker and panel agree on ${key}/${phone}`);
  }
  assert.equal(contactFolderName('84901234567@c.us'), 'ar_whatsapp_84901234567');
  assert.equal(contactFolderName('123456@lid', '84983520104'), 'ar_whatsapp_84983520104', 'an @lid contact is named by its phone');
  assert.equal(contactFolderName('123456@lid'), 'ar_whatsapp_lid_123456');
  assert.equal(contactFolderName('telegram:42'), 'ar_telegram_42');
  assert.ok(!contactFolderName('../../etc').includes('/'));
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'space-'));
  const space = createContactSpace({ cwd });
  let turn = space.forContact('1@c.us', 'SHARED');
  assert.equal(turn.dir, path.join(cwd, 'contacts', 'ar_whatsapp_1'));
  // An older folder moves to the phone-named one with its persona and files.
  fs.mkdirSync(path.join(cwd, 'contacts', '77_lid'));
  fs.writeFileSync(path.join(cwd, 'contacts', '77_lid', 'PERSONA.md'), 'KEPT');
  const moved = space.forContact('77@lid', 'SHARED', { phone: '84900000077' });
  assert.equal(moved.dir, path.join(cwd, 'contacts', 'ar_whatsapp_84900000077'));
  assert.equal(moved.systemPrompt, 'KEPT');
  assert.ok(!fs.existsSync(path.join(cwd, 'contacts', '77_lid')));
  assert.equal(turn.systemPrompt, 'SHARED');
  assert.equal(turn.canRead, false, 'no files: no read tools at all');
  fs.writeFileSync(path.join(turn.dir, 'AGENTS.md'), 'generated');
  fs.writeFileSync(path.join(turn.dir, 'PERSONA.md'), 'OWN PERSONA\n');
  turn = space.forContact('1@c.us', 'SHARED');
  assert.equal(turn.systemPrompt, 'OWN PERSONA', 'persona and generated files are not reference files');
  assert.equal(turn.canRead, false);
  fs.mkdirSync(path.join(turn.dir, 'docs'));
  fs.writeFileSync(path.join(turn.dir, 'docs', 'price.txt'), '1');
  turn = space.forContact('1@c.us', 'SHARED');
  assert.ok(turn.canRead && turn.systemPrompt.startsWith('OWN PERSONA') && turn.systemPrompt.includes(turn.dir));
  assert.deepEqual(turn.readDirs, [], 'an empty knowledge folder is not offered');
  fs.writeFileSync(path.join(space.knowledgeDir, 'faq.md'), 'q');
  const other = space.forContact('2@c.us', 'SHARED');
  assert.deepEqual(other.readDirs, [space.knowledgeDir]);
  assert.ok(other.canRead && other.systemPrompt.startsWith('SHARED') && !other.systemPrompt.includes(turn.dir), 'one contact is never told about another folder');
  fs.rmSync(cwd, { recursive: true, force: true });
});

await check('read access: Codex gets a read-only shell for those folders, Claude Read/Grep/Glob', () => {
  const { codexIsolationArgs, claudeIsolation } = require('../bot/shared/isolation.js');
  const readDirs = ['/state/knowledge'];
  const codex = codexIsolationArgs({ fullAccess: false, mode: 'chat', codexBin: '/x/codex', platform: 'darwin', readDirs, canRead: true });
  assert.ok(!codex.includes('shell_tool'), 'the shell stays for reading');
  const profile = codex.find((arg: string) => arg.startsWith('permissions.'));
  assert.match(profile, /"\/state\/knowledge"="read"/);
  assert.match(profile, /":project_roots"=\{"\."="read"\}/);
  assert.match(profile, /"\/tmp"="none"/);
  assert.ok(codexIsolationArgs({ fullAccess: false, mode: 'chat', codexBin: 'codex.exe', platform: 'win32', readDirs, canRead: true }).includes('shell_tool'),
    'Windows has no read profile, so no shell');
  const claude = claudeIsolation({ fullAccess: false, mode: 'chat', supports: () => true, readDirs, canRead: true });
  assert.equal(claude.args[claude.args.indexOf('--tools') + 1], 'Read,Grep,Glob');
  assert.equal(claude.args[claude.args.indexOf('--add-dir') + 1], '/state/knowledge');
  const old = claudeIsolation({ fullAccess: false, mode: 'chat', supports: () => false, readDirs, canRead: true });
  assert.equal(old.args[old.args.indexOf('--tools') + 1], '', 'without --restricted the reads are dropped, not left unconfined');
  assert.equal(old.degraded, true);
});

await check('a contact turn runs in its folder; a Claude session from the shared folder restarts; CLI errors are never sent', async () => {
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contact-turn-'));
  const fake = path.join(dir, 'claude');
  fs.writeFileSync(fake, `#!/bin/sh
case "$*" in *--help*) echo "--restricted --strict-mcp-config"; exit 0;; esac
echo "$PWD" >> "${path.join(dir, 'cwds.txt')}"
case "$*" in *--resume\\ old*) echo '{"is_error":true,"result":"No conversation found with session ID: old"}'; exit 1;; esac
case "$*" in *autherr*) echo '{"is_error":true,"result":"Failed to authenticate"}'; exit 0;; esac
echo '{"session_id":"new","result":"hello"}'
`, { mode: 0o755 });
  const store: Record<string, unknown> = { '9@c.us': { sessionId: 'old', provider: 'claude', name: 'N' } };
  const events: string[] = [];
  const engine = createEngine({
    root: dir, cwd: dir, claudeBin: fake, codexBin: fake,
    sessions: { loadSessions: () => store, saveSession: (k: string, e: unknown) => { store[k] = e; } },
    logEvent: (type: string) => events.push(type),
  });
  const settings = { defaultProvider: 'claude', systemPrompt: 'P' };
  assert.equal(await engine.askEngine('9@c.us', 'N', 'hi', settings, 'claude'), 'hello');
  assert.ok(events.includes('session_restarted'));
  assert.equal((store['9@c.us'] as { sessionId: string }).sessionId, 'new');
  const cwds = fs.readFileSync(path.join(dir, 'cwds.txt'), 'utf8').trim().split('\n');
  assert.ok(cwds.every((cwd) => fs.realpathSync(cwd) === fs.realpathSync(path.join(dir, 'contacts', 'ar_whatsapp_n_9'))));
  await assert.rejects(engine.askEngine('8@c.us', 'M', 'autherr', settings, 'claude'), /Claude returned an error/);
  fs.rmSync(dir, { recursive: true, force: true });
});

await check('a Codex session started in another folder is not resumed after the contact folder moved', async () => {
  if (process.platform === 'win32') return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-moved-'));
  const codexHome = path.join(dir, 'codex-home');
  const day = path.join(codexHome, 'sessions', '2026', '11', '19');
  fs.mkdirSync(day, { recursive: true });
  const rollout = (id: string, cwd: string) => fs.writeFileSync(path.join(day, `rollout-2026-11-19T00-00-00-${id}.jsonl`), `${JSON.stringify({ type: 'session_meta', payload: { id, cwd } })}\n`);
  rollout('moved-1', path.join(dir, 'contacts', '9_c.us'));
  rollout('here-1', path.join(dir, 'contacts', 'ar_whatsapp_m_8'));
  const fake = path.join(dir, 'codex');
  fs.writeFileSync(fake, `#!/bin/sh
echo "$*" >> "${path.join(dir, 'args.txt')}"
out=""; prev=""
for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done
printf 'hi' > "$out"
echo '{"type":"thread.started","thread_id":"fresh-1"}'
`, { mode: 0o755 });
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = codexHome;
  try {
    const store: Record<string, unknown> = {
      '9@c.us': { sessionId: 'moved-1', provider: 'codex', name: 'N' },
      '8@c.us': { sessionId: 'here-1', provider: 'codex', name: 'M' },
    };
    const events: Array<{ type: string; reason?: string }> = [];
    const engine = createEngine({
      root: dir, cwd: dir, claudeBin: fake, codexBin: fake,
      sessions: { loadSessions: () => store, saveSession: (k: string, e: unknown) => { store[k] = e; } },
      logEvent: (type: string, data: { reason?: string } = {}) => events.push({ type, reason: data.reason }),
    });
    const settings = { defaultProvider: 'codex', systemPrompt: 'P' };
    assert.equal(await engine.askEngine('9@c.us', 'N', 'hi', settings, 'codex'), 'hi');
    assert.equal(await engine.askEngine('8@c.us', 'M', 'hi', settings, 'codex'), 'hi');
    const args = fs.readFileSync(path.join(dir, 'args.txt'), 'utf8').trim().split('\n');
    assert.ok(!args[0].includes('resume'), 'the moved session starts over in the new folder');
    assert.ok(args[1].includes('resume here-1'), 'a session started in the current folder resumes');
    assert.deepEqual(events.filter((e) => e.type === 'session_restarted').map((e) => e.reason), ['contact_folder_moved']);
    assert.equal((store['9@c.us'] as { sessionId: string }).sessionId, 'fresh-1');
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

await check('contact folders carry the name once: ar_<platform>_<name>_<phone or id>, found again by the id', async () => {
  const { createContactSpace, contactFolderName, findContactFolder, nameSlug } = require('../bot/shared/contact-space.js');
  const hostSide = await import('../lib/messengers/contact-space');
  for (const [key, phone, name] of [['84901234567@c.us', '', 'Alice Müller'], ['1@lid', '84900000001', 'Zoë Na 🌸'], ['1@lid', '', 'x'], ['telegram:42', '', 'alexdoe0001'], ['telegram:42', '', '12345'], ['5@c.us', '', '!!!']]) {
    assert.equal(contactFolderName(key, phone, name), hostSide.contactFolderName(key, phone, name), `worker and panel agree on ${key}/${phone}/${name}`);
  }
  assert.equal(contactFolderName('84901234567@c.us', '', 'Alice Müller'), 'ar_whatsapp_alice_muller_84901234567');
  assert.equal(contactFolderName('telegram:42', '', '12345'), 'ar_telegram_42', 'a digits-only name would read as the id');
  assert.equal(nameSlug('../../etc'), 'etc');
  const folders = ['ar_whatsapp_bob_lid_123', 'ar_whatsapp_shop_84123', 'ar_telegram_phone_42', 'ar_whatsapp_lan_123'];
  assert.equal(findContactFolder.length, 3);
  assert.equal(hostSide.findContactFolder(folders, '123@c.us'), 'ar_whatsapp_lan_123', 'an @lid folder or a longer number never matches');
  assert.equal(hostSide.findContactFolder(folders, '123@lid'), 'ar_whatsapp_bob_lid_123');
  assert.equal(hostSide.findContactFolder(folders, 'telegram:42'), null, 'a prepared-by-phone folder is not a contact');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'named-'));
  const space = createContactSpace({ cwd });
  const first = space.forContact('84900000009@c.us', 'SHARED', { name: 'Lan' });
  assert.equal(path.basename(first.dir), 'ar_whatsapp_lan_84900000009');
  const renamed = space.forContact('84900000009@c.us', 'SHARED', { name: 'Lan Nguyen' });
  assert.equal(renamed.dir, first.dir, 'a later display name never moves the folder');
  fs.mkdirSync(path.join(cwd, 'contacts', 'ar_whatsapp_84900000010'));
  fs.writeFileSync(path.join(cwd, 'contacts', 'ar_whatsapp_84900000010', 'PERSONA.md'), 'PREP');
  const prepared = space.forContact('84900000010@c.us', 'SHARED', { name: 'Minh' });
  assert.equal(path.basename(prepared.dir), 'ar_whatsapp_minh_84900000010', 'a folder prepared by phone takes the name once');
  assert.equal(prepared.systemPrompt, 'PREP');
  fs.mkdirSync(path.join(cwd, 'contacts', 'ar_whatsapp_na_lid_77'));
  const resolved = space.forContact('77@lid', 'SHARED', { phone: '84900000077', name: 'Na' });
  assert.equal(path.basename(resolved.dir), 'ar_whatsapp_na_84900000077', 'a named @lid folder follows once the phone is known');
  assert.ok(!fs.existsSync(path.join(cwd, 'contacts', 'ar_whatsapp_na_lid_77')));
  fs.rmSync(cwd, { recursive: true, force: true });
});

await check('Telegram contacts added ahead of time: looked up, or linked on the first message by phone, then username', async () => {
  const { createContactSpace, pendingFolderNames } = require('../bot/shared/contact-space.js');
  assert.deepEqual(pendingFolderNames({ phone: '+84 90 1234567', username: '@Bob_Shop' }), ['ar_telegram_phone_84901234567', 'ar_telegram_user_bob_shop']);
  assert.deepEqual(pendingFolderNames({ phone: '12', username: '../x' }), [], 'nothing unsafe or too short');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-space-'));
  const space = createContactSpace({ cwd });
  for (const name of ['ar_telegram_phone_84901234567', 'ar_telegram_user_bob_shop']) {
    fs.mkdirSync(path.join(cwd, 'contacts', name), { recursive: true });
    fs.writeFileSync(path.join(cwd, 'contacts', name, 'PERSONA.md'), name);
  }
  const turn = space.forContact('telegram:42', 'SHARED', { pending: pendingFolderNames({ phone: '84901234567', username: 'bob_shop' }) });
  assert.equal(turn.dir, path.join(cwd, 'contacts', 'ar_telegram_42'));
  assert.equal(turn.systemPrompt, 'ar_telegram_phone_84901234567', 'the phone folder wins over the username folder');
  const again = space.forContact('telegram:42', 'SHARED', { pending: pendingFolderNames({ username: 'bob_shop' }) });
  assert.equal(again.systemPrompt, 'ar_telegram_phone_84901234567', 'an existing id folder is never replaced');
  fs.rmSync(cwd, { recursive: true, force: true });

  // The panel side, in a child process so its state directory is a temp folder.
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-host-'));
  const probe = path.join(state, 'probe.ts');
  fs.writeFileSync(probe, `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const lib = await import(${JSON.stringify(path.resolve('lib/messengers/contact-space.ts'))});
const contacts = path.join(process.env.CORTEX_PROJECT_DIR!, 'telegram-autoreply', 'contacts');
assert.deepEqual(lib.parseTelegramContact('@Bob_Shop'), { kind: 'username', value: '@bob_shop' });
assert.deepEqual(lib.parseTelegramContact('123456789'), { kind: 'id', value: 'id:123456789' });
assert.deepEqual(lib.parseTelegramContact('id:123456789'), { kind: 'id', value: 'id:123456789' });
assert.equal(lib.parseTelegramContact('+84 90 123 4567').kind, 'phone');
assert.throws(() => lib.parseTelegramContact('hello world'));
const none = async () => ({ ok: false, code: 'not_found', error: 'x' });
assert.deepEqual(await lib.prepareContact('telegram', '+84901234567', none), { key: 'telegram-phone:84901234567', resolved: false });
assert.ok(fs.existsSync(path.join(contacts, 'ar_telegram_phone_84901234567')));
assert.deepEqual(await lib.prepareContact('telegram', '@bob_shop', undefined), { key: 'telegram-user:bob_shop', resolved: false });
assert.deepEqual(await lib.prepareContact('telegram', '555666777', none), { key: 'telegram:555666777', resolved: true }, 'an id is used as the id');
const listed = lib.listContacts('telegram');
assert.deepEqual(listed.map((c: any) => [c.name, c.pendingBy ?? null]).sort(), [['+84901234567', 'phone'], ['@bob_shop', 'username'], ['id:555666777', null]]);
lib.writeContactPersona('telegram', 'telegram-user:bob_shop', 'BOB');
assert.equal(fs.readFileSync(path.join(contacts, 'ar_telegram_user_bob_shop', 'PERSONA.md'), 'utf8'), 'BOB\\n');
const found = async () => ({ ok: true, userId: '42', username: 'bob_shop' });
assert.deepEqual(await lib.prepareContact('telegram', '+84901234567', found), { key: 'telegram:42', resolved: true });
assert.ok(fs.existsSync(path.join(contacts, 'ar_telegram_bob_shop_42')) && !fs.existsSync(path.join(contacts, 'ar_telegram_phone_84901234567')), 'a looked-up phone folder becomes the id folder, named by the username');
assert.ok(fs.existsSync(path.join(contacts, 'ar_telegram_user_bob_shop')), 'only one prepared folder moves into an id folder');
assert.equal(lib.isContactKey('telegram', 'telegram-user:../x'), false);
`);
  const { execFileSync } = await import('node:child_process');
  execFileSync(process.execPath, [probe], { env: { ...process.env, CORTEX_PROJECT_DIR: state }, stdio: 'inherit' });
  fs.rmSync(state, { recursive: true, force: true });
});

await check('WhatsApp login-page takeover exposes the QR instead of staying on Starting', () => {
  const worker = fs.readFileSync(path.join(process.cwd(), 'bot', 'index.js'), 'utf8');
  const source = fs.readFileSync(path.join(process.cwd(), 'bot', 'shared', 'login-page.js'), 'utf8');
  assert.match(source, /node\.textContent\?\.trim\(\) === 'Use here'/);
  assert.match(source, /button\.click\(\)/);
  assert.match(source, /evaluateOnNewDocument\(installLoginObserverInPage\)/);
  assert.match(source, /new MutationObserver\(inspect\)/);
  assert.match(source, /cortexWhatsAppLoginEvent/);
  assert.match(source, /continuing in this Cortex worker/);
  assert.match(source, /else if \(info\.ref && info\.ref !== lastRef\)/);
  assert.match(worker, /process\.on\('unhandledRejection'/);
  assert.match(worker, /Execution context was destroyed\|Cannot find context with specified id/);
  assert.match(worker, /client\.on\('loading_screen',[\s\S]*if \(whatsappReady\) return;/);
});

console.log(`\n${passed} checks passed`);
