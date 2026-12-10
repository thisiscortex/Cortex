### App Store add-on lifecycle

Windows managed service shutdown can report `service_identity_unverified` when a live
recorded PID's command line cannot be read. The operation preserves the running
process and installation for retry; an unavailable identity query is not proof
of exit. Successful shutdown waits for the verified PID to disappear before
installer cleanup and yields for the parent's close callbacks to release retained
Windows handles. macOS keeps the original shutdown path. Lifecycle request and
response shapes are unchanged.

`POST /api/appstore/mcp` is the first-party lifecycle tool boundary. It requires
`X-Cortex-Capability` bound to this loopback origin and a matching active
`X-Cortex-Turn-Id`; absent, foreign-session, stopped or expired authority returns
403. JSON is limited to 4096 bytes and exact `{tool, arguments}` fields.

| Tool | Arguments |
| --- | --- |
| `appstore_list` | Optional `query` (120 chars), `offset` (0–10000), `limit` (1–100; default 50). Returns app metadata, supported actions, pagination and catalog availability. |
| `appstore_status` | `appId`; optional exact `operationId`, `waitMs` (0–25000, requires operation ID), `checkUpdates` boolean. Waiting and refreshing updates cannot be combined. |
| `appstore_install`, `appstore_update`, `appstore_uninstall`, `appstore_repair` | Only `appId`, a bounded lowercase Store ID. No package URL, path, environment, license, arbitrary command or approval override. |

Successful requests return `{ok:true,...}` with no-store headers. Mutations
return `{app, operation, message}` immediately; `operation` contains `id`,
`appId`, the original action, `state`, progress, timestamps, a bounded public
error and `restartRequired`. States are `awaiting_approval`, `running`,
`succeeded`, `failed`, `unknown`. Only `succeeded` proves this operation; an
installed receipt alone cannot prove a requested update succeeded. A missing
operation after restart returns 404 while ordinary status still reads durable
installation state. One unresolved operation per app is admitted; unknown
outcomes stay locked for this host process rather than permitting a blind retry.
The registry retains at most 128 operations and evicts only settled entries.

The host checks entitlement for install/update/repair and presents a mandatory
approval card, then rechecks turn authority before starting. The existing
installer owns completion after admission. Forwarding is limited to fixed
Store, Settings and Builder routes. Manifest/script operations poll the
existing status contract and reject changed operation identities. The status
schema is fixed from the start response, including generic CapForge uninstall
whose final receipt is absent. Update requires `status: installed` in its
durable receipt before approval and again at installer admission; a stale legacy
setting cannot authorize a first install through update. Backend timeouts and
malformed status/native readback remain `unknown`; they do not stop or retry a potentially active
installer. Raw upstream error text/logs never enter MCP results.

Native AI Trader uses the private Electron browser transport action
`appstore-ai-trader` with exactly `operation: "status"|"install"|"uninstall"`.
It requires `X-Cortex-Appstore-Token` carrying the host-only
`ELECTRON_APP_APPROVAL_TOKEN`, not the Browser or product MCP token, and is absent
from Browser agent actions. The existing private-environment scrubber removes
this token from CLI children, including the Muse subscription host. Native confirmation dialogs
remain in force. Renderer IPC `ai-trader-install`/`ai-trader-uninstall` and this
host action share `electron/ai-trader-lifecycle.js`.

App API 1.4 host sockets additionally expose `POST /v1/ag-ui` and
`GET /v1/ag-ui/provider`, authenticated by the existing
`x-cortex-host-token` and gated by `llm:invoke`. These are private socket
paths, not public Next routes. Input carries AG-UI thread/run IDs, bounded
text/tool history and offered tools; the limit is 2 MiB, 256 messages and
1024 tools with per-item bounds. Output uses RUN_STARTED, text/tool events,
RUN_FINISHED or a redacted RUN_ERROR, plus a `cortex.provider` CUSTOM event
with the effective provider/model/reasoning. Applications execute the offered
tools themselves. Disconnect, host revocation and the 180-second deadline
abort provider work. `llm.complete` is now bound to the same inference path
and returns the result plus events through its existing bounded JSON RPC.
Installed HTML miniapps reach this exact gateway through sender-bound Electron
IPC and the launch-private installed-app host route. Their synthetic app grant
contains only `llm:invoke`; they do not mint a second inference gate or expose a
host token to the renderer. All app surfaces follow Cortex's current default
provider/model/reasoning rather than persisting a miniapp-specific provider.
SDK 0.3.0's process-only `connectAgUi()` supports observation and cancellation;
no host credential is exposed to a renderer.
Malformed JSON returns `invalid_json` (400); provider selection/setup failures
return their typed status/code or redacted `host_error` (503), before SSE begins.
They must not be classified as request JSON errors or imply a model change.

