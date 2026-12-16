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

## Script approval

For `browser_inject` run, Electron resolves the actual workspace tab and HTTP(S)
origin before prompting. Allow once covers one script. Approve all covers
different scripts, including concurrent requests, in that tab, origin and
JavaScript world across turns of the same chat session. The grant follows
a draft tab into its canonical workspace and stays in process memory only.
Reset permissions, delete the session or restart Cortex to clear it. Closing
the tab also ends access because a new tab has a different ID. Electron checks the target again before execution and
inside the page in case navigation delayed execution. Persistent JS, CSS,
session bridges and DevTools remain independent confirmations.
