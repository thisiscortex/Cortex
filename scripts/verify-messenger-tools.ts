// This verifier imports ONLY side-effect-free modules (see the guard below): some
// server modules act on their state directory when imported (bot-manager stops a
// leftover WhatsApp sidecar), and a test must never do that to the live app.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { redactLoginSecrets } from '../lib/messenger-tools/redact';
import { isMessengerReadTool, MESSENGER_TOOL_NAMES, MessengerToolError, validateMessengerTool } from '../lib/messenger-tools/contract';
import { MESSENGER_TOOLS } from './cortex-mcp/messenger-tools.mjs';

const ok = (tool: string, args: Record<string, unknown> = {}) => validateMessengerTool({ tool, arguments: args });
const rejects = (body: unknown, why: string) => assert.throws(() => validateMessengerTool(body), MessengerToolError, why);

// The stdio server and the host contract must describe the same tool set.
const mcpNames = (MESSENGER_TOOLS as { name: string }[]).map((tool) => tool.name).sort();
assert.deepEqual(mcpNames, [...MESSENGER_TOOL_NAMES].sort(), 'MCP tools and host contract drifted apart');

// Reads versus writes decide what a delegated subagent may call.
for (const name of ['whatsapp_status', 'telegram_status', 'cortex_reflex_status', 'accountant_status', 'whatsapp_logs', 'telegram_logs', 'whatsapp_accounts_list', 'whatsapp_contacts_list', 'whatsapp_contact_persona_get', 'whatsapp_conversation_list', 'accountant_company_conversation_list', 'accountant_skill_get', 'cortex_reflex_webhook', 'cortex_reflex_session_status', 'cortex_reflex_test_status']) {
  assert.equal(isMessengerReadTool(name), true, `${name} must be read-only`);
}
for (const name of MESSENGER_TOOL_NAMES.filter((tool) => !tool.endsWith('_status') && !tool.endsWith('_logs') && !['whatsapp_accounts_list', 'whatsapp_contacts_list', 'whatsapp_contact_persona_get', 'whatsapp_conversation_list', 'accountant_company_conversation_list'].includes(tool) && tool !== 'accountant_skill_get' && tool !== 'cortex_reflex_webhook')) {
  assert.equal(isMessengerReadTool(name), false, `${name} must count as a write`);
}
for (const tool of MESSENGER_TOOLS as { name: string; annotations: { readOnlyHint: boolean } }[]) {
  assert.equal(tool.annotations.readOnlyHint, isMessengerReadTool(tool.name), `${tool.name} readOnlyHint disagrees with the host contract`);
}

// Envelope.
rejects(null, 'a body is required');
rejects({ tool: 'nope', arguments: {} }, 'unknown tool');
rejects({ tool: 'whatsapp_status', arguments: {}, extra: 1 }, 'extra envelope key');
rejects({ tool: 'whatsapp_status', arguments: { x: 1 } }, 'unexpected argument');
ok('whatsapp_status');
ok('whatsapp_logout');
rejects({ tool: 'whatsapp_logout', arguments: { confirm: true } }, 'confirmation is the approval card, not an argument');

// WhatsApp owns five qualified messenger profiles; Local/Kimi remain excluded.
ok('whatsapp_auto_reply_set', { providers: { claude: false, codex: false, grok: false, antigravity: false, meta: true } });
rejects({ tool: 'whatsapp_auto_reply_set', arguments: { providers: { local: true } } }, 'Local is not a WhatsApp provider');
rejects({ tool: 'whatsapp_auto_reply_set', arguments: { providers: { kimi: true } } }, 'Kimi is not a WhatsApp provider');
rejects({ tool: 'telegram_auto_reply_set', arguments: { providers: { meta: true } } }, 'Telegram remains Claude/Codex only');
rejects({ tool: 'whatsapp_auto_reply_set', arguments: { providers: { claude: 'yes' } } }, 'flags must be booleans');
rejects({ tool: 'whatsapp_auto_reply_set', arguments: {} }, 'needs providers or a prompt');
rejects({ tool: 'telegram_auto_reply_set', arguments: { systemPrompt: 'x'.repeat(4001) } }, 'prompt over 4000 characters');
ok('telegram_auto_reply_set', { systemPrompt: 'Answer briefly.' });

