#!/usr/bin/env node
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.env.CORTEX_LIVE_WHATSAPP_ACCOUNTS !== '1') {
  console.log('SKIP: set CORTEX_LIVE_WHATSAPP_ACCOUNTS=1 to use linked account 2 -> account 1.');
  process.exit(0);
}

const baseUrl = (process.env.CORTEX_E2E_URL || '').replace(/\/$/, '');
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(baseUrl)) throw new Error('CORTEX_E2E_URL must be a loopback HTTP origin.');
const providers = (process.env.CORTEX_E2E_WHATSAPP_PROVIDERS || 'antigravity,meta,grok')
  .split(',').map((value) => value.trim()).filter(Boolean);
for (const provider of providers) {
  if (!['grok', 'antigravity', 'meta'].includes(provider)) throw new Error(`Unsupported live provider ${provider}`);
}

const state = path.join(os.homedir(), '.cortex-ai-sessions');
const registry = JSON.parse(fs.readFileSync(path.join(state, 'whatsapp-accounts.json'), 'utf8'));
const first = registry.accounts?.find((account) => account.id === 'legacy-default');
const second = registry.accounts?.find((account) => account.id !== 'legacy-default');
if (!first?.linkedNumber || !second?.linkedNumber) throw new Error('Two linked WhatsApp accounts are required.');
const redacted = (number) => `${'*'.repeat(Math.max(0, String(number).length - 4))}${String(number).slice(-4)}`;
console.log(`Live WhatsApp fixture: account 2 ${redacted(second.linkedNumber)} -> account 1 ${redacted(first.linkedNumber)}`);

const api = async (pathname, options = {}) => {
  const response = await fetch(`${baseUrl}${pathname}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.ok === false) throw new Error(body.error || `${pathname} returned ${response.status}`);
  return body;
};
const postBot = (body, headers = {}) => api('/api/bot', { method: 'POST', headers, body: JSON.stringify(body) });
const originalFirst = (await api('/api/bot?accountId=legacy-default')).settings;
const originalSecond = (await api(`/api/bot?accountId=${encodeURIComponent(second.id)}`)).settings;
const originalStatus = await api('/api/bot');
const originallyRunning = new Set((originalStatus.accounts || []).filter((account) => account.running).map((account) => account.id));
const startedByTest = new Set();
const sessionsFile = path.join(state, 'sessions.json');
const eventLog = path.join(state, 'whatsapp-accounts', second.id, 'whatsapp-autoreply', 'bot.log');
const readSessions = () => { try { return JSON.parse(fs.readFileSync(sessionsFile, 'utf8')); } catch { return {}; } };
const contactMapping = () => Object.entries(readSessions()).find(([key, value]) => {
  if (!value || typeof value !== 'object' || value.companySlug) return false;
  return value.phone === second.linkedNumber || key.startsWith(`${second.linkedNumber}@`);
});
const waitReady = async (ids) => {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const status = await api('/api/bot');
    if (ids.every((id) => status.accounts?.find((item) => item.id === id)?.state === 'ready')) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`WhatsApp accounts did not become ready: ${ids.join(', ')}`);
};
const startIfNeeded = async (accountId) => {
  const status = await api('/api/bot');
  if (!status.accounts?.find((item) => item.id === accountId)?.running) {
    await postBot({ action: 'start', accountId });
    startedByTest.add(accountId);
  }
};
const receivedReply = (expected, afterMs) => {
  let text = '';
  try { text = fs.readFileSync(eventLog, 'utf8'); } catch { return false; }
  return text.split(/\r?\n/).some((line) => {
    if (!line.trim()) return false;
    try {
      const entry = JSON.parse(line);
      return entry.event === 'received' && Date.parse(entry.ts) >= afterMs && String(entry.body || '').includes(expected);
    } catch { return false; }
  });
};
const sendAndWait = async (provider, ordinal) => {
  const token = `${provider}-${ordinal}-${crypto.randomBytes(4).toString('hex')}`;
  const expected = token;
  const started = Date.now();
  await postBot(
    { action: 'e2e_send_second_to_personal', text: `CORTEX_E2E ${token}` },
    { 'x-cortex-whatsapp-live-e2e': '1' },
  );
  for (let attempt = 0; attempt < 150; attempt += 1) {
    if (receivedReply(expected, started - 1_000)) return expected;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`${provider} did not reply to ${token} within 150 seconds.`);
};

let restored = false;
try {
  await postBot({
    action: 'update_settings', accountId: 'legacy-default', enabled: true, defaultProvider: providers[0],
    systemPrompt: 'For messages beginning CORTEX_E2E, reply with exactly ACK followed by the token and nothing else.',
  });
  await postBot({ action: 'update_settings', accountId: second.id, enabled: false });
  await startIfNeeded('legacy-default');
  await startIfNeeded(second.id);
  await waitReady(['legacy-default', second.id]);

  for (const provider of providers) {
    await postBot({ action: 'update_settings', accountId: 'legacy-default', enabled: true, defaultProvider: provider });
    const existing = contactMapping();
    if (existing) {
      await api('/api/messengers/contact-space', {
        method: 'PATCH',
        body: JSON.stringify({ platform: 'whatsapp', accountId: 'legacy-default', key: existing[0], action: 'new_conversation', provider }),
      });
    }
    await sendAndWait(provider, 1);
    const firstMapping = contactMapping()?.[1];
    assert.equal(firstMapping?.provider, provider);
    assert.equal(typeof firstMapping?.sessionId, 'string');
    const sessionId = firstMapping.sessionId;
    await sendAndWait(provider, 2);
    const resumed = contactMapping()?.[1];
    assert.equal(resumed?.provider, provider);
    assert.equal(resumed?.sessionId, sessionId);
    console.log(`${provider}: account 2 -> account 1 new/resume PASS (${String(sessionId).slice(0, 8)}…)`);
  }
} finally {
  try {
    await postBot({ action: 'update_settings', accountId: 'legacy-default', ...originalFirst });
    await postBot({ action: 'update_settings', accountId: second.id, ...originalSecond });
    for (const accountId of startedByTest) {
      if (!originallyRunning.has(accountId)) await postBot({ action: 'stop', accountId });
    }
    restored = true;
  } catch (error) {
    console.error(`Could not restore WhatsApp settings: ${error instanceof Error ? error.message : error}`);
  }
  if (!restored) process.exitCode = 1;
}
