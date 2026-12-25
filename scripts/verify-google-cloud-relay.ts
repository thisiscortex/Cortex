import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installGoogleCloudCredentialKey } from '../scripts/google-cloud-mcp/credential-vault.mjs';
import { saveClient, validateClientInput, writeAdc } from '../scripts/google-cloud-mcp/credentials.mjs';
import { googleCloudPaths } from '../scripts/google-cloud-mcp/paths.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cortex-google-relay-'));
process.env.CORTEX_DATA_DIR = root;
const { registerApprovalTurn, resolvePending, unregisterApprovalTurn } = await import('../lib/approval-registry');
const { googleMcpGrant } = await import('../lib/google-account/mcp-grant');
installGoogleCloudCredentialKey(randomBytes(32));
const paths = googleCloudPaths(path.join(root, 'google-cloud'));
const client = validateClientInput({
  clientId: '123456789012-fixtureonly.apps.googleusercontent.com',
  clientSecret: 'GOCSPX-FixtureOnlyRelay',
  projectId: 'cortex-google-fixture',
  audience: 'external-production',
});
saveClient(paths, client);
writeAdc(paths, { client, email: 'owner@example.com', refreshToken: 'fixture-refresh', scopes: [
  'https://www.googleapis.com/auth/gmail.readonly', 'https://www.googleapis.com/auth/gmail.compose',
] });

const originalFetch = globalThis.fetch;
let sent = 0;
let revoked = 0;
const mock = async (source: RequestInfo | URL, init?: RequestInit) => {
  const url = String(source);
  if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'fixture-access', expires_in: 900 });
  if (url === 'https://oauth2.googleapis.com/revoke') { revoked++; assert.equal(init?.method, 'POST'); return new Response(''); }
  if (new URL(url).pathname.endsWith('/profile')) return Response.json({ emailAddress: 'owner@example.com', historyId: '350' });
  if (new URL(url).pathname.endsWith('/messages/fixture')) return Response.json({
    id: 'fixture', threadId: 'original-thread', payload: { headers: [
      { name: 'From', value: 'sender@example.com' },
      { name: 'Subject', value: 'Fixture subject' },
      { name: 'Message-ID', value: '<original@example.com>' },
    ] },
  });
  if (new URL(url).pathname.endsWith('/messages/send')) {
    sent++;
    const message = JSON.parse(String(init?.body));
    assert.equal(message.threadId, 'original-thread');
    assert.match(Buffer.from(message.raw, 'base64url').toString(), /To: sender@example.com/);
    return Response.json({ id: 'fixture-sent' });
  }
  if (url.startsWith('https://docs.googleapis.com/v1/documents/')) {
    const fields = new URL(url).searchParams.get('fields') ?? '';
    assert.equal(fields.split('(').length, fields.split(')').length);
    return Response.json({ documentId: 'fixture-doc', title: 'Fixture' });
  }
  throw new Error('Unexpected fixture request: ' + url);
};
globalThis.fetch = mock as typeof fetch;

try {
  const { POST } = await import('../app/api/google-cloud/mcp/route');
  const { revokeLocalGoogleGrant } = await import('../lib/google-account/google-cloud-host');
  const post = (tool: string, turn: string, grant = googleMcpGrant(turn)) => POST(new Request('http://127.0.0.1:32000/api/google-cloud/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cortex-google-grant': grant, 'x-cortex-google-turn': turn },
    body: JSON.stringify({ tool, arguments: { id: 'fixture', body: 'Fixture reply.' } }),
  }));
  assert.equal((await post('mail_status', 'fake-turn', 'invalid')).status, 403);
  assert.equal((await (await post('docs_get', 'read-only')).json()).json.data.documentId, 'fixture-doc');
  assert.equal((await (await post('google_cloud_save_client', 'read-only')).json()).json.error, 'tool_unavailable');
  assert.equal((await (await post('mail_send_reply', 'closed-turn')).json()).json.error, 'approval_required');
  assert.equal(sent, 0);

  let grant: 'allow' | 'deny' = 'deny';
  let cards = 0;
  registerApprovalTurn({
    turnId: 'fixture-turn', sessionId: 'fixture-session',
    send(message) {
      const prompt = message as { type: string; command: string; id: string };
      if (prompt.type !== 'approval') return;
      const operation = JSON.parse(prompt.command);
      assert.deepEqual(operation, {
        account: 'owner@example.com', action: 'reply', to: ['sender@example.com'], threadId: 'original-thread',
        subject: 'Fixture subject', message: 'Fixture reply.', attachments: [],
      });
      cards++;
      queueMicrotask(() => resolvePending(prompt.id, grant));
    },
  });
  assert.equal((await (await post('mail_send_reply', 'fixture-turn')).json()).json.error, 'approval_required');
  assert.equal(sent, 0);
  grant = 'allow';
  assert.equal((await (await post('mail_send_reply', 'fixture-turn')).json()).json.id, 'fixture-sent');
  assert.equal(cards, 2);
  assert.equal(sent, 1);
  unregisterApprovalTurn('fixture-turn');
  // Full mode skips the card for the rest of the conversation.
  registerApprovalTurn({ turnId: 'full-turn', sessionId: 'full-session', permissionMode: 'full', send: () => { cards++; } });
  assert.equal((await (await post('mail_send_reply', 'full-turn')).json()).json.id, 'fixture-sent');
  assert.equal(cards, 2);
  assert.equal(sent, 2);
  unregisterApprovalTurn('full-turn');
  await revokeLocalGoogleGrant();
  assert.equal(revoked, 1);
  assert.equal(fs.existsSync(paths.adc), false);
  assert.equal(fs.existsSync(paths.client), true);
  console.log('Google relay: turn-bound approval, Full mode skip, exact reply, denial and revocation passed.');
} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(root, { recursive: true, force: true });
}
