import { randomUUID } from 'node:crypto';
import { readAuthorization } from './authorization.mjs';
import { exchangeRefresh, normalizeEmail, readAdc, readClient } from './credentials.mjs';
import { atomicWriteJson, readJson } from './paths.mjs';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const AUTH = 'https://www.googleapis.com/auth/';
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export class GmailError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function checkedId(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new GmailError('invalid_message_id');
  return id;
}

export function headersOf(payload) {
  return Object.fromEntries((payload?.headers ?? []).map(({ name, value }) => [name.toLowerCase(), value]));
}

export function textOf(part, depth = 0) {
  if (!part || depth > 12 || part.filename) return '';
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return Buffer.from(part.body.data.slice(0, 48_000), 'base64url').toString('utf8');
  }
  if (part.mimeType === 'text/html' && part.body?.data) {
    const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return Buffer.from(part.body.data.slice(0, 48_000), 'base64url').toString('utf8')
      .replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
      .replace(/<\/?(?:br|div|p|li|tr|h[1-6])\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&(amp|lt|gt|quot|apos|nbsp|#x[0-9a-f]{1,6}|#\d{1,7});/gi, (entity, name) => {
        if (!name.startsWith('#')) return entities[name.toLowerCase()] ?? entity;
        const value = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : ' ';
      }).trim();
  }
  if (!part.mimeType?.startsWith('multipart/')) return '';
  if (part.mimeType === 'multipart/alternative') {
    const selected = part.parts?.find(child => child.mimeType === 'text/plain' && child.body?.data);
    if (selected) return textOf(selected, depth + 1);
  }
  return (part.parts ?? []).slice(0, 12).map(child => textOf(child, depth + 1)).filter(Boolean).join('\n').slice(0, 16_000);
}

export function normalizeMessage(raw) {
  return {
    id: raw.id, threadId: raw.threadId, labels: raw.labelIds ?? [],
    receivedAt: Number(raw.internalDate) || 0,
    headers: headersOf(raw.payload),
    body: (textOf(raw.payload) || raw.snippet || '').slice(0, 12_000),
  };
}

export function address(value) {
  const match = String(value ?? '').trim().match(/<([^<>]+)>$/);
  const candidate = (match?.[1] ?? value ?? '').trim();
  return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/.test(candidate)
    ? candidate : '';
}

export function mimeHeader(value) {
  const text = String(value ?? '').replace(/[\r\n\u0000-\u001f]/g, ' ').trim().slice(0, 400);
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const words = [];
  let chunk = '';
  for (const char of Array.from(text)) {
    if (Buffer.byteLength(chunk + char) > 42) {
      words.push('=?UTF-8?B?' + Buffer.from(chunk).toString('base64') + '?=');
      chunk = '';
    }
    chunk += char;
  }
  words.push('=?UTF-8?B?' + Buffer.from(chunk).toString('base64') + '?=');
  return words.join('\r\n ');
}

export function idHeader(value) {
  return typeof value === 'string' && /^<[\x21-\x3b\x3d\x3f-\x7e]{1,220}>$/.test(value) && !value.includes('\\') ? value : '';
}

function repliesTo(message, body, outboundMessageId) {
  // Auto-reply addresses the original sender only. A forged Reply-To or
  // untrusted model output cannot select an outbound destination.
  const to = address(message.headers.from);
  const parent = idHeader(message.headers['message-id']?.trim());
  const outbound = idHeader(outboundMessageId);
  if (!to || !parent || !outbound || !body?.trim()) throw new GmailError('unsafe_reply');
  const references = (message.headers.references?.match(/<[^<>]+>/g) ?? []).filter(idHeader).slice(-8);
  const mime = [
    'To: ' + to,
    'Subject: ' + mimeHeader(message.headers.subject),
    'In-Reply-To: ' + parent,
    'References: ' + [...new Set([...references, parent])].join('\r\n '),
    'Message-ID: ' + outbound,
    'Auto-Submitted: auto-replied',
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '', (Buffer.from(body.slice(0, 6000)).toString('base64').match(/.{1,76}/g) ?? []).join('\r\n'), '',
  ].join('\r\n');
  return { threadId: checkedId(message.threadId), raw: Buffer.from(mime).toString('base64url') };
}

