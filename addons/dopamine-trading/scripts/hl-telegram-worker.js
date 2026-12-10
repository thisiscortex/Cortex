#!/usr/bin/env node
const { spawnSync } = require('child_process');
const path = require('path');
const { skillRootFrom } = require('../lib/hl-core/client');
const { consumeActions } = require('../lib/telegram/tickets');

const skillDir = skillRootFrom(path.resolve(__dirname, '..'));
const once = process.argv.includes('--once');

function runHl(args) {
  const res = spawnSync(process.execPath, [path.join(skillDir, 'scripts/hl.js'), ...args], {
    cwd: skillDir,
    stdio: 'inherit',
    env: process.env,
  });
  return res.status || 0;
}

function metadataArgs(action) {
  const args = [];
  if (action.chatId != null) args.push('--chat-id', String(action.chatId));
  if (action.fromId != null) args.push('--from-id', String(action.fromId));
  if (action.messageId != null) args.push('--message-id', String(action.messageId));
  return args;
}

function tick() {
  const actions = consumeActions(skillDir);
  for (const action of actions) {
    const data = action.data || action.callback_data || action.callbackData;
    if (!data) continue;
    if (!String(data).startsWith('hl:')) continue;
    if (String(data) === 'hl:text') {
      runHl(['text', '--text', String(action.text || ''), ...metadataArgs(action)]);
    } else {
      runHl(['callback', String(data), ...metadataArgs(action)]);
    }
  }
}

if (once) {
  tick();
  process.exit(0);
}

setInterval(tick, Number(process.env.HL_TELEGRAM_WORKER_POLL_MS || 2000));
tick();
