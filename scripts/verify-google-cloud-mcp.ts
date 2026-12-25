// Verifies the built-in Google Cloud setup MCP: scope resolution, loopback
// OAuth (PKCE, state, account and scope checks), incremental grants, secret
// redaction, host wiring, and a real stdio handshake. No Google account needed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { conflictingInstalledMcpName } from '../lib/appstore/mcp-conflicts';
import { installedAppMcpSpecs } from '../lib/appstore/engine/mcp';
import { GOOGLE_CLOUD_MCP_SERVER_NAME, googleCloudMcpSpawnSpec } from '../lib/google-cloud-mcp';

const dir = path.join(process.cwd(), 'scripts', 'google-cloud-mcp');
const load = (name: string) => import(path.join(dir, name));
const { googleCloudPaths, redact } = await load('paths.mjs');
const credentials = await load('credentials.mjs');
const { installGoogleCloudCredentialKey } = await load('credential-vault.mjs');
installGoogleCloudCredentialKey(randomBytes(32));
const { startAuthorization } = await load('oauth.mjs');
const { resolveScopes, SCOPE_CATALOG } = await load('scopes.mjs');
const { createGoogleCloud, inProcessAuthorization, TOOLS } = await load('tools.mjs');
const { createGmail } = await load('gmail.mjs');

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'gcloud-mcp-verify-'));
const paths = googleCloudPaths(path.join(scratch, 'google-cloud'));
const CLIENT_ID = '123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com';
const SECRET = 'GOCSPX-AbCdEfGhIjKlMnOpQrStUvWxYz12';
const REFRESH = '1//0gAbCdEfGhIjKlMnOpQrStUvWxYz-0123456789abcdefghij';
const ANALYTICS = SCOPE_CATALOG['analytics.readonly'].scope;
const SHEETS = SCOPE_CATALOG['sheets.readonly'].scope;
const GMAIL_READ = SCOPE_CATALOG['gmail.readonly'].scope;
const GMAIL_SEND = SCOPE_CATALOG['gmail.send'].scope;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- scopes ------------------------------------------------------------------
const resolved = resolveScopes(['analytics.readonly', SHEETS, ANALYTICS]);
assert.deepEqual(resolved.scopes.map((entry: { scope: string }) => entry.scope), [ANALYTICS, SHEETS], 'duplicates collapse, raw URLs resolve');
assert.deepEqual(resolved.apis, ['analyticsadmin.googleapis.com', 'analyticsdata.googleapis.com', 'sheets.googleapis.com']);
for (const bad of [[], ['nope'], ['https://evil.example/auth/x'], ['https://www.googleapis.com/auth/../x y']]) {
  assert.throws(() => resolveScopes(bad), (error: { code?: string }) => error.code === 'invalid_scopes');
}
assert.equal(resolveScopes(['https://www.googleapis.com/auth/bigquery.readonly']).scopes[0].access, 'unknown');
for (const [name, entry] of Object.entries(SCOPE_CATALOG) as [string, { scope: string; access: string }][]) {
  assert.match(entry.scope, /^https:\/\/www\.googleapis\.com\/auth\/[a-z0-9._/-]+$/, name);
  assert.ok(['read', 'write'].includes(entry.access), name);
}
assert.deepEqual(resolveScopes(['androidpublisher']).apis, ['androidpublisher.googleapis.com']);
assert.deepEqual(resolveScopes(['playdeveloperreporting']).apis, ['playdeveloperreporting.googleapis.com']);
assert.equal(resolveScopes(['androidpublisher']).scopes[0].scope, 'https://www.googleapis.com/auth/androidpublisher');
console.log('  ok scopes: names and raw googleapis URLs resolve; foreign or unknown scopes are refused');

// --- redaction and client validation ----------------------------------------
const leaked = redact(`secret ${SECRET} refresh ${REFRESH} ya29.a0AfB_xyz "refresh_token": "abc" Bearer abc.def`);
for (const needle of [SECRET, REFRESH, 'ya29.a0AfB_xyz', '"abc"', 'abc.def']) assert.ok(!leaked.includes(needle), needle);
const valid = credentials.validateClientInput({ clientId: CLIENT_ID, clientSecret: SECRET, projectId: 'cortex-google-cloud' });
assert.throws(() => credentials.validateClientInput({ clientId: 'nope', clientSecret: SECRET }), /clientId/);
const webJson = path.join(scratch, 'web.json');
fs.writeFileSync(webJson, JSON.stringify({ web: { client_id: CLIENT_ID, client_secret: SECRET } }));
assert.throws(() => credentials.validateClientInput({ jsonPath: webJson }), /Desktop app/);
console.log('  ok redaction masks secrets; client validation refuses malformed and Web clients');