/** A new message to exactly one validated recipient; no caller-chosen headers. */
function newMessage(to, subject, body, outboundMessageId) {
  const recipient = address(to);
  const outbound = idHeader(outboundMessageId);
  if (!recipient || !outbound || typeof body !== 'string' || !body.trim()) throw new GmailError('unsafe_message');
  const mime = [
    'To: ' + recipient,
    'Subject: ' + mimeHeader(subject),
    'Message-ID: ' + outbound,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '', (Buffer.from(body.slice(0, 6000)).toString('base64').match(/.{1,76}/g) ?? []).join('\r\n'), '',
  ].join('\r\n');
  return { raw: Buffer.from(mime).toString('base64url') };
}

export function createGmail(paths, { fetchImpl = fetch } = {}) {
  let cached;
  let refreshing;
  const gate = () => readJson(paths.gmailAccess);
  const connectionRevision = () => gate()?.revision ?? null;
  const access = () => {
    const meta = readJson(paths.meta);
    const adc = readAdc(paths);
    const client = readClient(paths);
    const valid = adc && client && meta?.clientId === client.clientId && adc.client_id === client.clientId;
    const scopes = new Set(valid && Array.isArray(meta?.scopes) ? meta.scopes : []);
    return {
      configured: Boolean(client),
      account: normalizeEmail(meta?.email) || null,
      canRead: scopes.has(AUTH + 'gmail.readonly') || scopes.has(AUTH + 'gmail.modify'),
      canSend: ['gmail.send', 'gmail.compose', 'gmail.modify'].some(scope => scopes.has(AUTH + scope)),
      canDraft: ['gmail.compose', 'gmail.modify'].some(scope => scopes.has(AUTH + scope)),
      key: valid ? adc.refresh_token : null,
    };
  };

  async function token(key) {
    if (cached?.key === key && cached.expiresAt > Date.now()) return cached.token;
    if (refreshing?.key !== key) {
      const promise = exchangeRefresh(paths, fetchImpl);
      refreshing = { key, promise };
      void promise.finally(() => { if (refreshing?.promise === promise) refreshing = undefined; }).catch(() => {});
    }
    const result = await refreshing.promise;
    if (!result.ok) throw new GmailError(result.error);
    cached = { key, token: result.token, expiresAt: Date.now() + Math.max(0, result.expiresIn - 60) * 1000 };
    return result.token;
  }

  function assertAccess({ send, ignoreDisconnect, expectedEmail, key } = {}) {
    const current = access();
    if (!ignoreDisconnect && gate()?.disconnected === true) throw new GmailError('gmail_disconnected');
    if (!current.canRead || !current.key) throw new GmailError('gmail_read_permission_required');
    if (send && !current.canSend) throw new GmailError('gmail_send_permission_required');
    if ((expectedEmail && current.account !== normalizeEmail(expectedEmail)) || (key && current.key !== key)) throw new GmailError('wrong_account');
    return current;
  }

  async function request(resource, { query, body, expectedEmail, ignoreDisconnect, beforeSend, signal } = {}) {
    const options = { send: Boolean(body), ignoreDisconnect, expectedEmail };
    const { key } = assertAccess(options);
    const bearer = await token(key);
    assertAccess({ ...options, key });
    beforeSend?.();
    if (signal?.aborted) throw new GmailError('request_cancelled');
    let response;
    try {
      response = await fetchImpl(API + resource + (query?.size ? '?' + query : ''), {
        method: body ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + bearer, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20_000)]) : AbortSignal.timeout(20_000),
        redirect: 'error',
      });
    } catch {
      throw new GmailError(body ? 'send_uncertain' : 'network_error');
    }
    if (response.status === 401) { cached = undefined; throw new GmailError('reauthorization_required'); }
    if (response.status === 404) throw new GmailError(resource === '/history' ? 'history_expired' : 'not_found');
    if (response.status === 429) throw new GmailError('rate_limited');
    if (!response.ok) throw new GmailError(response.status >= 500 ? (body ? 'send_uncertain' : 'gmail_unavailable') : 'gmail_access_denied');
    try {
      return await response.json();
    } catch {
      throw new GmailError(body ? 'send_uncertain' : 'gmail_unavailable');
    }
  }

  async function profile(options) {
    const raw = await request('/profile', options);
    const email = normalizeEmail(raw.emailAddress);
    if (!email || !/^\d+$/.test(raw.historyId ?? '')) throw new GmailError('invalid_profile');
    if (options?.expectedEmail && normalizeEmail(options.expectedEmail) !== email) throw new GmailError('wrong_account');
    return { email, historyId: raw.historyId, connectionRevision: connectionRevision() };
  }

  async function list(query, expectedEmail) {
    const result = await request('/messages', { query, expectedEmail });
    return { ids: (result.messages ?? []).map(item => item.id), nextPageToken: result.nextPageToken ?? null };
  }

  async function message(id, expectedEmail) {
    return normalizeMessage(await request('/messages/' + checkedId(id), { expectedEmail }));
  }

  return {
    async status({ ignoreDisconnect = false } = {}) {
      const { configured, account, canRead, canSend } = access();
      const pendingState = readAuthorization(paths);
      const pending = pendingState?.status === 'waiting' && pendingState.scopes?.some(scope => scope.startsWith(AUTH + 'gmail.'));
      const state = { connected: false, configured, account, canSend: false, ...(pending ? { pending } : {}) };
      if (!ignoreDisconnect && gate()?.disconnected === true) return { ...state, account: null };
      if (!canRead) return { ...state, ...(pendingState?.status === 'failed' ? { error: pendingState.error?.code } : {}) };
      try {
        const result = await profile({ ignoreDisconnect, expectedEmail: account });
        return { ...state, connected: true, account: result.email, historyId: result.historyId, connectionRevision: result.connectionRevision, canSend };
      } catch (error) {
        return { ...state, error: error instanceof GmailError ? error.code : 'gmail_unavailable' };
      }
    },
    disconnect() {
      atomicWriteJson(paths.gmailAccess, { disconnected: true, revision: randomUUID() });
      cached = undefined;
      return { disconnected: true };
    },
    async search({ query = '', limit = 10, pageToken } = {}) {
      const size = Number.isInteger(limit) ? Math.min(25, Math.max(1, limit)) : 10;
      const params = new URLSearchParams({ q: String(query).slice(0, 1024), maxResults: String(size) });
      if (pageToken) params.set('pageToken', String(pageToken).slice(0, 1024));
      const { account } = assertAccess();
      const result = await list(params, account);
      const messages = await Promise.all(result.ids.slice(0, size).map(async id => {
        const raw = await request('/messages/' + checkedId(id), {
          expectedEmail: account,
          query: new URLSearchParams([['format', 'metadata'], ['metadataHeaders', 'Subject'], ['metadataHeaders', 'From']]),
        });
        return { id, threadId: raw.threadId, headers: headersOf(raw.payload), snippet: String(raw.snippet ?? '').slice(0, 400) };
      }));
      return { messages, nextPageToken: result.nextPageToken };
    },
    async thread({ id }) {
      const raw = await request('/threads/' + checkedId(id), { query: new URLSearchParams({ format: 'full' }) });
      const messages = raw.messages ?? [];
      return { id: raw.id, truncated: messages.length > 12, messages: messages.slice(-12).map(normalizeMessage) };
    },
    profile,
    message,
    async history(startHistoryId, expectedEmail) {
      if (!/^\d+$/.test(startHistoryId)) throw new GmailError('history_expired');
      const params = new URLSearchParams({ startHistoryId, historyTypes: 'messageAdded', maxResults: '200' });
      const ids = new Set();
      for (let page = 0; page < 50; page++) {
        const result = await request('/history', { query: params, expectedEmail });
        for (const entry of result.history ?? []) {
          for (const item of entry.messagesAdded ?? []) {
            if (item.message?.id) ids.add(item.message.id);
          }
        }
        if (!result.nextPageToken) return { historyId: result.historyId, messageIds: [...ids] };
        params.set('pageToken', result.nextPageToken);
      }
      throw new GmailError('history_expired');
    },
    async recent(afterEpochMs, expectedEmail, limit = 500) {
      const params = new URLSearchParams({ labelIds: 'INBOX', maxResults: String(limit) });
      if (afterEpochMs > 0) params.set('q', 'after:' + Math.floor(afterEpochMs / 1000));
      const items = [];
      do {
        const result = await list(params, expectedEmail);
        items.push(...result.ids);
        if (!result.nextPageToken || items.length >= limit) return items.slice(0, limit);
        params.set('pageToken', result.nextPageToken);
      } while (items.length < limit);
      return items;
    },
    async prepareReply({ id, body }) {
      if (typeof body !== 'string' || !body.trim() || body.length > 6000) throw new GmailError('unsafe_reply');
      const { email, connectionRevision } = await profile();
      const original = await message(id, email);
      const to = address(original.headers.from);
      const outboundMessageId = '<' + randomUUID() + '@cortex.invalid>';
      repliesTo(original, body, outboundMessageId);
      return {
        message: original, body, outboundMessageId, expectedEmail: email, connectionRevision,
        operation: { account: email, to, thread: original.threadId, subject: original.headers.subject ?? '', reply: body },
      };
    },
    async draftReply({ message: original, body, outboundMessageId, expectedEmail, connectionRevision: revision }) {
      if (!access().canDraft) throw new GmailError('gmail_draft_permission_required');
      const payload = repliesTo(original, body, outboundMessageId);
      const result = await request('/drafts', { body: { message: payload }, expectedEmail, beforeSend: () => {
        if ((revision ?? null) !== connectionRevision()) throw new GmailError('gmail_disconnected');
      } });
      if (!result.id) throw new GmailError('draft_uncertain');
      return { id: result.id, threadId: result.message?.threadId ?? payload.threadId };
    },
    async reply({ message: original, body, outboundMessageId, expectedEmail, beforeSend, connectionRevision: revision, signal }) {
      await profile({ expectedEmail });
      const payload = repliesTo(original, body, outboundMessageId);
      const result = await request('/messages/send', { body: payload, expectedEmail, signal, beforeSend: () => {
        if ((revision ?? null) !== connectionRevision()) throw new GmailError('gmail_disconnected');
        beforeSend?.();
      } });
      if (!result.id) throw new GmailError('send_uncertain');
      return { id: result.id };
    },
    async prepareSend({ to, subject, body }) {
      const recipient = address(to);
      if (!recipient || typeof subject !== 'string' || subject.length > 300
        || typeof body !== 'string' || !body.trim() || body.length > 6000) throw new GmailError('unsafe_message');
      const { email, connectionRevision } = await profile();
      const outboundMessageId = '<' + randomUUID() + '@cortex.invalid>';
      newMessage(recipient, subject, body, outboundMessageId);
      return {
        to: recipient, subject, body, outboundMessageId, expectedEmail: email, connectionRevision,
        operation: { account: email, to: recipient, subject, message: body },
      };
    },
    async send({ to, subject, body, outboundMessageId, expectedEmail, connectionRevision: revision, signal }) {
      await profile({ expectedEmail });
      const payload = newMessage(to, subject, body, outboundMessageId);
      const result = await request('/messages/send', { body: payload, expectedEmail, signal, beforeSend: () => {
        if ((revision ?? null) !== connectionRevision()) throw new GmailError('gmail_disconnected');
      } });
      if (!result.id) throw new GmailError('send_uncertain');
      return { id: result.id, threadId: result.threadId ?? null };
    },
    async findSent(outboundMessageId, expectedEmail) {
      const id = idHeader(outboundMessageId);
      if (!id) throw new GmailError('unsafe_reply');
      const { ids } = await list(new URLSearchParams({ q: 'in:sent rfc822msgid:' + id.slice(1, -1), maxResults: '1' }), expectedEmail);
      return ids[0] ?? null;
    },
  };
}
