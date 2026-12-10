## OpenBot AG-UI headless bridge

When an ordinary local-provider turn asks to create an HTML app, both new and
resumed session routes add a compact authoring instruction: LLM features must
use `window.cortexApp.llm.invoke`, must not request/store API keys or expose
provider/base-URL/model fields, and must show an install/open-in-Cortex state
when the bridge is absent. This applies uniformly to all seven local providers;
the install-time inspector independently blocks direct model credentials or
known LLM endpoints when the bridge call is absent.
That instruction also keeps local artifact creation separate from web hosting:
the provider must write the miniapp inside the current session project and must
not invoke Sites, another hosting connector, or a web-publishing workflow unless
the user explicitly asks to publish or host it on the web. Local preview,
**Install as app**, native packaging and Cortex Store publication remain four
distinct actions.
It identifies `window.cortexApp.storage` as the only Cortex-owned portable app
state: use it only when state must survive hosted/native runtime changes, never
for credentials. Browser localStorage/IndexedDB remain allowed runtime-local
state and must not be described as portable.
It also teaches hosted multi-window before suggesting a native runtime:
`window.cortexApp.windows.open({name,path,title,width,height})` opens only a
captured same-app HTML page, while `list/focus/close` manage its bounded
lifecycle. Authors use an exact `cortex-miniapp.json` with mandatory
`schemaVersion: 1`, `entry` and `include` only when needed to capture an otherwise
unreferenced page. Multiple hosted windows alone are not Electron/Tauri evidence;
scheduled or after-close background work, SQLite, Node/Rust/native binaries and
similar capabilities remain native-expansion signals.
For one lifecycle-bound hosted task, the author may instead call
`window.cortexApp.background.start({path})` and expose explicit status/stop UI.
The captured hidden page has portable storage but no LLM/windows/native bridge,
and Cortex stops it with the final visible app window. The provider must not
describe this as scheduled work, launch-at-login, persistence after app close or
an operating-system daemon.
When the user explicitly requests Electron, the authoring instruction keeps the
same HTML anchor/app/chat and may create an exact `cortex-electron-v1` source
profile with `bun.lock`, exact Electron 45.x.y and a relative app-owned main.
The provider must not install dependencies, build, run or claim native readiness;
Cortex first presents the deterministic source preflight and a later native
trust gate. Tauri remains detection-only in this slice.
The same instruction tells the provider that Cortex can install its completed
local HTML entry file as an independently launchable desktop app. The provider
points the user to the artifact's **Install as app** action, but never claims an
install or update completed before the user explicitly invokes it and the host
confirms it.
Fresh-provider install actions use the canonical `session_identified` slug and
session ID until the session URL is adopted. This applies to Antigravity and
Grok as well as Claude/Codex/Meta and does not depend on voice support; server
provenance remains authoritative.
The same conditional instruction tells app authors to request level 2 through
`window.cortexApp.permissions.request(2)` and send native notifications through
`window.cortexApp.notifications.show`; direct Web Notification and `alert()`
fallbacks are forbidden because artifact Chromium permissions are denied.
Codex installed-app and icon inference rereads the strict native model catalog
before selecting a run model. A saved model absent from the current ChatGPT
account is replaced by the live catalog's active supported model, with reasoning
clamped to that model; ChatGPT Web models remain excluded.
Claude installed-app and icon inference deliberately selects the live `sonnet`
catalog entry (Sonnet 5.5), independent of the chat's saved Claude model, and
fails explicitly if that entry is unavailable.
Grok app inference resolves the saved model against its live catalog and falls
back to the catalog's active model when the saved value is stale.

Manifest apps and installed HTML miniapps share one AG-UI inference gate in
`lib/appstore/ag-ui/` (App API 1.4). It uses the Cortex default provider and
saved model/reasoning, with strict tool-disabled adapters for Claude, Codex,
Grok, Muse and Antigravity. Local and Kimi fail explicitly for inner app
inference; all seven still consume app MCPs in ordinary Cortex turns. Miniapps
do not store or expose a second provider selector; legacy `llmProvider` state is
ignored. Antigravity uses sandboxed ACP with `mcpServers: []`, rejects every
permission request, disables default customizations, selects a live account
model, and places both its Gemini root and app-data directory under an
owner-only temporary directory that is removed after the one-shot call.
Because the provider/project context belongs to Cortex rather than the HTML,
every successful miniapp run is normalized into a Cortex-owned read-only
conversation beneath `<source Project>/llmInvoke`. The one-shot provider adapter
remains ephemeral and does not write a fake provider-native transcript. Cortex
projects these `appconv:` sessions into the selected provider's project list;
app/provider/AG-UI-thread identity controls append versus new conversation. A
host-owned backlink opens the newest runtime conversation—not the source session
that authored the HTML. The artifact never receives the provider slug, session
ID or project path, and an app receives no backlink before its first successful
bridge run.
`lib/engines/installed-app-services.ts` adds automatic managed-service
readiness to `getEngine().runTurn` without altering transcript events or
provider-native lifecycle methods. Its wait is interruptible by Stop.
Before provider MCP configuration is assembled, installed MCP apps with host
permissions receive an app-scoped host socket/token in their spawn environment.
API 1.9 uses that path for `browser:background`; every provider sees the same
app MCP contract while Electron retains browser/session ownership. Apps with no
host permissions keep the previous minimal environment.
This shared app transport does not replace the OpenBot-specific route below.

OpenBot is an external consumer of `Engine`, not a provider or conversation
source. Its authenticated `/api/openbot/ag-ui` request uses `getEngine()` with
the current Cortex default, starts one ephemeral provider turn in the dedicated
OpenBot cwd, and streams only the OpenBot AG-UI lifecycle/text/frontend-tool
subset. OpenBot owns and resends conversation history; the provider transcript
remains provider-owned execution readback but is not the external thread's
source of truth.

The bridge sets `permissionMode: default`, supplies no approval callback, and
disables provider-native browser access. Client tool schemas describe only
actions the OpenBot surface may execute after the current run; they never mint a
Cortex MCP, filesystem, credential, browser, approval, or native capability.
HTTP abort cancels the ephemeral provider invocation without claiming a durable
session Stop. Provider-specific errors are reduced to stable public AG-UI codes.

