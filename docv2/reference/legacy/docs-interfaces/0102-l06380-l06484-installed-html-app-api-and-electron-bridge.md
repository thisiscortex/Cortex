## Installed HTML app API and Electron bridge

All `/api/installed-apps*` routes require the launch-only
`x-cortex-installed-app-host` bearer. It is shared only by Electron main and
the co-launched Next process; neither workspace preload nor artifact preload
receives it.

The renderer's install source context is only a candidate assembled from an
adopted local session URL or a provider `session_identified` event. It is not an
authorization token and is not coupled to realtime voice. Every inspect/install
route still resolves the provider engine, reads the exact slug/session
transcript and matches the canonical path before returning evidence.

| Route | Method | Contract |
| --- | --- | --- |
| `/api/installed-apps` | GET | `{apps}` from the product `userData` index. |
| `/api/installed-apps` | POST | Verify provider/session/path provenance, snapshot the HTML and local assets or its recursive hosted dependency graph, then install or replace the matching source app. A source outside both canonical Project and Home additionally requires `projectCopyConfirmed:true`, which Electron main adds only after its native **Save & Install** dialog; renderer input carrying that field is stripped. The host first writes an immutable managed copy inside the Project. Optional `updateAppId` is accepted only for an app from the same provider session; it preserves ID/partition, adopts the new path and increments `revision`. Omitting it installs a separate app when the path is new. Direct-key/direct-endpoint LLM source without `window.cortexApp.llm.invoke` in inline, flat-asset or recursive-project JavaScript is rejected. |
| `/api/installed-apps/inspect` | POST | Read-only provenance/snapshot inspection: canonical source path; `{projectRoot,inProject,inHome,requiresProjectCopy}`; title, authored/downloaded origin, external origins, hash, direct-LLM compatibility including `manualCredentialFallback`, exact installed app, same-session related apps, suggested update target and update availability. `snapshot` is a path-free `{mode:"legacy-html"|"hosted-project",fileCount,totalBytes}` summary. It additionally returns a path-free `project` summary (`simple-html`, `web-project`, `electron`, `tauri`, or fail-safe `ambiguous`; confidence, suggested runtime, basename, workspace/manifest/in-session booleans and bounded marker evidence) plus a pure `runtimeDecision`. The detector starts at the server-verified HTML/cwd, not a renderer root: simple HTML stays hosted; exact existing native markers are distinguished from a non-mutating Cortex capability suggestion and from an explicit message-bound user request. Neither response grants native trust or starts a native build; Install still uses the hosted snapshot runtime. Direct credentials/endpoints without `window.cortexApp.llm.invoke` are blocked; AG-UI-first apps may expose an explicit manual fallback. Codex normalized `exec` wrappers retain both nested `exec_command` writes and escaped `tools.apply_patch(patch)` headers as authored evidence; generic `storageKey` localStorage use is not a credential signal. Suggestions never authorize the update. |
| `/api/installed-apps/project` | POST | Resolve the caller's provider/slug/session to its server-owned canonical cwd, look up the owner-only Project association, and re-inspect the saved HTML through the original source session. If no row exists, the server reads the caller's full provider transcript, discovers the newest provenance-valid HTML candidate, inspects it and atomically bootstraps the row; renderer transcript paging is irrelevant. Returns `{project:null}` or `{project:{path,source,inspection}}`. Renderer input cannot nominate a path or source session. This shares toolbar discovery across sessions in one Project without sharing grants or native authority. |
| `/api/installed-apps/icon` | POST | Revalidate source provenance, send only title plus bounded heading/button/ARIA labels through the shared AG-UI provider currently selected in Cortex, and return one validated `{background,accent,glyph,symbol}` icon spec. No note/input contents, credentials, SVG or image bytes are sent or accepted. Provider failures return bounded actionable status/code/message instead of collapsing into the generic installed-app error. |
| `/api/installed-apps/[id]` | GET / DELETE | Read or remove one app record and its unreferenced snapshot. |
| `/api/installed-apps/[id]/update` | GET / POST | Compare the current source snapshot or install it; a changed hash resets the grant. |
| `/api/installed-apps/[id]/runtime` | GET / POST | Electron or Tauri local-runtime source preparation. GET re-resolves the installed app's provider transcript/source and returns path-free `{preflight,preparation}`. POST additionally requires Electron-main-only `nativeTrustConfirmed:true` plus the exact source hash and compiled adapter/version; it rehashes again, refuses stale/blocked/downloaded source and atomically copies only manifest files into the product/app/hash-owned managed workspace. The receipt binds the runtime/adapter pair, preventing cross-runtime reuse. Returns `{preflight,preparation,reused}` with no path/command/token. It runs no dependency install, lifecycle script, build, native process or Builder action. |
| `/api/installed-apps/[id]/runtime/dependencies` | GET / POST | Exact native dependency preparation. Electron coalesces fixed `bun install --frozen-lockfile --ignore-scripts`. Tauri additionally requires exact CLI/Cargo/frontend locks and pinned cargo/rustc 1.92.0, then runs fixed `cargo fetch --locked --manifest-path src-tauri/Cargo.toml` under isolated Cargo/Bun roots. POST requires main-only confirmation and the exact source/combined-lock/adapter tuple. Success returns only a path-free owner-receipt projection; failure, drift, wrong toolchain, unsafe roots, timeout or output overflow promotes nothing. No renderer command/path/environment, build/dev/native process or Builder action is accepted. |
| `/api/installed-apps/[id]/runtime/progress` | GET / POST | Host-only. GET returns `{progress}` for the app's running dependency step: `{step,startedAt,lines,cancelled}` with at most 40 ANSI-stripped, home-redacted lines, or null. POST cancels that step (process tree killed, the step fails with `installed_app_native_step_cancelled`, 409) and returns `{cancelled}`. Unknown app IDs are refused. |
| `/api/installed-apps/[id]/runtime/dev` | GET / POST | Exact Electron or Tauri development-run preparation. GET requires trusted workspace plus frozen dependencies and returns path-free preflight/dependency/adapter-runtime/consent status. Electron may prepare only its checksum-bound official runtime; Tauri requires the verified local artifact. POST requires the exact source/lock/adapter tuple and either Electron-main-only `nativeRunConfirmed:true` or matching reusable consent, then returns only to main a private plan fixed to the resolved Bun 1.3.14 executable plus `run cortex:run`, the managed source cwd and sanitized environment. The renderer cannot nominate executable, script, argv or path. The owned runner captures runtime-labelled PID/lifecycle/stdout/stderr. No DMG, publish or Builder action is accepted. |
| `/api/installed-apps/[id]/runtime/artifact` | GET / POST | Verified local Electron (macOS `.app` or Windows x64 `.exe` plus runtime) or macOS Tauri `.app` preparation. GET returns path-free source/dependency/runtime/artifact status. Main's default-Cancel confirmation supplies the exact tuple plus private `localCompileConfirmed:true`. Both paths first run only `bun run cortex:build` in the trusted managed source, require bounded regular `dist/index.html`, and refuse symlinks/special entries. Electron then uses the fixed runtime-copy packager, includes generated `dist/`, injects the UUID runtime descriptor/bootstrap/portable-storage bridge and rewrites only packaged `package.json#main` to that bootstrap; source bytes are unchanged. Tauri snapshots that same output and uses pinned CLI/Cargo `--locked`, disabled Tauri hooks, app-only/no-sign bundling, adapter icon and conditional default main window. macOS paths derive Installed App identity, read back bundle ID/architecture/hash and ad-hoc sign. Windows Electron verifies the x64 PE and full artifact tree and records `signature:unsigned`. All paths atomically promote only after verification. The final public status contains only identity/hash/count/size/signature/time. No DMG, notarization, publish, GitHub or Builder action runs. |
| `/api/installed-apps/[id]/runtime/install` | GET / POST | Atomic local Electron or Tauri install/update. GET returns path-free current artifact/runtime status and whether the runtime is stale. After main's default-Cancel exact-hash confirmation, POST with private `localInstallConfirmed:true` returns absolute artifact/receipt paths only to main. Main stops only the app-owned process tree, verifies and swaps the app-ID-owned bundle, registers its Windows Start Menu shortcut/AUMID or force-registers it with macOS LaunchServices and best-effort imports/reads back its Spotlight bundle ID, launches the exact installed executable with the bounded native capability only in its environment (never argv), promotes the native receipt, then calls POST with private `installCompleted:true`; only that second POST persists the public runtime record. Open repeats registration/indexing, so an older install repairs itself. Spotlight failure returns `spotlightIndexed:false` as a non-fatal UI warning; copy, signature, identity, LaunchServices registration, launch or record failure still restores the prior owner and receipt. No renderer path/command/confirmation, DMG, publish, GitHub or Builder action is accepted. |
| `/api/installed-apps/[id]/grant` | POST | Set level 1–3 for the current hash; level 3 rejects downloaded sources and vendors external executable assets first. |
| `/api/installed-apps/[id]/llm` | POST | Native miniapp adapter into the same `createAppAgUiGateway` used by App Store `/v1/ag-ui` and `llm.complete`. The route adds no inference policy: permission, 2 MiB/256-message/1024-tool bounds, eight-call concurrency, 180-second timeout, cancellation, events and error redaction are shared. It uses Cortex's current default provider/model/reasoning; legacy per-miniapp `llmProvider` is ignored. After success it persists the normalized turn under the source Project's `llmInvoke` child and adds `conversation:{provider,slug,sessionId}` to the response. The identity is per app/provider/AG-UI thread and duplicate `runId` writes are idempotent. |

