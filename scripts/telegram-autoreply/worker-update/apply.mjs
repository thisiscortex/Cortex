#!/usr/bin/env node
// Applies "send first messages + do-not-reply list" to a Telegram auto-reply
// runtime directory (the contents of the add-on's `runtime/`). The worker's
// source lives in thisiscortex/cortex-messenger-runtime; run this against a
// checkout of it, or use it to reproduce the change. Idempotent.
//
//   node scripts/telegram-autoreply/worker-update/apply.mjs <runtime-dir>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..', '..');
const target = path.resolve(process.argv[2] || '');
const bot = path.join(target, 'bot');
if (!process.argv[2] || !fs.existsSync(path.join(bot, 'telegram', 'index.js'))) {
  console.error('Usage: apply.mjs <runtime-dir containing bot/telegram/index.js>');
  process.exit(2);
}

// A runtime built from cortex-messenger-runtime after this update already has
// all of it (allowlist, reply cap, batching); patching it would only fail on
// the old anchors.
if (fs.readFileSync(path.join(bot, 'telegram', 'index.js'), 'utf8').includes('replyBatcher.push(')) {
  console.log(`Already up to date: ${target}`);
  process.exit(0);
}

function patch(file, steps) {
  let text = fs.readFileSync(file, 'utf8');
  for (const [name, check, from, to] of steps) {
    if (text.includes(check)) continue; // already applied
    if (!text.includes(from)) throw new Error(`${path.basename(file)}: cannot apply "${name}" (anchor not found)`);
    text = text.replace(from, to);
  }
  fs.writeFileSync(file, text);
}

fs.copyFileSync(path.join(here, 'telegram-send.js'), path.join(bot, 'shared', 'telegram-send.js'));
fs.copyFileSync(path.join(repoRoot, 'bot', 'shared', 'outbound.js'), path.join(bot, 'shared', 'outbound.js'));
fs.copyFileSync(path.join(repoRoot, 'bot', 'shared', 'reply-guard.js'), path.join(bot, 'shared', 'reply-guard.js'));

patch(path.join(bot, 'shared', 'settings.js'), [
  ['blacklistKey option', 'blacklistKey,', '  providersKey,\n  defaultPrompt,\n}) {', '  providersKey,\n  defaultPrompt,\n  blacklistKey,\n  replyModeKey,\n  allowlistKey,\n}) {'],
  ['blacklist in settings', 'const blacklist =', '      return { autoReplyProviders, defaultProvider, systemPrompt };\n    } catch {\n      return {\n        autoReplyProviders: { claude: false, codex: false, local: false },\n        defaultProvider: \'claude\',\n        systemPrompt: defaultPrompt,\n      };',
    '      // People the owner asked the bot never to answer, re-read on every message.\n      const blacklist = blacklistKey && Array.isArray(settings[blacklistKey])\n        ? settings[blacklistKey].filter((entry) => typeof entry === \'string\')\n        : [];\n      const replyMode = replyModeKey && settings[replyModeKey] === \'only\' ? \'only\' : \'all\';\n      const allowlist = allowlistKey && Array.isArray(settings[allowlistKey])\n        ? settings[allowlistKey].filter((entry) => typeof entry === \'string\')\n        : [];\n      return { autoReplyProviders, defaultProvider, systemPrompt, blacklist, replyMode, allowlist };\n    } catch {\n      return {\n        autoReplyProviders: { claude: false, codex: false, local: false },\n        defaultProvider: \'claude\',\n        systemPrompt: defaultPrompt,\n        blacklist: [],\n        replyMode: \'all\',\n        allowlist: [],\n      };'],
]);