App API 1.9 adds the JSON-RPC host method `browser.background`, gated by
`browser:background`. Params are `{operation:"navigate"|"read"|"release",
sessionKey,url?,maxChars?,linkLimit?,linkHrefContains?}`. Session keys are bounded lowercase IDs;
navigation accepts credential-free HTTPS URLs only. The host injects the app ID,
forwards a fixed server-only action to Electron, and returns an opaque page ID,
final URL/title, bounded body text, heading and at most 100 links. The app cannot
provide headers, access cookies, evaluate JavaScript or select another app's
page. `linkHrefContains` is a bounded literal substring filter applied before
the link limit, so source adapters can request their relevant links without a
selector or script. The internal `release-all` operation is host-only and runs during bridge
shutdown; it is not an app-callable operation.

App API 1.10 adds `browser.backgroundClick`, separately gated by
`browser:interact`. Params are `{sessionKey,expectedUrl,buttonText,maxChars?,
linkLimit?,linkHrefContains?}`. It requires an existing page owned by that app,
an exact current HTTPS URL and exactly one visible, enabled HTML button with
the exact normalized text. Form-associated, submit and reset buttons are
rejected. It clicks without focusing the user tab, then returns the same
bounded document snapshot. Apps cannot supply scripts, selectors, coordinates
or a `tel:` target. Button handlers can still have site effects: this is an
interaction permission, not an extension of the read-only browser grant.

App API 1.11 adds the **site bridge**: `browser.siteBridge`, gated by
`browser:site-bridge` and bound to the manifest's `surfaces.siteBridge`
`{origin, script}`. The validator requires both together with
`cortexApiRange >=1.11 <2`; `origin` must be a canonical public HTTPS origin and
`script` a package-relative file. App params are only
`{operation:"status"|"open"|"run", op?, args?, path?, timeoutMs?}`: `status`
reports whether a user tab on the origin exists; `open` activates that tab (or
opens a new one, never navigating another tab away) at a same-origin `path`;
`run` requires `op` (`^[a-z][a-z0-9-]{0,39}$`), an object `args` (≤48 KB) and
`timeoutMs` 1,000–240,000 (default 30,000). For `run`, Next re-reads the script
from the installed `current/` on every call (regular file, ≤512 KB, realpath
inside the install) and forwards it with the manifest origin and injected app
ID over the token-gated private Electron action `app-site-bridge`.
`electron/app-site-bridge-main.js` evaluates `(<script>\n)(<op JSON>, <args
JSON>)` in the user's Internal Browser tab of that origin — never an app-owned
background page — and answers `{ok:true,result}` or `{ok:false,code}` with
`site_bridge_page_missing`, `site_bridge_timeout`, `site_bridge_script_error`,
`site_bridge_page_changed` (the tab left the origin), `site_bridge_unserializable`
or `site_bridge_result_too_large` (>480 KB). The app can never supply script
source, an origin or a tab. The script runs with the signed-in site's own
authority (including, on a wallet site, signing), so apps that move money must
gate it themselves, e.g. with App API 1.5 approvals.

App API 1.12 makes `session.startTurn` real and adds `program.status`
(`lib/appstore/host-bridge/session.ts`, `lib/appstore/session-binding.ts`).
- **Session bindings.** For apps holding `session:write`, every turn's app MCP
  env carries `CORTEX_APP_SESSION_BINDING` (`installedAppMcpSpecs({sessionIdentity,
  origin})`): `b1.<claims>.<HMAC>` over `{appId, provider, slug, sessionId, iat,
  aliases?}`. The key is persisted 0600 at `<appstore>/.session-binding.key` so
  bindings survive restarts. On a new chat's first turn `sessionId` is
  `draft:<turnId>`; `app/api/session/new` records the saved id
  (`adoptAppSessionDraft`, `<appstore>/.session-drafts.json`), and later bindings
  list the draft in `aliases`. The app treats the binding as opaque.
