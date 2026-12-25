import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { installGoogleCloudCredentialKey } from './credential-vault.mjs';
import { saveClient, writeAdc } from './credentials.mjs';
import { googleCloudPaths } from './paths.mjs';
import { createGoogleCloud, TOOL_APPROVALS } from './tools.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-google-v5-'));
const workspace = path.join(root, 'workspace');
fs.mkdirSync(workspace);
fs.writeFileSync(path.join(workspace, 'upload.txt'), 'fixture upload');
installGoogleCloudCredentialKey(randomBytes(32));
const paths = googleCloudPaths(path.join(root, 'google-cloud'));
const client = {
  clientId: '123456789012-v5fixture.apps.googleusercontent.com',
  clientSecret: 'GOCSPX-v5FixtureSecret', projectId: 'cortex-v5-fixture', audience: 'external-production',
};
saveClient(paths, client);
writeAdc(paths, { client, refreshToken: '1//v5-fixture-refresh', email: 'owner@example.com', scopes: [
  'https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/spreadsheets',
] });

const writes = [];
const message = {
  id: 'msg1', threadId: 'thread1', internalDate: '1700000000000', labelIds: ['INBOX'], snippet: 'fixture',
  payload: { mimeType: 'multipart/mixed', headers: [
    { name: 'From', value: 'Sender <sender@example.com>' }, { name: 'To', value: 'owner@example.com' },
    { name: 'Subject', value: 'Fixture subject' }, { name: 'Message-ID', value: '<fixture@example.com>' },
  ], parts: [
    { mimeType: 'text/plain', body: { data: Buffer.from('fixture body').toString('base64url') } },
    { mimeType: 'application/pdf', filename: 'invoice.pdf', body: { attachmentId: 'a'.repeat(1024), size: 7 } },
  ] },
};

function json(value, status = 200) { return Response.json(value, { status }); }

const mockFetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const method = init.method || 'GET';
  if (url.href === 'https://oauth2.googleapis.com/token') return json({ access_token: 'ya29.v5fixture', expires_in: 3600 });
  if (method !== 'GET') writes.push({ url: url.href, method, body: init.body });

  if (url.hostname === 'gmail.googleapis.com') {
    const resource = url.pathname.replace('/gmail/v1/users/me', '');
    if (resource === '/profile') return json({ emailAddress: 'owner@example.com', messagesTotal: 9, threadsTotal: 4, historyId: '99' });
    if (resource === '/messages') return json({ messages: [{ id: 'msg1', threadId: 'thread1' }] });
    if (resource === '/messages/msg1') return json(message);
    if (resource === '/threads/thread1') return json({ id: 'thread1', messages: [message] });
    if (resource === `/messages/msg1/attachments/${'a'.repeat(1024)}`) return json({ data: Buffer.from('PDFDATA').toString('base64url'), size: 7 });
    if (resource === '/labels' && method === 'GET') return json({ labels: [{ id: 'INBOX', name: 'INBOX', messagesUnread: 2 }] });
    if (resource === '/labels') return json({ id: 'Label_1', name: 'Fixture' });
    if (resource === '/messages/batchModify') return json({});
    if (resource === '/messages/msg1/trash' || resource === '/messages/msg1/untrash') return json({ id: 'msg1' });
    if (resource === '/drafts' && method === 'GET') return json({ drafts: [{ id: 'd1' }] });
    if (resource === '/drafts' || resource === '/drafts/d1') return json({ id: 'd1', message: { id: 'dm1', threadId: 'thread1' } });
    if (resource === '/drafts/d1' && method === 'GET') return json({ id: 'd1', message: { id: 'dm1', threadId: 'thread1' } });
    if (resource === '/drafts/send') return json({ id: 'sent-draft' });
    if (resource === '/messages/send') return json({ id: 'sent1', threadId: 'thread1' });
  }

  if (url.hostname === 'www.googleapis.com' && url.pathname.startsWith('/drive/v3')) {
    if (url.pathname === '/drive/v3/drives') return json({ drives: [{ id: 'drive1', name: 'Shared' }] });
    if (url.pathname === '/drive/v3/files') {
      if (method === 'GET') return json({ files: [{ id: 'doc1', name: 'Doc', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-01-01T00:00:00Z' }] });
      return json({ id: 'created1', name: 'Created', mimeType: JSON.parse(String(init.body)).mimeType, webViewLink: 'https://drive.google.com/x' });
    }
    const id = url.pathname.split('/').at(-1);
    if (url.pathname.endsWith('/copy')) return json({ id: 'copy1', name: 'Copy' });
    if (url.pathname.includes('/permissions')) return json({ id: 'perm1', role: 'reader', type: 'user' });
    if (url.searchParams.get('alt') === 'media') return new Response('plain file');
    if (url.pathname.includes('/export')) return new Response('exported');
    if (method !== 'GET') return json({ id, name: 'Updated', trashed: true });
    const map = {
      doc1: { id: 'doc1', name: 'Doc', mimeType: 'application/vnd.google-apps.document', parents: [] },
      sheet1: { id: 'sheet1', name: 'Sheet', mimeType: 'application/vnd.google-apps.spreadsheet', parents: [] },
      text1: { id: 'text1', name: 'notes.txt', mimeType: 'text/plain', parents: [] },
    };
    return json(map[id] || { id, name: 'File', mimeType: 'text/plain', parents: [] });
  }
  if (url.hostname === 'www.googleapis.com' && url.pathname.startsWith('/upload/drive/v3/files')) return json({ id: 'uploaded1', name: 'upload.txt' });

  if (url.hostname === 'www.googleapis.com' && url.pathname.startsWith('/calendar/v3')) {
    if (url.pathname.endsWith('/calendarList')) return json({ items: [{ id: 'owner@example.com', primary: true }] });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (url.pathname.endsWith('/events') && method === 'GET') return json({ items: [{ id: 'evt1', summary: 'Standup' }] });
    return json({ id: 'evt1', summary: 'Standup' });
  }

  if (url.hostname === 'docs.googleapis.com') {
    if (url.pathname.endsWith(':batchUpdate')) return json({ documentId: 'doc1', replies: [] });
    return json({ documentId: 'doc1', title: 'Fixture Doc', body: { content: [
      { startIndex: 1, endIndex: 8, paragraph: { elements: [{ textRun: { content: 'Hello\n' } }], paragraphStyle: { namedStyleType: 'HEADING_1' } } },
    ] } });
  }

  if (url.hostname === 'sheets.googleapis.com') {
    if (url.pathname.endsWith(':batchUpdate')) return json({ spreadsheetId: 'sheet1', replies: [] });
    if (url.pathname.includes('/values:batchGet')) return json({ spreadsheetId: 'sheet1', valueRanges: [{ range: 'Tab!A1:B2', values: [['A', 'B'], ['1', '2']] }] });
    if (url.pathname.includes('/values/') && (method === 'PUT' || method === 'POST')) return json({ updatedRows: 1, updates: { updatedRows: 1 } });
    if (url.pathname.includes('/values/')) return json({ range: 'Tab!A1:B2', values: [['A', 'B'], ['needle', '2']] });
    return json({ spreadsheetId: 'sheet1', properties: { title: 'Fixture' }, sheets: [{ properties: { sheetId: 0, title: 'Tab', gridProperties: { rowCount: 10, columnCount: 5 } } }] });
  }
  throw new Error(`Unexpected fixture request: ${method} ${url.href}`);
};

const cloud = createGoogleCloud(paths, { fetchImpl: mockFetch, startAuthorizationImpl: async () => 'https://accounts.google.com/o/oauth2/v2/auth' });
const allow = async () => true;
const deny = async () => false;
const call = (name, args = {}, approve = allow) => cloud.call(name, args, { approve, workspaceRoot: workspace });

test('Gmail phase 1 tools read, modify, save attachments and gate outbound changes', async () => {
  assert.equal((await call('gmail_profile')).json.data.emailAddress, 'owner@example.com');
  assert.equal((await call('gmail_search', { query: 'invoice' })).json.data[0].id, 'msg1');
  assert.equal((await call('gmail_read', { ids: ['msg1'], threadIds: ['thread1'] })).json.data.length, 2);
  const saved = (await call('gmail_attachment_save', { messageId: 'msg1', attachmentId: 'a'.repeat(1024), filename: 'invoice.pdf' })).json;
  assert.ok(saved.path?.startsWith(path.join(fs.realpathSync(workspace), 'google-downloads')) && fs.existsSync(saved.path), JSON.stringify(saved));
  assert.equal((await call('gmail_labels', { action: 'list' })).json.data.labels[0].messagesUnread, 2);
  assert.equal((await call('gmail_labels', { action: 'create', name: 'Fixture' })).json.id, 'Label_1');
  assert.equal((await call('gmail_modify', { ids: ['msg1'], archive: true })).json.modified, 1);
  const beforeTrash = writes.length;
  assert.equal((await call('gmail_trash', { ids: ['msg1'] }, deny)).json.error, 'approval_required');
  assert.equal(writes.length, beforeTrash);
  assert.equal((await call('gmail_trash', { ids: ['msg1'] })).json.changed, 1);
  assert.equal((await call('gmail_draft', { action: 'list' })).json.data.drafts[0].id, 'd1');
  assert.equal((await call('gmail_draft', { action: 'create', to: ['sender@example.com'], subject: 'Draft', text: 'Body', attachments: ['upload.txt'] })).json.id, 'd1');
  assert.equal((await call('gmail_draft_send', { id: 'd1' })).json.id, 'sent-draft');
  const beforeSend = writes.length;
  assert.equal((await call('gmail_send', { to: ['sender@example.com'], subject: 'Hi', text: 'Body' }, deny)).json.error, 'approval_required');
  assert.equal(writes.length, beforeSend);
  assert.equal((await call('gmail_send', { to: ['sender@example.com'], subject: 'Hi', text: 'Body', attachments: ['upload.txt'] })).json.id, 'sent1');
  assert.equal((await call('gmail_reply', { id: 'msg1', text: 'Reply' })).json.id, 'sent1');
  assert.equal((await call('gmail_forward', { id: 'msg1', to: ['other@example.com'], text: 'FYI' })).json.id, 'sent1');
});

test('Drive phase 1 tools cover search, content, workspace IO and mandatory approval', async () => {
  assert.equal((await call('drive_search', { query: 'Doc' })).json.data[0].id, 'doc1');
  assert.equal((await call('drive_recent')).json.data[0].id, 'doc1');
  assert.equal((await call('drive_list', { sharedDrives: true })).json.data.drives[0].id, 'drive1');
  assert.equal((await call('drive_metadata', { id: 'doc1' })).json.data.id, 'doc1');
  assert.match((await call('drive_fetch', { id: 'doc1' })).json.data.markdown, /Hello/);
  const exported = (await call('drive_export', { id: 'doc1', format: 'pdf' })).json;
  assert.ok(fs.existsSync(exported.path));
  assert.equal((await call('drive_upload', { path: 'upload.txt' })).json.id, 'uploaded1');
  assert.equal((await call('drive_create', { name: 'Folder', mimeType: 'folder' })).json.id, 'created1');
  assert.equal((await call('drive_create', { name: 'Sheet', mimeType: 'sheet', tabs: ['Data', 'Archive'], headers: ['Name', 'Value'] })).json.id, 'created1');
  assert.equal((await call('drive_copy', { id: 'doc1' })).json.id, 'copy1');
  assert.equal((await call('drive_update', { id: 'text1', name: 'Renamed' })).json.name, 'Updated');
  const beforeShare = writes.length;
  assert.equal((await call('drive_share', { id: 'doc1', email: 'other@example.com' }, deny)).json.error, 'approval_required');
  assert.equal(writes.length, beforeShare);
  assert.equal((await call('drive_share', { id: 'doc1', email: 'other@example.com' })).json.id, 'perm1');
  const beforeDelete = writes.length;
  assert.equal((await call('drive_delete', { id: 'doc1' }, deny)).json.error, 'approval_required');
  assert.equal(writes.length, beforeDelete);
  assert.equal((await call('drive_delete', { id: 'doc1' })).json.trashed, true);
  const outside = path.join(root, 'outside.txt'); fs.writeFileSync(outside, 'no');
  assert.equal((await call('drive_upload', { path: outside })).json.error, 'local_path_outside_workspace');
});

test('Docs and Sheets phase 1 tools expose structured reads and bounded writes', async () => {
  assert.equal((await call('docs_get', { id: 'doc1' })).json.data.documentId, 'doc1');
  assert.equal((await call('docs_edit', { id: 'doc1', action: 'append', text: 'More' })).json.documentId, 'doc1');
  assert.equal((await call('docs_batch_update', { id: 'doc1', requests: [{ insertText: { location: { index: 1 }, text: 'x' } }] })).json.documentId, 'doc1');
  assert.equal((await call('sheets_metadata', { spreadsheetId: 'sheet1' })).json.data.spreadsheetId, 'sheet1');
  assert.equal((await call('sheets_read', { spreadsheetId: 'sheet1', ranges: ['Tab!A1:B2'] })).json.data.valueRanges.length, 1);
  assert.equal((await call('sheets_search_rows', { spreadsheetId: 'sheet1', range: 'Tab!A1:B2', query: 'needle' })).json.data[0].row, 2);
  assert.equal((await call('sheets_write', { spreadsheetId: 'sheet1', range: 'Tab!A1', values: [['x']] })).json.updatedRows, 1);
  assert.equal((await call('sheets_append', { spreadsheetId: 'sheet1', range: 'Tab!A:B', values: [['x']] })).json.updates.updatedRows, 1);
  assert.equal((await call('sheets_batch_update', { spreadsheetId: 'sheet1', requests: [{ addSheet: { properties: { title: 'New' } } }] })).json.spreadsheetId, 'sheet1');
});

test('tool policy table keeps external/destructive actions mandatory', () => {
  for (const name of ['gmail_trash', 'gmail_draft_send', 'gmail_send', 'gmail_reply', 'gmail_forward', 'mail_send_reply', 'mail_send', 'drive_share', 'drive_delete']) {
    assert.equal(TOOL_APPROVALS[name], 'always', name);
  }
  for (const name of ['gmail_modify', 'gmail_draft', 'drive_upload', 'drive_create', 'drive_copy', 'drive_update', 'docs_edit', 'docs_batch_update', 'sheets_write', 'sheets_append', 'sheets_batch_update']) {
    assert.equal(TOOL_APPROVALS[name], 'write', name);
  }
});

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('Calendar tools read and change events without the mandatory approval dialog', async () => {
  for (const name of ['calendar_create', 'calendar_update', 'calendar_delete']) assert.equal(TOOL_APPROVALS[name], 'write', name);
  assert.equal((await call('calendar_list')).json.data.items[0].primary, true);
  assert.equal((await call('calendar_events', { query: 'standup', timeMin: '2026-01-01' })).json.data.items[0].id, 'evt1');
  assert.equal((await call('calendar_get', { eventId: 'evt1' })).json.data.id, 'evt1');

  const event = { summary: 'Standup', start: '2026-01-02T09:00', end: '2026-01-02T09:30', timeZone: 'Asia/Ho_Chi_Minh' };
  assert.equal((await call('calendar_create', event)).json.id, 'evt1');
  const created = writes.at(-1);
  assert.match(created.url, /\/calendars\/primary\/events\?sendUpdates=none$/);
  assert.equal(JSON.parse(created.body).start.dateTime, '2026-01-02T09:00:00');

  await call('calendar_update', { calendarId: 'team#x@group.calendar.google.com', eventId: 'evt1', start: '2026-01-03', end: '2026-01-04', notify: true });
  const updated = writes.at(-1);
  assert.equal(updated.method, 'PATCH');
  assert.match(updated.url, /team%23x%40group\.calendar\.google\.com\/events\/evt1\?sendUpdates=all$/);
  assert.deepEqual(JSON.parse(updated.body).start, { date: '2026-01-03', dateTime: null, timeZone: null });

  assert.equal((await call('calendar_delete', { eventId: 'evt1' })).json.deleted, true);
  const before = writes.length;
  assert.equal((await call('calendar_create', { ...event, timeZone: undefined })).json.error, 'invalid_event_time');
  assert.equal((await call('calendar_delete', { calendarId: '..', eventId: 'evt1' })).json.error, 'invalid_google_id');
  assert.equal((await call('calendar_delete', { eventId: 'evt1' }, deny)).json.error, 'approval_required');
  assert.equal(writes.length, before);
});