// Required arguments and types.
rejects({ tool: 'whatsapp_set_running', arguments: {} }, 'running is required');
rejects({ tool: 'whatsapp_set_running', arguments: { running: 'true' } }, 'running must be boolean');
rejects({ tool: 'telegram_credentials_set', arguments: {} }, 'apiId is required');
rejects({ tool: 'telegram_credentials_set', arguments: { apiId: 1.5 } }, 'apiId must be an integer');
ok('telegram_credentials_set', { apiId: 12345, apiHash: '0123456789abcdef0123456789abcdef' });
ok('telegram_credentials_set', { apiId: 12345 });
rejects({ tool: 'cortex_reflex_set', arguments: { providers: {} } }, 'empty provider flags');
ok('cortex_reflex_event_set', { stimulusSessionId: 'abcdefgh-1234', events: ['whatsapp-call'] });
ok('cortex_reflex_event_set', { stimulusSessionId: 'abcdefgh-1234', events: [] });
rejects({ tool: 'cortex_reflex_event_set', arguments: { stimulusSessionId: 'abcdefgh-1234', events: ['sms'] } }, 'unknown event');
ok('cortex_reflex_set', { providers: { claude: false, codex: false } });
ok('cortex_reflex_webhook', { provider: 'codex' });
ok('cortex_reflex_test', { provider: 'claude', sessionId: 'abcdefgh-1234', message: 'pong' });
rejects({ tool: 'cortex_reflex_test', arguments: { provider: 'claude' } }, 'a test needs a session id');
rejects({ tool: 'cortex_reflex_test', arguments: { provider: 'claude', sessionId: '../etc/passwd' } }, 'session ids are restricted like the worker');
rejects({ tool: 'cortex_reflex_test', arguments: { provider: 'antigravity', sessionId: 'abcdefgh-1234' } }, 'only claude/codex/local');
rejects({ tool: 'cortex_reflex_session_create', arguments: { provider: 'claude', cwd: '/tmp' } }, 'no caller-chosen folder');
rejects({ tool: 'cortex_reflex_test_status', arguments: { eventId: 'abcdefgh', waitMs: 99999 } }, 'wait is capped');
rejects({ tool: 'accountant_sync', arguments: { target: 'everything' } }, 'unknown sync target');
rejects({ tool: 'whatsapp_logs', arguments: { lines: 5000 } }, 'log lines are capped');

