## Known architecture pressure points

- `SessionsApp.tsx`, `InternalBrowser.tsx`, `app/globals.css`, and
  `electron/internal-browser-main.js` are very large multi-feature files.
  Symbol-level navigation is essential, and new independent concerns should be
  extracted when practical.
- Several local/web APIs are private or CLI-version-dependent. Authentication
  and schema failures must degrade into explicit setup/error UI.
- Some feature matrices are asymmetric: Local cannot steer; Antigravity/Grok do
  not use the central MCP manager; usage covers Claude/Codex/Antigravity but not
  Local/Grok; web sources lack local-agent controls.
- There is no conventional unit-test suite. Focused verification scripts and
  real runtime smoke tests carry much of the regression burden.

