# OpenBot

OpenBot is an App Store/product workspace with AG-UI and fixed host/browser
bridges. “Ask about this bot” sessions are rooted in the bot workspace and get
guidance to use OpenBot tools rather than Cortex's own browser tools.

Owners: `components/openbot/`, `lib/openbot-ag-ui/`, `lib/openbot-workspace.ts`,
`lib/openbot-mcp.ts`, `app/api/openbot/`, `electron/openbot-*.js`.

Bot policy/audit/control and stream endpoints remain product-scoped. An AG-UI
turn is not an ordinary local Engine session unless explicitly bridged.

Verify: OpenBot AG-UI/App Store/package/full-flow verifiers, typecheck/build and
real bot workspace tool routing.
