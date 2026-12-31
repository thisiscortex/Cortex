# Dopamine trade MCP

Lets a Cortex chat open and close Hyperliquid perp positions on its own, inside
limits enforced by the Dopamine add-on (`mcp/trade-server.mjs` in
`cortex-app-dopamine-trading`; its README documents the policy file).

`installedAppMcpSpecs` adds the `dopamine_trade` server, built by
`lib/dopamine-trade-mcp.ts`, only when:

- the turn carries a `sessionIdentity`, so background runs and voice never trade;
- the session is not in Plan mode;
- the installed add-on contains the server;
- the user's `agent-trading.json` in the Dopamine data directory has mode
  `testnet` or `live`. Missing, `off` or unreadable means no tools.

The signing key stays in the add-on's `execution.env`; Cortex passes only its
path to the server.