For an Electron target, `/api/installed-apps/inspect` additionally returns
`nativeSource:{runtime,adapterId,adapterVersion,sourceHash,fileCount,totalBytes,
excludedCount,lockfiles,packageManager,commands,scripts,lifecycleScripts,nativeDependencies,trustClass,
buildEligible,checks}`. Source walking is sorted/stable and bounded to the
provider project; dependency/build/cache and `.env*`/registry credential files
are excluded, while symlinks/special files/escapes and size/count limits fail
closed. Required checks cover authored provenance, valid package metadata,
root `index.html`, exact `packageManager:"bun@1.3.14"`, only `bun.lock`,
required `cortex:build`/`cortex:run`, exact Electron 45.x.y and
`package.json#main:"electron/main.cjs"`. Tauri additionally requires
`build.frontendDist:"../dist"`. `commands` exposes only the fixed public labels
`bun run cortex:build` and `bun run cortex:run`, never script bodies or argv.
No command, absolute path or file bytes are returned, and the response grants no
native trust or execution authority.

The workspace renderer exposes only ID-based `prepareRuntime`,
`prepareDependencies`, `devStatus`, `devDiagnostics`, `startDev`, `restartDev`,
`stopDev`, `artifactStatus`, `buildLocalArtifact`, `nativeInstallStatus` and
`installNative`.
Electron main validates the workspace sender,
fetches each authoritative GET, shows the exact-source or exact-lock native
dialog with Cancel as the default, and is the only caller that can add either
POST confirmation/hash/adapter tuple. Renderer input can never provide a source
path, command, environment, workspace root or trust/install/run answer.
A missing Bun is the route error `installed_app_bun_unavailable` (409), and a
missing tool during the dependency step is `installed_app_tool_unavailable` (409).