// --- Gmail API and MIME safety without a network listener -------------------
{
  const gmailPaths = googleCloudPaths(path.join(scratch, 'gmail-api'));
  credentials.saveClient(gmailPaths, valid);
  credentials.writeAdc(gmailPaths, { client: valid, refreshToken: REFRESH, email: 'owner@example.com', scopes: [GMAIL_READ, GMAIL_SEND] });
  const posts: string[] = [];
  let profileEmail = 'owner@example.com';
  const gmail = createGmail(gmailPaths, {
    fetchImpl: async (input: string, init: RequestInit) => {
      const url = new URL(input);
      if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'ya29.fixture', expires_in: 3600 });
      if (url.pathname.endsWith('/profile')) return Response.json({ emailAddress: profileEmail, historyId: '500' });
      if (url.pathname.endsWith('/history')) {
        assert.equal(url.searchParams.get('historyTypes'), 'messageAdded');
        if (url.searchParams.get('startHistoryId') === '100') return Response.json({}, { status: 404 });
        if (url.searchParams.get('pageToken') === 'more') {
          return Response.json({ historyId: '502', history: [{ messagesAdded: [{ message: { id: 'a' } }, { message: { id: 'b' } }] }] });
        }
        return Response.json({ historyId: '501', history: [{ messagesAdded: [{ message: { id: 'a' } }] }], nextPageToken: 'more' });
      }
      assert.ok(url.pathname.endsWith('/messages/send'), 'the only write is Gmail messages.send');
      assert.equal(init.method, 'POST');
      const payload = JSON.parse(String(init.body));
      assert.equal(payload.threadId, 'thread123');
      posts.push(Buffer.from(payload.raw, 'base64url').toString('utf8'));
      return Response.json({ id: 'sent123' });
    },
  });
  const reply = {
    message: { threadId: 'thread123', headers: {
      from: 'Sender <sender@example.com>', 'reply-to': 'unexpected@example.net', 'message-id': '<incoming@example.com>',
      subject: 'Re: Báo giá\r\nBcc: unwanted@example.net', references: '<initial@example.com>',
    } },
    body: 'Thank you.', outboundMessageId: '<outgoing@example.com>', expectedEmail: 'owner@example.com', connectionRevision: null,
  };
  assert.deepEqual(await gmail.history('500', 'owner@example.com'), { historyId: '502', messageIds: ['a', 'b'] });
  await assert.rejects(gmail.history('100', 'owner@example.com'), { code: 'history_expired' });
  assert.deepEqual(await gmail.reply(reply), { id: 'sent123' });
  assert.match(posts[0], /^To: sender@example.com\r\n/);
  assert.match(posts[0], /\r\nIn-Reply-To: <incoming@example.com>\r\n/);
  assert.match(posts[0], /\r\nReferences: <initial@example.com>\r\n <incoming@example.com>\r\n/);
  assert.match(posts[0], /\r\nMessage-ID: <outgoing@example.com>\r\n/);
  assert.match(posts[0], /\r\nAuto-Submitted: auto-replied\r\n/);
  assert.doesNotMatch(posts[0], /\r\nBcc:|unexpected@example.net/);
  profileEmail = 'other@example.com';
  await assert.rejects(gmail.reply(reply), { code: 'wrong_account' });
  profileEmail = 'owner@example.com';
  await assert.rejects(gmail.reply({ ...reply, outboundMessageId: 'unsafe\r\nSubject: forged' }), { code: 'unsafe_reply' });
  gmail.disconnect();
  await assert.rejects(gmail.reply(reply), { code: 'gmail_disconnected' });
  assert.equal(posts.length, 1, 'wrong-account, unsafe or disconnected replies never submit a Gmail send');
}
console.log('  ok Gmail MIME: same thread, original sender, sanitized headers and account-bound sends');

