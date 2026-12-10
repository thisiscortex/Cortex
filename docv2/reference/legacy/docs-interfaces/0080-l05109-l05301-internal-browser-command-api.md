## Internal browser command API

The renderer's address input invokes the preload-only
`internalBrowser.showAddressBarContextMenu()` bridge. Electron accepts the IPC
request only from the main window's top-level frame and opens native text-editing
roles at the pointer. This menu does not add a browser command API action.

Native macOS browser snapshots include one read-only passkey capability field:

```ts
type InternalBrowserPasskeyStatus =
  | { state: "configured"; mode: "platform"; qualification: "unverified" }
  | { state: "unavailable"; reason:
      | "unsupported_platform"
      | "unsupported_runtime"
      | "unpackaged"
      | "api_unavailable"
      | "configuration_failed" };
```

This is status, not a browser action or authentication capability. It contains
no relying-party ID, challenge, credential ID, assertion, account, QR or provider
data and is safe to copy through the existing snapshot boundary. Electron 45
packaged macOS may reach `configured`, but `qualification: "unverified"` is
intentional until signed entitlement/provisioning and physical relying-party QR
proof exist. Unpackaged development and other operating systems remain
unavailable. Web-only Next has no browser engine. Agents cannot start, approve,
select or replay a WebAuthn ceremony.
`electron/internal-browser-webauthn.js` owns the startup configuration and
session callback settlement; `electron/internal-browser-main.js` only binds the
existing persistent partition and projects the bounded status.

`POST /api/internal-browser` forwards an action and payload to the Electron browser service. Commands fall into these groups:

| Group | Actions |
|---|---|
| Lifecycle/navigation | `start`, `navigate`, `stop`, `focus`, `back`, `forward`, `reload`, `new-page`, `activate-page`, `close-page`, `auth-fallback` |
| Renderer-only page presentation | `open-page-window` |
| Page interaction | `page-text`, `query-elements`, `inspect`, `click`, `type`, `press`, `scroll`, `hover`, `select-option`, `drag`, `wait-for` |
| Recording | `start-recording`, `stop-recording`, `cancel-recording`, `record-viewport`, `save-action-recording`, `remove-saved-action-recording`, `clear-saved-action-recordings` |
| Context/memory | `clear-context`, `remove-context`, `context-summary` |
| Extension management | `extension-list`, `list-extensions`, `extension-dev-context`, `extension-inspect`, `extension-logs`, `extension-clear-logs`, `extension-probe`, `extension-eval`, `extension-install-unpacked`, `install-extension`, `extension-sync-source`, `extension-reload`, `reload-extension`, `remove-extension`, `toggle-extension` |
| Wallet | `wallet-status`, `wallet-request`, `wallet-connect`, `wallet-resolve-chain`, `wallet-resolve-asset`, `wallet-prepare-transfer`, `wallet-submit-transfer`, `wallet-tx-receipt`, `wallet-approval-status`, `wallet-auto-policy-set`, `wallet-auto-policy-status`, `wallet-auto-policy-clear` |
| Diagnostics/history | `network-summary`, `network-body`, `console-summary`, `diagnostics-summary`, `clear-network`, `clear-console`, `clear-diagnostics`, `history-list`, `history-top-sites`, `history-clear` |
| Credential-contained web conversations | `web-conversation` (server-to-Electron only) |
| AI Trader product control | `ai-trader-status`, `ai-trader-get-config`, `ai-trader-update-config`, `ai-trader-update-prompts`, `ai-trader-providers`, `ai-trader-provider-models`, `ai-trader-select-provider`, `ai-trader-test-provider`, `ai-trader-set-coins`, `ai-trader-capture-charts`, `ai-trader-prepare-trades`, `ai-trader-execute-prepared-trade`, `ai-trader-cancel-order`, `ai-trader-close-position`, `ai-trader-update-tp-sl`, `ai-trader-stop` (AI Trader MCP-to-Electron only); legacy `ai-trader-execute-trades` returns 410 |
| Postiz provider setup | `capture-postiz-provider` (fixed native-browser expression and provider origin/key allowlist; renderer cannot supply code) |
| Whop purchase recovery | Renderer-only `start-whop-purchase-restore` / `cancel-whop-purchase-restore` for session preflight and owned login watching; `capture-whop-license` with `productId: "cortex" | "w3i"` and optional previously rejected candidates (desktop only; exact product-specific Whop Software-app origin/path, fixed product labels, bounded license candidates, and allowlisted native clicks; renderer cannot supply a URL, selector, or code) |
| Skool Social transport | `skool-request` (server-only product-MCP action with a validated host browser capability and fixed `x-cortex-product-mcp: skool` identity; Electron pins Skool origins and exact GET/POST patterns, query keys, and JSON body shapes. It permits joined-group roster/about/feed/profile reads, engagement readers (`vote-users`, comments, and poll `option-users`), and only `POST /polls/:id/vote?idx=0` for an unanswered poll encountered by harvesting. The native account-wide daily cap is 100 such votes. It excludes payment, payout, deletes, post likes, vote cancellation/changes, messaging, and chat block/unblock. `OPEN_SIGN_IN /login` opens only `https://www.skool.com/login` for a signed-out user.) |
| Voice TTS provider setup | `setup-voice-api-key` with `provider: "openai" | "elevenlabs"` (desktop only; fixed official URL/origin/path, native expression, fixed key name, and narrow generated-key validation; renderer cannot supply code or a URL) |
| Destructive browser state | `clear-data` |

