// @ts-nocheck -- Bun's snapshot test globals are intentionally outside the production tsconfig.
import { expect, test } from 'bun:test';
import { SESSION_SETTINGS_TOOLS } from './cortex-mcp/session-settings-tools.mjs';
import { registerActiveTurn, unregisterActiveTurn } from '../lib/turn-control-registry';
import { addMcpServer, listMcpServers, removeMcpServer } from '../lib/mcp';

/**
 * Pre-implementation regression snapshot for the existing surfaces that the
 * agent MCP-management feature extends. The new tools are intentionally absent
 * from this snapshot: it protects the neighbouring session-settings contract,
 * backend entry points and public active-turn fields while their wiring grows.
 */
test('MCP-management neighbours retain their pre-implementation contract', () => {
  const turnId = 'mcp-management-baseline-turn';
  registerActiveTurn({
    turnId,
    provider: 'codex',
    slug: 'baseline-project',
    sessionId: 'baseline-session',
  });
  try {
    const snapshot = globalThis.__cortexActiveTurnControls?.get(turnId);
    expect({
      sessionSettingsTools: SESSION_SETTINGS_TOOLS.map((tool) => ({
        name: tool.name,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      })),
      mcpBackendExports: {
        addMcpServer: typeof addMcpServer,
        listMcpServers: typeof listMcpServers,
        removeMcpServer: typeof removeMcpServer,
      },
      activeTurnPublicNeighbourFields: snapshot ? {
        provider: snapshot.provider,
        slug: snapshot.slug,
        sessionId: snapshot.sessionId,
        state: snapshot.state,
        resumable: snapshot.resumable,
        stopRequested: snapshot.stopRequested,
      } : null,
    }).toMatchSnapshot();
  } finally {
    unregisterActiveTurn(turnId);
  }
});