// --- loopback OAuth ----------------------------------------------------------
const idToken = (email: string) => `h.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString('base64url')}.s`;
function tokenEndpoint({ email = 'owner@example.com', scope, refresh = REFRESH }: { email?: string; scope: string; refresh?: string }) {
  const seen: URLSearchParams[] = [];
  const impl = async (_url: string, init: { body: URLSearchParams }) => {
    seen.push(new URLSearchParams(init.body));
    return new Response(JSON.stringify({ access_token: 'ya29.t', refresh_token: refresh, id_token: idToken(email), scope }), { status: 200 });
  };
  return { impl, seen };
}
async function consent(scopes: string[], grant: string, options: { email?: string } = {}) {
  const endpoint = tokenEndpoint({ scope: `openid email ${grant}`, ...options });
  const saved: unknown[] = [];
  const flow = await startAuthorization({ client: valid, scopes, expectedEmail: 'Owner@Example.com', fetchImpl: endpoint.impl, onTokens: (t: unknown) => saved.push(t) });
  const url = new URL(flow.authUrl);
  return { flow, url, saved, endpoint, state: url.searchParams.get('state') as string };
}
{
  const { flow, url, saved, endpoint, state } = await consent([ANALYTICS, SHEETS], `${ANALYTICS} ${SHEETS}`);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), `openid email ${ANALYTICS} ${SHEETS}`);
  assert.equal(url.searchParams.get('login_hint'), 'owner@example.com');
  assert.equal((await fetch(`${flow.redirectUri}?state=forged&code=x`)).status, 400);
  assert.equal(endpoint.seen.length, 0, 'forged state must not reach the token endpoint');
  const page = await (await fetch(`${flow.redirectUri}?state=${encodeURIComponent(state)}&code=c`)).text();
  assert.match(page, /window\.close\(\)/);
  assert.equal(flow.state().status, 'completed');
  assert.deepEqual((saved[0] as { scopes: string[] }).scopes, [ANALYTICS, SHEETS]);
}
{
  const { flow, saved, state } = await consent([ANALYTICS, SHEETS], ANALYTICS);
  await fetch(`${flow.redirectUri}?state=${encodeURIComponent(state)}&code=c`);
  assert.equal(flow.state().error.code, 'scope_not_granted');
  assert.match(flow.state().error.message, /sheets/);
  assert.equal(saved.length, 0, 'a partially ticked consent must not save a narrower token');
}
{
  const { flow, saved, state } = await consent([ANALYTICS], ANALYTICS, { email: 'other@else.com' });
  await fetch(`${flow.redirectUri}?state=${encodeURIComponent(state)}&code=c`);
  assert.equal(flow.state().error.code, 'account_mismatch');
  assert.equal(saved.length, 0);
}
console.log('  ok OAuth: PKCE, requested scopes on the consent URL, forged state, partial grant and wrong account save nothing');

