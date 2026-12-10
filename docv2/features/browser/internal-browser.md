# Internal Browser

Cortex Internal Browser is a native Electron multi-tab browser using a product
Chromium partition. Session workbench ownership scopes pages, selected elements,
context and actions; it does not create a separate login profile per session.

Agent actions go through a host-minted, action-only Cortex MCP or fixed private
bridge. Page content is untrusted. DOM targeting is bounded and fresh;
coordinates/scroll values fail instead of degrading to guessed actions.

Owners: `components/InternalBrowser.tsx`, `components/internal-browser/`,
`electron/internal-browser-main.js`, browser preload/agent/DOM/policy modules,
`app/api/internal-browser/route.ts`.

Verify: Node syntax for touched Electron files, browser bridge/DOM/agent tests,
and packaged bridge smoke when native behavior changes.
