#!/usr/bin/env node
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
function loadEnv(file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const s=line.trim(); if (!s || s.startsWith('#') || !s.includes('=')) continue;
      const [k,...rest]=s.split('='); if (!process.env[k.trim()]) process.env[k.trim()]=rest.join('=').trim().replace(/^['"]|['"]$/g,'');
    }
  } catch {}
}
const root = path.resolve(__dirname, '..');
const skill = process.env.DOPAMINE_TRADING_SKILL_ROOT || path.resolve(root, '..', '..');
loadEnv(path.join(root, '.env'));
loadEnv(path.join(skill, '.env'));
const token = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;
const text = process.argv.slice(2).join(' ').trim();
if (!token || !chatId || !text) process.exit(0);
const body = JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true });
const req = https.request({
  hostname: 'api.telegram.org',
  path: `/bot${token}/sendMessage`,
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
  timeout: 10000,
}, res => { res.resume(); res.on('end', () => process.exit(res.statusCode >= 200 && res.statusCode < 300 ? 0 : 1)); });
req.on('error', () => process.exit(1));
req.write(body); req.end();
