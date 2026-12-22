'use strict';

// Calls to ChatGPT with the Codex CLI's token. Main process only: the token
// never crosses into a renderer. Mirrors getCodexAuth() in lib/codex-web.ts.
const fs = require('fs');
const os = require('os');
const path = require('path');

const API_BASE = 'https://chatgpt.com/backend-api/';
// The voice endpoint only serves the Android app, so requests say they are it.
const USER_AGENT = 'ChatGPT/1.2026.349 (Android 16; sdk_gphone64_arm64; build 2634921)';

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

function createApi({ readAuth = readCodexAuth, fetchImpl = fetch } = {}) {
  async function open(method, url, { body, headers, signal, timeoutMs = 60_000 }) {
    const auth = readAuth();
    const timeout = AbortSignal.timeout(timeoutMs);
    const res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${auth.token}`,
        'ChatGPT-Account-ID': auth.accountId,
        'User-Agent': USER_AGENT,
        'OAI-Package-Name': 'com.openai.chatgpt',
        'Content-Type': 'application/json',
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
  async function stream(url, { body, onEvent, signal, timeoutMs = 180_000 }) {
    const options = { body, signal, timeoutMs, headers: { Accept: 'text/event-stream' } };
    let { res, token } = await open('POST', url, options);
    if (res.status === 401 && readAuth().token !== token) ({ res } = await open('POST', url, options));
    if (!res.ok) throw Object.assign(new Error(`Sending the message failed (HTTP ${res.status})`), { status: res.status });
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
        try { onEvent(JSON.parse(data)); } catch { /* keep-alive or a partial frame */ }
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

  return { request, need, stream, accountId: () => readAuth().accountId, account: () => accountState(readAuth) };
}

module.exports = { createApi, readCodexAuth, accountState, API_BASE };
