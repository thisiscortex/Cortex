'use strict';

// Calls to ChatGPT with the Codex CLI's token. Main process only: the token
// never crosses into a renderer. Mirrors getCodexAuth() in lib/codex-web.ts.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const API_BASE = 'https://chatgpt.com/backend-api/';
const ANDROID_BASE = 'https://android.chat.openai.com';
// The voice endpoint only serves the Android app, so requests say they are it.
const USER_AGENT = 'ChatGPT/1.2026.349 (Android 16; sdk_gphone64_arm64; build 2634921)';
const DEVICE_FILE = path.join(os.homedir(), '.codex-sessions-device-id');
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const fail = (code, message) => Object.assign(new Error(message), { code });

function readCodexAuth(file = path.join(os.homedir(), '.codex', 'auth.json')) {
  let auth;
  try {
    auth = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw fail('not_signed_in', 'Codex is not signed in. Run `codex` and sign in with ChatGPT.');
  }
  // An API-key login has no ChatGPT account behind it, so voice and chat cannot work.
  if (auth.auth_mode && auth.auth_mode !== 'chatgpt') throw fail('api_key', 'Codex is signed in with an API key. Sign in with a ChatGPT account.');
  const tokens = auth.tokens;
  if (!tokens?.access_token) throw fail('not_signed_in', 'Codex is not signed in with a ChatGPT account.');
  return { token: tokens.access_token, accountId: tokens.account_id || '' };
}

/** Whether a ChatGPT account is available, without throwing. */
function accountState(readAuth = readCodexAuth) {
  try {
    readAuth();
    return { signedIn: true };
  } catch (error) {
    return { signedIn: false, reason: error.code === 'api_key' ? 'apiKey' : 'notSignedIn' };
  }
}

/** Stable Android installation identity. It contains no account or machine secret. */
function readCodexDeviceId(file = DEVICE_FILE) {
  try {
    const value = fs.readFileSync(file, 'utf8').trim();
    if (UUID_PATTERN.test(value)) return value;
  } catch { /* create it below */ }
  const value = crypto.randomUUID();
  try {
    const fd = fs.openSync(file, 'wx', 0o600);
    try { fs.writeFileSync(fd, value, 'utf8'); } finally { fs.closeSync(fd); }
  } catch {
    // Another process may have won the create race. Prefer its stable value.
    try {
      const existing = fs.readFileSync(file, 'utf8').trim();
      if (UUID_PATTERN.test(existing)) return existing;
    } catch { /* use this process's valid UUID */ }
  }
  return value;
}

function createApi({ readAuth = readCodexAuth, readDevice = readCodexDeviceId, fetchImpl = fetch } = {}) {
  let deviceId;
  async function open(method, url, { body, headers, signal, timeoutMs = 60_000, android = false, targetPath } = {}) {
    const auth = readAuth();
    const timeout = AbortSignal.timeout(timeoutMs);
    const target = targetPath || (() => { try { return new URL(url).pathname; } catch { return ''; } })();
    if (android && !deviceId) deviceId = readDevice();
    const res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${auth.token}`,
        'ChatGPT-Account-ID': auth.accountId,
        'User-Agent': USER_AGENT,
        'OAI-Package-Name': 'com.openai.chatgpt',
        'Content-Type': 'application/json',
        ...(android ? {
          'OAI-Client-Type': 'android',
          'OAI-Device-ID': deviceId,
          'X-Device-Tier': 'entry',
          'ChatGPT-Residency-Region': 'no_constraint',
          'X-OpenAI-Target-Path': target,
          'Accept-Language': 'en-US,en;q=0.9',
        } : {}),
        ...headers,
      },
      body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return { res, token: auth.token };
  }

  async function send(method, url, options) {
    const { res, token } = await open(method, url, options);
    return { status: res.status, text: await res.text(), token };
  }

  /** POST and read a server-sent-event stream, calling `onEvent` with each JSON `data:` line. */
  async function stream(url, { body, onEvent, signal, timeoutMs = 60_000, headers, android = false, targetPath }) {
    const options = {
      body, signal, timeoutMs, android, targetPath,
      headers: { Accept: 'text/event-stream,application/json', 'Cache-Control': 'no-cache', ...headers },
    };
    let { res, token } = await open('POST', url, options);
    if (res.status === 401 && readAuth().token !== token) ({ res } = await open('POST', url, options));
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 240).replace(/\s+/g, ' ').trim();
      throw Object.assign(new Error(`Sending the message failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}`), { status: res.status });
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        try { if (onEvent(JSON.parse(data)) === false) return; } catch { /* keep-alive or a partial frame */ }
      }
    }
  }

  async function request(method, url, options = {}) {
    let res = await send(method, url, options);
    // The Codex CLI rewrites auth.json when it refreshes; retry once if it has.
    if (res.status === 401 && readAuth().token !== res.token) res = await send(method, url, options);
    let data = {};
    if (res.text) {
      try { data = JSON.parse(res.text); } catch { data = { raw: res.text.slice(0, 200) }; }
    }
    return { status: res.status, data, text: res.text };
  }

  async function need(what, method, url, options) {
    const res = await request(method, url, options);
    if (res.status >= 300) {
      throw Object.assign(new Error(`${what} failed (HTTP ${res.status})`), { status: res.status });
    }
    return res;
  }

  async function chatRequirements() {
    const targetPath = '/backend-api/sentinel/chat-requirements';
    const response = await need('Chat requirements', 'POST', `${ANDROID_BASE}${targetPath}`, {
      body: {}, android: true, targetPath, timeoutMs: 30_000,
    });
    const token = response.data?.token;
    if (typeof token !== 'string' || !token) throw new Error('Chat requirements did not return a token.');
    return token;
  }

  return { request, need, stream, chatRequirements, accountId: () => readAuth().accountId, account: () => accountState(readAuth) };
}

module.exports = { createApi, readCodexAuth, readCodexDeviceId, accountState, API_BASE, ANDROID_BASE };
