### Browser, computer control, and macros

| Route | Methods | Responsibility |
|---|---|---|
| `/api/internal-browser` | GET, POST | Read native-browser state or dispatch a browser command. |
| `/api/computer-control` | POST | Dispatch a desktop-control action. |
| `/api/computer-use/driver` | GET, POST | Read the bounded `cua-driver` doctor/installer state or start `install`, `repair`, `uninstall`, or `cancel`. The route accepts no URL, path, artifact, command, provider, or subscription input; install metadata comes only from the bundled descriptor. A second mutation is rejected rather than queued. |
| `/api/computer-use/preview/[id]` | GET | Read one random-ID PNG/JPEG/WebP entry from the bounded process-memory live-preview cache. IDs are not paths or capture authority; responses are same-origin, `private, no-store`, `nosniff`, and return 404 after expiry/eviction. |
| `/api/action-macro` | GET, POST | Inspect, start/stop, retrieve, rename, or delete action recordings. |
| `/api/builder/pointer-context` | POST | `pointer_context` for the `cortex_builder` MCP (Builder turns run on the `builder` capability surface, which has no `cortex` MCP). Requires the Builder MCP token; the turn is the newest running user turn in a Builder session. Same reply as below. |
| `/api/pointer-context` | POST | `pointer_context` for the `cortex` MCP. Requires `X-Cortex-Capability` + `X-Cortex-Turn-Id` of an active turn owned by the capability's session and the session's pointer-context switch; body `{fresh?, includeWindowImage?}`. Calls Electron's bearer-authenticated `POST /api/pointer-context` on the computer-control bridge with the turn's `startedAt`, then adds `isCortex`/`isBuilderDevRun`/`builderTarget`. Domain failures answer 200 `{ok:false, code}` (`disabled`, `no_mark`, `mark_expired`, `no_window`, `window_gone`, `permissions_required`, `unsupported_platform`, `native_unavailable`). |

Pointer context IPC: `window.claudeSessions.pointerContext.mark({source:'enter'|'voice', cursorOverComposer})`
→ `pointer-context:mark`, accepted only from the main workspace top frame;
resolves `{ok:true}` or `{ok:false, reason}` (`composer`, `overlay`,
`unsupported_platform`, `forbidden`, `invalid_request`). It records coordinates
only. The native addon is `native/pointer-context/pointer.mm`
(`Resources/pointer-context.node` when packaged, built by `after-pack.js`).

Native `start`/`navigate` commands emit the preload IPC event
`internal-browser:opened` with the target URL, active page id, and `loading: true`
immediately after Cortex accepts the navigation and before waiting for the page
load to settle. The renderer treats that event as authoritative UI intent and
reveals the Browser dock, including when the command originated from a
background realtime session.

`POST /api/action-macro` accepts actions `start`, `stop`, `get`, `rename`, and `delete`; names are supplied when the action needs one. It uses Electron's recorder when present and the local fallback otherwise.