patch(path.join(bot, 'telegram', 'index.js'), [
  ['imports', "require('../shared/telegram-send')", "const { guardAgainstOrphaning } = require('../shared/orphan-guard');",
    "const { guardAgainstOrphaning } = require('../shared/orphan-guard');\nconst { recordOutbound, withOutboundNote } = require('../shared/outbound');\nconst { sendTelegramDirect, isTelegramBlacklisted, isTelegramAllowed } = require('../shared/telegram-send');"],
  ['settings reader', "blacklistKey: 'telegramBlacklist'", "  providersKey: 'telegramAutoReplyProviders',\n  defaultPrompt: DEFAULT_SYSTEM_PROMPT,\n});",
    "  providersKey: 'telegramAutoReplyProviders',\n  defaultPrompt: DEFAULT_SYSTEM_PROMPT,\n  blacklistKey: 'telegramBlacklist',\n  replyModeKey: 'telegramReplyMode',\n  allowlistKey: 'telegramAllowlist',\n});"],
  ['Api import', "let Api;", "let TelegramClient;\n", "let TelegramClient;\nlet Api;\n"],
  ['Api require', "{ TelegramClient, Logger, Api }", "({ TelegramClient, Logger } = require('teleproto'));", "({ TelegramClient, Logger, Api } = require('teleproto'));"],
  ['send handler', "'cortex-send'", "    if (message?.type === 'telegram-password' && typeof message.password === 'string') {",
    `    if (message?.type === 'cortex-send' && typeof message.requestId === 'string') {
      const requestId = message.requestId;
      const answer = (result) => process.send?.({ type: 'messenger-send-result', requestId, ...result });
      void (async () => {
        try {
          answer(await sendTelegramDirect({ client, Api, recipient: message.recipient, text: message.text, record: (key, text) => recordOutbound(ROOT, key, text), log: logEvent }));
        } catch (err) {
          answer({ ok: false, code: 'send_failed', error: err instanceof Error ? err.message : String(err) });
        }
      })();
      return;
    }
    if (message?.type === 'telegram-password' && typeof message.password === 'string') {`],
  ['sender kept', 'let sender = null;', '    let name = senderId;\n    try {\n      const sender = await message.getSender();',
    '    let name = senderId;\n    let sender = null;\n    try {\n      sender = await message.getSender();'],
  ['blacklist check', 'isTelegramBlacklisted(loadSettings().blacklist', '    if (BLACKLIST.has(senderId)) {', '    if (BLACKLIST.has(senderId) || isTelegramBlacklisted(loadSettings().blacklist, senderId, sender) || !isTelegramAllowed(loadSettings(), senderId, sender)) {'],
  ['outbound note', 'withOutboundNote(ROOT, key, body)', '      const reply = await askEngine(key, name, body, settings, provider);', '      const reply = await askEngine(key, name, withOutboundNote(ROOT, key, body), settings, provider);'],
]);
// Per-contact reply cap from the owner's settings (telegramMaxReplies /
// telegramReplyWindowMinutes), so two auto-replies cannot answer each other
// without end. The bounds mirror lib/messengers/reply-limit.ts.
patch(path.join(bot, 'shared', 'settings.js'), [
  ['reply limit helper', 'function readReplyLimit(', "const PROVIDERS = ['claude', 'codex', 'local'];\n",
    "const PROVIDERS = ['claude', 'codex', 'local'];\n\nconst REPLY_LIMIT = {\n  maxReplies: { min: 1, max: 100, fallback: 12 },\n  windowMinutes: { min: 1, max: 1440, fallback: 10 },\n};\nfunction readReplyLimitValue(field, value) {\n  const { min, max, fallback } = REPLY_LIMIT[field];\n  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;\n}\nfunction readReplyLimit(settings, maxRepliesKey, replyWindowKey) {\n  return {\n    max: readReplyLimitValue('maxReplies', maxRepliesKey ? settings[maxRepliesKey] : undefined),\n    windowMs: readReplyLimitValue('windowMinutes', replyWindowKey ? settings[replyWindowKey] : undefined) * 60 * 1000,\n  };\n}\n"],
  // Anchored on lines every runtime version has, with or without the allowlist.
  ['reply limit keys', '  blacklistKey,\n  maxRepliesKey,\n', '  blacklistKey,\n', '  blacklistKey,\n  maxRepliesKey,\n  replyWindowKey,\n'],
  ['reply limit in settings', 'const replyLimit = readReplyLimit', '      return { autoReplyProviders, defaultProvider, systemPrompt, blacklist',
    '      const replyLimit = readReplyLimit(settings, maxRepliesKey, replyWindowKey);\n      return { replyLimit, autoReplyProviders, defaultProvider, systemPrompt, blacklist'],
  ['reply limit fallback', 'replyLimit: readReplyLimit({}', '        systemPrompt: defaultPrompt,\n', '        systemPrompt: defaultPrompt,\n        replyLimit: readReplyLimit({}, null, null),\n'],
]);

patch(path.join(bot, 'telegram', 'index.js'), [
  ['reply guard import', "require('../shared/reply-guard')", "const { recordOutbound, withOutboundNote } = require('../shared/outbound');",
    "const { recordOutbound, withOutboundNote } = require('../shared/outbound');\nconst { createReplyLimiter } = require('../shared/reply-guard');\nconst replyLimiter = createReplyLimiter();"],
  ['reply limit keys', "maxRepliesKey: 'telegramMaxReplies'", "  blacklistKey: 'telegramBlacklist',\n",
    "  blacklistKey: 'telegramBlacklist',\n  maxRepliesKey: 'telegramMaxReplies',\n  replyWindowKey: 'telegramReplyWindowMinutes',\n"],
  ['reply limit check', 'replyLimiter.tryAcquire(', "      logEvent('skipped', { reason: 'empty_message', contactId: key, name });\n      return;\n    }\n",
    "      logEvent('skipped', { reason: 'empty_message', contactId: key, name });\n      return;\n    }\n\n    const allowance = replyLimiter.tryAcquire(key, settings.replyLimit);\n    if (!allowance.ok) {\n      if (allowance.firstBlock) console.log(`[${ts()}] ⏸️  Reply limit reached for ${name} (${senderId}): ${allowance.max} per ${Math.round(allowance.windowMs / 60000)} min`);\n      logEvent('skipped', { reason: 'rate_limited', contactId: key, name, retryInMs: allowance.retryInMs });\n      return;\n    }\n"],
]);

console.log(`Applied to ${target}`);