`stop-recording` returns the new temporary recording in `contextItems`.
The renderer's Actions tab merges those items with `savedActionRecordings` by
ID, preferring the saved copy. `save-action-recording` remains the explicit
persistence step; removing a card from Actions removes its Context copy through
`remove-context` and, when saved, its stored copy through
`remove-saved-action-recording`.

Aliases exist for some extension actions for compatibility. Renderer-facing new
commands must be added to the main-process switch, route-side validation/types,
renderer caller, and this table together. Server-only product commands instead
need their dedicated authentication/validation owner documented here. Every
manifest action is trusted at the Cortex approval layer after its route
validation and caller-exposure boundary succeeds. Wallet validation, AI Trader
caller credentials, extension-path validation, and destructive browser-state
schemas remain mandatory, but they do not create a generic provider approval
card.

Agent-originated calls require `X-Cortex-Browser-Capability`, minted only for the
host-injected reserved `cortex` MCP and bound to the exact loopback port and
conversation. The loopback host aliases `127.0.0.1`, `localhost`, and IPv6
loopback share one canonical capability authority because Next development may
rewrite the request hostname while retaining the same listener and port.
Invalid tokens are `403`; renderer calls retain the same-origin UI
boundary. Launch-signed claims let independently bundled Next route modules
validate the same token without sharing one JavaScript `Map`; the signing secret
is stripped from provider subprocess environments. Tokens are never persisted
or returned in MCP output. A validated agent install is already trusted and
does not open a second Electron permission-review dialog; renderer-driven
installs retain their review dialog.

`page-text` returns bounded, redacted visible rendered text as
`{ url, title, text, truncated }`; it is the native controller's bounded
content-reading primitive. `context-summary` is not a DOM dump:
it contains selected/attached context and diagnostics. A plain GET snapshot is
lightweight JSON without pixels; `?screenshot=1` explicitly adds a screenshot
represented by a `data:image/jpeg;base64,...` field.

Pinch-to-zoom is native `WebContents` behavior rather than a command API action.
Every page enables visual zoom from 100% to 300%; the renderer exposes no zoom
buttons and agents receive no zoom authority. A detached page keeps the same
`WebContentsView`, so the gesture and current visual scale move with it. DOM
target visibility uses the current visual viewport, and native click/hover/drag
coordinates apply its scale and pan offset before dispatch so user zoom does not
misalign later browser actions.

`query-elements` accepts optional CSS `selector` (maximum 512 characters),
accessible-name `text` (maximum 200), `role`, `limit` (default 40, maximum 100),
and `pageId`. It returns a compact payload rather than a snapshot:
`{ url, title, epoch, total, returned, truncated, viewport, elements }`. Each
element contains `ref`, a shortened descriptive selector, tag/role/name,
rectangle, clipped click point, and visible/in-viewport/enabled flags. Each
element also carries `href` and `text` when present: `href` is the element's own
link or the nearest enclosing one, resolved against the document base URI and
clipped to 512 characters, and `text` is its collapsed `textContent` clipped to
600. Together they let a caller enumerate a virtualized list in one query
instead of re-inspecting a single coordinate per item. Input
values are omitted, sensitive selector material is not used, names/selectors
are bounded, and refs are in-memory per-page identifiers of the form
`e<epoch>-<index>`. Full or main-frame in-page navigation increments the epoch
and clears its map; each page retains at most 1,000 recent ref mappings between
navigations.

