### Standalone Mini App CLI SDK

`@cortex/miniapp-cli-sdk` exposes process-side `CLI_PROVIDERS`,
`listCliProviders()` and `createCliAgent({provider:'codex'|'claude'|'meta'|'antigravity'|'grok'|'kimi',
cwd,sandbox,timeoutMs?,persistSession?,sessionId?,ephemeral?,ignoreUserConfig?})`.
`sessionId` is process-side-only and implies persistence; contradictory
`persistSession`/`ephemeral` inputs fail closed. The catalog returns each
provider's fixed sandbox/streaming/ephemeral/persistent-session capabilities
without launching it; `status()` adds the resolved CLI version and current
session state, while synchronous `session()` returns
`{persistent,sessionId}`. `run({prompt,model?},
{signal?,onEvent?})` accepts no other fields and returns
`{provider,sessionId,session:{id,persistent,resumed},text,usage,events}`. Prompts stay off argv and use stdin/NDJSON or an owner-only temporary prompt file. Each child argv
is fixed to its bounded provider stream and sandbox flags. Codex
workspace-write fixes `--approve-for-me`; Claude workspace-write stays
`--restricted` with only `Read,Glob,Grep,Edit,Write`; Grok uses its strict
sandbox plus an explicit read/edit toolset. Muse Code, Antigravity and Kimi
reject workspace-write. No adapter accepts renderer
provider, argv, cwd, executable, environment or danger-full-access. Events are
the normalized `run|session|turn|message|tool|provider` lifecycle (including
`message.delta`), without raw command text.

Persistent first turns omit Codex `--ephemeral`, Claude
`--no-session-persistence` or Muse Code `--no-session-log`. Antigravity, Grok
and Kimi are persistent by default and reject explicit ephemeral mode. The agent captures the emitted provider ID and
automatically resumes it on its next run; a new native process may restore the
same session by passing that ID at construction. Every adapter reapplies its
fixed read/write policy on resume. The browser cannot select a session. The provider's
ordinary transcript is authoritative and therefore appears through Cortex's
existing provider catalog without a Cortex session API call.
An active Codex rollout writer returns `CliSdkError` code `session_busy` and
status 409 rather than a raw CLI stderr failure. Cortex recognizes an external
`codex_exec` rollout originator and does not retain its idle writer after a
completed Cortex turn, allowing a later SDK retry to resume the same ID.
The SDK also understands the owner-only local held-thread marker used by older
or already-running Cortex processes and may request an idle release before
resume. That optional compatibility handshake contains only session/process
IDs and is not a Cortex API, credential or runtime dependency.
In development the trusted SDK source is the pinned git tag installed at
`<repo>/node_modules/@cortex/miniapp-cli-sdk` (repository
`thisiscortex/cortex-miniapp-sdk`; bump with `scripts/bump-miniapp-cli-sdk.mjs`); packaged standalone uses
`<resources>/standalone/miniapp-cli-sdk`. The authoring contract copies
it into the native project's `vendor/miniapp-cli-sdk` and references
`file:vendor/miniapp-cli-sdk`; the final project never retains the host path.
`GET /api/miniapp-cli-sdk/docs` serves that same authoritative `docs.html`
through Cortex's Next.js backend with a restrictive document CSP and no-store
cache policy. Browser New Page pins this route as the first History item; it
does not depend on a preview server or expose a filesystem path.

