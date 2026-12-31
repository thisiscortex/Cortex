// @ts-expect-error Bun provides this module in the test runner.
import { expect, test } from 'bun:test';
import { POST as appStore } from '../app/api/appstore/mcp/route';
import { POST as miniApps } from '../app/api/mini-apps/agent/route';
import { rebindApprovalTurnSession, registerApprovalTurn, unregisterApprovalTurn } from './approval-registry';
import { mintInternalBrowserCapability } from './internal-browser-capability';
import { registerActiveTurn, unregisterActiveTurn } from './turn-control-registry';

const origin = 'http://127.0.0.1:1';

// An unknown tool: passing authorization ends in a validation error, so nothing runs.
async function status(post: (request: Request) => Promise<Response>, turnId: string, capability: string) {
  const response = await post(new Request(origin, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Cortex-Turn-Id': turnId, 'X-Cortex-Capability': capability },
    body: JSON.stringify({ tool: 'probe', arguments: {} }),
  }));
  return response.status;
}

for (const [name, post] of [['appstore', appStore], ['mini-apps', miniApps]] as const) {
  test(`${name}: a voice call is authorized only while its executor turn runs`, async () => {
    const draft = `draft-voice-${name}`;
    const canonical = `session-${name}`;
    const approval = `codex-realtime:${draft}:call`;
    const executor = `voice:${name}`;
    // Minted before the new chat had a provider session, as the call's MCP worker is.
    const capability = mintInternalBrowserCapability(draft, origin);
    registerApprovalTurn({ turnId: approval, sessionId: draft, send: () => {} });
    try {
      expect(await status(post, approval, capability)).toBe(403);
      registerActiveTurn({ turnId: executor, provider: 'codex', sessionId: draft });
      expect(await status(post, approval, capability)).not.toBe(403);
      unregisterActiveTurn(executor);
      rebindApprovalTurnSession(approval, canonical);
      registerActiveTurn({ turnId: executor, provider: 'codex', sessionId: canonical });
      expect(await status(post, approval, capability)).not.toBe(403);
      const other = mintInternalBrowserCapability('someone-else', origin);
      expect(await status(post, approval, other)).toBe(403);
    } finally {
      unregisterActiveTurn(executor);
      unregisterApprovalTurn(approval);
    }
  });
}
