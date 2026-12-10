// Verifies the in-chat permission card an installed app can raise:
// POST /api/appstore/approvals (host token + approvals:request) and the env the
// engine hands such an app. No provider or Electron needed.
import assert from 'node:assert/strict';
import { POST } from '../app/api/appstore/approvals/route';
import { pendingApprovalForTurn, registerApprovalTurn, resolveApprovalUiDecision, unregisterApprovalTurn } from '../lib/approval-registry';
import { mintHostGrant, revokeHostGrant } from '../lib/appstore/host-bridge/auth';

const ORIGIN = 'http://127.0.0.1:3100';
const sent: any[] = [];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function ask(body: Record<string, unknown>, token: string | null, url = `${ORIGIN}/api/appstore/approvals`) {
  return POST(new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { 'x-cortex-host-token': token } : {}) },
    body: JSON.stringify(body),
  }));
}

const grant = mintHostGrant('demo-app', ['approvals:request']);
const noPermission = mintHostGrant('quiet-app', ['notify']);
const base = { appId: 'demo-app', turnId: 'turn-a', requestId: 'req-0123456789abcdef', tool: 'demo.change', arguments: { track: 'production', versionCodes: [7] } };

for (const permissionMode of ['default', 'full'] as const) {
  registerApprovalTurn({ turnId: 'turn-a', sessionId: 'session-a', permissionMode, send: (event) => sent.push(event) });
  sent.length = 0;
  const pending = ask(base, grant.token);
  await sleep(50);
  const prompt = pendingApprovalForTurn('turn-a');
  assert.ok(prompt, `${permissionMode}: the card must be raised even in ${permissionMode} mode`);
  assert.equal(prompt.kind, 'tool');
  assert.equal(prompt.title, 'demo-app: demo.change');
  assert.deepEqual(JSON.parse(prompt.command!), base.arguments, 'the card shows the complete arguments');
  assert.equal(resolveApprovalUiDecision(prompt.id, 'allow'), true);
  const response = await pending;
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { decision: 'allow', requestId: base.requestId });
  unregisterApprovalTurn('turn-a');
}
console.log('  ok the card is raised in default and full mode, shows the complete arguments, and allow answers allow');

registerApprovalTurn({ turnId: 'turn-a', sessionId: 'session-a', send: (event) => sent.push(event) });
{
  const pending = ask(base, grant.token);
  await sleep(50);
  resolveApprovalUiDecision(pendingApprovalForTurn('turn-a')!.id, 'deny');
  assert.equal((await (await pending).json()).decision, 'deny');
  // allow_always is honoured once and never remembered.
  const first = ask(base, grant.token);
  await sleep(50);
  resolveApprovalUiDecision(pendingApprovalForTurn('turn-a')!.id, 'allow_always');
  assert.equal((await (await first).json()).decision, 'allow');
  const second = ask({ ...base, requestId: 'req-fedcba9876543210' }, grant.token);
  await sleep(50);
  assert.ok(pendingApprovalForTurn('turn-a'), 'an earlier "always allow" must not skip the next request');
  resolveApprovalUiDecision(pendingApprovalForTurn('turn-a')!.id, 'deny');
  await second;
}
console.log('  ok deny answers deny; "always allow" is never remembered');

assert.equal((await ask(base, null)).status, 403, 'no token');
assert.equal((await ask(base, 'wrong-token')).status, 403, 'wrong token');
assert.equal((await ask({ ...base, appId: 'quiet-app' }, noPermission.token)).status, 403, 'no approvals:request permission');
assert.equal((await ask({ ...base, appId: 'quiet-app' }, grant.token)).status, 403, 'another app\'s token');
assert.equal((await ask(base, grant.token, 'http://example.com/api/appstore/approvals')).status, 403, 'non-loopback host');
assert.equal((await ask({ ...base, appId: '../x' }, grant.token)).status, 400);
assert.equal((await ask({ ...base, tool: 'bad tool!' }, grant.token)).status, 400);
assert.equal((await ask({ ...base, requestId: 'short' }, grant.token)).status, 400);
assert.equal((await ask({ ...base, arguments: [] }, grant.token)).status, 400);
assert.equal((await ask({ ...base, arguments: { blob: 'x'.repeat(9000) } }, grant.token)).status, 413, 'oversize arguments are refused, never truncated');
assert.equal((await ask({ ...base, turnId: 'no-such-turn' }, grant.token)).status, 200);
assert.equal((await (await ask({ ...base, turnId: 'no-such-turn' }, grant.token)).json()).decision, 'deny', 'a missing turn denies');
console.log('  ok forged, foreign, permissionless, non-loopback and malformed requests are refused; a missing turn denies');

unregisterApprovalTurn('turn-a');
revokeHostGrant('demo-app');
revokeHostGrant('quiet-app');
assert.equal((await ask(base, grant.token)).status, 403, 'a revoked grant stops working');
console.log('approval card route verification passed');