The cua-driver route remains the explicit installation boundary. `GET` returns
`{doctor, operation}` without exposing managed paths or subprocess output. When
the authenticated Electron CuaDriver service is live, `doctor.permissions`
contains the read-only TCC status for the **Cortex** identity (`granted`,
`denied`, or `unknown`) for Accessibility and Screen Recording; it never opens
macOS permission prompts. An unavailable live probe remains `unknown`, not a
denial. The driver runs as a child of the Electron main process
(`EmbeddedCuaDriverHost`), so it inherits Cortex's responsibility chain and has
no separate grant of its own — if a permission is missing, the host app is what
must request it.
`doctor.permissions.model` names the host OS's consent model: `macos-tcc`, or
`none` where the OS has no grants to give. The live probe is skipped for `none`
and clients omit permission controls entirely rather than rendering ones that
cannot act — the Windows driver's `check_permissions` reports process integrity
level and UIA availability, which describe privilege, not a grant.
`POST` accepts exactly `{action}`. Install and repair select the current target
from `addons/cua-driver/runtime-descriptor.json`, enforce the OS/disk guard,
verified download and bounded extraction (tar.gz or zip, per the artifact's
declared `archiveFormat`), macOS signing identity, quarantine
clear, and a fixed `--version` probe before publishing the authenticated receipt
and active pin. Normal Electron startup calls the same provider-neutral
single-flight installer asynchronously; a Computer-enabled new or resumed turn
waits for it before provider dispatch. Explicit completed Uninstall or Cancel
suppresses startup retry, while a later session opt-in may retry. Web-only and
packaged release-smoke processes never auto-download. Stage B may conditionally add `computer_use` to a per-session
computer-control child after a synchronous local receipt/pin/path probe. The
schema allows only `status`, `doctor`, `list_apps`, `list_windows`, `capture`,
and `wait`; it widens to `click`, `type`, `key`, `scroll`, and `drag` only for a
host-enabled, mutation-eligible local provider. AX/SOM captures return bounded
semantic element indices and retain their opaque driver tokens only inside the
MCP child; click/type/key/scroll with `element=N` resolve against the latest
exact pid/window snapshot. Text input should target its AX text element
directly. Drag accepts fresh window-local `fromX`/`fromY`/`toX`/`toY` plus
bounded duration/step controls. Scroll uses a signed amount: positive is
down/right and negative is up/left, with native magnitude clamped to 1–50.
It may use a semantic element or a visible fresh-capture point. Every mutating
call is normalized to foreground delivery. The service first invokes
`bring_to_front(pid, window_id)` and requires exact-window focus verification,
then reveals the synthetic cursor and delivers the action; failed focus stops
before either cursor display or input delivery. A driver partial caused by an
auxiliary Chrome/widget window ahead in WindowServer order is accepted only when
the same response independently reports the requested `window_id` as focused,
the requested PID as frontmost, and the target as a visible ordinary window.
The Electron service creates one opaque `cortex-<hash>` CuaDriver cursor session
per verified provider/session key, selects `cua.default` while it is hidden,
and applies the fixed 280 ms glide / 700 ms
post-click dwell / 15-minute idle backstop profile. Cortex re-enables it before
each action and deliberately leaves it visible across a live computer-use
sequence; it no longer runs a short host hide timer between adjacent actions.
The same `session` argument is
attached to click/type/key/scroll/drag calls and `end_session` runs on release,
LRU eviction, or teardown. Cursor customization failure is logged but does not
change the action authority boundary; passing the session still lets the pinned
driver create its default overlay instead of silently taking a cursor-less path.
The bounded daemon policy includes only the additional `bring_to_front` tool
needed for this focus invariant; it does not widen browser, clipboard, shell,
or other desktop authority.
All capture modes are window-scoped. Mutating responses preserve the
driver's semantic evidence and classify it as `done`, `verify_fresh_state`, or
`escalate`; only `done` is completion. `verify_fresh_state` uses an explicitly
unverified response code and forbids a success claim unless fresh evidence
proves the exact requested effect.
Window action coordinates must come from a fresh capture of the target window.
The response normalizes AX frames to the delivered window-local PNG. When the
host downsizes a large/Retina PNG to satisfy the image budget, the MCP child
records the exact inverse scale and applies it to later click/scroll/drag
coordinates before calling CuaDriver. Bounded semantic results prioritize the
window, browser tabs, Close/New Tab controls, text fields, and other actionable
controls before passive page text while preserving native element indices.
For a browser-shaped snapshot containing both Close and New Tab controls, the
MCP child rejects `CMD+W` with `semantic_close_required`; callers must use the
matching `click(element=N)` target from that snapshot.
A short-lived host-signed provider/slug/session identity
reaches the child, never the shared Electron/Next secret. Without the
authenticated Electron driver RPC, non-status calls return a structured
fail-closed unavailable result and never reuse foreground screenshot/control
routes. Its doctor does not invoke the
upstream `doctor` command because that command can proxy to or launch a daemon;
live permission/display fields remain unknown until the authenticated Electron
service has started the embedded daemon under the host app's identity.

