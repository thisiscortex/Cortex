import assert from 'node:assert/strict';
import { createSessionStreamed } from '../components/session-workspace/createSessionStream';
import type { PendingApproval } from '../components/session-workspace/types';
const originalFetch = globalThis.fetch;
try {
  for (const provider of ['antigravity', 'meta']) {
    const approvals: PendingApproval[] = [];
    globalThis.fetch = (async () => new Response([
      { type: 'approval', id: 'native-permission', kind: 'tool', title: 'Native permission' },
      { type: 'approval', id: 'host-mutation', kind: 'tool', title: 'Add MCP?', availableDecisions: ['allow', 'deny', 'reply_in_chat', 'unknown'] },
      { type: 'done', reply: 'fixture', sessionId: 'fixture-session', slug: 'fixture' },
    ].map(row => JSON.stringify(row)).join('\n') + '\n', { headers: { 'content-type': 'application/x-ndjson' } })) as typeof fetch;
    await createSessionStreamed({ message: 'fixture', provider, surface: 'cortex-window' }, undefined, approval => approvals.push(approval));
    assert.equal(approvals[0].availableDecisions, undefined, 'native permission retains default decisions');
    assert.deepEqual(approvals[1].availableDecisions, ['allow', 'deny', 'reply_in_chat'], 'first-turn stream must retain mandatory host decisions');
  }
  console.log('PASS: new Antigravity/Muse chat approval streams preserve host decision allowlist and Reply in chat');
} finally { globalThis.fetch = originalFetch; }
