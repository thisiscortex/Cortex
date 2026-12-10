import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { address, headersOf, idHeader, mimeHeader, normalizeMessage } from './gmail.mjs';
import { GoogleApiError, createGoogleApiClient, googleId, optionalString, requiredString, untrusted } from './google-api.mjs';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const MAX_BATCH = 50;

function emails(value, maximum = 50) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  if (!list.length || list.length > maximum) throw new GoogleApiError('invalid_recipients');
  const result = [...new Set(list.map(address))];
  if (result.length !== list.length || result.some(item => !item)) throw new GoogleApiError('invalid_recipients');
  return result;
}

function ids(value, maximum = MAX_BATCH) {
  if (!Array.isArray(value) || !value.length || value.length > maximum) throw new GoogleApiError('invalid_message_ids');
  return [...new Set(value.map(item => googleId(item, 128)))];
}

function b64(value) {
  return (Buffer.from(value).toString('base64').match(/.{1,76}/g) || []).join('\r\n');
}

function attachmentParts(part, rows = [], depth = 0) {
  if (!part || depth > 15) return rows;
  if (part.filename && part.body?.attachmentId) rows.push({
    id: part.body.attachmentId,
    filename: String(part.filename).slice(0, 180),
    mimeType: String(part.mimeType || 'application/octet-stream').slice(0, 160),
    size: Number(part.body.size) || 0,
  });
  for (const child of part.parts || []) attachmentParts(child, rows, depth + 1);
  return rows.slice(0, 100);
}

function messageView(raw, full = false) {
  const normalized = normalizeMessage(raw);
  return {
    ...normalized,
    attachments: attachmentParts(raw.payload),
    ...(full ? { payload: raw.payload } : {}),
  };
}

