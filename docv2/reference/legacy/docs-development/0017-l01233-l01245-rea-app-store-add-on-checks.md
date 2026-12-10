### REA App Store add-on checks

The sibling `cortex-app-rea` owns `npm test`, `npm run verify:mcp`,
`npm run release:package`, and `npm run verify:appstore`. The last command uses
the real `npm-pin` engine, install adapter, two MCP connections, session/provider
filters, deterministic archive and uninstall in scratch roots. Core changes run
`bun run verify:appstore-session-mcp`, `bun run verify:appstore-api-version`,
`bun run verify:session-settings`, system-prompt/provider regressions, typecheck
and build. Computer Use must confirm REA is off by default, toggles on in a
Claude/Codex/Meta/Local draft or existing session, and is absent for an
unqualified provider. This does not replace a packaged Electron provider turn
or real Hopper/Ghidra/IDA proof.

