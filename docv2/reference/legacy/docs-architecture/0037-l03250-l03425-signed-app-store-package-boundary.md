## Signed App Store package boundary

`lib/native-command.ts` resolves Windows npm/npx batch shims to the matching
Node CLI entry without enabling a shell. The shared engine, Dopamine and Chrome
DevTools installers use this argv boundary. Windows app-owned Git repositories disable
autocrlf and select LF locally; this preserves pinned source bytes and later
adapter patches without changing the user's global Git configuration.
Replacement and rollback select `removeInstallTree`, which preserves one-shot
removal on macOS and uses the existing bounded removal helper on Windows for
file-lock retries. The Chrome DevTools qualification child is reaped before its
staging directory is promoted on Windows, with a bounded cleanup deadline. Windows managed shutdown
refuses an unreadable live process identity and waits for the verified PID to
exit before removing files. Crucix and OpenMontage select dedicated native
Windows setup helpers instead of POSIX shell/Makefile commands. Other hosts keep
the existing setup, probe-completion and shutdown paths.
App-owned adapter fixes still require an owner release and registry signature;
a successful local-source test cannot qualify or rewrite a signed package.

Store lifecycle tools are hosted by the existing `cortex` MCP, with schemas in
`scripts/cortex-mcp/appstore-tools.mjs` and a fixed `/api/appstore/mcp` route.
`lib/appstore/lifecycle-{contract,catalog,jobs,service,backend}.ts` owns argument
validation, bounded discovery, process-local operation identity, approval and
existing-installer orchestration. It does not accept a user-supplied endpoint or
replace package verification. The provider receives only its existing turn
capability; native bridge credentials remain inside Next. Script/manifest work
uses `/api/appstore/install`, flag reconciliation uses Settings, and Builder
workspace preparation uses its existing route. Native AI Trader shares a small
`ai-trader-lifecycle.js` controller between renderer IPC and the token-gated host
bridge, preserving dialogs and shutdown/erase order. Ambiguous transport
outcomes cannot be reported as success or automatically retried.

App API 1.4 adds a shared, permission-gated AG-UI transport on each app's
existing private host socket. `lib/appstore/ag-ui/` selects the Cortex
default provider/model/reasoning and reuses the isolated, tool-disabled
Claude/Codex/Grok/Muse/Antigravity inference adapters. Application tools remain requests for
the app to execute; provider credentials and host tools do not cross into it.
`createAppAgUiGateway` is the single permission/bounds/concurrency/timeout/
cancellation/event/error boundary. Host-socket SSE, `llm.complete`, installed
HTML miniapp IPC and AI-icon generation all delegate to it. The miniapp's
launch-private Next route is only a native transport adapter; it adds no model
policy and persists no provider selection. Legacy `llmProvider` state is ignored.
The process-side SDK subpath `@cortex/app-sdk/ag-ui` is version 0.3.0.
The host transport captures its inference runtime when the module loads. Its
socket callbacks survive Next development route recompilations and must not
lazy-import runtime code through an old Webpack module table after HMR.
`getEngine()` returns one stable wrapper per canonical engine which prepares
managed services for installed MCP apps with `llm:invoke` before a turn.
Readiness failures remain app-local and Stop interrupts the wait. See
[APPSTORE_FINANCE_APPS.md](APPSTORE_FINANCE_APPS.md) for Vibe-Trading, its app-owned state and publication status.

Manifest API 1.3 keeps product behavior outside Cortex core. A managed app may
declare an app-owned Settings page and an app-owned window resolver
(`service` + `openPath`), plus subscribed host events. The generic runtime
manager starts one permission-scoped host bridge only when an app declares a
host permission, injects its ephemeral endpoint/token only into those supervised
app services, rotates that generation after a Cortex restart, and stops services
before revoking the bridge on update/uninstall. Permissionless services receive
the ordinary stack environment without an unused socket or token. On Windows,
verified shutdown also reaps helper processes whose command lines remain rooted
inside that app's installed directory before package removal.
`electron/app-surface-main.js` resolves either surface through the generic Next
route and opens a sender-bound sandboxed window; it contains no product IDs or
product lifecycle code.
API 1.13 lets a native launch service declare `activation: "on-demand"`:
installation retains its port and receipt without starting a process. Open
acquires the service and performs its first health check. Other managed
services keep the existing eager behavior.

API 1.17 lets a managed service declare `portAllocation: "host"`. Registry
packages receive a stable 16-port block inside the active product's production
Store range (Cortex `36000–36999`, W3I `38000–38999`); gated local checkouts use
the corresponding development range (`35000–35999` or `37000–37999`). The
product-owned lease survives update and reinstall. Manifests without the field
retain their declared absolute `portRange`, so previously signed packages keep
their original contract. Fresh Postiz, OpenBot, Comp AI CRM, Crucix and
Dopamine installs use deterministic reserved production blocks; an existing
generated environment or saved custom port is preserved rather than moving a
live service without its product's rollback transaction.

Successful turns publish a privacy-minimal `turn.completed` event to subscribed
installed apps. The payload is only event ID/type/time plus the absolute project
cwd. Apps consume the bounded queue through `@cortex/app-sdk`; prompts,
transcripts, provider names and session identities never cross this boundary.