The matching workspace-only IPC channels include
`installed-apps:project` for persisted Project toolbar discovery and
`installed-apps:dev-status|dev-diagnostics|dev-start|dev-restart|dev-stop`.
`prepare-runtime`, `prepare-dependencies`, `artifact-build`, `native-install`,
`dev-start` and `dev-restart` take an optional second argument that main
reduces to `{locale:'en'|'vi'|'fr', chain:boolean}`; it only picks the
confirmation's language and whether a chained run may offer the unchecked
"don't ask again" box. Main still owns every confirmation, hash and command.
`installed-apps:native-progress` returns the running step's
`{step,startedAt,lines,cancelled}` (main's build tracker first, then the host
dependency progress) or null; `installed-apps:native-cancel` drops any chained
consent for that app and cancels its running dependency or build step,
returning `{cancelled}`. Dependency and build results may carry
`userCancelled:true`; failed build/install errors carry a one-line reason
followed by the redacted log tail.
`dev-diagnostics` returns path-free
`{state,running,runId,pid,sourceHash,binaryHash,startedAt,exitedAt?,exitCode?,signal?,logBytes,logTruncated,logUpdatedAt?,log,capturedAt}`.
`log` is at most the latest 128 KiB of the current/most recent owned run; total
capture and its owner-only file are capped at 1 MiB. No channel accepts a PID,
debug port, executable, argv, environment or log path.

The session apps toolbar uses two more workspace-only channels, exposed as
`runStates()` and `closeRuns(id)`. `installed-apps:run-states` returns
`{apps:[{id,icon,native,nativeRunning,windows,background,dev}]}` for every
installed app: `native` is `electron`, `tauri` or null, `nativeRunning` says the
installed native app's main process is running (however it was started),
`windows` counts hosted windows,
`background` says whether the background page runs, and `dev` is the
`dev-status` shape. `installed-apps:close-runs` destroys that app's hosted
windows and background page, stops its development process and native app, and
returns the new list.

Deleting an app uses `removalPlan(key)` and `deleteApp(key)`
(`installed-apps:removal-plan|delete-app`, workspace sender only). Both read the
plan from `GET /api/installed-apps/removal?key=` (installed-app host token):
`{key,name,folder,entry,installedAppId,removesFolder,sessions:[{provider,slug,sessionId,title,shared}]}`.
`delete-app` closes the app's runs, moves the folder to the Trash only when
`removesFolder`, uninstalls it, then `POST`s `{folder}` to the same route to
forget Builder's record and project associations. The toolbar's own dialog is
the confirmation; `installed-apps:uninstall` (the list's **Uninstall** and the
`mini_app_manage` tool) keeps its native one; with Builder installed its
`DELETE /api/installed-apps/<id>` keeps the folder listed as a project. Sessions are
deleted afterwards through the ordinary session `DELETE` route.

Quitting calls the dev runner's `shutdown()`, after which a start fails
with `INSTALLED_APP_DEV_CLOSED`.

