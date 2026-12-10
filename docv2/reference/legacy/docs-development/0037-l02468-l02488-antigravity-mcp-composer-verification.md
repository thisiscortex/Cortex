### Antigravity MCP composer verification

`bun run verify:antigravity-mcp-menu` checks command routing, the bundled creator
metadata/hidden guide, credential-free config projection and mounted ChatShell/
Composer/manager behavior in Chromium. It verifies My MCPs rerender stability,
creator selection/send, unchanged Grok/Kimi/web gates, both themes, narrow
windows, font scales and reduced motion. Set `CORTEX_TEST_CHROME` if Chrome is
not in a default location. The native config view is read-only; these checks
do not claim an upstream MCP connection or native configuration mutation.
Store checks cover search, installed matching, safe links, unavailable Desktop,
refresh and bounded isolated TLS transport (temporary OpenSSL certificate).
For live catalog proof, open Antigravity Desktop on macOS and call
`listAntigravityMcpCatalog` or open `/mcp` → Store; compare its names/order and a
search result with Desktop's Add MCP Servers. No account/config mutation is
needed. The browser fixture uses catalog responses; live Electron/native-overlay
behavior remains a separate smoke check.
The verifier also checks agy user-MCP add/remove/readback and shared lock
exclusion with an isolated CLI fixture, plus mounted My MCPs registration that
submits `provider:antigravity` and shows the agy label without Gemini. These tests
do not write the user's provider config or claim a real agy installation round-trip.