// --- tools: incremental grants, status, reset --------------------------------
let granted = `${ANALYTICS}`;
let mailboxWrites = 0;
let tokenRequests = 0;
const probeFetch = async (url: string | URL, init: { body?: URLSearchParams }) => {
  if (new URL(url).hostname === 'gmail.googleapis.com') {
    const resource = new URL(url).pathname;
    if (resource === '/gmail/v1/users/me/profile') {
      return Response.json({ emailAddress: 'owner@example.com', historyId: '15' });
    }
    if (resource === '/gmail/v1/users/me/messages') {
      assert.equal(new URL(url).searchParams.get('q'), 'is:unread');
      return Response.json({ messages: [{ id: 'message123' }], nextPageToken: 'more' });
    }
    if (resource === '/gmail/v1/users/me/messages/message123') {
      return Response.json({ id: 'message123', threadId: 'thread123', snippet: 'Gmail search fixture', payload: { headers: [
        { name: 'From', value: 'Customer <recipient@example.com>' }, { name: 'Subject', value: 'Fixture thread' },
        { name: 'Message-ID', value: '<test@example.com>' },
      ] } });
    }
    if (resource === '/gmail/v1/users/me/threads/thread123') {
      return Response.json({ id: 'thread123', messages: [] });
    }
    if (resource === '/gmail/v1/users/me/messages/send') {
      mailboxWrites++;
      assert.equal(JSON.parse(String(init.body)).threadId, 'thread123');
      return Response.json({ id: 'approvedSentMessage' });
    }
    throw new Error('Unexpected Gmail request in verifier');
  }
  tokenRequests++;
  const body = new URLSearchParams(init.body);
  if (body.get('grant_type') === 'authorization_code') {
    return new Response(JSON.stringify({ access_token: 'ya29.x', refresh_token: REFRESH, id_token: idToken('owner@example.com'), scope: `openid email ${granted}` }), { status: 200 });
  }
  return new Response(JSON.stringify({ access_token: 'ya29.x' }), { status: 200 });
};
const requestedScopes: string[][] = [];
const cloud = createGoogleCloud(paths, {
  fetchImpl: probeFetch,
  startAuthorizationImpl: async (args: { scopes: string[]; expectedEmail?: string }) => {
    requestedScopes.push(args.scopes);
    return inProcessAuthorization({ paths, fetchImpl: probeFetch })(args);
  },
});
assert.equal(new Set(TOOLS.map(({ name }: { name: string }) => name)).size, TOOLS.length);
for (const name of [
  'gmail_profile', 'gmail_search', 'gmail_read', 'gmail_attachment_save', 'gmail_labels', 'gmail_modify', 'gmail_trash',
  'gmail_draft', 'gmail_draft_send', 'gmail_send', 'gmail_reply', 'gmail_forward',
  'mail_status', 'mail_search', 'mail_read', 'mail_draft_reply', 'mail_send_reply', 'mail_send',
  'drive_search', 'drive_recent', 'drive_list', 'drive_metadata', 'drive_fetch', 'drive_export', 'drive_upload',
  'drive_create', 'drive_copy', 'drive_update', 'drive_share', 'drive_delete',
  'docs_get', 'docs_edit', 'docs_batch_update',
  'sheets_metadata', 'sheets_read', 'sheets_search_rows', 'sheets_write', 'sheets_append', 'sheets_batch_update',
  'calendar_list', 'calendar_events', 'calendar_get', 'calendar_create', 'calendar_update', 'calendar_delete',
]) {
  assert.ok(cloud.listTools().some((tool: { name: string }) => tool.name === name));
}
for (const removed of ['gmail_status', 'gmail_connect', 'gmail_get_thread', 'gmail_disconnect', 'docs_read']) {
  assert.ok(!cloud.listTools().some((tool: { name: string }) => tool.name === removed));
}
let result = await cloud.call('google_cloud_authorize', { scopes: ['analytics.readonly'] });
assert.equal(result.json.error, 'no_client');
result = await cloud.call('google_cloud_save_client', { clientId: CLIENT_ID, clientSecret: SECRET, projectId: 'cortex-google-cloud' });
assert.ok(!JSON.stringify(result.json).includes(SECRET), 'save_client must not echo the secret');
result = await cloud.call('google_cloud_authorize', { scopes: ['nonsense'] });
assert.equal(result.json.error, 'invalid_scopes');
async function approve(scopes: string[], grant: string) {
  granted = grant;
  const out = await cloud.call('google_cloud_authorize', { scopes, expectedEmail: 'owner@example.com' });
  assert.match(out.json.authUrl, /^https:\/\/accounts\.google\.com\//);
  const url = new URL(out.json.authUrl);
  await fetch(`${url.searchParams.get('redirect_uri')}?state=${encodeURIComponent(url.searchParams.get('state') as string)}&code=c`);
  await sleep(450);
  return out.json;
}
let first = await approve(['analytics.readonly'], ANALYTICS);
assert.deepEqual(first.apisToEnable, ['analyticsadmin.googleapis.com', 'analyticsdata.googleapis.com']);
assert.deepEqual(first.keeping, []);
let status = await cloud.call('google_cloud_status', {});
assert.deepEqual(status.json.grantedScopes, [ANALYTICS]);
assert.equal(status.json.authorizationWorks, true);
assert.equal(status.json.account, 'owner@example.com');
const tokenRequestsBeforeLocalStatus = tokenRequests;
const localStatus = await cloud.status(false);
assert.equal(localStatus.authorizationWorks, true);
assert.equal(tokenRequests, tokenRequestsBeforeLocalStatus, 'Settings local status must not call Google');
const widened = await approve(['sheets.readonly'], `${ANALYTICS} ${SHEETS}`);
assert.deepEqual(widened.keeping, [ANALYTICS], 'widening must report what it keeps');
assert.deepEqual(requestedScopes[requestedScopes.length - 1], [ANALYTICS, SHEETS], 'the second consent must request old and new scopes together');
status = await cloud.call('google_cloud_status', {});
assert.deepEqual(status.json.grantedScopes, [ANALYTICS, SHEETS]);
assert.ok(!JSON.stringify(status.json).includes(REFRESH) && !JSON.stringify(status.json).includes(SECRET));
const listing = await cloud.call('google_cloud_scopes', {});
assert.ok(listing.json.scopes.some((s: { name: string; apis: string[] }) => s.name === 'gmail.readonly' && s.apis.includes('gmail.googleapis.com')));
assert.equal((await cloud.call('gmail_status', {})).json.connected, false);
assert.equal((await cloud.call('gmail_connect', { access: 'full' })).isError, true);
const wrongAccount = await cloud.call('gmail_connect', { access: 'read-send', expectedEmail: 'other@example.com' });
assert.equal(wrongAccount.isError, true);
assert.equal(wrongAccount.json.error, 'wrong_account');
granted = `${ANALYTICS} ${SHEETS} ${GMAIL_READ} ${GMAIL_SEND}`;
const gmailConsent = await cloud.call('gmail_connect', { access: 'read-send' });
assert.ok(!gmailConsent.isError, JSON.stringify(gmailConsent.json));
const gmailUrl = new URL(gmailConsent.json.authUrl);
assert.equal(gmailUrl.searchParams.get('login_hint'), 'owner@example.com');
assert.deepEqual(requestedScopes.at(-1), [ANALYTICS, SHEETS, GMAIL_READ, GMAIL_SEND]);
assert.equal((await cloud.call('gmail_status', {})).json.authorization.status, 'waiting');
assert.equal((await cloud.call('gmail_connect', { access: 'read' })).json.error, 'authorization_pending');
await fetch(`${gmailUrl.searchParams.get('redirect_uri')}?state=${encodeURIComponent(gmailUrl.searchParams.get('state') as string)}&code=c`);
await sleep(450);
const gmailStatus = await cloud.call('gmail_status', {});
assert.equal(gmailStatus.json.connected, true);
assert.equal(gmailStatus.json.account, 'owner@example.com');
assert.equal(gmailStatus.json.canSend, true);
assert.ok(!JSON.stringify(gmailStatus.json).includes(REFRESH));
const gmailSearch = await cloud.call('gmail_search', { query: 'is:unread' });
assert.ok(!gmailSearch.isError, JSON.stringify(gmailSearch.json));
assert.match(JSON.stringify(gmailSearch.json), /thread123/);
assert.equal(gmailSearch.json.nextPageToken, 'more');
const gmailThread = await cloud.call('gmail_get_thread', { id: 'thread123' });
assert.ok(!gmailThread.isError, JSON.stringify(gmailThread.json));
assert.match(JSON.stringify(gmailThread.json), /thread123/);
assert.equal((await cloud.call('mail_send_reply', { id: 'message123', body: 'Fixture reply' })).json.error, 'approval_required');
assert.equal(mailboxWrites, 0);
const approved = await cloud.call('mail_send_reply', { id: 'message123', body: 'Fixture reply' }, { approve: async (op: any) => {
  assert.deepEqual(op.to, ['recipient@example.com']);
  assert.equal(op.message, 'Fixture reply');
  return true;
} });
assert.equal(approved.json.id, 'approvedSentMessage');
assert.equal(mailboxWrites, 1);
assert.ok(!(await cloud.call('gmail_disconnect', {})).isError);
assert.equal((await cloud.call('gmail_status', {})).json.connected, false);
assert.ok(!(await cloud.call('gmail_search', { query: 'is:unread' })).isError, 'chat Gmail tools stay separate from Auto-Reply disconnect');
assert.equal((await cloud.call('google_cloud_status', {})).json.authorizationWorks, true);
const reconnected = await cloud.call('gmail_connect', { access: 'read-send' });
assert.equal(reconnected.json.connected, true);
assert.equal(reconnected.json.authUrl, undefined, 'a still-valid Gmail grant is reused');
console.log('  ok Gmail: same-account consent preserves Google scopes; mailbox reads and Gmail-only disconnect');
const reset = await cloud.call('google_cloud_reset', {});
assert.deepEqual(reset.json.removed.sort(), ['adc', 'client', 'meta']);
console.log('  ok tools: consent widens instead of replacing, status lists grants without secrets, reset clears local state');

// --- host wiring -------------------------------------------------------------
const spec = googleCloudMcpSpawnSpec({ origin: 'http://127.0.0.1:32000', turnId: 'fixture-turn' });
assert.ok(spec, 'spawn spec must exist in the source checkout');
assert.equal(spec.name, GOOGLE_CLOUD_MCP_SERVER_NAME);
assert.match(spec.env.CORTEX_GOOGLE_MCP_GRANT, /^[0-9a-f]{64}$/);
assert.equal(spec.env.CORTEX_GOOGLE_CLOUD_DIR, undefined);
for (const provider of ['codex', 'claude', 'grok', 'meta'] as const) {
  assert.ok(installedAppMcpSpecs({ provider, origin: 'http://127.0.0.1:32000', approvalTurnId: 'fixture-turn' })
    .some(entry => entry.name === GOOGLE_CLOUD_MCP_SERVER_NAME && entry.env.CORTEX_GOOGLE_MCP_TURN === 'fixture-turn'), provider);
}
assert.equal(
  conflictingInstalledMcpName({ id: 'x', surfaces: { mcp: [{ name: GOOGLE_CLOUD_MCP_SERVER_NAME }] } } as never),
  GOOGLE_CLOUD_MCP_SERVER_NAME,
  'an App Store app must not shadow the built-in name',
);
console.log('  ok wiring: offered to every provider and reserved against App Store apps');

const googleAccountHook = fs.readFileSync(path.join(process.cwd(), 'components/google-account/useGoogleAccount.ts'), 'utf8');
const googleAccountSection = fs.readFileSync(path.join(process.cwd(), 'components/google-account/GoogleAccountSection.tsx'), 'utf8');
const sessionsApp = fs.readFileSync(path.join(process.cwd(), 'components/SessionsApp.tsx'), 'utf8');
const electronMain = fs.readFileSync(path.join(process.cwd(), 'electron/main.js'), 'utf8');
assert.ok(googleAccountHook.includes('await openInternalBrowser(url.href)'), 'Google consent must open in Cortex Internal Browser');
assert.ok(!googleAccountHook.includes('openExternalUrl'), 'Google consent must not launch the system browser');
assert.ok(sessionsApp.includes('onOpenGoogleConsent={openGoogleConsentInInternalBrowser}'));
assert.ok(sessionsApp.includes('await openUrlInInternalBrowser(target.href)'));
assert.ok(googleAccountSection.includes('className={styles.avatar}'), 'Connected Google account must render its local avatar');
assert.ok(electronMain.includes('seedGoogleVaultKey'), 'Development vault delivery must retry before its heartbeat');
console.log('  ok consent surface: Google authorization is routed into Cortex Internal Browser');

// --- real stdio handshake ----------------------------------------------------
const relay = createServer(async (request, response) => {
  assert.equal(request.headers['x-cortex-google-grant'], spec.env.CORTEX_GOOGLE_MCP_GRANT);
  assert.equal(request.headers['x-cortex-google-turn'], 'fixture-turn');
  const buffers: Uint8Array[] = [];
  for await (const chunk of request) buffers.push(chunk);
  const { tool, arguments: args } = JSON.parse(Buffer.concat(buffers).toString());
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(await cloud.call(tool, args)));
});
await new Promise<void>(resolve => relay.listen(0, '127.0.0.1', resolve));
const address = relay.address();
assert.ok(address && typeof address !== 'string');
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(dir, 'server.mjs')],
  env: { ...process.env, ...spec.env, CORTEX_GOOGLE_MCP_ORIGIN: `http://127.0.0.1:${address.port}` } as Record<string, string>,
});
const client = new Client({ name: 'verify', version: '1.0.0' });
await client.connect(transport);
try {
  const tools = await client.listTools();
  assert.ok(tools.tools.some(({ name }) => name === 'mail_send_reply'));
  assert.ok(!tools.tools.some(({ name }) => name === 'google_cloud_save_client'));
  const called = await client.callTool({ name: 'google_cloud_status', arguments: {} });
  const body = JSON.parse((called.content as { text: string }[])[0].text);
  assert.equal(body.client, null);
  assert.match(body.next, /google-cloud-setup/);
  const bad = await client.callTool({ name: 'google_cloud_authorize', arguments: { scopes: ['x'] } });
  assert.equal(bad.isError, true);
} finally {
  await client.close();
  await new Promise<void>(resolve => relay.close(() => resolve()));
}
console.log('  ok stdio: server lists Google Cloud and Gmail tools and answers status and errors');

fs.rmSync(scratch, { recursive: true, force: true });
console.log('google-cloud-mcp verification passed');