- **`session.startTurn({binding, message ≤16 KB, memory? ≤32 KB})`** verifies the
  HMAC and that the binding's `appId` is the calling app, resolves drafts, then
  POSTs `{message, provider, browserMemory}` to the resume route at the loopback
  origin recorded from real turns. No `permissionMode` is sent, so the session's
  own saved mode applies. It answers as soon as the route accepts or refuses:
  `{status:"started", turnId, session}`, `{status:"busy"}` (409 or an in-stream
  `*_in_progress` refusal: retry later) or `{status:"rejected"}`. Errors:
  `session_binding_invalid` 403, `session_binding_unresolved` 409,
  `cortex_origin_unknown`/`cortex_unreachable` 503. The rest of the stream is
  drained in the background and any approval it raises is denied, since nobody
  may be present. The turn is an ordinary visible turn (session lock, sidebar
  activity, transcript).
- **`program.status({state:"running"|"stopped"|"error", label?, detail?,
  subscriptions?, lastEventAt?, bindings?})`**, gated by `program:status` (manifest
  requires `>=1.12`), is a heartbeat for an app's long-running program. Valid
  bindings become the sessions the program serves. `GET /api/appstore/programs`
  returns `{programs, programCapable}`; a heartbeat older than 45 s reads `stopped` ("no
  heartbeat"), and the last status is persisted to `<appstore>/.program-status.json`
  so a program that did not come back after a restart still shows as stopped.
  `programCapable` is whether any installed manifest holds `program:status`
  (`lib/appstore/installed-permissions.ts`).
  `components/app-program/AppProgramIndicator.tsx` renders it as a chip in the
  chat header of each bound session. Its hook polls every 10 s while the window
  is visible and 30 s while hidden, and makes a single read and no polling or
  focus reads when `programCapable` is false; an install/uninstall (a change to
  `installedProducts`) re-reads and resumes polling.
- `notify` remains declared but unbound (`host_function_unavailable`).

App API 1.14 introduced `google-cloud:credentials` (manifest range
`cortexApiRange >=1.14 <2`). The legacy declaration remains parseable for
existing apps. Google Account no longer supplies the credential directory or
plaintext tokens to app MCP processes. Cortex's first-party Google MCP uses
operation-level calls to its local host instead.

App API 1.13 adds `run.managed.services[].activation: "on-demand"` for a
service backing `surfaces.window.launchPath`. The default is `"eager"` for
older manifests. An on-demand service receives a port and install receipt but
is not started or health-probed during install, rollback restoration, or MCP
turn preparation. `POST /api/appstore/apps/:id/launch` starts it and waits for
health before forwarding the launch request; GET only polls an already running
service. The manifest must declare `cortexApiRange >=1.13 <2`, a `start`
command, and the matching launch window surface. Other service consumers are
rejected with `manifest_on_demand_service_invalid` until they have a demand
path of their own. The host still stops a running on-demand process during
update and uninstall.

The external Vibe app additionally exposes app-local `GET /cortex/provider`,
returning only `{provider, model, reasoning}` from its authenticated private
gateway; unavailable hosts produce 503. Its managed Settings form cannot
replace Cortex inference (`POST /settings/llm` returns 409). Its MCP adds
`trading_search_instruments` for Hyperliquid mainnet metadata and
`hyperliquid_reconcile_order` for evidence-based local counter/audit repair.
The generic API dispatcher blocks mandate commit, halt clearing and secret
credential writes; ordinary app authority checks remain in force. These are
app-owned routes/tools, not additional public Cortex Next routes.

Manifest API 1.3 adds managed window surfaces
`{title,service,openPath}`, `subscriptions.events` (currently only
`turn.completed`), and permissions `events:read` and
`dialogs:pick-directory`. Every manifest still declares
`surfaces.settings` explicitly, including `false`.

Manifest API 1.7 adds the launch window form `{title,service,launchPath}` for
apps that draw their own native window (a wrapped macOS app, for example).
Open never creates a Cortex window for it: the store card POSTs
`/api/appstore/apps/:id/launch`, polls it until the app reports `ready`, and
shows the app's message and log lines as card progress. A manifest that
declares it with a range below `>=1.7` is refused
(`manifest_window_launch_api_range`).

