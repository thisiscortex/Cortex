import assert from 'node:assert/strict';
import { registerApprovalTurn, unregisterApprovalTurn } from '@/lib/approval-registry';
import { mintInternalBrowserCapability } from '@/lib/internal-browser-capability';
import { POST } from '@/app/api/internal-browser/route';

// A provider turn's DevTools/upload/inject calls are accepted only when the turn
// belongs to the capability's session. The capability's browser workspace owner
// (`session:<provider>:<id>`) is a different value from that session id; the
// route once compared the owner to the turn's session id, so no real agent
// call could ever match ("turn authority does not match this browser capability").
const origin = 'http://127.0.0.1:3917';
const sessionId = 'authority-session-1';
const owner = `session:codex:${sessionId}`;
const capability = mintInternalBrowserCapability(sessionId, origin, owner);
const otherCapability = mintInternalBrowserCapability('authority-session-2', origin, 'session:codex:authority-session-2');

function call(token: string, turnId: string) {
  return POST(new Request(`${origin}/api/internal-browser`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-cortex-browser-capability': token },
    body: JSON.stringify({ action: 'devtools-read', __cortexDevtoolsTurnId: turnId, __cortexDevtoolsWorkspaceRoot: '/tmp' }),
  }));
}

registerApprovalTurn({ turnId: 'authority-turn', sessionId, send() {}, browserWorkspaceOwner: owner });
try {
  const own = await call(capability, 'authority-turn');
  const ownBody = await own.json().catch(() => ({}));
  assert.doesNotMatch(String(ownBody.error || ''), /turn authority/, `the session's own turn must pass the authority check: ${JSON.stringify(ownBody)}`);

  const foreign = await call(otherCapability, 'authority-turn');
  assert.equal(foreign.status, 403, "another session's capability must not borrow this turn");
  assert.match(String((await foreign.json()).error), /turn authority does not match/);

  const unknown = await call(capability, 'no-such-turn');
  assert.equal(unknown.status, 403, 'an unregistered turn must be refused');
} finally {
  unregisterApprovalTurn('authority-turn', 'deny');
}
console.log('internal browser turn authority verification passed');
