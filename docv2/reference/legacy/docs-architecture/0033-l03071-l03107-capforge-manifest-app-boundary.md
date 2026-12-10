### CapForge manifest-app boundary

CapForge is fully owned by the private `thisiscortex/cortex-app-capforge`
repository. Cortex Core contains no CapForge product source, renderer overlay,
installer, native host, MCP server, product route, fixture suite or release
verifier. The live Ed25519 registry selects the immutable app package; package,
manifest, native-shell and renderer assets remain byte-pinned and private
GitHub downloads use the repository-scoped `github-source-token`.

The v2.4.4 manifest declares one `activation:"session"` MCP and an on-demand
native launch service. The existing `session-settings.json` `capforge`
boolean is retained only as a backwards-compatible user preference. The session
routes map it to the generic `appMcps:["capforge"]` input, and every provider
receives the app through `installedAppMcpSpecs()`; no provider runner contains
a CapForge branch. `prepareInstalledAppMcpServices()` starts an on-demand
service only when that exact app id was selected for the turn. Store Open uses
the generic launch surface.

The app-owned MCP verifies its installed manifest, active pointer and CLI hash,
keeps a bounded session-local job/cursor grant set, canonicalizes source and
output paths, redacts local paths from model-visible results and sends every
mutation through the generic `approvals:request` card. Read tools never require
the removed `/api/capforge/mcp` bridge. Durable jobs remain under the
product-owned `<data>/apps/capforge` root so generic uninstall removes the
replaceable `<data>/appstore/capforge` package without deleting jobs, projects,
media or exports.

The completed isolated production-path proof installed all 15 v2.4.4 artifacts
through a signature-verified loopback registry plus the production private
source-token service, opened the native window at the isolated package path,
and recorded a real Codex `McpToolCall` for
`server:"capforge", tool:"capforge_status"`. Generic uninstall removed the
app root and listener while preserving durable state; reinstall then passed.
The final cleanup repeated uninstall. Window close reported an idle health
state, but the listener did not self-exit before explicit uninstall during this
run; do not cite this run as independent idle-grace proof.