Computer control (SDK 0.5, `@cortex/miniapp-cli-sdk/computer-use`): install/
status/permission helpers plus the process-side `createCliAgent({ computerUse })`
grant (`install` or `transport`, `apps` 1-16 by bundle id or executable,
`mutation`, `dataDir`, `confirmMutation`, `onAction`, `onActiveChange`),
`capabilities.computerUse`, `status().computerUse`, `agent.stopComputer()` and
the argument-free `computer.action` event. Sidecars receive the grant only
through `MINIAPP_CLI_COMPUTER_USE` and `MINIAPP_CLI_COMPUTER_DATA_DIR` and
method `computerStop`; the browser client has `stopComputer()` only. Hosted
preview IPC: `html-preview-cli:computer` (`state|grant|revoke|stop`, preview
top frame only) and `html-preview-cli:computer-active`; the manifest capability
is `computer:control`.
`CORTEX_APP_AUTHORING_CONTEXT` reports a canonical
`requested_action=author|install|preview` plus `ui_action=install-as-app|run`
and the matching `ui_label`. Ordinary installation wording maps to
`Install as app` without implying a native runtime; preview wording maps to
`Run` and explicitly forbids ad-hoc HTTP/framework servers, `file://` and direct
package/native commands. It reports `native_runtime_requested=auto` for an
explicit native/desktop app expansion that does not name Electron or Tauri.
Combined native + AI + database/query wording also reports
`standalone_cli_requested=true`; conversational wording reports
`standalone_cli_persistent_session_requested=true`. The injected guidance
selects a managed runtime and SDK automatically rather than requiring those
implementation terms in the user's request.
`cortex_host_ai_requested=true` is the explicit exception for Cortex App
SDK/AG-UI (`window.cortexApp.llm.invoke`). Otherwise any AI/LLM request sets
`standalone_cli_requested=true` and promotes a missing runtime to
`native_runtime_requested=auto`. Explicit manual credentials and named external
SDK/provider requests retain their own specialized route.

The `./sidecar` entrypoint fixes provider/cwd/sandbox from native-process
`MINIAPP_CLI_*` startup values; `MINIAPP_CLI_PERSIST_SESSION=1` plus optional
`MINIAPP_CLI_SESSION_ID` enables/rehydrates persistence. It speaks bounded newline-delimited JSON:
`{id,method:'status'|'run'|'cancel',params}`; run emits zero or more
`{id,type:'event',event}` rows followed by one `{id,ok,result|error}` row.
`./browser` accepts an app-owned `request(method,params,options)` transport and
returns `null` when absent. No SDK entrypoint discovers or calls Cortex.

An installed Electron app may opt into the separate
`cortex-miniapp:bridge-call` channel from its own sandboxed preload. Its native
main must first load the Cortex-injected bridge module and register the handler;
the preload can invoke only `storage.get|set|delete|keys|info|transaction`,
`llm.invoke`, `app.info` and `app.openCortex`. The per-launch endpoint/token and
raw transport remain native-main-only. The broker rejects subframes, unknown
methods, stale source/artifact bindings and oversized bodies. With Cortex down,
calls fail `host_unavailable`; no discovery or loopback fallback occurs.

The trusted workspace bridge exposes `installedApps.list/inspect/generateIcon/install/open/
openSourceConversation/checkUpdate/update/prepareRuntime/prepareDependencies/devStatus/devDiagnostics/startDev/restartDev/stopDev/artifactStatus/buildLocalArtifact/nativeInstallStatus/installNative/setupNative/onNativeSetupProgress/setGrant/uninstall`. Electron binds each call to the exact
workspace or registered popup top frame. The artifact preload exposes
`window.cortexApp` according to its launch grant: level 1 `llm.invoke` and
portable `storage.get/set/delete/keys/info/transaction`, bounded same-app
`windows.open/list/focus/close`, and `app.info/close`, plus
`background.start({path})/status()/stop()`, plus
`permissions.request(2)` and a main-gated
`notifications.show`; level 2 additionally exposes `window.setAlwaysOnTop`, shortcut and
tray methods; level 3 bounded `files.read/write/delete` and `process.run`.
Electron rechecks the record, snapshot hash and level on every IPC call, so a
stale preload cannot retain revoked authority. Global shortcuts must contain a
modifier and fail on registration conflicts. File calls accept only canonical
home/temp paths, reject symlinks at mutation boundaries and cap text at 4 MiB.
Processes use `spawn` without a shell, an executable-root allowlist, 64 bounded
arguments, 60-second deadline and 1 MiB combined output cap.
`windows.open` accepts only `{name,path,title?,width?,height?}`: names are
bounded and unique per app, `main` is reserved, dimensions/titles are bounded,
and `path` must resolve to an HTML entry listed in the current v2 snapshot
manifest. The host allows at most three children, reuses a live name, and binds
every child sender back to the same app plus its exact `windowName`. `focus`
accepts `main` or an existing child; `close` accepts children only.
`background.start` accepts only `{path}` and resolves it through the same current
v2-snapshot HTML allowlist. One hidden page/app is allowed: the same path returns
`{running:true,reused:true}`, another captured path replaces it, `status` returns
only `{running,path?}`, and `stop` destroys it. The hidden renderer gets the
separate background preload with only portable storage, `app.info()`
(`windowName:"background"`) and self-stop. It cannot start another background
page, invoke LLM, open/focus windows or inherit level-2/3 APIs. The host destroys
it when the final visible app window closes.
`permissions.request` accepts only level 2 and always uses a native dialog;
full-computer level 3 remains Cortex Settings-only. `notifications.show` is
callable by name at level 1 but main rejects it until the current hash holds
level 2. Success is `{shown:true}` only after Electron emits `show`; unsupported,
failed and five-second timeout states return explicit errors rather than a fake
success. Chromium Notification permission stays denied.

