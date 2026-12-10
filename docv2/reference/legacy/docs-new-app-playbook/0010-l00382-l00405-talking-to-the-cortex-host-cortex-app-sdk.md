## Talking to the Cortex host: `@cortex/app-sdk`

Add `"@cortex/app-sdk": "github:thisiscortex/cortex-app-sdk#9b2314c287133b15cd14991b51049541cf0a74a7"` (or
whatever the current pinned tag is) to `package.json` if your `control/` or
`mcp/` process needs to call back into Cortex. Two entry points:

- **Process-side** (`connectHost()` from the package root) — used from
  `control/server.mjs`/`mcp/server.mjs`. Talks over a Unix socket
  (`CORTEX_HOST_ENDPOINT` + `CORTEX_HOST_TOKEN` env vars, set by the engine
  when it spawns your process). Gives you `settings.{get,has,list,set}`,
  `llm.complete`, `session.startTurn`, `approvals.request`, `events.next`,
  `program.status`, `notify`, and a `call()` escape hatch.
  `session.startTurn` works from App API 1.12 and only with a
  `CORTEX_APP_SESSION_BINDING` your MCP received in the session to resume (see
  `docs/INTERFACES.md`, App API 1.12). `notify` is still declared but not bound
  in any Cortex build: it answers `host_function_unavailable`.
- **Browser-side** (`@cortex/app-sdk/browser`) — used from your
  `window`/`settings` HTML page, loaded via `globalThis.cortexAppHost` (set
  by `electron/app-surface-preload.js`). Today this only gives you
  `dialogs.pickDirectory()` — nothing else is exposed to the renderer.

Every host call is gated by the `permissions` array in your manifest;
requesting a capability you don't declare there fails closed.