// Accountant company shape.
ok('accountant_company_save', { company: { groupId: '1203@g.us', slug: 'acme', companyName: 'Acme', language: 'vi', employeePhones: ['84900000000'] } });
rejects({ tool: 'accountant_company_save', arguments: { company: { groupId: '1203@g.us' } } }, 'company needs slug, name and language');
rejects({ tool: 'accountant_company_save', arguments: { company: { groupId: 'a', slug: 'a', companyName: 'a', language: 'en', role: 'admin' } } }, 'unknown company field');
ok('accountant_company_save', { company: { groupId: '1203@g.us', slug: 'acme', companyName: 'Acme', language: 'vi', provider: 'grok' } });
rejects({ tool: 'accountant_company_save', arguments: { company: { groupId: 'a', slug: 'a', companyName: 'a', language: 'en', provider: 'local' } } }, 'company provider outside the WhatsApp set');
ok('whatsapp_auto_reply_set', { providers: { meta: true, grok: false } });
// WhatsApp tools act on one account; omitted means Personal.
const secondAccount = 'wa_' + 'a1'.repeat(12);
for (const name of ['whatsapp_status', 'whatsapp_logs', 'whatsapp_set_running', 'whatsapp_logout', 'whatsapp_blacklist_set', 'whatsapp_reply_limit_set', 'whatsapp_reply_scope_set', 'whatsapp_auto_reply_set', 'whatsapp_send_message']) {
  const args: Record<string, unknown> = name === 'whatsapp_set_running' ? { running: true }
    : name === 'whatsapp_send_message' ? { recipients: ['84900000000'], text: 'hi' }
      : name === 'whatsapp_blacklist_set' ? { add: ['84900000000'] }
        : name === 'whatsapp_reply_limit_set' ? { maxReplies: 5 }
          : name === 'whatsapp_reply_scope_set' ? { mode: 'all' }
            : name === 'whatsapp_auto_reply_set' ? { systemPrompt: 'Be brief.' } : {};
  ok(name, { ...args, accountId: secondAccount });
  rejects({ tool: name, arguments: { ...args, accountId: 'wa_nope' } }, `${name} rejects a malformed accountId`);
}
ok('whatsapp_accounts_list');
// Contacts and conversations.
const contact = '84900000000@c.us';
const secondContact = `whatsapp:${secondAccount}:84900000000@c.us`;
ok('whatsapp_contacts_list'); ok('whatsapp_contacts_list', { accountId: secondAccount });
ok('whatsapp_contact_persona_get', { key: contact }); ok('whatsapp_contact_persona_get', { key: secondContact, accountId: secondAccount });
rejects({ tool: 'whatsapp_contact_persona_get', arguments: {} }, 'persona get needs a key');
rejects({ tool: 'whatsapp_contact_persona_get', arguments: { key: '120363@g.us' } }, 'a group is not a contact');
rejects({ tool: 'whatsapp_contact_persona_get', arguments: { key: '../etc' } }, 'a path is not a contact key');
ok('whatsapp_contact_add', { phone: '0900000000', countryCode: '84' });
rejects({ tool: 'whatsapp_contact_add', arguments: {} }, 'contact add needs a phone');
ok('whatsapp_contact_persona_set', { key: contact, persona: '' }); ok('whatsapp_contact_persona_set', { key: contact, persona: 'Friendly, short.' });
rejects({ tool: 'whatsapp_contact_persona_set', arguments: { key: contact, persona: 'x'.repeat(4001) } }, 'persona is capped');
rejects({ tool: 'whatsapp_contact_persona_set', arguments: { key: contact } }, 'persona is required');
ok('whatsapp_conversation_list', { key: contact, provider: 'codex' });
rejects({ tool: 'whatsapp_conversation_list', arguments: { key: contact, provider: 'local' } }, 'local is no WhatsApp provider');
ok('whatsapp_conversation_select', { key: contact, provider: 'claude', sessionId: 'abc-123', expectedSessionId: 'old-1' });
rejects({ tool: 'whatsapp_conversation_select', arguments: { key: contact, provider: 'claude' } }, 'select needs a session');
ok('whatsapp_conversation_new', { key: contact, provider: 'meta' });
rejects({ tool: 'whatsapp_conversation_new', arguments: { key: contact } }, 'new needs a provider');
ok('whatsapp_account_add', { label: 'Shop' });
ok('whatsapp_account_rename', { accountId: secondAccount, label: 'Shop' });
rejects({ tool: 'whatsapp_account_rename', arguments: { label: 'Shop' } }, 'rename needs an accountId');
ok('whatsapp_account_remove', { accountId: secondAccount });
rejects({ tool: 'whatsapp_account_remove', arguments: {} }, 'remove needs an accountId');
rejects({ tool: 'telegram_status', arguments: { accountId: secondAccount } }, 'Telegram has no account argument');
ok('accountant_company_set', { group: 'Acme Co', language: 'vi' });
ok('accountant_company_set', { group: '1203@g.us', reminderCron: '', provider: 'codex', accountId: secondAccount });
rejects({ tool: 'accountant_company_set', arguments: {} }, 'company set needs a group');
rejects({ tool: 'accountant_company_set', arguments: { group: 'a', slug: 'new-slug' } }, 'a slug can never be changed here');
rejects({ tool: 'accountant_company_set', arguments: { group: 'a', provider: 'local' } }, 'company provider outside the WhatsApp set');
ok('accountant_setup_apply', { companies: [{ group: 'Acme', language: 'vi' }, { group: 'Beta Co', language: 'en', reminderCron: '0 9 * * 1' }], dryRun: true });
ok('accountant_setup_apply', { googleSheets: { spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/x', sheetName: 'Companies' }, accountId: secondAccount });
rejects({ tool: 'accountant_setup_apply', arguments: { companies: Array.from({ length: 11 }, () => ({ group: 'a' })) } }, 'at most ten companies');
rejects({ tool: 'accountant_setup_apply', arguments: { companies: [{ language: 'vi' }] } }, 'every item needs a group');
rejects({ tool: 'accountant_setup_apply', arguments: { companies: [{ group: 'a', slug: 'x' }] } }, 'a slug cannot be set in a batch');
rejects({ tool: 'accountant_setup_apply', arguments: { googleSheets: { spreadsheetUrl: 'u' } } }, 'sheet needs a tab name');
ok('accountant_company_conversation_list', { company: 'Acme' });
ok('accountant_company_conversation_new', { company: 'Acme' });
ok('accountant_company_conversation_select', { company: 'Acme', provider: 'claude', sessionId: 'abc-123' });
rejects({ tool: 'accountant_company_conversation_select', arguments: { company: 'Acme', provider: 'claude' } }, 'select needs a session');
rejects({ tool: 'accountant_skill_set', arguments: { content: '' } }, 'empty instructions');

// Source-level guarantees that no secret is returned or logged.
const run = ['run.ts', 'whatsapp.ts', 'contacts.ts', 'accountant.ts', 'reflex.ts', 'host.ts'].map((file) => fs.readFileSync(path.join(process.cwd(), 'lib/messenger-tools', file), 'utf8')).join('\n');
assert.ok(!/getTelegramQrCode|getQrCode|qrcode/i.test(run), 'QR payloads must never reach the agent');
assert.ok(!/submitTelegramPassword/.test(run), 'the two-step password must stay a user-only action');
for (const command of ['cortex.whatsapp_set_running start', 'cortex.telegram_set_running start', 'cortex.whatsapp_account_add', 'cortex.whatsapp_account_remove', 'cortex.whatsapp_contact_persona_set', 'cortex.accountant_company_set', 'cortex.accountant_setup_apply', 'cortex.accountant_company_conversation_new', 'cortex.accountant_company_conversation_select', 'cortex.whatsapp_conversation_${fresh ? \'new\' : \'select\'}', 'cortex.telegram_credentials_set', 'cortex.cortex_reflex_set', 'cortex.accountant_company_save', 'cortex.whatsapp_auto_reply_set', 'cortex.telegram_auto_reply_set', 'cortex.cortex_reflex_test', 'cortex.cortex_reflex_session_create', 'cortex.whatsapp_logout']) {
  assert.ok(run.includes(command), `${command} must request an approval card`);
}
// api_hash appears only where it is stored or hidden, never in a returned value.
assert.equal((run.match(/apiHash/g) ?? []).length, 3, 'unexpected api_hash use in run.ts');
const route = fs.readFileSync(path.join(process.cwd(), 'app/api/messenger-tools/mcp/route.ts'), 'utf8');
assert.ok(route.includes('isActiveAuthorizedTurn') && route.includes('internalBrowserCapabilitySessionId'), 'route must require an authorized turn');
assert.ok(route.includes('delegatedChild(turnId) && !isMessengerReadTool(tool)'), 'subagents must stay read-only');

// Login secrets in worker logs never reach the agent.
const qrRows = ['█▀▀▀▀▀█ ▄▀▄█ █▀▀▀▀▀█', '█ ███ █ ▀▄▀▄ █ ███ █', '█▄▄▄▄▄█ █ ▀▀ █▄▄▄▄▄█'];
const cleaned = redactLoginSecrets(['before', ...qrRows, 'between', ...qrRows, 'link tg://login?token=AbCdEf123_-xyz here', 'after'].join('\n'));
assert.equal((cleaned.match(/\[login QR code hidden\]/g) ?? []).length, 2, 'each QR block becomes one placeholder');
assert.ok(!/[█▀▄]/.test(cleaned) && !cleaned.includes('AbCdEf123'), 'QR rows and Telegram login tokens are removed');
for (const keep of ['before', 'between', 'after', 'link tg://login?token=[hidden] here']) assert.ok(cleaned.includes(keep), `${keep} must survive redaction`);
assert.equal(redactLoginSecrets('plain log\nstill plain'), 'plain log\nstill plain');

// Guard: the modules loaded above must stay pure, so this process can never reach live state.
for (const file of ['lib/messenger-tools/contract.ts', 'lib/messenger-tools/redact.ts', 'scripts/cortex-mcp/messenger-tools.mjs']) {
  const source = fs.readFileSync(path.join(process.cwd(), file), 'utf8');
  assert.ok(!/from\s+['"](?:@\/|\.\.?\/)(?!contract)/.test(source) && !/from\s+['"]node:(?:child_process|net|http)/.test(source),
    `${file} must stay free of imports with side effects (it is loaded by a verifier that runs against the real checkout)`);
}

console.log('messenger MCP tools verification passed');