The artifact preload also owns two legacy-named, private, argument-free IPC calls
that are not placed on `window.cortexApp`: `installed-app:source-project-info`
and `installed-app:open-source-project`. The first enables a host-injected **Open
conversation in Cortex** button only after that app has a valid persisted runtime
conversation; the second rechecks the bound sender/current record and resolves
the newest reference. No path or session identity is returned to the artifact
renderer. A successful `installed-app:llm-invoke` emits the private
main-to-preload availability event only after persistence has completed.

Level 1 also always exposes `window.cortexApp.storage`:

- `get(key)` → the JSON value or `undefined`;
- `set(key,value)` / `delete(key)` → `{revision,changed}`;
- `keys(prefix?)` → sorted keys;
- `info()` → `{version:1,revision,keyCount,maxBytes}`;
- `transaction(async tx => ...)` queues `tx.get/keys/set/delete` and commits the
  writes once with the revision read at transaction start; a batch object
  `{expectedRevision?,operations:[{type:"set"|"delete",...}]}` is also accepted.

All calls use the single sender-bound `installed-app:storage` IPC. Limits are
256 UTF-8 bytes/key, 256 KiB/value, 64 operations/transaction, 512 keys and
2 MiB/app. Values must round-trip through JSON; functions, `undefined`, cycles
and BigInt are refused. No renderer can supply an app ID or storage path.

The packaged Electron bootstrap exposes that same storage contract through
`cortex-miniapp:bridge-call`, but resolves it locally from the signed-in user's
product data root plus the bundle's fixed UUID descriptor. It pins Chromium
`userData`/`sessionData` under the UUID and requires no Cortex process, endpoint
or token for `storage.*` or local `app.info`. `llm.invoke` and `app.openCortex`
still require the receipt-bound broker capability and fail `host_unavailable`
offline. Hosted and native writes use one store and one interprocess lock; no
renderer can select the owner name, UUID or path.

Installed project documents resolve only through
`cortex-installed-app://<app-id>/project/<encoded-relative-path>`. URL parsing
may normalize `project/../index.html` to the already-allowed root entry before
the handler sees it; encoded slash traversal, double-encoded dot segments,
backslashes, non-normal paths and missing files return 404. The handler never
maps a request to the source Project.
The workspace-only `installed-apps:open-source-conversation` accepts one app ID,
rechecks its newest runtime reference and opens that read-only `appconv:` session;
the Settings list receives only a `sourceConversationAvailable` boolean. The
product-scoped deep link carries only the app UUID and is resolved the same way.

`installedApps.install` returns `{cancelled:true}` when the outside-Project/Home
native relocation dialog is cancelled; otherwise it returns
`{cancelled:false,app}`. The managed Project copy is immutable and retained on
uninstall as user-owned Project content. Its optional absolute path is stored as
`source.projectCopyPath`; `source.path` remains the transcript-proven original
for update lineage.