For manifest-driven installs, `/api/appstore/install` resolves a package through
`lib/appstore/package-source.ts`: gated local checkout first, otherwise the
Ed25519-signed hosted registry. `CORTEX_APPSTORE_ENGINE=1` plus a
`CORTEX_APP_SOURCE_<ID>` absolute local checkout is the explicit development
override; registry, integrity, or signature failures never fall back to a
bundled package.
The artifact descriptor, size/hash-bound downloader, bounded tar extractor and
their filesystem guards are owned by `lib/appstore/` and
`lib/appstore/engine/`. Artifact extraction disables Electron's ASAR filesystem
interception while writing and validating an app-owned `app.asar`; integrity,
size, hash, path, link and entry-count checks remain unchanged.
The private CapForge repository publishes immutable v2.4.4 with its own
Developer-ID-signed/notarized Electron shell, prebuilt renderer, app-owned
runtime adapter, and deterministic registry package. The live Ed25519-signed
registry pins that private package and manifest by numeric GitHub asset URL,
size, and SHA-256, while `github-source-token` is scoped to only the CapForge
repository. Cortex's built-in registry key verified the live entry; an isolated
production-path run with no source override completed signed-registry package
resolution, private shell/renderer authorization, all 15 artifact installs,
native Open, a real Codex app-MCP call, uninstall, reinstall and cleanup.
The app manifest and server hash are the only CapForge runtime authority. The
app-owned MCP resolves the same active pointer and hash-bound CLI; Core retains
only the compatibility session preference and maps it to the generic installed
app id. There is no legacy card, resolver, provider capability or Core MCP
route.
Before an install, repair, or update replaces `current/`, the generic engine
stops the process-supervised services recorded by the installed manifest and
receipt, then retains the old tree as a rollback candidate while it qualifies
the replacement package, strategy, adapter, and health. This releases the prior
runtime and port before port selection, so an update cannot reuse an old process
while health-checking a newly chosen port. Compose-managed services are also
stopped from the installed contract and restoration is attempted on a caught
replacement failure. Successful restoration leaves the prior state installed,
with the target failure recorded for the Store to display; failed restoration
reports replacement_rollback_failed. This is same-process package rollback:
the engine also records an atomic install journal before each destructive phase.
Startup reconciles an interrupted replacement, tears down a partial Compose
target even for a fresh install, and restores materialized data from its
owner-only backup before retrying. A committed journal is cleaned after package
and data cleanup completes. A recovery failure leaves an explicit error state
and the journal available for retry.
Uninstall likewise uses the installed
manifest/receipt, so a newer caller cannot omit or rename an owned service to
avoid stopping it. Removing the derived app root uses bounded retries for
transient `ENOTEMPTY`/busy filesystem races, such as Finder recreating metadata
while a macOS uninstall is deleting the tree; lifecycle or permission failures
still fail closed.
Before stopping a process-supervised service for replacement or uninstall,
the engine probes its declared health endpoint on the recorded loopback port.
An optional bounded `shutdown` object (`schemaVersion`, `state`, `blocking`,
`recordingCount`) lets an app report active work; blocking activity returns
`service_busy` before SIGTERM, and an unhealthy probe returns
`service_shutdown_probe_failed`. Services that retain the ordinary health
response without activity fields keep the existing stop behavior.
An update or uninstall refusal caused by `service_busy` keeps the installed
manifest, current tree, service receipt, and installed state in place with
`lastError` set to that refusal. App Store Settings and surfaces can therefore
reconnect to the live service so the user can stop active work and retry; the
refused operation still reports an error and never claims success. Rollback
cleanup only stops a target service after replacement has begun, so a target
service id cannot signal the still-running old service during a pre-stop
refusal.
Every manifest must also declare `surfaces.settings`: `false` means the product
has no Settings page; an `{ entry, title, service }` object names a bounded HTML
document and its app-owned control service. Cortex starts that declared service
and redirects the Settings surface to its loopback origin. The package owns the
UI and its lifecycle/config actions;
Cortex retains validation, persistent state, and lifecycle authority.
When the App Store catalog opens, remote app cards make one disk-only update
read and derive installed state from the settled package receipt. A verified
registry app therefore stays installed after relaunch even when the older
`installedProducts` UI setting is absent or stale; network release checks still
need an explicit user action.
Legacy Builder, Dopamine, Crucix and Call Assistant use the same fail-closed
principle with their existing product-owned evidence rather than a generic
manifest receipt. `lib/appstore/legacy-install-evidence.ts` reconciles their
settings flags for the server-rendered page, `/api/status`, lifecycle MCP and
feature gates. The raw setting remains installer-owned and is not rewritten by
a read. Builder setup alone may temporarily use its provisional flag while it
creates the workspace; ordinary Builder routes and MCP attachment require the
finished checkout. Call Assistant likewise requires the installed guard on
macOS or the bounded setup receipt on Windows before either Next or Electron
applies its call grants.
`lib/appstore/registry.ts` bounds registry/archive bytes, restricts redirects to
signed hosts, verifies exact SHA-256 values and manifest identity/API range,
rejects links and unsafe tar paths, and promotes the package into a content-
addressed cache before the generic engine stages it. Installed state records
the trust source and signed archive receipt; runtime/MCP discovery remains
disk-only. A new registry-backed app therefore changes its app repository and
the signed registry data reviewed/deployed from the `thisiscortex` repository,
not Cortex core.

