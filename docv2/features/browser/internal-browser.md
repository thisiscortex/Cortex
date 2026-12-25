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

## User agent

The product partition keeps Electron's native user agent, except that request
headers to non-Google sites drop the `Electron/x` token. Some servers reset the
connection for it (`https://www.kmu.admin.ch`). Google hosts keep it because
rewriting can make Google reject sign-in. `navigator.userAgent` is unchanged, so
a site that checks in page script still sees Electron. Electron allows one
`onBeforeSendHeaders` listener per session: add header rewrites to
`configureRequestHeaderCompatibility`.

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

## Agent viewport

`browser_navigate` action `set_viewport` (bridge action `set-viewport`,
`electron/internal-browser-viewport.js`) lays the page out at `width` CSS px
(320–3840) and scales it down to fit the native view, so content a site hides on
narrow screens stays readable to `browser_read`. It needs no DevTools opt-in.
It lasts until `reset: true`, the tab closes, or the DevTools session detaches.
A `browser_devtools_emulate` viewport replaces it. Point targets and element
rects stay in CSS px; only dispatched input is scaled.

## Action latency

Per-action cost is kept low on purpose; keep these properties when editing.

- `browser_act` accepts `action: "batch"` with `actions: [...]` (max 12). Each
  step is its own bridge POST, so capability, approval and diagnostics are
  unchanged; the batch stops at the first error or an unmatched `wait_for`.
  `browser_act` and `browser_navigate` return minified JSON with empty or
  non-actionable snapshot fields dropped (`scripts/cortex-mcp/server.mjs`).
- A click that has no explicit `settle` waits for quiet, not a flat sleep:
  `settleAfterInput` returns after 40 ms unless the page is loading or a
  request that began after the click is in flight (capped at 300 ms;
  websocket/eventsource ignored). `wait_for` polls at 10 ms and backs off to
  100 ms.
- `withBrowserUseDiagnostics` reads the "before" snapshot concurrently with
  input-only actions (`CONCURRENT_BEFORE`); page-changing actions keep strict
  before-then-act order.