function mime({ to, cc = [], bcc = [], subject, text, html, attachments = [], inReplyTo, references }) {
  const recipients = emails(to);
  const ccList = cc.length ? emails(cc) : [];
  const bccList = bcc.length ? emails(bcc) : [];
  const bodyText = optionalString(text, 100_000);
  const bodyHtml = optionalString(html, 200_000);
  if (!bodyText && !bodyHtml) throw new GoogleApiError('invalid_message_body');
  const headers = [
    'To: ' + recipients.join(', '),
    ...(ccList.length ? ['Cc: ' + ccList.join(', ')] : []),
    ...(bccList.length ? ['Bcc: ' + bccList.join(', ')] : []),
    'Subject: ' + mimeHeader(requiredString(subject, 300)),
    'Message-ID: <' + randomUUID() + '@cortex.invalid>',
    ...(inReplyTo ? ['In-Reply-To: ' + inReplyTo] : []),
    ...(references?.length ? ['References: ' + references.join('\r\n ')] : []),
    'MIME-Version: 1.0',
  ];
  const bodyPart = bodyText && bodyHtml
    ? (() => {
      const boundary = 'cortex-alt-' + randomUUID();
      return {
        header: `Content-Type: multipart/alternative; boundary="${boundary}"`,
        content: [`--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(bodyText),
          `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', b64(bodyHtml), `--${boundary}--`].join('\r\n'),
      };
    })()
    : { header: `Content-Type: ${bodyHtml ? 'text/html' : 'text/plain'}; charset=UTF-8`, content: b64(bodyHtml || bodyText) };
  if (!attachments.length) {
    return Buffer.from([...headers, bodyPart.header,
      ...(bodyPart.header.includes('multipart/') ? [] : ['Content-Transfer-Encoding: base64']),
      '', bodyPart.content, ''].join('\r\n')).toString('base64url');
  }
  const boundary = 'cortex-mixed-' + randomUUID();
  const parts = [`--${boundary}`, bodyPart.header, ...(bodyPart.header.includes('multipart/') ? [] : ['Content-Transfer-Encoding: base64']), '', bodyPart.content];
  for (const file of attachments) {
    parts.push(`--${boundary}`, `Content-Type: ${file.mimeType || 'application/octet-stream'}; name="${mimeHeader(file.name)}"`,
      'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${mimeHeader(file.name)}"`, '', b64(file.bytes));
  }
  parts.push(`--${boundary}--`);
  return Buffer.from([...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, '', ...parts, ''].join('\r\n')).toString('base64url');
}

export function createGmailTools(paths, fetchImpl = fetch) {
  const api = createGoogleApiClient(paths, fetchImpl);
  const url = resource => API + resource;

  async function message(id, full = false) {
    const raw = await api.json(url('/messages/' + googleId(id, 128)) + '?format=full');
    return messageView(raw, full);
  }

  async function thread(id, full = false) {
    const raw = await api.json(url('/threads/' + googleId(id, 128)) + '?format=full');
    const rows = (raw.messages || []).slice(-50).map(item => messageView(item, full));
    return { id: raw.id, truncated: (raw.messages || []).length > rows.length, messages: rows };
  }

  async function listIds(query, limit = 100) {
    const safeLimit = Number.isInteger(limit) ? Math.min(500, Math.max(1, limit)) : 100;
    const result = [];
    const params = new URLSearchParams({ q: optionalString(query, 1024), maxResults: String(Math.min(100, safeLimit)) });
    for (let page = 0; page < 10 && result.length < safeLimit; page++) {
      const data = await api.json(url('/messages?') + params);
      result.push(...(data.messages || []).map(item => item.id).filter(Boolean));
      if (!data.nextPageToken) break;
      params.set('pageToken', data.nextPageToken);
    }
    return result.slice(0, safeLimit).map(item => googleId(item, 128));
  }

  async function resolveIds(args, maximum = 500) {
    if (Array.isArray(args.ids)) return ids(args.ids, Math.min(MAX_BATCH, maximum));
    if (typeof args.query === 'string') return listIds(args.query, Math.min(maximum, args.limit || maximum));
    throw new GoogleApiError('message_ids_or_query_required');
  }

  function localAttachments(pathsList, workspace) {
    if (!pathsList) return [];
    if (!Array.isArray(pathsList) || pathsList.length > 10) throw new GoogleApiError('invalid_attachments');
    return pathsList.map(item => {
      const file = api.localFile(workspace, item);
      return { name: file.name, bytes: file.bytes, mimeType: 'application/octet-stream' };
    });
  }

  async function approve(approval, operation) {
    if (!approval || !await approval({ account: api.account(), ...operation })) throw new GoogleApiError('approval_required');
  }

  async function remoteAttachments(messageId, raw) {
    const rows = [];
    for (const part of attachmentParts(raw.payload)) {
      const data = await api.json(url(`/messages/${googleId(messageId, 128)}/attachments/${googleId(part.id, 4096)}`));
      if (typeof data.data !== 'string') throw new GoogleApiError('attachment_unavailable');
      rows.push({ name: part.filename, mimeType: part.mimeType, bytes: Buffer.from(data.data, 'base64url') });
    }
    return rows;
  }

  return {
    async gmail_profile() {
      return untrusted('gmail-profile', await api.json(url('/profile')));
    },
    async gmail_search({ query = '', labelIds = [], limit = 20, pageToken }) {
      const size = Number.isInteger(limit) ? Math.min(100, Math.max(1, limit)) : 20;
      const params = new URLSearchParams({ q: optionalString(query, 1024), maxResults: String(size) });
      if (pageToken) params.set('pageToken', requiredString(pageToken, 1024));
      for (const label of Array.isArray(labelIds) ? labelIds.slice(0, 20) : []) params.append('labelIds', googleId(label, 128));
      const found = await api.json(url('/messages?') + params);
      const summaries = await Promise.all((found.messages || []).slice(0, size).map(async item => {
        const raw = await api.json(url('/messages/' + googleId(item.id, 128)) + '?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date');
        return { id: raw.id, threadId: raw.threadId, labels: raw.labelIds || [], headers: headersOf(raw.payload), snippet: String(raw.snippet || '').slice(0, 500) };
      }));
      return untrusted('gmail-search', summaries, { nextPageToken: found.nextPageToken || null });
    },
    async gmail_read({ ids: messageIds, threadIds, mode = 'text' }) {
      const full = mode === 'full';
      if (!['text', 'full'].includes(mode)) throw new GoogleApiError('invalid_arguments');
      const selectedMessages = messageIds ? ids(messageIds) : [];
      const selectedThreads = threadIds ? ids(threadIds) : [];
      if (!selectedMessages.length && !selectedThreads.length) throw new GoogleApiError('message_ids_or_thread_ids_required');
      if (selectedMessages.length + selectedThreads.length > MAX_BATCH) throw new GoogleApiError('too_many_ids');
      const data = [
        ...(await Promise.all(selectedMessages.map(item => message(item, full)))).map(item => ({ kind: 'message', ...item })),
        ...(await Promise.all(selectedThreads.map(item => thread(item, full)))).map(item => ({ kind: 'thread', ...item })),
      ];
      return untrusted('gmail-read', data);
    },
    async gmail_attachment_save({ messageId, attachmentId, filename }, _approve, context = {}) {
      const data = await api.json(url(`/messages/${googleId(messageId, 128)}/attachments/${googleId(attachmentId, 4096)}`));
      if (typeof data.data !== 'string') throw new GoogleApiError('attachment_unavailable');
      const bytes = Buffer.from(data.data, 'base64url');
      const savedPath = api.save(context.workspaceRoot, filename || 'gmail-attachment', bytes);
      const textual = bytes.length <= 64 * 1024 && /\.(?:txt|csv|json|md|xml|html?)$/i.test(String(filename || ''));
      return { path: savedPath, bytes: bytes.length, ...(textual ? { untrustedData: true, text: bytes.toString('utf8').slice(0, 64 * 1024) } : {}) };
    },
    async gmail_labels({ action = 'list', name }, approval) {
      if (action === 'list') return untrusted('gmail-labels', await api.json(url('/labels')));
      if (action !== 'create') throw new GoogleApiError('invalid_arguments');
      const label = requiredString(name, 225);
      await approve(approval, { action: 'create-label', label });
      return api.json(url('/labels'), { method: 'POST', body: { name: label, labelListVisibility: 'labelShow', messageListVisibility: 'show' } });
    },
    async gmail_modify(args, approval) {
      const selected = await resolveIds(args);
      const add = Array.isArray(args.addLabelIds) ? args.addLabelIds.slice(0, 20).map(item => googleId(item, 128)) : [];
      const remove = Array.isArray(args.removeLabelIds) ? args.removeLabelIds.slice(0, 20).map(item => googleId(item, 128)) : [];
      if (args.markRead === true) remove.push('UNREAD');
      if (args.starred === true) add.push('STARRED');
      if (args.starred === false) remove.push('STARRED');
      if (args.archive === true) remove.push('INBOX');
      if (!add.length && !remove.length) throw new GoogleApiError('no_changes');
      await approve(approval, { action: 'modify-mail', count: selected.length, query: args.query || null, addLabelIds: [...new Set(add)], removeLabelIds: [...new Set(remove)] });
      await api.json(url('/messages/batchModify'), { method: 'POST', body: { ids: selected, addLabelIds: [...new Set(add)], removeLabelIds: [...new Set(remove)] } });
      return { modified: selected.length };
    },
    async gmail_trash(args, approval) {
      const selected = await resolveIds(args, 100);
      const restore = args.restore === true;
      await approve(approval, { action: restore ? 'restore-from-trash' : 'move-to-trash', count: selected.length, query: args.query || null });
      for (const id of selected) await api.json(url(`/messages/${id}/${restore ? 'untrash' : 'trash'}`), { method: 'POST', body: {} });
      return { changed: selected.length, restored: restore };
    },
    async gmail_draft(args, approval, context = {}) {
      const action = args.action || 'list';
      if (action === 'list') {
        const params = new URLSearchParams({ maxResults: String(Math.min(100, Math.max(1, args.limit || 20))) });
        if (args.pageToken) params.set('pageToken', requiredString(args.pageToken, 1024));
        return untrusted('gmail-drafts', await api.json(url('/drafts?') + params));
      }
      if (!['create', 'update'].includes(action)) throw new GoogleApiError('invalid_arguments');
      const attachments = localAttachments(args.attachments, context.workspaceRoot);
      let threadId;
      let inReplyTo;
      let references = [];
      if (args.replyToId) {
        const original = await message(args.replyToId, true);
        threadId = original.threadId;
        inReplyTo = idHeader(original.headers['message-id']);
        references = [...(String(original.headers.references || '').match(/<[^<>]+>/g) || []), inReplyTo].filter(Boolean).slice(-12);
        if (!args.to) args.to = [address(original.headers.from)];
        if (!args.subject) args.subject = original.headers.subject || '';
      }
      const raw = mime({ to: args.to, cc: args.cc, bcc: args.bcc, subject: args.subject, text: args.text, html: args.html, attachments, inReplyTo, references });
      await approve(approval, { action: action + '-draft', draftId: args.draftId || null, to: emails(args.to), subject: args.subject, attachments: attachments.map(file => file.name) });
      const body = { message: { raw, ...(threadId ? { threadId } : {}) } };
      return api.json(url('/drafts' + (action === 'update' ? '/' + googleId(args.draftId, 128) : '')), { method: action === 'update' ? 'PUT' : 'POST', body });
    },
    async gmail_draft_send({ id }, approval) {
      const draftId = googleId(id, 128);
      const draft = await api.json(url('/drafts/' + draftId) + '?format=metadata');
      await approve(approval, { action: 'send-draft', draftId, threadId: draft.message?.threadId || null });
      return api.json(url('/drafts/send'), { method: 'POST', body: { id: draftId } });
    },
    async gmail_send(args, approval, context = {}) {
      const attachments = localAttachments(args.attachments, context.workspaceRoot);
      const recipientList = emails(args.to);
      const raw = mime({ ...args, to: recipientList, attachments });
      await approve(approval, { action: 'send-email', to: recipientList, cc: args.cc || [], bcc: args.bcc || [], subject: args.subject, message: (args.text || args.html || '').slice(0, 6000), attachments: attachments.map(file => file.name) });
      return api.json(url('/messages/send'), { method: 'POST', body: { raw } });
    },
    async gmail_reply(args, approval, context = {}) {
      const originalRaw = await api.json(url('/messages/' + googleId(args.id, 128)) + '?format=full');
      const original = messageView(originalRaw, true);
      const account = String(api.account() || '').toLowerCase();
      const recipients = [address(original.headers.from)];
      if (args.replyAll) {
        for (const field of ['to', 'cc']) {
          for (const item of String(original.headers[field] || '').split(',')) {
            const parsed = address(item);
            if (parsed && parsed.toLowerCase() !== account) recipients.push(parsed);
          }
        }
      }
      const unique = [...new Set(recipients.filter(Boolean))];
      const parent = idHeader(original.headers['message-id']);
      const references = [...(String(original.headers.references || '').match(/<[^<>]+>/g) || []), parent].filter(Boolean).slice(-12);
      const attachments = localAttachments(args.attachments, context.workspaceRoot);
      const raw = mime({ to: unique, subject: original.headers.subject || '', text: args.text, html: args.html, attachments, inReplyTo: parent, references });
      await approve(approval, { action: args.replyAll ? 'reply-all' : 'reply', to: unique, threadId: original.threadId, subject: original.headers.subject || '', message: (args.text || args.html || '').slice(0, 6000), attachments: attachments.map(file => file.name) });
      return api.json(url('/messages/send'), { method: 'POST', body: { raw, threadId: original.threadId } });
    },
    async gmail_forward(args, approval) {
      const originalRaw = await api.json(url('/messages/' + googleId(args.id, 128)) + '?format=full');
      const original = messageView(originalRaw, true);
      const attachments = await remoteAttachments(original.id, originalRaw);
      const recipients = emails(args.to);
      const intro = optionalString(args.text, 30_000);
      const forwarded = `${intro}${intro ? '\n\n' : ''}---------- Forwarded message ----------\nFrom: ${original.headers.from || ''}\nDate: ${original.headers.date || ''}\nSubject: ${original.headers.subject || ''}\nTo: ${original.headers.to || ''}\n\n${original.body || ''}`;
      const raw = mime({ to: recipients, cc: args.cc, bcc: args.bcc, subject: 'Fwd: ' + (original.headers.subject || ''), text: forwarded, attachments });
      await approve(approval, { action: 'forward-email', to: recipients, subject: original.headers.subject || '', message: intro, attachments: attachments.map(file => file.name) });
      return api.json(url('/messages/send'), { method: 'POST', body: { raw } });
    },
  };
}