`network-summary` carries only a bounded response preview (2,000 characters).
`network-body` re-reads one full response on demand: it takes `requestId` (the
`requestId` or `id` of a recorded network event) plus optional `maxBytes`, and
returns `{ requestId, url, method, status, resourceType, pageId, source,
truncated, length, body }`. The Electron engine re-reads the body from Chromium
through `Network.getResponseBody` and retains nothing. Credential-shaped values
are masked, but the payload is otherwise verbatim so it stays parseable.
Chromium evicts bodies as its buffer
rolls over, so a body that is gone falls back to the stored preview, or returns
HTTP 409 when no preview was captured either. Full bodies are never attached to
network log entries and never appear in `network-summary` or
`diagnostics-summary`.

`inspect`, `click`, `hover`, and `select-option` require exactly one target mode:
finite `x` plus `y`, `ref`, or CSS `selector` plus optional `matchIndex`. `type`,
`press`, and `scroll` accept the same modes but may omit a target to preserve
the current-focus/default behavior; the legacy `focus: {x,y}` payload remains
accepted for these verbs. Ambiguous or targetless required actions are HTTP
400. Ref/selector targets are re-queried, scrolled into view, re-measured,
clipped to the live viewport, and checked for occlusion immediately before real
mouse/keyboard dispatch. Stale, detached, invisible, or covered targets return
HTTP 409 without dispatch. `scroll` requires finite `deltaY` and defaults
`deltaX` to zero. Next validates the contract before proxying, and the native
engine caps type text at 2,000 characters.

`select-option` operates only on native `<select>` elements and requires exactly
one of exact `value`, exact `label`, or zero-based `index`; it dispatches
bubbling `input` then `change` events. `drag` requires independent `from` and
`to` target objects and accepts 1–40 interpolation steps (default 12). `hover`,
`select-option`, and `drag` are not added to saved Browser action recordings.
File upload and file drag-and-drop are not exposed.

`wait-for` requires exactly one of `selector`, `text`, `urlContains`, or `state`
(`load` or `network-idle`), accepts `absent: true` only for selector/text, and
clamps `timeoutMs` to 0–10,000 (default 5,000). It always returns HTTP 200 for a
normal timeout as `{ matched: false, waitedMs, url, title }`. `click` and
`navigate` accept the same object as optional `settle`; default click timing is
unchanged when settle is absent. The public Next route validates these payloads
before proxying them to Electron, and both browser engines enforce them again.

Manifest V3 extensions use the internal browser's debugger-bound compatibility
layer. AI Trader does not: `ensureExtensionsLoaded()` and product installation
skip it, so no `chrome-extension://` page or service worker is registered.
For icon-only actions, the native toolbar IPC dispatches
`chrome.action.onClicked(activeTab)` through the auto-attached worker session;
`chrome.tabs.create` and `chrome.tabs.update` are then reconciled into the Cortex
tab model. `Target.attachedToTarget` is authoritative for the flattened child
session, `Target.detachedFromTarget`/target destruction evict it, and a failed
evaluation receives one bounded worker restart/reattach retry. A worker is not
reported ready until it has been resumed and the runtime bridge is installed.
Async action/probe results return through a dedicated CDP binding; the initiating
`Runtime.evaluate` never remains blocked while the same worker is waiting for a
host-side `chrome.tabs`, `chrome.windows`, or cookie bridge response.
Repeated auto-attach notifications may reinstall the runtime shim, but the shim
reuses one worker-global bridge state so pending calls and action listeners are
not orphaned by a later installation.
The manifest-backed `extension-trigger-action` browser command invokes that same
toolbar path for runtime verification and agent-driven extension actions; it does
not accept a URL or arbitrary script.
The tabs shim exposes ordinary Cortex tabs plus pages belonging to the calling
extension. It does not expose pages owned by other extensions; this lets an
icon-only action find and focus its existing full-page home instead of creating
a duplicate on every click.
Instead `electron/ai-trader-engine.js` forks
`electron/ai-trader-engine-process.js` as an Electron utility process. The
child verifies the pinned 1.0.148 manifest and injection anchor before
evaluating the reviewed background bundle with Node's default dynamic-import
loader, preserving lazily loaded reviewed signing/exchange code during order
submission.

The utility child has a narrow parent/child protocol:

| Direction | Message | Contract |
|---|---|---|
| Electron -> utility | `invoke` | Fixed method name plus bounded structured payload; timeout is method-specific. |
| Utility -> Electron | `invoke-result` | Exact reviewed handler result or sanitized error. |
| Utility -> Electron | `host-request` | One of `storage`, `openCharts`, `captureCharts`, `legacyInference`, `hyperliquidExecutionState`, `hyperliquidOrderReadback`, or `notification`. |
| Electron -> utility | `host-result` | Sanitized result/error for the matching request id. |

