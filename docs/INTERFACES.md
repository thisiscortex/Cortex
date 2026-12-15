# Interfaces and Protocols (legacy omnibus)

> Use the owning `docv2/features/` card and generated route/IPC inventories
> under `docv2/audit/generated/` for maintained contracts.

## Voice latency and startup orientation additions

`POST /api/voice/realtime/prewarm` additionally accepts optional `slug` and
`sessionId`, plus `prepareContext: true` for voice-active semantic preparation.
With a validated provider-owned session and matching canonical cwd,
it schedules bounded background startup summarization; invalid or missing
optional identity does not read history. It returns the existing prewarm status,
never history or a summary. Generation is not awaited by prewarm/start.
Passive session viewing keeps ordinary CLI/model prewarm without starting a
semantic model call; the composer requests context preparation after Voice is
explicitly started and refreshes it after active voice work completes.

Ordinary realtime start seeds its operational/personality policy through
`initialItems` as well as the compatibility `prompt` field. Current validated
provider context follows prior speech continuity. Model-originated dynamic-tool
results are not appended a second time; host-only fresh-draft/HUD dispatches
retain explicit tagged result delivery.

The existing response-diagnostic schema additionally accepts optional bounded
`elapsedMs` (renderer-local monotonic receipt time), `outputMuted`,
`gateMuted`, `userDeaf`, `filterOwnsOutput`, `outputAudioEnergy` (cumulative WebRTC energy) and `playbackMs` (audio element
playback position). These fields contain no audio or transcript content. They
describe transport/playback state, not proof that a human heard the speaker.
Ordering remains by client sequence, not HTTP arrival; renderer/server clocks
must not be subtracted. Server handoff spans add `rDispatch` and `rTool` for
provider dispatch and the first actual executor tool event. Final transcript to
relay admission is logged separately with its proxy basis and missing data as
`-1`; it is not an acoustic endpoint measurement.

## Skill bundle installation

`POST /api/skill-bundles` accepts an agent-reviewed version-1 recipe with
absolute staged `source`, complete relative `skillPath`, dependency probe and
per-platform install argv arrays, setup/verify argv arrays, and optional stdio
MCP argv/read-only smoke tool. `${ROOT}` expands to the managed release. The
request requires a loopback same Origin plus `x-cortex-skill-install: 1`; body
limit is 128 KiB. A recipe is an execution plan, never a trusted upstream file.
It returns 202 `{id,status:queued}` before acquiring the Antigravity config
lease. `GET /api/skill-bundles?id=…` returns queued/running/complete/partial/failed
with per-provider results. The initiating Antigravity turn must end before
installation can acquire the lease. Job status is process memory; receipts are
durable, and absent jobs after restart return 404 rather than invented success.

POST `{action:"remove",name}` queues ownership-checked bundle removal under the
same config lease; terminal result is removed or partial. GET `?name=<name>`
reads a durable receipt after restart. Receipt v2 records per-provider ownership,
exact MCP argv, payload hashes and dependency cleanup metadata. External missing
dependencies require per-platform uninstall argv and a stable resourceId is
recommended for sharing. Managed runtime dependencies are removed with release.
New sessions receive fresh skill/MCP discovery after either operation.

## Primary window chrome

`window.claudeSessions.windowChrome` is a read-only preload value:
`integrated-macos` only on macOS with the primary window's
`--cortex-integrated-titlebar` launch argument, otherwise `native`.
`app/layout.tsx` consumes it before hydration to set the HTML
`data-cortex-titlebar` appearance marker; the root `WindowChrome` client
component reapplies it after hydration. It adds no IPC or persisted setting.

## Sidebar session actions and grouping

`window.claudeSessions.onSessionAction(callback)` subscribes to Electron's
`session:action` channel and returns an unsubscribe function. Its allowlisted
values are `new-session` (File → New Session Here, Cmd/Ctrl+N) and `new-folder`
(File → New Folder, Cmd/Ctrl+Shift+N). The focused workspace owns the current
provider/cwd; the main process sends no session identities or paths. Web mode
handles the same keyboard combinations through `useWorkspaceKeyboardShortcuts`;
folder creation requires the existing desktop directory picker.

`window.claudeSessions.onShowSettings(callback)` subscribes to the payload-free
`settings:show` channel and returns an unsubscribe function. The native
Settings menu item restores the workspace before sending it; web mode handles
the same `Cmd/Ctrl+,` combination in `useWorkspaceKeyboardShortcuts`. Both paths
only open the existing renderer-owned Settings modal.

`window.claudeSessions.onShowKeyboardShortcuts(callback)` subscribes to the
`keyboard-shortcuts:show` channel and returns an unsubscribe function. Help →
Keyboard Shortcuts restores the workspace window, then sends `{chatHud}`: whether
`CORTEX_CHAT_HUD` is on, which only the main process knows. There is no web-mode
entry point because the menu is native.

The explicit Window menu routes `Cmd/Ctrl+1…9` and `Cmd/Ctrl+W` through
`session-workbench:shortcut`. Renderer focus reports use
`session-workbench:focus {ownerKey, focused}` from the trusted main preload.
An owned native Browser page is resolved in Electron by its focused
`webContents` ID, never by caller text. Number shortcuts activate the indexed
tab. A focused Workbench close returns to `SessionWorkbenchHost.close()` so
Browser/Terminal/File/Side-chat/Mobile cleanup remains authoritative; outside
Workbench Electron shows a cancel-default confirmation before closing the main
window.

Sidebar HTML drag uses `application/x-cortex-sidebar-session` with
`{provider,slug,sessionId}`. Targets accept only the same provider and a loaded,
identified session, and update renderer presentation preferences. Original
slugs remain authoritative for open, resume, pin, rename, export, popup, fork,
continue, lock and delete. There is no provider move/cwd mutation endpoint.
The existing per-session DELETE route is used once per displayed member when a
regrouped folder's conversations are deleted; hidden native-group members are
never included and remaining deletions continue after an individual failure.

Electron sends validated durable completion/approval/question metadata to the
main renderer on `task-notifications:session-activity`, independently of native
notification preferences. The preload exposes only `onSessionActivity(callback)`;
its payload is `{kind,activation,body,emittedAt}` and omits action tokens,
approval prompts, commands, paths and credentials. Renderer-local unread state
is cleared when the exact provider/source/slug/session row becomes active.

## Draft folder picker

`window.claudeSessions.pickDirectory(intent?: 'create')` invokes the existing
`pick-directory` IPC and returns an absolute selected path or `null` on cancel.
Both modes enable directory selection and native folder creation; `create`
adds a dialog title, **Use folder** button and New Folder guidance. Other values
retain ordinary selection behavior. No filesystem path is supplied by this IPC.
A draft with no remembered cwd sends none, so the existing `/api/session/new`
missing-cwd default remains authoritative; the folder menu has no action that
clears a chosen cwd.

## Selection Reply text convention

Reply is plain user-message text shared by all seven local engines. A single
reply starts with `<!-- reply -->`, then one or more lines prefixed `> `, a blank
line, and the comment. A staged batch counts down with `<!-- reply N -->` until
the final unnumbered marker. Three newlines separate its final comment from the
rest of the composer prompt. Literal marker lines inside comments/composer text
are escaped as `&lt;!-- reply -->` (including numbered forms). Quote text is
normalized and capped at 1,500 UTF-16 units with a surrogate-safe ellipsis.
`lib/selection-reply-format.ts` owns formatting/parsing and display projections.
Transcript readers and fork archives preserve raw wire text. UI/copy/export and
Knowledge Graph snippets project valid prefixes without markers; rewind keeps
raw text so quote snippets render again after resubmission.

The renderer-only `ReplyComposerApi` exposes `submitText(text): Promise<void>`,
`stage(reply): Promise<void>` and `disabledReason`. It delegates to the exact
`ChatInput.onSend` callback selected by `ChatShell` for ordinary sends or steering,
with no new endpoint, provider parameter, permission bypass or composer-draft
mutation. Disabled, submitting, steering-transition, dictation and attachment
states refuse before sending. Errors reject back to the reply box for retry.

## Error-reporting interfaces

`window.claudeSessions.observability` provides `status`, workspace-only
`setEnabled(boolean)` and filtered `submit`. Auxiliary sandboxed preloads expose
only status/submission. The IPv4-loopback Electron `/status`, `/event` and
`/app-event` (host-observed App Store app lifecycle metadata) reporting listener requires a launch-only host bearer token and rejects Origin-bearing
requests. `GET /api/observability/health` uses that same private grant for a
content-free Next liveness probe. API method wrappers observe exceptions/5xx
without consuming bodies or changing existing HTTP/NDJSON contracts. The complete
status/event/state/trust contract is in [OBSERVABILITY.md](OBSERVABILITY.md).

App API 1.19 adds the permission-gated host call `errors.report`. Its params
are exactly `{ code, provider }`, where code is `mcp_startup_failed` or
`mcp_runtime_failed` and provider is a canonical `EngineKind`. The app-scoped
grant supplies app identity; unknown fields/codes are rejected. The handler
creates bounded local App Install diagnostic evidence and submits host-owned
`app-mcp` metadata to `/app-event`; it returns only `{ accepted: true }` and
never exposes reporting configuration.
## Intel capability guards

`GET /api/about` already returns `runtime.platform` and `runtime.arch`; renderer
platform notices read those fields rather than guessing the CPU from a browser
user-agent. `lib/platform-support.ts` centralizes the Intel restrictions.
`POST /api/appstore/install` and `POST /api/appstore/apps/[id]/install` reject
Intel install/update of CapForge, CallBot or Call Audio (and supported legacy
repair actions) with HTTP 422,
`code: unsupported_platform`, and an Apple Silicon reason before any runtime
package download. Uninstall/cancel remain available. The local voice capability
reports unavailable Pocket TTS with the same reason; hosted PCM is independent.
Call Audio production doctor returns `unsupported_platform` on x64 before
artifact/device probes.
Intel Whisper package repair selects the CPython 3.10–3.12 wheel-compatible
Torch/NumPy/Numba/llvmlite set; ARM/Linux installs keep their existing resolution.

Builder Cortex manifests declare both architecture app-zips with distinct
`app-arm64`/`app-x64` result keys; all required macOS artifacts must be validated
before the publish child receives a token. Each embedded version is checked, and the actual app CFBundleIdentifier must
match the compiled target identity gate. Host product/state overrides do not
reach a source build.
Release uploads remain drafts until all validated assets are present. Existing
published tags cannot be rewritten by the local/Builder drivers.

## Response-style APIs

`GET /api/response-styles/settings` returns `{settings, styles, providers}`.
`PUT` accepts `{style: {appId, styleId} | null}` and requires the Cortex
loopback response-style intent header. Existing local sessions use
`GET|PUT /api/session/[slug]/[sessionId]/response-style?provider=<EngineKind>`;
the override is keyed by the canonical provider/home/session identity, so an
identical session ID under another provider or harness home cannot share it.
the PUT body is `{override: "inherit" | "normal" | "off" | {appId, styleId}}`
and validates the provider-owned session before persistence. Direct local
session messages `normal mode`, `stop adhd mode`, and `/i-have-adhd on`,
`/i-have-adhd off`, or `/i-have-adhd status` are exact response-style controls; embedded or quoted text is
ordinary user content.
`GET /api/skills` keeps native and app skills in `skills` and returns response-style
discovery separately in `responseStyles`, including app identity and provider support.
For a resumed Codex local session, the server sends current host guidance through
the native `thread/inject_items` developer-role channel before `turn/start`.
Failure to apply that item is terminal before model generation; it never becomes
user prompt text or a renderer-visible transcript row.
Every app-server turn (Codex, Local, Meta) whose prompt starts with Cortex's
hidden runtime-memory or surface-context block sends that block as a separate
user-role `thread/inject_items` item before `turn/start`, and `turn/start`
carries only the visible message. A rejected injection falls back to the inline
prompt; an unanswered one fails the turn.

## Brain APIs

`GET /api/perspectives` lists bounded safe metadata. Legacy `POST` accepts
`provider`, `slug`, `sessionId`, stable `requestId` and either a validated public
YouTube selection or bounded manual transcripts. It proves canonical session
ownership and returns `202 {operation}` from the shared job registry; it no longer
compiles inside the request. Every create request must include at least one
allowlisted category ID; the renderer requires an explicit post-scan confirmation
before it sends a YouTube build. YouTube creation also downloads a bounded
allowlisted channel avatar; `GET /api/perspectives/[id]/avatar` serves only that
validated local image with a fixed image MIME type. Bundled defaults resolve
their hashed packaged avatar with immutable caching; custom avatars use private
caching. `PUT /api/perspectives/[id]/avatar` accepts only a loopback-intent
JPEG/PNG/WebP body up to 1 MiB, verifies its magic bytes, atomically replaces a
custom avatar or writes a local override for a bundled default.
`POST /api/perspectives/youtube/scan` is a
read-only public-channel catalog scan with its legacy `{channelUrl}` contract.
`POST /api/perspectives/youtube/resolve` accepts only `{url}` (at most 2048
characters, bounded 16 KiB JSON body), and returns either `{kind:"channel",scan}`
or `{kind:"video",videoUrl,video,channelId,channelName,channelUrl,channelAvatarUrl}`.
Video URLs normalize to one HTTPS watch URL; credentials/custom ports, unrelated
hosts, playlist-only URLs and unsupported shapes are rejected. The watch response
is bounded and public; internal player keys are not returned.
Video-only build input is `{kind:"youtube-video",videoUrl,videoIds,categories,name?}`;
it must include the resolved seed ID and at most twenty IDs. It reads only that
video unless extra IDs are explicitly supplied, in which case their membership
in the same channel is proved while the seed remains independent of latest-thirty
channel membership. Legacy `{kind:"youtube",channelUrl,videoIds}` stays unchanged.
`GET|DELETE /api/perspectives/[id]` reads
or removes one validated local artifact; immutable bundled defaults return 409
to DELETE. The list/read routes merge mutable owner-state Brains with 68
bundled defaults, but return only bounded profile Markdown and never the bundled
corpus body. At a typed Claude/Codex turn boundary, the server resolves the
selected default and performs local bounded BM25 retrieval against its packaged
Markdown using the visible user prompt; the evidence remains internal and is
not added to any API response or transcript. A selected user-created Brain
retrieves from its validated owner-state source manifest and transcript files
under the same passage/count/size/instruction-authority limits. Existing local sessions use
`GET|PUT /api/session/[slug]/[sessionId]/perspective?provider=<EngineKind>`;
PUT accepts `{ref:null|{id,revision}}`, proves canonical session ownership, and
writes the new reference with its timestamped selection event. GET and PUT
return the active manifest plus the bounded resolved selection timeline used to
keep each assistant turn's avatar stable, and a separate bounded `history` page
of persistent display events. GET accepts optional `historyAfter`/`historyBefore`
inclusive millisecond bounds, `historyLimit` (1–100), and an opaque
`historyCursor`. Pages are ascending internally; `nextCursor` requests older
events with the same filters. `history` contains `events`, `hasMore`,
`nextCursor`, and `revision`; event metadata includes a stable ID/sequence,
snapshot name, exact reference (null only for Normal), and nullable timestamp
for untimed legacy baselines. A baseline's separate `observedAt` marks migration
observation for future avatar ownership; it is not a selection timestamp.
It does not contain source transcripts or prompts.
Mutations require the loopback
`x-cortex-perspective: 1` intent boundary and never accept raw paths or prompt
text.

### Brain MCP contract

Shared build snapshots optionally include bounded `name`, `inputKind`
(`youtube`, `youtube-video`, `manual`, `media`) and `progress`
(`total`, `processed`, `succeeded`, `failed`). Transcript counters describe the
selected-source fetching stage, not overall compiler completion; failed sources
count as processed. UI discovery and MCP status read the same snapshot. Existing
phase/status fields remain authoritative; `completed` alone confirms publication.
Absent counters fall back to phase-only indeterminate presentation.
The window-global Brain observer reuses the original session-owned GET route;
there is no unscoped job API. Popup Open dispatches the existing
`cortex:open-session` event with the original provider/slug/sessionId and consumes
a matching Manager-open request after navigation. Missing background receipts or
403/404 stop observation with an unavailable notice, never a success result.

The first-party `cortex` MCP registers these tools in
`scripts/cortex-mcp/core-tools.mjs` and dispatches through the capability- and
active-turn-gated `POST /api/cortex-tools` to `lib/cortex-tools/brains.ts`:

| Tools | Inputs and behavior |
| --- | --- |
| `brain_list`, `brain_read` | List supports bounded `offset`/`limit`, `query`, `category`, `builtIn`; read accepts `id` and returns bounded profile/source metadata, excluding raw corpora. |
| `brain_update`, `brain_delete`, `brain_duplicate` | Update requires `id`, current `revision` and profile fields; stale revisions and immutable defaults fail. Duplicate accepts `id`, optional `name` and expected `revision`, and produces a new custom Brain. Delete removes a custom Brain and its pin. |
| `brain_avatar_get`, `brain_avatar_set` | Read returns safe relative display URL and image metadata. Set requires `id`, `mimeType`, `dataBase64`; decoded bytes must match JPEG/PNG/WebP signatures and fit 1 MiB. |
| `brain_selection_get`, `brain_selection_set` | Require explicit `provider`, `slug`, `conversationId`; set also requires `ref:null\|{id,revision}`. Shared `lib/perspectives/session.ts` proves canonical provider/home/session ownership and updates selection plus persistent display history. Get accepts `historyAfter`, `historyBefore`, `historyCursor`, `historyLimit` with the same bounded pagination as the session API. Non-null selections support Claude/Codex only and apply next turn. |
| `brain_preferences_get`, `brain_preferences_set` | Shared host preferences; set accepts ordered `pinnedIds` (at most 100 unique valid IDs), `view:list\|categories`, or both. |
| `brain_youtube_scan` | Legacy public channel catalog scan for `channelUrl`; no account/browser credentials. |
| `brain_editor_read` | ID-bound profile/file descriptors or one paged logical file. Optional revision/fileId/offset/limit; at most16KiB UTF-8 per page and128KiB serialized readback. Defaults and JSON metadata are read-only; no absolute paths. |
| `brain_editor_save` | Current revision plus allowlisted fileId/content; only compiled Markdown or an existing transcript. Publishes a source-aware revision, returning descriptors without a full transcript. The tool-specific escaped JSON envelope is1MiB; raw Markdown32KiB/transcript128KiB and aggregate source2MiB remain enforced. |
| `brain_youtube_resolve` | Resolve `{url}` for public channel or video input; returns `{source}` containing the same discriminated source as the HTTP resolver. Does not fetch a channel catalog for video input. |
| `brain_build_start`, `brain_rebuild_start` | Start requires stable `requestId`, `kind:youtube\|youtube-video\|manual`, categories and selected channel/video IDs or titled transcripts. Rebuild requires `id`, `requestId`, optional expected `revision` and selected `sourceIds` (1–20). More than20 saved sources requires explicit selection; the180,000-character aggregate budget and source minimum apply before enqueue. Saved source attribution is retained and output is a new Brain. |
| `brain_build_status`, `brain_build_cancel` | Status with `jobId` returns an `operation`; omitting it lists the owning session’s latest ten UI/MCP `operations` with compact metadata and no transcript text. Cancel requires `jobId` and returns the resulting `operation`. Only `completed` confirms a persisted Brain or a completed media transcript. Other states are `queued`, `running`, `failed`, `cancelled`. |
| `brain_media_transcribe` | Starts a job with stable `requestId` and explicit absolute `filePath` for a regular non-symlink file with a supported transcript/media extension. Paths are not confined to the project directory; use only a source file explicitly supplied or authorized by the user. Text input is bounded to 128 KiB, media to 25 MiB and returned text to 100 KiB; media is privately staged and cleaned after the fixed transcription scripts run. Poll/cancel with the same job tools; completed receipts contain `text`. |

Transport rejects unknown fields. The ordinary request limit remains 16 KiB;
only `brain_build_start` and `brain_avatar_set` accept up to 2 MiB;
`brain_update` accepts up to 256 KiB for bounded escaped Markdown, and
`brain_editor_save` accepts a tool-specific1MiB single-file envelope. The existing
128 KiB response ceiling remains. Delegated children receive only bounded Brain
read tools, never mutations or media/transcript execution. Build request IDs are
deduplicated within the owning session; a changed body conflicts. At most two
builds run concurrently, with a ten-minute timeout. Jobs share an owner key bound
to exact provider/home/session identity. An MCP-originated job retains the
originating active-turn lease and is cancelled when that turn ends. A UI-originated
job instead lasts for the server process/deadline, so closing Manage or reloading
the window does not cancel it. Either surface can discover and cancel its owned jobs.
Receipts are bounded process-memory state (100 entries; completed entries age
out after 24 hours), so worker/server restart can make a job unknown. Unknown
must not be treated as success or silently replayed.

`GET|POST|PATCH /api/session/[slug]/[sessionId]/perspective/builds?provider=<EngineKind>`
uses canonical scoped session ownership. GET returns `{operations}` (latest ten,
without media text), or `{operation}` when `jobId` is supplied. POST accepts the
existing build input plus stable `requestId`, bounded to 2 MiB, and returns
`202 {operation}`. PATCH accepts only `{jobId}` and cancels that session’s job.
Writes require the existing Brain loopback intent boundary. Snapshots include
`source:ui|mcp`, `kind:build|media`, status and phase. The manager polls once per
second, displays phases/errors and offers Cancel; completed jobs offer Use Brain.
Only a UI build initiated in the current mounted hook auto-selects on completion.
Recovered or MCP-started jobs never change the selection implicitly.

`GET|PUT /api/perspectives/preferences` reads/writes the shared host preferences;
PUT requires the existing Brain loopback intent boundary and accepts `pinnedIds`,
`view`, optional `migrateOnly`. Migration seeds only an absent file. MCP selection readback uses compact timeline identity/avatar metadata to preserve
the output budget. The renderer
polls shared preferences/library/selection every three seconds. Existing session
Brain routes delegate to the same `lib/perspectives/session.ts` functions as MCP.

This document maps the boundaries between the Cortex renderer, Next.js server, provider processes, Electron main process, and local sidecars. Read it before changing a route, stream event, preload API, or native-browser command.

## Interface layers

The process-level product interface is `APP_PRODUCT_ID` plus the normalized
`APP_PRODUCT_*` environment emitted by `electron/product-profile.js`. CI or the
development launcher selects it once; packaged runtime instead reads the baked
`resources/product-profile.json`. `CORTEX_*` names remain compatibility
protocols and do not select product identity. The one launcher-only exception is
`CORTEX_ELECTRON_DEV_INSTANCE=1`: it does not select a product or state root;
non-packaged Electron consumes it before singleton acquisition to derive a
`<marketingName> Development` process name, separate `userData`/`sessionData`,
and a development AppUserModelID. Packaged Electron ignores it. Provider homes,
`HOME`, and the checkout-backed `CORTEX_PROJECT_DIR` stay unchanged, while the
launcher sets `CORTEX_DATA_DIR` to the development-only
`~/.cortex-ai-sessions-development`. See `PRODUCT_VARIANTS.md`.

In coordinated desktop development, `ELECTRON_INTERNAL_BROWSER_URL` is a
launch-owned `http://127.0.0.1:<port>/api/internal-browser` address shared by
Next and Electron before either starts. Electron's `startBridge({port})` binds
that exact port; collision or invalid configuration terminates development
startup. The no-argument packaged path still chooses an available port and
passes the resulting URL to its own Next child. No renderer chooses this
address, and parallel Cortex/W3I launches do not share browser routing.

| Boundary | Transport | Primary implementation |
|---|---|---|
| React renderer -> Next server | `fetch`, JSON, multipart, NDJSON streams | `components/`, `app/api/` |
| Next server -> provider | CLI subprocess, ACP, app-server protocol, HTTP, local OpenAI-compatible HTTP | `lib/engines/`, provider runners, Python helpers |
| React renderer -> Electron | context-isolated preload API and IPC | `electron/preload.js`, `electron/main.js` |
| React iOS Simulator dock -> Electron/CoreSimulator | sender-bound fixed IPC; bounded JPEG events; fixed `xcrun simctl` and optional AXe argv/stdin | `components/ios-simulator/`, `electron/preload.js`, `electron/ios-simulator-main.js` |
| React Mobile Emulator dock -> Electron/Android SDK | sender-bound fixed IPC; acknowledged newest-only PNG events; token-authenticated EmulatorController stream for Cortex-owned AVDs; fixed installed-SDK emulator/adb fallback and input | `components/{mobile,android}-emulator/`, `electron/preload.js`, `electron/android-emulator-{main,grpc,build}.js` |
| Transcript HTML target -> File viewer UI/Code toggle -> expanded preview window | renderer-local bounded HTML `srcDoc` in an opaque `sandbox="allow-scripts"` iframe: its real viewport owns responsive layout and its self-contained 50–300% CSS gesture zoom never crosses the sandbox or changes media-query width. Expand and composer Archmap use top-level `openHtmlPreview(path)` / `detectArchmap(cwd)` preload IPC, sender validation and stable regular-file capture at any absolute location, then an isolated preload-free `<product-id>-html-preview://` memory snapshot. Responsive CSS resolves against the real viewport, main applies a mount/resize-only visual fit transform, and native Chromium visual pinch zoom never triggers either layout path. | `components/markdown/`, `components/file-viewer/`, `components/chat/composer/ChatComposer.tsx`, `electron/preload.js`, `electron/html-preview-{main,snapshot}.js` |
| Cortex Builder renderer -> Builder Electron main | context-isolated Builder preload and validated IPC | standalone `thisiscortex/cortex-builder-app` repository |
| Cortex workspace -> Accountant window | context-isolated `accountant.open/status` preload IPC, then a sandboxed local Next page | `electron/preload.js`, `electron/accountant-main.js`, `app/accountant/` |
| Cortex workspace -> CapForge app | generic manifest launch route starts the signed app-owned `native` service only on explicit Open; install/idle status binds no socket | `app/api/appstore/apps/[id]/launch`, `lib/appstore/runtime-manager.ts`, external `thisiscortex/cortex-app-capforge` |
| Dedicated CapForge renderer -> app-owned Electron/daemon | product-only context-isolated preload, exact top-frame sender binding, fixed schemas, native path selection, and owner-scoped Unix socket | external `thisiscortex/cortex-app-capforge` |
| App Store AI Trader monitor action -> Electron/internal browser | context-isolated preload IPC, then a one-use loopback session bootstrap | `electron/preload.js`, `electron/ai-trader-main.js`, `electron/internal-browser-main.js` |
| Separate AI Trader page -> Electron | local `file://` page, product-only context-isolated preload, native compatibility bootstrap, and sender-bound IPC | `electron/ai-trader-native-bootstrap.js`, `electron/ai-trader-page-bridge.js`, `electron/ai-trader-preload.js`, `electron/ai-trader-main.js` |
| Electron AI Trader -> Next/provider inference | launch-token-authenticated loopback JSON, then one provider CLI process | `electron/ai-trader-api-client.js`, `app/api/ai-trader/`, `lib/ai-trader-inference/` |
| Next server -> Electron browser service | loopback HTTP JSON; `/api/internal-browser` returns `503` when this desktop bridge is absent | `app/api/internal-browser/route.ts`, `lib/web-conversation-bridge.ts`, `electron/internal-browser-main.js` |
| Next server -> computer-control service | loopback HTTP JSON | `lib/computer-control.ts`, `electron/computer-control-main.js` |
| Cortex -> MCP tools | MCP stdio processes | `lib/mcp.ts`, `scripts/*-mcp/` |
| Installed AI Trader MCP -> Electron product runtime | Authenticated loopback HTTP JSON, then Electron-native status/config/prompt/provider/control and prepare/execute/readback handlers; confirmed submission delegates to the reviewed utility engine | `lib/ai-trader-mcp.ts`, `scripts/ai-trader-mcp/`, `electron/internal-browser-main.js`, `electron/ai-trader-main.js` |
| Comp CRM Eve -> Cortex inference | Loopback bearer-authenticated OpenAI-compatible JSON/SSE; text and validated tool calls only | `app/api/appstore/crm/llm/v1/chat/completions/`, `lib/comp-crm/llm.ts`, `lib/headless-structured-inference.ts` |
| Provider CRM MCP -> Cortex -> CRM | Turn-bound stdio MCP, loopback capability route, then authenticated internal Nest RPC | `lib/comp-crm/mcp.ts`, `scripts/crm-mcp/server.mjs`, `app/api/appstore/crm/mcp/`, Comp CRM overlay `apps/api/src/cortex/` |
| Electron -> terminal child process | IPC + `node-pty` | `electron/terminal-main.js` |

The TypeScript types in `lib/types.ts`, `lib/engines/types.ts`, and the route implementations are authoritative. This document explains intent; keep it synchronized when a wire shape changes.

### Mobile Emulator Workbench routing

Mobile Emulator is a first-class, deduplicated Session Workbench tab. The
Browser New-page Workbench menu, header/View-menu toggle and verified simulator/emulator activity
or launch events all open or focus that same tab for the current Workbench
owner. Closing the tab unmounts the active platform panel and therefore calls
its existing `deactivate` lifecycle; it does not release the session attachment.
Session/project deletion remains the only automatic Workbench cleanup that
calls `release`.

The Workbench owner and device owner are deliberately separate values. Tab
identity uses the provider-qualified conversation owner, while device IPC uses
`draft:<provider>` or `session:<provider>:<encodedSessionId>`. On first-turn
adoption the tab is rekeyed and the mounted panel adopts the device attachment;
the Workbench owner must never be sent directly as simulator/emulator authority.

### iOS Simulator preload IPC

`window.claudeSessions.iosSimulator` is present only in Electron. Every method
is accepted only from the current main-window `webContents`. `status(owner)`,
`list()`, `attach(owner, udid)`, `activate(owner)`, `deactivate(owner)`,
`suspend(owner)`, `detach(owner)`, `release(owner)`, `adopt(from,to)` and `shutdown(owner)` expose bounded device display facts and
session ownership; they never return CoreSimulator data/log paths or helper
paths. `tap`, `swipe`, `type`, fixed `key` and `button` require an attached device and the
optional AXe helper. Coordinates are finite and inside AXe's reported point
frame, buttons use a fixed allowlist, and text is ASCII-only, capped at 4,000
characters and sent to AXe through stdin.

`suspend` is the backend-tab handoff: it preserves the attachment/device while
stopping frame/build work, rotating generation and revoking agent authority.
`list()` never throws on a failed `simctl` inventory: it returns
`setup: {state, detail}` where `state` is `no-xcode`, `select-xcode`, `license`,
`first-launch`, `no-runtime` or `error` (derived from `xcode-select -p`, an
Xcode.app lookup and `simctl` stderr), and `detail` is a home-redacted string of
at most 300 characters. The pane turns it into a setup checklist; `openXcode()`
opens only the fixed Xcode App Store URL. Cortex never runs the `sudo` steps. The
pane re-runs `list()` when the window regains focus while the guide is shown, so a
finished step clears it; a successful list removes the guide and the error. A
failed `attach` boot throws `Could not start this simulator: <redacted reason>`.
`activate` resumes a suspended attachment. `release` is the
session/project-deletion cleanup: it frees the attachment and
shuts down only a Cortex-booted device. Main emits `ios-simulator:frame` as
`{owner, sequence, mimeType:"image/jpeg", bytes}` with an 8 MiB ceiling, plus
owner-bound `changed`, `agent-activity`, verified `launched` and redacted `error`
events. Status may include one bounded in-memory build job. The preload converts frame bytes to `Uint8Array` before they cross the
context-isolated bridge. No raw process output, accessibility tree or device
filesystem path crosses into the renderer.

### iOS Simulator host and MCP

Electron binds a random IPv4-loopback origin before packaged Next starts; the
development launcher allocates the port and one launch bearer before starting
either sibling. `POST /v1/capability` accepts that bearer plus exact
`{owner,turnId,workspaceRoot,mutations}` and returns no token unless a non-detached durable session owns
the device. `POST /v1/revoke` uses the launch bearer. `POST /v1/action` instead
requires the returned random capability, which is bound to owner, turn and
attachment generation for at most two hours. All routes reject `Origin`,
non-loopback peers, wrong method/content type, extra fields and bodies above
32 KiB. `POST /v1/approve-build` also requires the launch bearer and exact
`{token,turnId,workspaceRoot}`, then marks only the matching mutation-capable
token/turn/workspace with a 60-second single-use grant;
`build_start` consumes it before Electron starts native work.

The local session routes revoke capabilities after every provider attempt and
put only `{origin,token,expiresAt,mutations}` in `cortexContext`. The Cortex MCP registers
`ios_simulator_status`, `ios_simulator_screenshot`,
`ios_simulator_describe_ui`, `ios_simulator_tap`, `ios_simulator_swipe`,
`ios_simulator_type` and `ios_simulator_button` only when both values validate.
Non-Plan turns with a canonical workspace and approval owner additionally get
`ios_simulator_build_and_run` and `ios_simulator_build_status`. The former calls
loopback-only `POST /api/ios-simulator/build-approval`; that route waits on the
live turn approval registry before granting Electron's one-use authorization.
Screenshots return one native MCP JPEG image block; accessibility returns at
most 250 allowlisted nodes without control values. No simulator tool can attach,
switch, erase, reset or shut down a device.

Provider MCP configuration contains `node launcher.mjs <private-handoff-path>`,
not bearer values. The handoff is a versioned owner-only JSON envelope with a
60-second expiry; the launcher validates and unlinks it before starting
`server.mjs`. Codex argv, Claude's MCP JSON and temporary Antigravity/Grok/Kimi
configuration therefore carry only a short-lived path. A handoff that is not
consumed is removed by a host timer.

### Android Emulator preload, host and MCP

`window.claudeSessions.androidEmulator` is present on macOS and Windows. Its
main-window-bound methods are `status`, `list`, `attach`, `activate`,
`deactivate`, `suspend`, `detach`, `release`, `adopt`, `shutdown`, `tap`, `swipe`, `type`
plus fixed `key` and `button`; events are bounded `frame` PNG, `changed`, redacted `error`,
`agent-activity` and verified `launched`. Device DTOs contain only AVD display
name, state and `emulator-<port>` serial—never SDK/AVD data paths or adb output.
Each frame has an owner, Cortex sequence, optional emulator source sequence,
`encoding: "png"`, MIME type and bounded bytes. Renderer
`framePresented(owner, sequence)` is a sender-bound one-way acknowledgement;
Electron sends one frame at a time and replaces, rather than queues, older
pending frames. Attachment status reports `frameTransport` (`grpc` or `adb`)
and whether exact Unicode clipboard input is available, never the gRPC port or
token.

`deactivate` (including pane unmount), `suspend` (backend handoff), and `detach`
all stop frame delivery and schedule one ten-minute idle release for a
Cortex-launched AVD. `activate` and same-owner reattach cancel that timer and
reuse the process. The timer never claims or stops an externally started AVD.
Graceful Electron quit awaits bounded TERM-then-KILL proof for every
Cortex-owned process; an unproved exit rejects cleanup and retains its receipt.
After a hard exit, startup uses that receipt only when the live command line
still proves the exact marker, AVD, serial/port, and headless launch identity.

The separate Android loopback host uses `ELECTRON_ANDROID_EMULATOR_URL/TOKEN`
and the same exact capability/revoke/action protocol as iOS. Session routes add
`androidEmulator` authority only when that durable owner has an attachment. The
Cortex MCP conditionally exposes status, PNG screenshot, privacy-normalized UI,
tap, swipe, stdin-only type and fixed Home/Back/Recent/Power. A non-Plan
workspace additionally exposes `android_emulator_build_and_run` and
`android_emulator_build_status`; loopback-only
`POST /api/android-emulator/build-approval` converts the live turn decision into
one 60-second token/turn/workspace grant consumed by `build_start`. No tool may
create, wipe, delete or retarget an AVD or run arbitrary adb shell commands.

## Session transcript worker protocol

This is an internal `worker_threads` protocol, not an HTTP or renderer API.
The typed host in `lib/session-transcripts/worker-probe.ts` owns one active job
and a bounded queue; every request carries protocol version 6, a host-derived
root/file capability, job/attempt IDs and a deadline enforced by the host.
The worker revalidates the regular file and revision around descriptor reads.
Root/file `dev` and `ino` are canonical unsigned 64-bit decimal strings captured
from BigInt filesystem stats, including on Windows. Numeric, noncanonical and
out-of-range IDs are rejected. Path and opened-descriptor identities are compared
exactly. Existing numeric `fileRevision` tokens remain compatible with provider
readback; they are never sufficient authority or cache keys on their own.
Worker startup data carries only the host-resolved scratch temp-directory path;
no ambient environment or credentials are forwarded, apart from the verifier's
explicit parser-oracle switch. This permits Windows compressed-history scratch
creation even with an empty worker environment.

The host parser manifest (schema 2) requires the builder's exact POSIX relative
source/artifact paths on all platforms. Native path separators are used only for
filesystem access, so Windows does not reject valid portable manifest entries.
Parser/page-contract SHA-256 and regular non-symlink checks remain mandatory;
absolute paths, traversal and alternate manifest separators are rejected.

`type: "read"` returns bounded metadata `{bytes, sha256, lineCount,
fileRevision}`. `type: "parse_digest"` additionally carries the SHA-256 of the
generated parser asset; the worker accepts it only when its static imported ESM
has that digest. Its `parse_digest_result` contains only
`{parserArtifactSha256, normalizedDigest, messageCount, openTurnCount,
sourcePasses: 0|1|2, sourceBytesRead, completeLineCount, cacheState,
cacheBytes, cacheEntryCount, parserInvocationCount, fileRevision}`. A hit has
zero source passes/bytes; an initial/full-fallback miss has two passes, while a
stable append advances worker-owned parser state with one bounded tail pass. Same
`{root/file capability, parser artifact digest, record limit}` requests coalesce in the
host before a descriptor open. Complete plain and decompressed JSONL records are
independently capped at 16 MiB; one byte above that limit fails closed as
`record_too_large`. This record ceiling is not the source-file, decoded-zstd,
normalized-cache, or response budget. The worker's in-memory normalized LRU is
bounded by 128 MiB logical accounted bytes and never crosses this message
boundary. The result's bounded `metrics` object reports RSS, heap, `rawBytes: 0`, maximum line
bytes, normalized/cache bytes, `queueBytes: 0`, cache/full/incremental mode,
append/guard bytes, cumulative append/full counts, and classified fallback
counters. Stable append verifies fixed and tail samples and rereads the previous
partial-record overlap; rewrite, truncation, rotation, oversized overlap,
compressed input, guard mismatch, or incremental failure stays in the worker and
uses a classified full parse. It never contains raw JSONL or normalized messages. A malformed/mixed/
duplicate response or stale revision is rejected by the host as a typed worker
protocol/file error. The test-only synchronization barriers are verifier-only
and are never derived from an API request.

`type: "read_page"` is also worker-only. It derives a generation-bound page
from the cached normalized/provenance parse using a numeric forward or backward
selector (default limit 200, maximum 500). Its `page_result.page` has version,
generation, selector direction, total item/entry counts, `[start,end)`,
`nextStart`, item envelopes, fragments, and update operations. The selector
walks one chronological entry stream: an item envelope appears once, then its
lossless UTF-8 field fragments and later update operations retain their own
positions. Fragment DTOs identify the item, `text`/`thinking`/serialized tool
input/image URL field (and array index when needed), byte offset, total bytes,
and stable fragment ID. The worker reserves envelope space and rejects a first
entry that cannot fit, so the complete worker response never exceeds the
requested 2 MiB ceiling. The qualified Next route derives provider/root/file
authority itself and converts the selector to a checked, revision-bound cursor;
The qualified route host-materializes bounded facts and the mounted renderer
poller consumes the opaque cursor without routing pages through legacy polling.

`type: "read_page_field"` is a separate worker-cache request for one
server-selected `{ itemId, field:"text"|"image_url" }` under the same
provider/home/session/file-revision/parser-artifact identity. It returns the
same parse/cache accounting plus that page generation and either a bounded
whole-field fact, a role-bound `field_too_large` marker, or `null` for an
unknown field. It never transfers a transcript cache or path authority. The
route aggregates bounded facts before it serializes a page, applies host policy
there, and fails closed for oversized user/image fields rather than exposing raw
hidden context; oversized ordinary assistant text remains on the pure history
path.

An MCP completion may carry one host-only `mcp_ui` fact on its positioned update
when its JSON content is at most 512 KiB and has a bounded JSON shape. The fact
is neither raw JSONL nor a cached UI reference. The worker host validates it,
then the route alone calls the existing content-addressed MCP-UI cache and
returns only `{ materialization: { mcpUi: { id, uri } } }`; the raw fact is
removed before the route response. A fact from printed Codex tool output may hold only
`{ type: 'mcp_ui_cached', uri }`, which resolves to a page already in that cache
or to nothing.

## OpenBot AG-UI coworker bridge

`POST /api/openbot/ag-ui` accepts only `application/json` after validating
either `x-openbot-agent-token` or bearer `Authorization` against OpenBot's
installer-managed `MANAGED_AGENT_TOKEN`. Authentication happens before the body
is read. The body is capped at 1,000,000 bytes and the supported profile
requires bounded non-empty `threadId`, `runId`, and `messages`; it accepts at
most 100 text/system/developer/assistant/tool messages, 256 text parts per
message, 64 client tools, 16 tool calls per historical assistant message, 64
KiB per tool schema, and 256 KiB of tool schemas in aggregate. Text-only content parts are accepted; multimodal,
activity, and reasoning messages are not part of this OpenBot profile.

Pre-stream failures are no-store JSON `{ error, code }`: `401`
`openbot_ag_ui_unauthorized`, `415` `openbot_ag_ui_content_type`, `413`
`openbot_ag_ui_body_too_large` or `openbot_ag_ui_limit_exceeded`, `400`
`openbot_ag_ui_invalid_json` or `openbot_ag_ui_invalid_request`, and `499`
`openbot_ag_ui_run_aborted` when body transport is cancelled. A valid request
returns `text/event-stream` containing the supported standard subset:
`RUN_STARTED`, `TEXT_MESSAGE_START/CONTENT/END`,
`TOOL_CALL_START/ARGS/END`, `RUN_FINISHED`, and `RUN_ERROR`. Provider exceptions
never cross the boundary; the stream reports `openbot_ag_ui_provider_error`.

OpenBot resends the complete external thread and executes a frontend tool after
the tool-request run finishes. Cortex does not persist that thread as a native
session and does not emit provider-observed tools as executable frontend calls.
The HTTP request signal cancels only this ephemeral provider run; it does not
invoke the durable Cortex session Stop contract or persist a stopped session.

## Comp AI CRM APIs

| Route | Method | Contract |
|---|---|---|
| `/api/appstore/crm-config` | GET | Redacted `CrmConfigView`, runtime status, open URL, and selected provider's live model catalog. No stored secret value is returned. |
| `/api/appstore/crm-config` | PUT | Save validated OAuth/provider/model/reasoning/port fields, input-only secrets, explicit secret clears, and disclosure acceptance. A blank model is valid for an OAuth-only save; any non-empty model must match the selected provider's live catalog. Runtime start remains model-readiness gated. |
| `/api/appstore/crm-config` | POST | Owner UI action `start`, `restart`, `stop`, or `test-model`; the model test uses the saved exact selection and records readiness only after a successful live synthetic probe. Successful start returns the fixed local CRM URL. A non-running start/restart returns `503` and repeats its sanitized blocker as both top-level `error` and `runtime.error` for the fixed modal footer. Subscription validation reuses the existing App Store boundary. |
| `/api/appstore/install` | POST | Existing install/deactivate contract plus CRM-only `{action:"purge", productId:"comp-crm", confirmation}`. Purge requires the exact confirmation phrase and is absent from MCP. For manifest apps, `GET ?productId=` reports the engine operation any App Store route started: operation records are one process-wide map (`lib/appstore/engine/operations.ts`), not per route bundle, so the Store card sees its install or uninstall finish. |
| `/api/appstore/crm/llm/v1/chat/completions` | POST | Loopback + owner bearer OpenAI-compatible request. Supports system/user/assistant/tool-result text messages, JSON or SSE, and at most eight validated function calls per step. Images, audio, native provider web search, and inherited provider tools are rejected/disabled. |
| `/api/appstore/crm/mcp` | POST | Headers bind a minted capability token to the exact session and turn. The body contains one strictly schema-validated allowlisted tool plus bounded arguments. Provider registration requires CRM install evidence. Record tools require an installed runtime. Reads forward directly; writes first request `source: provider-mcp` approval. Purge and secret values are never exposed. |
| CRM `/internal/cortex/rpc` | POST | Loopback + Cortex bridge bearer; invokes only the 16 allowlisted operations through existing Nest services and Zod contracts. |
| CRM `/internal/cortex/model-sync` | POST | Loopback + Cortex bridge bearer; synchronizes the Cortex-encoded model selection into `AppSetting`. |

Install and runtime management provision pinned `embedded-postgres` artifacts
from `scripts/comp-crm/postgres/` into the writable CRM root. This is a local
process boundary, not a Docker/Compose or hosted-database interface; Postgres
listens only on the configured loopback port and follows Cortex lifecycle.

`CrmConfig`, `CrmConfigView`, `CrmRuntimeStatus`, and
`CrmMcpTurnCapability` are the owning shapes under `lib/comp-crm/`.
`RunTurnInput.crm` is optional so an absent/deactivated CRM changes no provider
behavior. Claude receives turn MCP config; Codex/Local receive app-server
config; Antigravity/Grok use temporary restored config; Kimi uses per-session
ACP injection. Terminal typed and durable-realtime turns revoke capabilities.

### Comp AI CRM desktop bridge

`window.claudeSessions.crm` is context-isolated and available only to the main
Cortex renderer. `status()` and `open()` take no URL or runtime authority;
`open()` rechecks App Store entitlement, starts through the existing config
route, retries only bounded transport failures to the fixed IPv4-loopback
subscription route with a per-attempt timeout longer than the route's hosted
refresh timeout, and accepts only the configured loopback port. Hosted
subscription rejection or an inactive/expired result still fails closed.
`startOauthSetup()` accepts
only `google | microsoft`, `auto-create | capture-existing`, a safe API port,
and explicit confirmation; Electron rechecks entitlement and requires that port
to equal the server-owned saved CRM configuration before opening provider pages.
Completion returns only allowlisted captured fields
as an unsaved renderer draft. `onWindowError()` reports sanitized native/runtime
failures to the Store panel. Product and setup login popups inherit only their
own scoped partition and sandbox settings. Nested popup creation is denied;
allowlisted federated `target=_blank` continuations navigate the existing
product login popup, while non-provider HTTPS links retain external-browser
behavior.

Electron also exposes a private ephemeral `127.0.0.1` lifecycle listener to the
Next process through process-only URL/token values plus a desktop-child marker.
The marker makes missing or invalid listener credentials fail closed in desktop
Next while preserving the intentional no-op fallback for web-only Next.
Prepare/complete/abort
are zero-body POSTs authenticated by a random token and bound to a server-made
UUID plus a fixed action enum. Renderer request bodies cannot provide any of
these values. The controller closes all CRM product/setup windows before a
runtime or install mutation and holds a single fail-closed transaction barrier.
Background install/deactivate/purge starters retain that barrier until the
installer's owning promise reaches `success` or `error`; returning the initial
polling status does not complete the native transaction. If Next disappears
after prepare, Electron retains the barrier until a bounded recovery check gets
fresh runtime or installer state. A running/starting operation is retried; a
matching post-prepare success may complete, while stale, idle, or failed evidence
can only abort. An unavailable proof never releases the barrier.

## Cortex Builder API and MCP

Cortex Builder runs inside Cortex. Its renderer uses exact-field loopback Next
routes backed by `lib/builder/*`; there is no standalone Builder preload, second
Electron process, or cross-application assistant bridge.

| Route | Method | Purpose |
|---|---|---|
| `/api/builder/status` | GET | Safe aggregate auth, repository, workspace, candidate, preflight, confirmation, job, and overlay-request state. |
| `/api/builder/rust-toolchain` | GET, POST | Installed-Builder-gated Windows x64 setup. GET returns path-free `{toolchain:{phase,version,downloadedBytes,totalBytes,lines,error?}}`; phases: `missing`, `downloading`, `installing`, `ready`, `error`, `cancelled`. Same-origin studio-only POST accepts exactly `{action:"install"\|"cancel"}`. Install coalesces a host-owned pinned download/install; Cancel aborts that shared setup. No caller-supplied path, command, version, URL, project execution, publication or license bypass. Mini App release GET additionally returns server-owned `runtime` (`electron` or `tauri`) for panel visibility. |
| `/api/builder/targets` | GET, POST | List the compiled-in Builder targets and select one exact validated target id as active. It never accepts a path, URL, repository, or command. |
| `/api/builder/auth` | GET, POST, DELETE | Read safe auth state, connect with supported GitHub credentials, or disconnect; tokens never reach the renderer. |
| `/api/builder/repositories` | GET, POST | List bounded authorized repositories, select an exact returned repository, or create/select the default account-owned source repository. |
| `/api/builder/source-sync` | POST | Commit and force-push the Develop checkout through Builder's own GitHub credential. |
| `/api/builder/miniapps/release` | GET, POST | Mini app packaging. GET `?key=` returns `{ job, repo, synced, arch, platform, head, dirtyFiles }`; `platform` is server-owned, never a client-selected target. Jobs record `miniappHostPlatform` (historical absent values mean macOS) and optional `miniappWindows` cloud state. POST (studio clicks only, never the MCP) takes `{ action, key, buildWindows?, kind?, signed?, macArch? }`: `sync` stages and pushes the app source; `candidate` returns the next version; `preflight` checks the native host and options; `publish` builds a Windows x64 EXE locally on Windows, or macOS DMGs on Mac with optional Windows Actions build. `signed`/`storePackage` require Mac; Windows rejects them rather than silently dropping them. `retry-windows` is the Mac release's cloud retry; Windows starts a new local release. `stop` terminates the owned build tree. |
| `/api/builder/upstream` | GET, POST | Keep the Develop source current with the target's official upstream. GET fetches upstream and reports how far behind the source is, the new commits and the files both sides changed. POST `merge` three-way merges upstream into the user's history as one commit (the checkout's history is squashed, so Builder records the upstream base commit inside `.git/cortex-builder-upstream.json`, never pushed, and estimates it from the first commit date for older checkouts); it needs a clean tree unless the body sets `commitLocal: true` (the studio's Update button), which first commits uncommitted work locally. Conflicts leave markers and a pending state that blocks source sync until `finish` (refuses while markers remain) or `abort` (resets to the previous commit). Nothing is pushed here. `/api/builder/source-sync` accepts `overwriteRemote`; without it, the force-push is refused with `REMOTE_HAS_OTHER_COMMITS` when GitHub holds commits the local source lacks, and the result carries an `upstream` status. With `overwriteRemote`, GitHub's current head is first kept as the branch `builder-backup/<UTC date-time>` (returned as `backupBranch`); if that branch cannot be created, nothing is pushed (`BACKUP_FAILED`). `/api/builder/release` accepts `macArch` (`both`, `arm64`, `x64`) on preflight and publish; a retry keeps the failed job's own `signed` and `macArch`. `/api/builder/status` adds `retryBlock` (`{ reason: 'source-moved', commit }` when the last failed job's commit is no longer the synced one) and per-target `singleMacArch`. Two source flows exist (`lib/builder/source-mode.ts`, recorded per checkout as `mode` in that same `.git` file): **private** (above; the official repository is private, cloned with a thisiscortex-minted token and squashed) and **fork** (only targets with `source.forkWhenPublic`, chosen for new installs and source cleans when an anonymous `GET /repos/<officialRepo>` reports it public, or forced by `CORTEX_BUILDER_SOURCE_MODE=fork\|private`). A fork checkout is cloned anonymously, keeps upstream history, drops `origin`, and commits the development identity on top; the user's source repository is a fork named `release.sourceRepoName` (`POST /api/builder/repositories {action:"create-source"}` or the first source sync forks it, refusing with `SOURCE_NAME_TAKEN` when a non-fork already has that name) and Builder stars the official repository as soon as a GitHub account is connected (`completeConnect` in `lib/builder/auth.ts`, in either source flow; a private official repository just refuses it); a starring failure never blocks the connect or the fork. Fork upstream merges use git's merge-base and record upstream as the merge's second parent; the sync's force-push guard additionally allows rewinding fork commits that are all upstream's. `GET /api/builder/status` reports `sourceMode` (`null` while probing) and `officialRepo`. Existing private checkouts never switch flow. |
| `/api/builder/actions-usage` | GET | GitHub Actions minutes of the account that owns the active target's source repository, shown under the opt-in Windows build checkbox and as an advisory `GitHub Actions minutes` preflight row when `buildWindows` is set. `state`: `free` (public repository), `ok` (`usedMinutes` weighted Windows ×2 / macOS ×10, `includedMinutes` from the legacy billing answer or the plan, `remainingMinutes`, `paidMinutes`), `no-access` (the token cannot read billing: needs `user` scope, fine-grained "Plan: read", or `admin:org` for an organization; `grantHint` says how), `error`. `windowsBuildMinutes` is measured from the last Windows run's wall time ×2, else 40. Cached five minutes; `?refresh=1` re-reads. Read-only. |
| `/api/builder/miniapps/store` | GET, POST | A mini app's App Store submission. GET `?key=` returns `{ published, appName, preflight, submission }` (`preflight` only while it describes the last release; `?refresh=1` re-reads the review status). POST (release-studio click only: `isUserInterfaceRequest`) takes `{ action: "preflight", key }`, which verifies the published store assets, installs them into a scratch folder and starts the app (one run at a time per app, `STORE_PREFLIGHT_RUNNING`), or `{ action: "submit", key, listing: { tagline ≤60, shortDescription ≤48, description 20–300, category ≤30, free, priceUsd, contactEmail } }`, refused with `preflight_required` without a passing preflight of the latest release. The hosted payload is the `/api/builder/submission` one plus `store` `{ appId, version, tagline, shortDescription, category, releaseUrl, packageSha256, manifestSha256, signing, teamId, platforms, minCortexApi }`, with a tag-pinned DMG link; the hosted Apps Script files rows with `store` on the "App Store submissions" tab. `/api/builder/miniapps/release` preflight and publish accept `storePackage`. |
| `/api/builder/submission` | GET, POST | "Submit to the Cortex App Store" in the Publish step. GET `?targetId=` returns the target's last `submission` (or null) from `submissions.json` (0600) in the Builder state dir, with its review `status` (`pending`, `approved`, `rejected`, `published`, `canceled`) and `reviewNotes` re-read from `GET <hosted>/api/app-submissions?id=` at most once a minute (`?refresh=1` now; a failed read keeps the last status). POST (release-studio click only: `isUserInterfaceRequest`, else 403) takes `targetId`, `appName` (≤60), `description` (20–2000), `free` / `priceUsd` (0.99–999 USD), `macDownloadUrl` / `windowsDownloadUrl` (at least one; https `github.com/<last published repo>/releases/…`), `contactEmail`; needs a published release. Forwards them with `releaseRepo`, `tag`, `githubLogin`, `cortexVersion` (never a token) to `CORTEX_APP_SUBMISSIONS_URL` or `<SHOP_WEBSITE_URL>/api/app-submissions`, which appends a `pending` row to the team's Google Sheet and returns its `id`. A resubmit sends `replacesId` (the previous id); the sheet marks that row `canceled` when it has the same release repository. |
| `/api/builder/ci` | GET, POST | GitHub Actions setup, MCP-driven only (no renderer UI). GET reads workflow, secret and credential readiness with ordered `nextSteps`; POST `prepare` copies Builder's `installer/ci` workflows into the Develop source and removes every other workflow file. Source sync adds those two workflow files itself (separate commit; other workflow files are removed) and, if GitHub refuses workflows for the credential, pushes the source without them and reports `workflows.pushed: false` with `WORKFLOW_PUSH_REFUSED`. Builder renders the user's own distribution repository into both templates (`__CORTEX_BUILDER_DIST_REPO__`; never the official one from `products/<id>/profile.json`, which would become the build's update channel), and after the push reads `actions/permissions` and `actions/workflows` and reports `workflows.github` (`actionsEnabled`, each workflow registered/active, `problems`). The macOS `Release` workflow is only ever started by the user on GitHub. `Windows Release` is also dispatched by Builder itself after a confirmed local publish (see `/api/builder/job`). Builds are unsigned and mirror to the distribution repository only when the repository has a `DIST_REPO_TOKEN` secret. |
| `/api/builder/source-clean` | GET, POST | MCP-only read/request/confirm/cancel boundary for resetting the active compiled target's Develop checkout to its fixed official repository/branch. A request does not mutate files; confirmation is destructive. |
| `/api/builder/cortex-app` | GET, POST | Cortex's row in the session toolbar's app list, same-origin user click only (403 `CORTEX_APP_UI_ONLY`; the MCP uses `develop-run`). GET returns `{app:{name,path,run,otherTargetName}}` with the tail-free progress of the Cortex target's development app; `?chat=1` returns `{chat}`, the newest chat in the checkout or null. POST accepts only `{action:"select"|"start"|"restart"|"stop"}`: `select` makes Cortex the active target, the others run the Cortex target without changing it (`stop` also clears a failed run that has already exited). |
| `/api/builder/develop-run` | GET, POST | Status/start/restart/stop boundary for the active target's manifest-declared development command and bounded port range, open to the Builder MCP and to the user's same-origin click in the Builder session panel (`isUserInterfaceRequest`); any other caller gets 403 `DEVELOP_RUN_REQUIRES_CONVERSATION`. It accepts only `{action:"start"|"restart"|"stop"}` and never accepts a cwd, command, port, or arguments. The MCP gets `{run}` with the log tail; a click gets the tail-free `{progress}`. Start and restart answer once the fresh app is launching; the MCP and the panel each poll to `running` or `error`. |
| `/api/builder/release` | POST | Calculate/preflight a candidate, request publish/retry, or stop the release job. A request only parks confirmation. `buildWindows` (default false) adds the GitHub Actions Windows build; preflight then also checks the source repository's Windows workflow. On a Windows host it replaces the local Windows build. `buildMacos` (default false, Windows host only) adds the GitHub Actions macOS build of the same commit beside the Windows build; preflight then checks that the source has `release.yml` and that the file at the release commit takes the `builder_source_release` input (older templates need a source sync). |
| `/api/builder/pass` | GET, POST | Builder Pass status (`?refresh=1` re-checks; works before Cortex Builder is installed). POST is a Builder-studio click only (`BUILDER_PASS_REQUIRES_STUDIO`) and takes `{ action: "checkout" }` (a Whop checkout URL for the Builder Pass product) or `{ action: "license", licenseKey }` (a key found by Whop purchase recovery) or `{ action: "receipt", receiptId }` (redeems the receipt into a saved key, verified by thisiscortex `POST /api/builder-pass`, `BUILDER_PASS_VERIFY_URL` overrides). There is no license-key entry. A successful receipt redemption also asks thisiscortex (`POST /api/appstore/subscription` `{action:"cancel_cortex_renewal", licenseId, builderLicenseId}`) to stop a held Cortex Pass renewing; best effort. An unreachable service is `BUILDER_PASS_UNAVAILABLE`. |
| `/api/builder/publish-channel` | GET, POST | Read a validated App Store own-build channel by product id or explicitly toggle one compiled target's `useOwnBuild` flag. A target merely existing never redirects installs. |
| `/api/builder/confirmation` | GET, POST | Read the pinned target; confirm or cancel it either from the Builder release studio (a same-origin click, see `isUserInterfaceRequest`) or through the authenticated MCP bridge after a later explicit user turn. |
| `/api/builder/job` | GET, POST | Authoritative bounded/redacted release job readback, including `buildWindows` and `windows`: the GitHub Actions Windows half of a Cortex release that asked for it (started with the macOS build; its assets join the release once macOS is published) (`dispatching`, `queued`, `running`, `publishing`, `completed`, `failed`, `quota` when the account has no Actions minutes, `unavailable` when the source has no Windows workflow, `canceled` when the user cancelled it), with its run URL, the Windows assets in the distribution release (`Cortex-Installer.exe` when the source supports it, `Cortex-win-x64.zip`, `install.ps1`) and a PowerShell install command for a public release. `result.assets[*].browser_download_url` is the published tag URL. POST `reveal-log` shows the log in Finder; `retry-windows` dispatches the Windows build of the last published release again, or, when the run already succeeded (`windows.built`) and only copying its assets into the release failed, copies them again without a new run; `cancel-windows` (the lane's Cancel once the release itself stopped running; while it runs, `POST /api/builder/release` `stop` cancels the Windows run too, with `windows.cancelPending` until a not-yet-created run appears) cancels the GitHub Actions run while it is `queued` or `running` (not before GitHub created the run, not while `publishing`) and marks it `canceled`, which later polls never overwrite. A dropped copy (curl network errors) is retried up to four times, deleting any unfinished upload first. On a Windows host with `buildMacos`, `macos` is the mirror image (`lib/builder/macos-cloud.ts` on the shared `lib/builder/cloud-build.ts` engine): `release.yml` is dispatched on the Builder pin tag `builder-macos/<tag>` with `builder_source_release` set to that pin, so the run publishes `<App>-arm64.zip`, `<App>-x64.zip`, `install.sh` and `support.tar.gz` only to that pin's prerelease in the source repository (a stale one from an earlier attempt is deleted before dispatch) and never mirrors to the distribution repository; Builder copies them into the release once the Windows release is published (`support.tar.gz` only when the release has none) and reports a Terminal install command. POST `retry-macos` / `cancel-macos` behave like their Windows counterparts. |
| `/api/builder/workspace` | GET, POST | Inspect, download/repair, or hand the Develop checkout to Cortex-owned project/terminal surfaces. |
| `/api/internal-browser` `setup-github-pat` / `cancel-github-pat-setup` | POST | Desktop only. Starts or stops Builder's fixed GitHub token flow in Cortex Browser; on capture main sends `internal-browser:github-pat-created {token}` to the main window once (preload `onGithubPatCreated`). The caller supplies no URL, selector or script. |
| `/api/builder/overlay` | POST | Create a short-lived in-memory request for the active Builder ChatView to open the in-app overlay; cannot sync, publish, or confirm. |

The product-scoped `cortex_builder` MCP exposes the first-run orchestration as
`start_github_sign_in`, `list_repositories`, `select_repository`, and
`create_source_repository`. Starting sign-in checks the machine's GitHub CLI
(`install_github_cli` runs `brew install gh` when it is missing), connects an
existing `gh` login at once, or runs `gh auth login` hidden through
`POST /api/builder/auth` (`gh-login-start`, `gh-use-existing`, `gh-install`,
`gh-refresh-scopes`, `gh-login-cancel`) and then creates one short-lived overlay
request carrying only the fixed
`https://github.com/login/device` URL. `SessionsApp` consumes that request once,
opens the URL through Electron's external-browser bridge, and leaves the Builder
overlay closed. The sticky ChatView Builder status continues polling the same
state and reports the connection stage; GitHub authorization itself remains a
user action. `wait_for_github_sign_in` then polls that safe status once per
second, for at most 15 minutes, and returns on connected, a gh error, or
timeout. `grant_github_permissions` adds missing scopes the same way. The agent keeps the originating turn open and updates the user from
that result without requiring a follow-up message. Repository creation is
available only after authentication and uses Builder's credential and fixed
naming policy.

The bundled `cortex_builder` server uses newline-delimited MCP JSON-RPC over
stdio and calls only those authenticated loopback routes. The bridge URL and
owner token are injected into the child environment, never provider-visible
configuration. Tool schemas reject extra fields; responses are bounded and
redact credentials, paths, and long job logs.

The tools are `list_targets`, `set_active_target`, `get_status`, `open_builder`, `start_github_sign_in`,
`wait_for_github_sign_in`, `install_github_cli`, `grant_github_permissions`, `list_repositories`, `select_repository`,
`request_source_sync`, `request_clean_source`, `get_clean_source_confirmation`,
`confirm_clean_source`, `cancel_clean_source`, `run_electron_dev`,
`restart_electron_dev`, `get_electron_dev_status`, `stop_electron_dev`, `get_release_candidate`, `run_preflight`,
`request_publish`, `request_retry`, `get_confirmation`, `confirm_publish`,
`cancel_publish`, `get_job`, and `stop_job`. Turns that run with this MCP attached also receive
`CORTEX_BUILDER_SYSTEM_PROMPT` (`lib/cortex-builder-mcp.ts`), which routes every
push through `request_source_sync` and forbids `git push`, `gh`, and any other
machine credential. Publish/retry confirmation is available only after a later
explicit user text or voice message: the agent must read the pending target,
verify its target id/repository/tag/commit, then call `confirm_publish` or
`cancel_publish`. The user can instead decide with a click in the Builder UI:
`POST /api/builder/confirmation` accepts a request only from the MCP bridge or from
the release studio itself (`isUserInterfaceRequest`: same-origin `Sec-Fetch-Site`,
loopback `Host`, `x-cortex-builder-ui: 1`, no MCP token), never from another page.
`confirm_publish` keeps its MCP call open while polling the authoritative job to
a terminal state (bounded to fifteen minutes), allowing progress steering during
the build and returning the pinned install curl with a successful result.
Confirmations expire after five minutes. On a later explicit confirmation,
`confirm_publish` may atomically refresh and consume an expired capability only
when the target, repository, tag, and commit are unchanged; the initial release-request
turn can never self-confirm.

Source cleaning uses a separate five-minute in-memory confirmation. The request
returns the target-pinned workspace, repository, branch, current commit, dirty-file
count, and destructive summary without changing the checkout. Only a later
explicit user turn may confirm the same id. The server then obtains the
short-lived hosted source credential, fetches the compiled target manifest's
official repository/branch, hard-resets its configured Develop workspace,
removes untracked and ignored
files, reapplies the collision-safe development app identity, and — for a private
source — commits the official tree as one Cortex Builder commit on top of the
source's own history (`read-tree -u --reset`, no remote kept). A fork source gets
an identity commit on the official history, and a switch between the two kinds
recreates a fresh install's history. Any failure after the branch is touched
restores the previous commit and upstream state, so a reset never leaves the
official history half-applied. A reset is refused (`STATE_INSIDE_SOURCE`) when
Cortex's own `STATE_DIR` lies inside the Develop source, since `git clean -ffdx`
would delete its settings and sessions; Builder's `bun install` in the source runs
with `CI=1 CORTEX_BUILDER_RELEASE=1` so the postinstall setup script never points
`~/.cortex-ai-sessions.env` at the source in the first place. Neither the route nor
the MCP schema accepts a caller-controlled path, repository, branch, ref, or
remote. The route accepts only the agent's MCP confirmation or a request from the
release studio itself (`isUserInterfaceRequest`, i.e. the user's own click on the
small **Reset to official source…** link on the Sync source step, which first
opens a destructive-action panel with the workspace, dirty-file count and warning
and resets nothing until confirmed); any other caller receives
`SOURCE_CLEAN_REQUIRES_CONVERSATION`. Because a private reset keeps the history,
the following sync fast-forwards GitHub. When GitHub still holds history the
source lacks (a fork reset, a kind switch, or a repository pushed from elsewhere),
that sync is refused with `REMOTE_HAS_OTHER_COMMITS` and the studio offers **Replace GitHub history with this source**
(`source-sync` with `overwriteRemote: true`) as a separate explicit click.
Confirmation first stops and waits for the Builder-owned Electron development
process; starting it again is rejected while Clean is confirming. A separately
launched development process is not killed and produces an actionable clean error.
Because `git clean -ffdx` also removes ignored packages, a confirmed clean runs
the target manifest's dependency step before it reports success.

`run_electron_dev` resolves the active target's user-owned Develop checkout,
ensures its packages are installed, and starts only its manifest-declared
development command. `get_electron_dev_status` returns a
bounded/redacted output tail plus the automatically selected loopback port and
URL; `stop_electron_dev` signals the owned process
tree. `restart_electron_dev` (`POST /api/builder/develop-run` `{action:"restart"}`)
is the dev loop's reload step: it stops the owned process tree and starts a
fresh run on the first free port. A stop records every descendant before it
signals (Cortex's `electron-dev.js` starts Next and Electron in their own
process groups, and its direct child exits long before they do), sends SIGTERM,
and finishes only when all of them are gone; after a 12-second grace it
SIGKILLs what is left, group by group, so the new run never meets the old app's
port or Electron single-instance lock. A pid is tracked only while it runs the
same command, and output from a replaced run is not added to the new run's log.
On Windows there are no POSIX groups or SIGTERM grace semantics: CIM captures
the exact tree with creation identities and age-checked parentage, then fixed
`taskkill /PID <owned-pid> /F` terminates only those members. Readback must show
the tree gone before restart or source cleanup; leftovers report an error.
A restart keeps the previous port when it frees within three seconds, so the
URL does not change. "Ready" means the app has loaded, not just its server:
a target may declare `appReadyPattern` (Cortex: the window's first
`GET /api/status`) after `readyPattern`, and `failPattern` (Cortex: Electron's
main-process load error, or the launcher reporting Electron or Next exited)
marks the run `error` even while its process lives on behind Electron's error
dialog; the run keeps `serverReadyAt`, `error`, and `failure` (the output from
the failing line, kept apart from the rolling tail), and such a run is still
stopped or replaced by restart. The development app outlives Cortex when Cortex quits or crashes, so a ready
run records its process tree in `<builder state>/develop-run-<target>.json`;
the next start stops a recorded tree that is still alive (pid and command must
both match, so a reused pid is never signalled) before it launches, shown as a
restart, and a clean stop deletes the record. The restart time counts from the stop request; and the MCP waits up to four minutes
for `running` or `error`; with nothing running it is a plain start, and it is
refused while a start is still installing dependencies. A late exit of the
replaced process never touches the new run. Each run reports `stage`
(`stopping` → `installing` (only when dependencies were missing) → `port` →
`launching` → `ready`, or `stopped`/`error`), `trigger` (`start`/`restart`) and
`readyAt`, and `stopReason` (`restart`/`stop`) while stopping; the MCP adds
`readyInMs`, and `stop_electron_dev` also waits until the tree is gone and
returns `stopped`. Starting, restarting and stopping are
conversation/MCP-only (`DEVELOP_RUN_REQUIRES_CONVERSATION`), and the Builder
system prompt spells out the five-step loop (start, change, restart only for
code that does not hot-reload, check `run.tail` on error with at most three
attempts in a row, stop only when asked or done) and forbids substituting shell,
terminal, Computer, or a macOS `open` action. The release studio's own
same-origin request (`isUserInterfaceRequest`) reads
`GET /api/builder/develop-run` → `{progress}` and may POST
`start`/`restart`/`stop` from the user's click; it gets the tail-free
`electronDevelopRunProgress` view, with a redacted eight-line `errorExcerpt`
only in the error state. `/api/builder/status` carries the same view as
`developRun`. A Builder session whose active target has a development command
shows the live steps in the header's Builder status line, under the session name
(`BuilderStatusBadge` + `DevelopRunSteps`, view from `useDevelopRunView`), and
its composer shows the shared **ProjectRunBar** through **BuilderSessionBar**
(`CORTEX · <repo> · state dot`, labelled Run that becomes Reload once running,
icon-only Stop, Code (opens Changes review) and Debug, labelled Release that opens
Builder; state name and URL on hover;
Debug calls `window.claudeSessions.debugBuilderDevApp(url)` → IPC
`builder-dev:debug`, main-window sender only, which loads the loopback origin in
a sandboxed window and opens detached DevTools), the same shell as a
Mini App session's bar. Both read one module-level `useDevelopRun` store whose
poller runs only while one of them is subscribed (the status line subscribes
only when the target has a development app).
Occupied ports are not an error: each target scans its own disjoint bounded
range (Cortex `31000–31999`; CallBot retains its app-owned range) and passes the first free port
through the manifest-declared child environment variable. Agents must not stop
another application merely to obtain the default port.

Detailed source-sync and release workflows are available through the
Builder-scoped `cortex_context.read_capability` guides. Browser work remains a
Cortex host capability; the Builder MCP does not expose a second browser.

The Cortex-only `session-tools` guide covers checking a session by exact ID
using existing `conversation_list` pagination and `transcript_read` readRefs. Its
dynamic section supplies resolved provider storage roots; it adds no MCP action
or arbitrary-file API. Filesystem fallback uses only permitted provider tools.

The separate `cortex_context` MCP is attached to ordinary typed turns and
durable realtime executor turns for all seven local engines. It exposes
`list_capabilities()` and `read_capability({ name })` for capability guides,
plus long-term memory search/write/forget tools. The server accepts a
route-derived loopback origin plus a per-turn `cortex` or `builder` guide
allowlist; it cannot read an arbitrary file or URL and caps each rendered guide
at 64 KiB. `read_capability` calls the matching surface-scoped
`/api/cortex-skills/[name]` route so dynamic guide sections are evaluated at
read time. The Cortex allowlist includes `sites-hosting`; Builder excludes it.
Its body resolves absolute bundled static/source helper paths at read time.
The existing session routes also inline it for explicit `/sites-hosting`,
`/site-hosting`, or direct “use/dùng Site Hosting” requests, after stripping
hidden runtime memory. No native Sites action is added to `cortex_context`.
Its `list_capabilities` and `read_capability` calls are host-
allowlisted, read-only document reads and therefore bypass provider approval;
the MCP also advertises their standard read-only/idempotent annotations. The
app-server adapter recognizes both structured MCP metadata and Codex's canonical
elicitation sentence, because some app-server versions omit the tool name from
structured fields. The exact session-injected `computer_control.computer_use`
tool bypasses the same duplicate provider MCP prompt after Computer is enabled,
while CuaDriver remains the action/target/destructive-operation policy boundary.
Memory writes and every other MCP tool retain their normal approval path; the
route-scoped question tool is the narrow exception only to avoid a duplicate
provider prompt before it reaches its explicit user-response boundary.
For an interactive typed route that injects a valid approval-turn identity and
the exact loopback origin, this MCP additionally advertises
`ask_user_question({questions})`. The child posts those server-supplied routing
values to `/api/questions/request`; model arguments cannot choose a turn or
endpoint. Cortex requests up to 600 seconds for selected answers or dismissal.
It is absent from generic/context-only spawns, and Codex receives the matching
per-server tool timeout only when that routing is present.
Codex turns route by a session lease instead (`lib/codex-session-leases.ts`):
the child gets `CORTEX_QUESTION_LEASE`, which is the same for every turn the
process serves, and forwards each call's Codex `_meta.threadId` and
`x-codex-turn-metadata.turn_id`. The host accepts the call only when the lease
is bound to that thread and that turn id is the provider turn of the Cortex turn
running there now. The lease is revoked when the last app-server process
spawned with it ends. The `cortex`, CRM and Local Concierge MCPs resolve the
same way through `/api/codex-lease/resolve` (see `docs/PROVIDERS.md`, Session
leases). A Claude lease is sent alone, since Claude's `_meta` names no turn, and
resolves to the Cortex turn running on it; the host refuses a Codex lease sent
without a turn.
The session owner stream may disconnect without dismissing the question; only
the matching MCP caller's aborted request dismisses its exact pending question.
This MCP contains instructions, not live browser/repository/job
state and not authorization. On the ordinary `cortex` surface,
`cortex-app-development` is the compact customization/App Store discovery
route; it is excluded from the `builder` surface, whose release and browser
guides remain product-scoped.

The separate `cortex` MCP is attached only on the ordinary Cortex surface for
all seven local engines. It exposes one read-only self-description plus compact grouped host tools:
`browser_status`, `browser_read`, `browser_navigate`, `browser_act`, and
`browser_context`, plus manifest-backed `browser_command` for every agent-exposed
action. They call the fixed loopback `/api/internal-browser` owner with a
process-local capability, reject
extra fields/ambiguous targets/invalid finite coordinates, bound text and wait
timeouts, expose `query-elements` through `browser_read {kind:"elements"}`,
map ref/selector/coordinate hover/select/drag/wait actions through `browser_act`,
and convert screenshot data URLs into MCP image content. `browser_command` cannot supply an endpoint,
headers, or server-only product action. Wallet, extension, recording,
diagnostics, history, and clear-data remain route-validated trusted browser
actions. While and only while a realtime durable executor owns an active
call, a sixth `voice_audio` tool is present with `mute_microphone`,
`deafen_output`, and `undeafen_output`; no schema or HTTP action exists for
model-originated microphone unmute. Builder never receives this MCP.

Browser capabilities carry the exact workbench owner (`session:<provider>:<id>`
or the validated first-turn draft owner), not a raw session-ID alias. The route
removes caller-supplied private owner fields and forwards only that signed owner.
The same signed token has a separate raw authority-session claim for Core,
conversation, Side Chat, delegation and approval routes; those routes never
compare against the Browser owner. Delegated-child denial also uses this raw
claim, so hiding Browser tools cannot be bypassed through the fixed HTTP route.
The Cortex MCP intentionally exposes no Terminal-buffer or File-preview-content
tool; open Terminal/File state reaches the provider only through bounded hidden
workbench metadata unless the user explicitly asks for an ordinary filesystem
or shell read.

Every `cortex` worker also exposes read-only `capability_snapshot()`. Its result
contains `state`, `supervised`, `workerGeneration`, `subagentLevel`, the exact
visible tool names and grouped capability states. `available_on_demand` is not
an unavailable state. The stable launcher supervises the worker behind the same
provider stdio connection. A worker exit fails all in-flight request IDs with
JSON-RPC code `-32098`, data code `cortex_mcp_restarting`, `outcome:"unknown"`
and `retryable:false`; no call is replayed. It restarts with bounded 100 ms,
500 ms and 2 s backoff, reinitializes from the provider's cached MCP handshake,
and then serves new calls. After three unsuccessful restarts the supervisor
closes so the provider receives a terminal transport failure.

`cortex_context` is launched through the same worker supervisor. For Codex,
Meta and Local, `mcpServer/startupStatus/updated` must report both `cortex` and
`cortex_context` ready before `turn/start`; failure or timeout returns
`503 cortex_mcp_unavailable`. A completed raw `mcpToolCall` for either server
with `Transport closed` or `Connection closed` marks the held provider process
unhealthy. That process is terminated rather than returned to the held pool, so
the next session turn receives a new process and launch authority. The failed
call itself is never replayed and may still return an unknown outcome to the
current turn.

The same raw `mcpToolCall` rule applies to every non-empty bounded MCP server
name reported by Codex, not only the two required first-party servers. A closed
Computer Control, Google Cloud, CRM, automation, product/App Store or user MCP
therefore invalidates the held app-server without implying that its failed call
is safe to replay.

Claude correlates every streamed `mcp__*` `tool_use` ID with later
`tool_result` blocks. A failed MCP result containing the same closed-transport
signatures prevents that CLI process from entering the held-session registry.
Antigravity, Grok and Kimi do not need a poison bit because their provider
process is scoped to one turn and closed on every success or failure.

When the turn has an approval authority and a session workspace, the same MCP
also exposes `browser_upload_file {files, ref|selector[+matchIndex]|x,y, pageId?}`
without requiring DevTools mode. An `<input type="file">` target (hidden is fine)
is filled with CDP `DOM.setFileInputFiles`; any other target (Upload button,
avatar, drop zone) is clicked with `Page.setInterceptFileChooserDialog` on and
the intercepted chooser's input is filled, so the native dialog never opens (5 s
timeout if the click opens no chooser). Paths are absolute or workspace-relative
and must resolve, without symlinks, inside the workspace (max 10 files / 50 MiB).
Credential/key files (`.env*`, `.ssh/`, `.aws/`, `.git/`, `*.pem`, `id_*`, …) are
refused before the approval prompt and again after real-path resolution. Every
other upload raises a mandatory approval listing the target and files, and each
completed upload is written to the page console log (file names, destination
origin) as an audit trail.

Typed turns and delegated realtime executors both pass their host-owned approval
turn identity and workspace into the Cortex MCP spawn context. This keeps voice
script injection and file upload subject to the same mandatory approvals as chat;
the speech-only relay remains tool-restricted.

When the turn has an approval authority (no workspace or Chrome DevTools add-on
required), the same MCP also exposes `browser_inject {action: run|register|
register_css|list|remove, source?, css?, urlPattern?, world?: isolated|main,
runAt?: document-end|document-start, ttlMinutes?, pageId?, injectionId?, all?}`,
mapped to the agent-only `inject-*` browser actions and excluded from the
`browser_command` enum. `run` executes `source` as an async function body in one
http(s) page (isolated world 1005 by default, 10 s limit, 256 KiB JSON result).
`register` / `register_css` keep a script or stylesheet applied to every ordinary
(non-background) page whose URL matches `urlPattern` (`scheme://host/path` with
`*`; match-all hosts and bare `*.tld` wildcards are refused), including later
navigations and pages opened later, until `remove`, `ttlMinutes` (default 720,
max 1440) or app quit; registrations are memory-only and owned by the session
capability. `document-end` re-applies on each `dom-ready`; `document-start` uses
CDP `Page.addScriptToEvaluateOnNewDocument` (isolated world
`cortex-agent-injection`), is suspended while the page debugger is detached, and
is re-registered when it reattaches. Script sources must compile as a standalone
async function body so they cannot escape the URL guard. The route requires the
turn authority, validates the request (including the URL pattern and script
syntax, mirrored in `lib/internal-browser-injection-policy.ts`, so a request the
browser would refuse never reaches the user), then raises a mandatory approval (ignores
Full mode) showing the page or URL pattern, world, timing, expiry and the script
with its sha256; `list`/`remove` need no approval. The Electron bridge accepts
`inject-*` actions only with the host bridge token. Approval-gated browser
calls (injection, DevTools evaluate/emulate/profile, upload, form, dialog) wait
up to 55 s in the MCP client, and an Allow that arrives after the request was
abandoned returns `409` without acting. Web-only Next has no browser engine and
returns `503` before any action can run.

**Browser → session bridge.** `browser_inject register` also accepts
`bridge: {promptTemplate, responseSchema?, allowCapture?, minIntervalSec?,
ratePerHour?, maxPending?, timeoutSec?, maxVarsBytes?}` (policy and limits in
`electron/internal-browser-bridge-policy.js`, shared by the route and Electron).
A bridge script must use `world: isolated` and `runAt: document-end`; it runs in
its own isolated world (2000–2999) and gets a script-local
`cortex.ask({key?, vars?, capture?: 'viewport'|{selector}, maxAgeSec?})` that
resolves to `{ok: true, data?, text, requestId, requestedAt, completedAt}` or
`{ok: false, code, error}` with `code` one of `invalid_request`, `too_large`,
`duplicate`, `queue_full`, `too_soon`, `rate_limited`, `capture_failed`,
`timeout`, `turn_failed`, `invalid_response`, `stale`, `removed`.

- The route resolves the target `{provider, slug, sessionId}` from the approval
  turn (`liveTurnIdentity` in `lib/live-turn-broker.ts`) and writes it as
  `__cortexBridgeTarget`; a body value is always discarded. A draft session
  without a saved id is refused with `409`. The approval card and its signature
  include the template, schema, capture permission, limits and target session.
- `electron/internal-browser-agent-bridge.js` pulls queued requests from the
  page every second (there is no page → host channel), enforces the limits,
  and runs requests for one session one at a time. Each request resumes the
  target through `POST /api/session/[slug]/[sessionId]` with
  `permissionMode: 'default'`, `x-cortex-notification-owner: browser-bridge`
  (no alerts) and denied approvals (`electron/cortex-session-turn-client.js`,
  shared with native automations). A busy session (`session_turn_in_progress`
  or `409`) is retried with 2–30 s backoff until `timeoutSec`; on timeout the
  turn is interrupted.
- The prompt is the approved template plus `vars` as JSON inside
  `<untrusted_page_data>`, marked as non-instructions. With `responseSchema`,
  the reply must be JSON in the supported subset (`type`, `properties`,
  `required`, `enum`, `minimum`, `maximum`, `maxLength`, `items`, `maxItems`,
  `additionalProperties`, `description`; depth ≤ 4). An invalid reply gets one
  repair turn, then fails as `invalid_response`. The page never receives
  unvalidated data.
- Screenshots are taken by the host (`webContents.capturePage`, clipped to the
  selector's viewport rect) into `<session cwd>/.uploads/browser-bridge/`, and
  passed as `attachments`. At most 20 are kept per registration, and they are
  deleted on removal or expiry.
- `inject-list` adds `bridge: {targetProvider, targetSessionId,
  responseSchema, allowCapture, pending, done, failed, lastError?,
  lastDecisionAt?}`. Removal or expiry resolves pending page requests with
  `removed`, and later `cortex.ask` calls from timers still running in that
  document fail fast with `removed` instead of waiting. The main process logs `browser_bridge.*` events with ids and
  durations only, never page data or answers.

The same ordinary `cortex` MCP exposes four Local LLM host tools:
`local_llm_plan_install` (read-only), `local_llm_confirm_install` (explicitly
confirmed background download/start), `local_llm_install_status`, and
`local_llm_cancel_install`. They call only the scoped loopback
`/api/local-llm/agent` route. Plans are runtime/model-catalog-backed and expire;
confirmation requires the capability/session binding. Voice MCP instances do
not expose these tools, and confirmation does not activate the model unless
the plan contains an explicit user-requested `activate: true`.

The catalog accepts the Hugging Face `Qwen/Qwen3.8-27B` identity as a friendly
alias. It resolves to LM Studio `qwen/qwen3.8-27b`, Ollama's curated Q4 GGUF
reference, or an allowlisted Q4 GGUF URL for llama.cpp; `runtime: "auto"`
therefore asks for a runtime choice when more than one mapping is available.

## Dedicated Accountant window

`GET /api/accountant` returns active and previous conversation maps by company
slug. `GET /api/accountant?view=conversations&accountId=…&groupId=…` returns a
bounded, path-free list of existing sessions from the configured provider whose
resolved directory exactly matches that company workspace. `PATCH /api/accountant` accepts
`{action:"new_conversation", accountId, groupId, sessionId}` with the active
session ID visible to the user. The server validates the account/company mapping.
It returns 409 with `company_busy` or `session_changed` if the turn is active
or the displayed session has changed. A running worker that has not advertised
turn registration returns `worker_restart_required`.

The same PATCH route accepts
`{action:"select_conversation", accountId, groupId, provider, sessionId,
expectedSessionId}`. `expectedSessionId` may be `null` while a new conversation
is queued. The provider must remain the company's configured/current provider;
the selected session must exist in its catalog and resolve to the exact company
workspace. Renderer paths and extra fields are rejected. On success the selected
session becomes active and the prior active session becomes previous.

`window.claudeSessions.accountant.status()` returns `{ available, open,
surface }`. `window.claudeSessions.accountant.open(accountId?)` is accepted only
from the main Cortex workspace WebContents; Electron validates the optional
bounded WhatsApp account ID, rejects another renderer and opens or focuses one
independent top-level `Cortex Accountant` BrowserWindow at
`/accountant?accountId=<id>`. Calling Open again focuses the same window and
selects the requested account.

That window is context-isolated, sandboxed, and has no Node or filesystem
bridge. Its narrow preload exposes only `googleAccountSetup` (`start/status/show/acknowledge`)
and `accountant.openGoogleConsent(url)`, both restricted to the Accountant
window's same-origin top frame. Connect Google runs inline; the Google OAuth
consent URL opens in the main workspace's Internal Browser. Its dashboard uses the existing loopback `GET /api/bot`,
`POST /api/bot`, `GET /api/bot/qr`, and `/api/accountant/*` routes. Account tabs
scope those calls with `accountId`; omitted IDs retain Personal compatibility. Its
**Fetch current WhatsApp groups** action calls `POST /api/accountant/groups`,
which sends one fixed IPC command to the existing ready bot and returns
`{ ok, groupCount }`. It owns no WhatsApp client, credentials, company
workspace, connector secret, or bot lifecycle: closing it leaves the
`bot-manager` sidecar unchanged.

The Google bridge in `lib/accountant-google-api.ts` accepts the local grant when
Sheets is present and Drive is represented by either `drive.file` or `drive`.
It still rejects a grant with neither Drive scope before any API request.

## Council NDJSON stream

`POST /api/council` (`app/api/council/route.ts`) accepts `{ query }` and streams
`application/x-ndjson` `CouncilStreamEvent`s (`lib/council/types.ts`), one JSON
object per line, mirroring the session stream contract. Event order per run:
`roster` → interleaved `stage1_delta`/`stage1_done`/`stage1_error` (one member
each) → `stage2_delta`/`stage2_done` (rankings + aggregate + `labelToMemberId`,
which is what reveals anonymized member identities to the client) → `stage3_delta`
then `stage3_done` (chairman) → terminal `done`, or `error`. Every stage runs a
sessionless one-shot `getEngine(kind).runTurn` on a **local** provider; a client
disconnect aborts all in-flight turns. `GET /api/council` returns the resolved
roster (`lib/council/config.ts`) for a pre-run preview. The council event union
is owned jointly by the route and `components/CouncilView.tsx`.
The `council_*` MCP tools reuse the same roster/run/cleanup owners but replace
the renderer NDJSON stream with a bounded operation receipt. A mandatory Allow
card names the exact roster/question before any provider turn starts; cancel
aborts the shared signal and cleanup still removes temporary sessions.

## Realtime voice bridge

`window.claudeSessions.voice.getConnection()` is an Electron-only preload call
that returns a per-launch loopback WebSocket URL/token and the current local STT
status. Status includes `state`, selected `engine` (`mlx` or `whisper`),
`model`, and `warm`; a non-ready status may also contain `error`, stable `code`,
and an automatic **Install speech model** action for the recognized
`mlx_not_installed`, `whisper_not_installed`, `model_missing`, or
`install_failed` setup states. A safe `installCommand` is optional: package
setup deliberately omits one until the managed environment exists, while
`model_missing` may provide a copyable model-download command.
`mlx_unsupported` is diagnostic-only.
`python_missing` carries only a copyable Python setup link: it is deliberately
not passed to the speech-model installer. The renderer may display/copy a recovery
value but must not run it; `launch_failed`, `daemon_exited`, and unknown startup
failures remain diagnostic-only. A `startup_error` sent over the daemon's
private NDJSON stdio is authoritative and must survive the child process's
following nonzero exit.

`window.claudeSessions.voice.install()` has no arguments and is accepted only
from the trusted Cortex renderer. It is invoked solely by the user's **Install
speech model** click. Electron runs the bundled `stt_daemon.py --install`
helper from a Cortex-managed virtual environment under Electron `userData`,
which can install the selected missing Python package and download its fixed
supported model without changing the base Homebrew/system interpreter; it
never interprets the renderer's displayed `installCommand`. The renderer cannot
pass an engine or model. Without an explicit `CORTEX_STT_ENGINE` override,
an MLX install failure triggers a fixed OpenAI Whisper `small` attempt. Electron
launches the installed backend cache-only and writes the owner-only
`release-provisioned` profile only after `ready`. The IPC result is the
refreshed status (`ready` on success, otherwise a recoverable `install_failed`
status retaining the safe manual command).

While that explicit install is running, the trusted renderer can subscribe with
`window.claudeSessions.voice.onInstallProgress(callback)`. Electron forwards
only allowlisted milestones — managed-runtime preparation, package setup or
repair, model download, fallback, verification, and completion — never pip
output, model URLs, or arbitrary helper stderr. The composer uses those stages
for its accessible local speech-model progress bar.

The macOS release/update interface has a separate trusted path:
`install.sh` -> packaged `scripts/provision-realtime-stt.sh` -> packaged
`stt_daemon.py --install`. Apple Silicon on macOS 13.5 or newer first uses
fixed `engine=mlx` with `mlx-community/whisper-small-mlx`; there is no alternate
MLX model/profile input. Intel and older macOS
use fixed `engine=whisper`/`small`. The helper retries installation up to three
times, changes from MLX to Whisper when MLX setup fails, then invokes normal
daemon startup with stdin closed and requires a matching structured `ready`
event before persisting the profile. Both-backend failure is a non-fatal
installer warning because text operation does not depend on STT. This path has
no renderer input.

`POST /api/update` accepts its historical empty body for a normal self-update
or the single object `{ "action": "repair-local-voice" }` after an explicit
Live voice recovery click. Both paths invoke the same fixed installer attached
to the public distribution repository's latest compatible release. Windows
selects a stable release with its complete archive/support/installer asset
set and pins the installer and artifact tag. Failure to resolve that set makes
POST return 500 before launching an installer. Normal update sets
`CORTEX_INSTALL_LOCAL_VOICE=0`, so it does not provision a speech model, Pocket,
or FFmpeg. The explicit repair sets the flag to `1` and retains the verified
legacy setup on platforms without a prebuilt voice runtime; the renderer cannot
provide a release URL, shell command, package, or model.

The route waits for the launcher to spawn before acknowledging start. An OS
spawn failure returns `500` and persists a safe failure code. A launcher exit
without the installer's completion marker immediately changes the polled status
to `error`, including an otherwise successful exit code of zero. Failure writes
are scoped to that attempt's unique marker and cannot replace a newer retry.
The Windows worker is created by hidden `Start-Process` and survives app exit;
its bootstrap does not use Node's Windows detached-process flag.

On Windows, GET status reconciles an older failed/stale in-app attempt with a
later standalone completion record matching the bundled installed version and
returns `success`. For legacy installers without a record, an error log older
than the bundled build timestamp returns `idle`; no operation success is
invented. The log is retained. Active/newer attempts and voice-repair failures
remain actionable. The same rules apply to the status used before POST starts
an operation. No latest-release lookup alone can erase an installation error.

The automatic checker defaults on for missing settings and preserves a saved
`autoUpdateEnabled: false`. A successful About preference PATCH emits a
same-origin `cortex-auto-update-preference-changed` event/BroadcastChannel
notification. The workspace rereads `GET /api/settings` and starts/stops its
one-minute checks and offer banner immediately; focus/visibility also reconcile
the preference. Turning checks off makes no further release lookup; turning
them on checks at once. No notification or automatic check starts an installer.

For the local-voice action the renderer immediately polls the existing `GET
/api/update` status and renders its persisted phases as an inline Live voice
progress bar until Cortex restarts; it does not show a confirmation dialog.
When the first Live voice preflight finds unavailable STT, the renderer probes
the Pocket capability in parallel and retains that result. If Pocket is also
unavailable, the one recovery status exposes both the no-argument Electron
**Install speech model** action and the fixed-installer **Install local Jarvis
voice** action; a successful STT install does not hide the latter.
The installer verifies/installs the managed Pocket Python runtime when it is
missing, downloads and checksum-verifies the Pocket model asset from its fixed
dedicated GitHub Release, then replaces/relaunches Cortex. Invalid bodies and actions
return `400`.

### App-server realtime WebRTC voice

Local agent sessions may also use the experimental Codex app-server
`thread/realtime/*` speech surface. The renderer owns `getUserMedia`, the WebRTC peer
connection, and the `oai-events` data channel; microphone and synthesized audio
travel directly between the renderer and OpenAI over WebRTC and never enter the
Next server. The server owns one dedicated, non-pooled `codex app-server` child
per call for signalling, app-server notifications, approvals, and execution
events. Each speech child explicitly disables provider-owned Browser Use,
external-browser, full-CDP, in-app-browser, top-level Responses web search, and
standalone web-search features;
it also disables plugin loading so the bundled Browser skill cannot re-enter
through `node_repl`. This applies when `provider` is `codex`, and the durable
Codex executor uses the same restriction. Every provider, including Codex,
uses a new ephemeral/read-only/never-approve Codex speech thread in an empty temporary cwd;
inherited MCP configuration is cleared and its small host dynamic-tool surface
delegates actionable work to the selected `Engine` and controls call state.
Browser-language
classification may optimize internal navigation but never selects the executor
or browser authority. The child enables
`features.realtime_conversation=true` only with
the child process's `-c` argument; Cortex never writes that experimental flag to
user-owned Codex configuration.

The client calls these Node-only, no-store routes:

Realtime start also accepts `voicePersona` (`jarvis`, `neutral`, `warm`, or
`concise`). Spoken browser requests run a bounded server-side preflight and
reuse the typed-turn internal-browser runtime context through a canonical
`127.0.0.1` loopback origin. Every actionable handoff crosses the host relay
before its separately keyed durable executor starts. After successful host
navigation, the durable user prompt stays identical to the spoken request and
a hidden developer instruction prevents the provider from reconnecting or
verifying through CDP. A structured
provider browser/search tool event emits `forbidden_speech_browser_tool` and
closes the realtime session. The realtime Claude executor denies `WebSearch`,
`WebFetch`, and Claude-in-Chrome tools through its per-turn CLI arguments.
Persona updates use the existing text append route with a developer role.

| Route | Contract |
| --- | --- |
| `POST /api/session-forks` | Accepts source provider/slug/session ID, target provider, client request ID, and optional `cutoff: {version:1,messageDigest:<64 lowercase hex>}`. Without cutoff it preserves latest-completed-history behavior. With cutoff it uniquely matches an assistant record's role/normalized timestamp/text SHA-256 identity in the full server transcript and resolves the end of that completed turn; renderer ordinals/messages never define the prefix. Invalid cutoff is `400 fork_invalid_request`; missing/changed/ambiguous matches are `409 fork_conflict`. The server resolves the exact provider-owned regular transcript/cwd/home, rejects a parent owned or quarantined by the process turn gate or marked active in provider history, reads the engine's full source (not its UI-capped view), verifies the descriptor revision, creates the immutable completed-prefix archive, and atomically reserves request ID/body before publication. Writable Antigravity parents resolve to their CLI brain JSONL; exact imported agent/IDE files are read-only parent sources and never resumable targets. The response includes content-free `omissions` counts for nonportable image/tool/reasoning/usage/schedule/change/presentation fields. Same ID/body returns the same fork; changed body returns `409 fork_idempotency_conflict`. It never accepts a cwd, archive path, prefix digest or renderer message array. |
| `GET /api/session-forks/:forkId` | Returns no-store durable state `{ready_draft|reconciliation_required|adopted}`, server-derived source/boundary/cwd/message count, optional omission summary (absent on compatible legacy v1 archives), and the canonical target receipt when adopted. An unresolved valid dispatch exposes only provider/created time—never dispatch ID/digest—and corrupt/legacy uncertainty fails closed. It permits relaunch reconciliation without another provider dispatch. |
| `GET /api/session-forks/:forkId/history?direction=&cursor=&limit=` | Read-only no-store inherited-history range for a published `ready_draft` archive. Archive rows and `messages` are exact portable `{ role:"user"|"assistant", text }` projections: no thinking, tool data, attachments, usage, timestamps, renderer metadata, or Cortex hidden-memory blocks cross this route. `direction` is `forward` (default; `cursor` is the inclusive start) or `backward` (`cursor` is the exclusive end; omitted means archive end); `limit` is 1–100. The response is `{ forkId, direction, start, end, messages, nextCursor }`. Ordinary pages shrink to 64 KiB; if one exact message alone exceeds that soft bound it is returned up to a 2 MiB hard cap, so large valid prompts remain readable without unbounded responses. `nextCursor` is authoritative in either direction. Invalid range/direction is `400`/`fork_history_invalid`, missing archive is `404`/`fork_not_found`, and corrupt/hard-oversized/unavailable archive is `422`/`fork_history_unavailable`. It exposes no filesystem path or write authority and neither creates a provider session nor performs first-send bootstrap. |
| `POST /api/session-forks/:forkId/first-send-capability` | Accepts `{ provider }` and returns a five-minute no-store signed first-send capability only for a readable, never-dispatched draft with canonical cwd. Any existing/unreadable dispatch is `409`/`fork_reconciliation_required`; invalid provider is `400`/`fork_target_invalid`, a legacy draft without cwd is `409`/`fork_cwd_unavailable`, missing draft is `404`/`fork_not_found`, and corrupt draft is `422`/`fork_unavailable`. It does not dispatch a provider turn. |
| `POST /api/session/:slug/:sessionId/rewind` | Called by the renderer when a previewed rewind is sent (or when a single-message rewind is clicked). Accepts `{ provider, selection: {version:1,messageDigest} }` where the digest is a user message's role/normalized timestamp/text SHA-256 identity. Only providers in `SESSION_REWIND_IN_PLACE` (Claude, Codex, Meta) are accepted (`400 unsupported`). The server holds a `rewind:` turn-gate lease for the whole operation and rejects a session already owned/quarantined by the gate or active in provider history (`409 busy`), uniquely matches the user message in the full transcript (`409 conflict` when missing/changed/ambiguous) and refuses the first message of a longer session (`400 first_message`). When the selected message is the session's only user message it changes nothing and returns `{ mode: "restart" }`; the renderer opens a same-folder draft with the message prefilled and deletes the original through `DELETE /api/session/:slug/:sessionId` only after that draft's first turn is persisted. Claude: cuts the provider transcript before it with an atomic, revision-checked rename and keeps removed records under `<state root>/session-rewinds/` (0600). Codex/Meta: resumes the thread on the app-server client path used for it (Remote Control daemon or dedicated), lists turns (`thread/turns/list`, `itemsView: full`), maps the message to the turn it opened by visible text plus occurrence ordinal (`409 conflict` on count mismatch or a mid-turn steering message) and calls `thread/revert {threadId, beforeTurnId}`; app-server failures surface as 5xx. Then it invalidates the session response cache and schedules a catalog refresh. Otherwise returns `{ mode: "rewound", removedMessageCount }`. Project files are never touched. |
| `POST /api/session/:slug/:sessionId/side-chat` | Accepts `{ provider, model?, effort? }` and returns `{ sideChatId }`. Only providers in `SESSION_SIDE_CHAT` (Claude, Codex, Meta) are accepted (`400 unsupported`); `import:` ids are refused; a session without a transcript returns `409 no_history` ("Send a message in the main chat first…"); a missing working folder `400 invalid`; a provider that needs sign-in or setup (Claude login, Meta key) `400 setup_required`; any other fork failure `502 failed`. Meta requires the `x-cortex-meta-model-api: 1` trusted-origin header (`403 meta_request_forbidden`). Starting again replaces the session's previous side chat. The server derives the working folder itself (`locateMetadataSessionCwd`) and never takes the parent's turn lease. |
| `PATCH /api/session/:slug/:sessionId/side-chat` | `{ provider, sideChatId, model?, effort? }`. Claude forks respawn with a history replay before the next message; Codex/Meta forks keep the parent thread's settings. `409 not_running` for a stale id. |
| `DELETE /api/session/:slug/:sessionId/side-chat` | `{ provider, sideChatId }` stops and disposes the side chat; a stale or already ended id is a no-op `200`. Deleting the parent session (`DELETE /api/session/:slug/:sessionId`) also stops it. |
| `POST /api/session/:slug/:sessionId/side-chat/message` | `{ provider, sideChatId, text }` (≤20,000 chars, `413 too_long`). Refused before streaming with `409 not_running` (stale/ended) or `409 busy`. Otherwise streams NDJSON `SessionSideChatEvent` (`lib/session-side-chat/types.ts`): `delta {text}`, `tool_use {tool, detail}` (basename or pattern, ≤40 chars), `assistant {text}` (full turn text), `turn_end {interrupted?, error?}`, `error {message, code}`, `closed {reason}` (`guard_breach` when a non-whitelisted tool result appears). A client disconnect only stops delivery; the turn finishes and its reply stays in the side chat's history. |
| `POST /api/session/:slug/:sessionId/feedback` | `{ provider, description, includeTranscript? }` (default `true`). Requires the `x-cortex-feedback: 1` header (`403`) and `application/json`. `400` unsupported provider or blank description; `413` description over 5,000 chars. Reads the session transcript (`500 transcript_unavailable` on failure, nothing is sent) and forwards to the hosted `/api/feedback`. Returns `{ ok: true, transcriptAttached }`; hosted failures return `{ error, code }` with `429` for `rate_limited` and `502` otherwise (`feedback_unreachable` when the service cannot be reached). |
| `POST /api/session/:slug/:sessionId/side-chat/interrupt` | `{ provider, sideChatId }`. Claude: stream-json `control_request {subtype: interrupt}` (the fork is killed and later respawned with replay if no result arrives within 5 s); Codex/Meta: `turn/interrupt`. The side chat stays open. |
| `GET /api/session-side-chat` | `?clientId=<window id>&after=<seq>` → `{ seq, known, events }`: one short poll of this window's queued agent-driven side chat actions (`SideChatFeedEvent`, `lib/session-side-chat/feed.ts`): `open {sideChatId?, prefill?}`, `started {sideChatId}`, `user {turnId, text}`, `event {turnId, event}` (a `SessionSideChatEvent` of that turn), `stopped`. The first poll (no `after`) returns no events, so a reload never replays; `known: false` asks the window to report its session again. Each window polls every 1 s while focused, 3 s while visible but unfocused and 15 s while hidden (inside the feed's 60 s shown-in-a-window horizon), and polls at once on focus or when it becomes visible, instead of holding a stream open, because a Cortex window's session streams already sit near Chromium's six-connections-per-host limit and a held-open feed starved session sends. Panel-sent turns are not repeated here. |
| `PUT /api/session-side-chat` | `{ clientId, target: { provider, slug, sessionId, model?, effort? } \| null, focused }` reports the session a window shows; sent on change, on window focus and when a poll returns `known: false`. Tracked per window: a window without a session never erases another's, agents default to the most recently focused window that shows one, and a window silent for 10 minutes is dropped. Only side-chat providers are accepted (`400 invalid`). In memory only. |
| `POST /api/session-side-chat/mcp` | Cortex MCP only: the `side_chat_*` tools (see “Session side chat MCP tools”). `403 side_chat_capability_invalid` without an active authorized turn. |
| `POST /api/session-delegation/mcp` | Typed Cortex MCP only. An active resumable parent may start 1–3 approved `{id,provider,prompt,access}` child tasks with a stable request ID. Read tasks run concurrently; write tasks run sequentially in the host-derived parent cwd. Wait long-polls up to 25 seconds, read returns bounded answers/child identities, and cancel stops one task or the batch. Requests are capped at 64 KiB, responses at 128 KiB; session-owned process-memory receipts disappear on restart/expiry and are never inferred successful. |
| `POST /api/session/handoff` | Cortex MCP only: requires a launch-scoped `X-Cortex-Capability` bound to the active approval turn in `X-Cortex-Turn-Id`, and a typed Cortex window stream. Accepts `{targetProvider,mode?:"fork"|"continue",prompt?:string,autoStart?:boolean}` with a 4000-character prompt cap. Checks provider support and installed target CLI, asks mandatory one-shot approval, then emits a `handoff` event; wrong authority/window or denial returns `403`. It never snapshots the active parent. |
| `GET /api/session/usage-self?scope=session\|last-message\|both` | Read-only Cortex MCP action. Requires the same launch capability and active approval turn, resolves the provider, exact slug and session ID from turn control, and accepts no caller session path or ID. Reads one regular transcript with the dashboard scanner/pricing rules; returns supported-provider totals, per-model rows, latest completed assistant usage record, optional context, timestamp and caveats, or an explicit unsupported reason for Local/Grok/Kimi. A first turn without a persisted session is `409`; wrong authority is `403`. |
| `POST /api/voice/realtime/start` | Accepts ordinary `{ sessionId, startAttemptId?, provider?, slug?, cwd, sdp, voice?, permissionMode?, ponytailMode?, voiceMode?, voiceFilter?, voicePersona?, computerControl?, obsidian? }`; the browser generation token lets Stop cancel a still-arming request and prevents a late old Stop killing its replacement. `ponytailMode` is accepted only for a fresh draft; existing sessions use the server-owned per-session value, and the business-call branch forces it off. A business-call claim is accepted only when the request simultaneously carries exact `mode:"business-call"`, `businessCallRouteId`, a `bcrsa1_…` start generation, the one-use `x-cortex-business-call-media-start: bcrs1_…` header, and an exact loopback `Origin` matching the route. Omission/malformed proof or a raw mode claim returns `403` / `business_call_attempt_required`; the server consumes the grant against provider/session/start/route/origin before using the host-only brief. That branch ignores renderer cwd/tool/permission/persona settings, selects the server voice, returns no thread/adoption ID, and starts an isolated ephemeral/read-only/never-approve, no-environment/no-MCP speech thread with only the fixed `cortex_business_call.complete_call` dynamic result tool. That tool is the voice agent's sole normal-completion request; no caller text, transcript, turn count, or quiet-call timer is an alternate completion input. `provider` defaults to `codex` for older ordinary clients, and `voiceMode`/`voicePersona` are used only when migrating a fresh draft's settings. A Meta executor additionally requires the Cortex-only intent and loopback request boundary before discovery or session startup. `voiceFilter` accepts `off`, `cinematic`, or `voice-conversion`; the renderer resolves it with personality before start and during live changes, so Cortex sends `off` while Jarvis sends `cinematic` unless experimental voice conversion was explicitly requested. Existing sessions use their server-owned `cortex`/`jarvis` choice, while the app-wide Cortex custom prompt is always read server-side. The ordinary start request sends a fixed operational plus personality `prompt`, the full operational/personality policy in `initialItems`, and an explicit resumed-session silence clause to realtime v3. It validates the provider, existing directory, SDP, v1 voice, and—except for supported fresh Codex, Claude, Antigravity, Meta/Muse, and Grok drafts plus the proofed isolated business branch—the provider-owned `slug + sessionId + cwd` before creating/replacing the dedicated session. Voice and provider-model discovery run concurrently; the server-owned `voiceExecutorModel` setting chooses Balanced or exact chat-model reasoning for executor turns; legacy Fast values normalize to Balanced, re-read before each executor turn (see Settings). Starts for one durable id are serialized; pending generations are reservable/cancellable before child registration, and provider CLI updates block discovery/start. Supported fresh providers start with a client-only id; their first relay handoff creates the durable provider session and atomically moves the turn gate, approval memory, Ponytail mode, and voice settings onto its canonical id. Antigravity, Meta/Muse, and Grok receive a fresh-draft speech marker that forces the first ordinary utterance through `execute_task`, including conversational small talk; End call and voice-audio controls remain call-local. A provider-owned Codex `session_meta.thread_source === "subagent"` also uses that mint/adopt lifecycle because app-server forbids direct v2 sub-agent input: only its first voice handoff receives an untrusted, hidden, at-most-8-KiB excerpt of up to four recent user and four recent assistant/final rows. Ordinary forks do not qualify. Fresh Local and Kimi require an existing session. Existing sessions ignore body tool flags and use persisted server settings. Returns `{ handle, answerSdp, realtimeSessionId, threadId?, pendingThreadId?, slug? }`; the business branch omits thread/adoption fields and `pendingThreadId` is retained for ordinary protocol compatibility. Missing executor sessions return `400` with `code:executor_session_missing`; cwd mismatches return `400` with `code:executor_cwd_mismatch`; busy sessions return `409` with `code:session_busy`; CLI update conflicts return `409` with `code:cli_update_in_progress`. Under `auto`, busy retries are bounded to 15 attempts at two-second intervals before the error remains visible. It sends WebRTC version `v3`; v2 voices are unsupported. Invalid input is `400`, upstream access denial is `403`/`codex-realtime-access-denied`, other backend failures are `502`, and no-SDP timeout is `503`. |
| `GET /api/voice/realtime/events?sessionId=…&from=…` | Reconnectable `application/x-ndjson` replay stream. Lines carry an increasing `seq` plus transcript, source-method-tagged item/delta/turn events, delegated executor queued/start/stopping/event/delta/completion and turn-control events, bounded start/handoff timelines, `browser_opened` after a successful host-owned internal-browser navigation, `executor_session_started` canonical adoption, approval, error, or closed events. Executor start metadata includes its scoped `voiceTurnId`, provider session/slug, and start time for the shared elapsed-time/Stop work chip. The renderer uses `browser_opened` to reveal the Cortex Browser dock; it does not identify or authorize a provider-owned browser. Relay mode removes every provider's ephemeral Codex shell turn/reasoning/answer noise, while forwarding `handoff_request`, a hidden `execute_task.request` reconciliation alias, and the real executor events. `executor_session_started` carries `{ provider, sessionId, slug, cwd, continuationOf? }` once a fresh transcript/rollout or standalone Codex continuation is resumable and precedes completion. `continuationOf` is emitted only for the sub-agent exception; both client and host require it to equal the currently open source id before adopting, while fresh-draft adoption keeps its existing guard. Individual replay payloads are capped at 32 KiB; the call buffer is capped at 1,000 events and approximately 2 MiB. A `from` cursor older than the retained window yields a terminal `cortex/realtime/replay-gap` error that requires restarting the call instead of silently skipping chronology. An open reader keeps a quiet healthy call out of idle cleanup; disconnecting this HTTP stream is not itself a Stop. |
| `POST /api/voice/realtime/audio-control` | Internal active-call action shared by the scoped Cortex MCP and the speech relay's direct `cortex_relay.voice_audio` tool. Accepts `{ sessionId, action }`, where action is only `mute_microphone`, `deafen_output`, or `undeafen_output`; publishes an ordered `audio_control` event for the renderer and appends only source/action/accepted diagnostic metadata. Invalid input is `400`, an ended/unknown call is `404`, and microphone unmute is intentionally unsupported. |
| `POST /api/voice/realtime/response-diagnostic` | The ordinary voice renderer sends `{ sessionId, diagnostic }`, where diagnostic contains only `stage` (raw event name), `seq` (client order), `role`, bounded `responseId`/`turnId`/`itemId`, and `textChars`. It records v3 turn/transcript/context boundaries and the first occurrence of other event names, capped at 1,024 records per voice session and 64 distinct names. The log's `latestCall` and user-turn number are host state at receipt, not proof that the event belongs to that result. Unknown response IDs remain empty; context/turn edges are not counted as model responses. Invalid payloads return `400`; no active ordinary voice session returns `404`. Isolated business calls do not send these diagnostics. |
| `POST /api/voice/realtime/playback-ready` | Exact `{sessionId, token}` with the opaque live-call handle and advertised nonce. Opens no work authority. A valid pending nonce returns 200; wrong-scope, expired or consumed nonce returns 409; malformed/extra fields return 400. |
| `POST /api/voice/realtime/recover` | Exact `{sessionId, reason}` with the opaque live-call handle and `input_endpoint_stalled`, `input_transport_stalled`, `speech_response_stalled` or `relay_routing_stalled`. Ordinary relay only. Atomically rejects running/queued/pumping work or user ASR newer than 15 seconds with 409 `{status:"busy"}`; unavailable/native/business calls return 404. Otherwise emits `recovery_requested` before stopping the old speech transport with executor preservation, returning 200 `{status:"recovering"}`. No partial instruction is replayed. |
| `POST /api/voice/realtime/append` | Accepts either bounded role-bearing silent context `{ sessionId, mode:"text", text, role? }` or the semantic host notice `{ sessionId, mode:"notice", notice:"approval"|"recovery", locale:"vi"|"en" }`. The server constructs the fixed generic approval or one-shot recovery sentence (recovery requires the exact live handle and is skipped after new user input) and sends every host utterance through one serialized, generation-guarded speech boundary; arbitrary renderer text cannot be spoken. |
| `POST /api/voice/realtime/prewarm` | Accepts validated `{ provider, cwd }`, opens no microphone, and starts voice plus provider/Codex model discovery in the background. Meta additionally requires the Cortex-only intent and loopback request boundary before discovery. It holds provider lifecycle leases until discovery settles, contains rejection, and rate-limits a bounded 32-key LRU to one request per provider/cwd every four minutes. Returns immediately with `{ ok:true, cached }`; invalid input is `400`, update or lease conflicts are `409`. |
| `POST /api/voice/realtime/stop` | Accepts `{ sessionId, startAttemptId? }` and is idempotent. The optional generation cancels the matching pending start but cannot close a newer call. It resolves that call's generation-specific approvals as denied, bounds the app-server Stop RPC to 2.5 seconds, and always aborts the executor/closes the dedicated child. The speech relay's structured no-argument `cortex_relay.end_call` tool schedules this same call-level path after its acknowledgement is written; it is distinct from `cortex_relay.control_task` action `stop`, which stops only current executor work. Realtime sessions do not request a post-close transcript-tail executor turn; after the stop/teardown promise settles, the renderer refreshes the provider transcript to clear any stale active-turn state. |
| `GET /api/voice/realtime/voices` | Returns the cached app-server `{ v1, v2, defaultV1, defaultV2 }` discovery result or `503`. Cortex uses the discovered v1 set because WebRTC v3 preserves the v1 Codex voice-name surface; v2 remains a different protocol and is not a WebRTC option. |

The same proofed `mode:"business-call"` start contract also carries the
server-minted Windows inbound `callKind`. That variant uses the fixed incoming
receptionist prompt and exposes only `cortex_inbound_call.complete_call` with
bounded outcome/contact/purpose/details/follow-up/urgency/summary fields. The
renderer cannot select the call kind, prompt, tool, media devices, or native
scope. Agent completion schedules the Electron-owned hangup/route restoration;
only after that succeeds does the server write the structured local note and
stop the exact Realtime session.

The relay dynamic-tool contract is exact: `cortex_relay.execute_task` carries
bounded work text; `cortex_relay.read_session` accepts only a bounded `question`
and reads the current server-bound provider transcript without a session selector,
turn lease, resume, or mutation; `cortex_relay.control_task` accepts only `stop`, `steer`, or
`status` for durable executor work; `cortex_relay.end_call` accepts no arguments;
and `cortex_relay.voice_audio` accepts only `mute_microphone`, `deafen_output`,
or `undeafen_output`. The realtime model selects these structured tools from
semantic intent in any language. Host code does not inspect transcript text with
regexes, keywords, or language phrase tables, and it exposes no model-originated
microphone-unmute action.

For an existing relay-provider session, `POST /api/voice/realtime/start` reads
the already-validated provider transcript without a turn lease and appends one
`[CURRENT_SESSION_CONTEXT]` developer marker plus bounded role-bearing visible history items to Realtime `initialItems`.
The complete historical seed is capped at 8,000 JavaScript string units, grants no action authority, and is omitted
for fresh drafts, native Codex voice, and isolated business calls. Diagnostics
record only provider/session/item/character counts, never excerpt text.

For a fresh Antigravity, Meta/Muse, or Grok draft, the marker is guidance rather
than the authority boundary: on the first finalized ordinary user transcript,
the host itself submits one `execute_task` job. `executor_started` carries the
spoken `userTurnSeq` so playback is sealed until that provider result is ready.
If the speech model also calls `execute_task` for the same sequence, it takes
over the host promise instead of starting another provider turn. A structured
`end_call` or `voice_audio` action marks that sequence call-local and suppresses
fresh-session creation.

`GET /api/voice/capability` returns HTTP 400 with
`code:executor_session_missing` when an existing ordinary session cannot be
resolved, rather than advertising local fallback. Valid existing sessions use
exact-session cwd and proved sidebar aliases even if their project group spans
multiple directories. Start independently normalizes the executor slug before
validating cwd or scheduling work; arbitrary wrong-project pairs remain invalid.

Recovery diagnostics optionally carry boolean `inputTrackLive` and numeric
`outboundPacketsDelta`, `captureAudioLevel`, `captureEnergyDelta`; no device ID,
audio, or transcript is included. `recovery_requested` carries only its bounded
reason. SSE drains buffered final events even when the producer closes while a
consumer is suspended, and rechecks its cursor before sleeping.

For relay calls, the events stream additionally emits `result_ready`,
`result_sent`, `result_context_appended`, `result_speech_started`, and
`result_speech_done`. They are correlated by `callId`/`turnId` and contain only
status, timestamps/latency, and summary length—not the executor's result text.
The same metadata-only stages plus accepted/rejected audio-control actions are
written to `logs/install-voice-realtime.log` for post-close diagnosis. Spoken call termination additionally emits
`call_stop_requested` before the ordinary closed event.
The dynamic-tool payload itself carries the same IDs and retains the latest
result for recall-only follow-ups, without a duplicate append. Host-only
dispatch uses `[BACKEND] RESULT`. An older task completing after newer non-work
conversation can use one idle-time `[BACKEND] TASK_COMPLETED` notice with a
JSON-quoted untrusted summary, four-second native-narration grace and five-minute
expiry; Stop/close and newer executor work cancel it. Tagged dynamic-tool results also include host-owned `speechInstructions`
with the shared voice response policy; the summary remains the executor's real
result. Startup, personality updates and local voice developer guidance carry
the same one/two-sentence, 40-word default, with explicit-detail and necessary
warning/approval exceptions. Local playback consumes only canonical `done.reply`,
never streamed commentary deltas.

Approvals retain the ordinary `approval-registry` decision IDs and reach the
events stream in order with app-server notifications, so the renderer uses the
same approval endpoint and UI controls as a typed turn for the selected provider.
Relay tool requests must match the speech thread/namespace/tool, are bounded,
and are de-duplicated by native relay turn plus spoken-utterance sequence before
the shared controlled-turn runner.
All actionable handoffs use that validated executor path before durable
provider work begins.
One call retains settled idempotency keys for ten minutes in a bounded
256-entry map; only settled entries can be evicted, so delayed retries cannot
repeat earlier durable work and in-flight calls are never forgotten.
Typed turns, relay execution, and context
compaction share one atomic provider/session ownership gate within the Cortex
server process. Typed/context overlap is rejected; realtime speech keeps one
active plus one replaceable pending request in a serialized pump. The relay
releases both canonical and provisional leases before the pump starts the next
job, leaving typed turns available between delegations.
Existing Codex starts
perform a best-effort persisted-active-turn check, but provider-owned files do
not offer Cortex a general cross-process CAS primitive.
Provider-wide gate visibility plus a separate synthetic speech-process lease
also prevents an in-app CLI update
from replacing an executable used by voice discovery, the Codex speech child,
or a delegated executor.

Provider token deltas go only to the UI and are chunk-bounded before replay;
every structured provider event flushes the preceding delta buffer so tool and
thinking rows cannot overtake commentary, while `message` events additionally
rotate the delta key so each canonical assistant bubble retains its own
event-order anchor. Tool inputs, returned relay
summaries, and errors are bounded too. Sanitized progress decisions become
bounded `[BACKEND] PROGRESS` context. The host speech boundary admits only new
concrete milestones after 20 seconds, at least 30 seconds apart and within a
two-line/two-minute budget; generic/repeated ticks and finishing decisions stay silent. Changed factual Builder phases can use the same gate.
Progress context is an activity record and does not imply it was spoken.
The tracker still observes immediate activity and a 15/30/60-second heartbeat
ladder for context/status; these observations do not authorize additional speech.
Only GPT speaks the tagged dynamic-tool result. Host speech is
serialized and generation-checked; raw paths, command arguments, approval
titles, provider output, and reasoning cannot enter it.
The replay stream additionally carries metadata-only `host_speech`
`{ userTurnSeq, emittedAt, durationMs }` and `speech_result_available`
`{ userTurnSeq, callId }`. Current ordinary clients observe these without
changing gain, suppressing transcript chunks or advertising playback ACKs.
Only manual Deaf controls ordinary audible output. Native speech and metadata
are not word-aligned, so filtering a speculative preamble at this layer can
lose its leading words and leak only its ending. The complete native audio and
transcript are preserved instead; generation policy owns verbosity.
For older clients advertising `resultPlaybackAcknowledgement:true`, a
single-use `playbackReadyToken` retains the bounded five-second/32-token
compatibility barrier. None of these cues authorize executor actions.
Phone media retains its independent gates.
For Builder-enabled sessions, a running release augments `control_task.status`
with `{ builder: { state, phase, tag, elapsedSeconds, hasError } }` and replaces
observation ticks with the same host-owned phase. These ticks use a 15/30/60-second
polling ladder and emit progress only when the observed phase changes. All host
progress respects the speech budget. Terminal retained
jobs are excluded from this live override. The server retains at most 1,000 events and
approximately 2 MiB per live call; readers reconnect with their most recently
seen sequence number and receive a terminal replay-gap if that cursor has fallen
out of the retained window. The ephemeral holder is process-global because Next loads
the start, events, append, and stop routes in separate bundles; it is never
serialized or written to disk. A 10-minute inactive-session sweep (only when no
events reader is attached), explicit
SIGTERM/SIGINT cleanup reap an abandoned child and abort its delegated executor.
The final Node exit hook cannot run timers, so it synchronously SIGKILLs the
detached app-server group (or runs bounded synchronous `taskkill /T /F`) and
best-effort aborts an active provider executor; an uncatchable OS kill still
cannot promise descendant cleanup. The app-server's normal pooled client is
intentionally not involved, because its single notification-handler slot would
otherwise let a typed turn steal the voice call's SDP/turn notifications.

## GPT x Codex control service (App Store app `gpt-x-codex`)

Cortex core talks to the app's managed `control` service on
`127.0.0.1:$GPTX_CONTROL_PORT` with the bearer token from the app's
`data/control-endpoint.json` (mode `0600`, rewritten on every service start).
`lib/chatgpt-web-app/control-client.ts` is the only core client.

| Route | Method | Contract |
| --- | --- | --- |
| `/cortex/runtime` | POST `{waitMs}` | Starts the launcher hidden if needed and waits up to 60 s. Returns `{state: ready\|starting\|login_required\|smoke_required\|failed, message, daemonOrigin?}`; `daemonOrigin` is `http://127.0.0.1:<port>` only when `ready`. |
| `/cortex/models` | GET | `{models: [{slug, display_name, context_window, auto_compact_token_limit, default_reasoning_level, …}], stale?}`; served from the last good answer while the launcher is stopped. |
| `/cortex/interrupt` | POST `{threadId, turnId}` | Cancels the browser turn behind a stopped Codex turn. |
| `/cortex/launch` | GET/POST | App Store API 1.7 launch surface (no token). |

Core failures surface as `CHATGPT_WEB_*` codes: `APP_NOT_INSTALLED` 409, `APP_BROKEN` 500,
`LOGIN_REQUIRED` 401, `SMOKE_REQUIRED` 409, `STARTING_TIMEOUT` 504, `RUNTIME_FAILED` 502,
`MODEL_UNAVAILABLE` 409, `TAB_LIMIT` 429, `SURFACE_FORBIDDEN` 403, `ROUTE_MISSING` 500.
`RunTurnInput.chatGptWebAccess: 'cortex-chat'` is the only way an engine turn may run a
ChatGPT Web model (see `docs/PROVIDERS.md`).

## Local session streaming protocol

`POST /api/session/new` starts the first turn. `POST /api/session/[slug]/[sessionId]` continues a session. Both respond as newline-delimited JSON (`application/x-ndjson`) and use the same event family.

The renderer binds every open/draft projection to a transient
`ConversationViewOwner { key, epoch }`. New navigation replaces the key and
chat state in one transition; draft-to-canonical adoption preserves the epoch
only when the captured source owner still matches. Worker snapshots also carry
their navigation epoch back to the coordinator. This is a renderer ownership
contract only: `/api/session/new`, NDJSON events and provider transcript wire
formats are unchanged.

When either route resolves `provider=meta`—including through the saved default—it
requires the Cortex-only intent header and loopback request boundary before
model discovery or engine access. Other providers retain their existing route
contract.

Both POST payloads may include `{ voice: true, voiceSpoken, voiceLanguage,
voiceNarration, voiceInterruptedHeardPrefix }` for a
local voice turn. `voiceSpoken:false` means the renderer knows no usable PCM
provider is available and the response will remain text-only; a local `warming`
runtime retains spoken eligibility for one bounded request. Omitting it preserves
the spoken-output behavior used by older callers.
`voiceLanguage` is detected STT metadata committed for this turn. It is not a
user preference and is never persisted; microphone capture always auto-detects.
The server normalizes the locale, appends only its fixed speech-safe guidance,
uses the explicitly requested or configured session permission mode. Under the
default app-wide `voiceExecutorModel: "balanced"` policy, delegated voice work
uses the selected chat model and raises low reasoning to medium when supported.
Under `"session"`, voice turns keep the selected model and reasoning exactly. A
preferred model that is absent or disabled in the resolved catalog falls back
to an available model; ChatGPT Web models are never used for voice. The voice
flag itself never raises permission;
trusted callers such as the Builder assistant must request their mode explicitly.

| Event `type` | Important fields | Meaning |
|---|---|---|
| `turn` | `turnId`; on `/api/session/new` also `slug`, `cwd`, `titlePending` | Identifies the active turn for interrupt, approval, and steering calls. The first-turn `slug`/`cwd` let the renderer place the new session's sidebar row in its project immediately. That provisional slug already uses the provider's durable project identity; Codex child chats under `Documents/Codex` therefore publish the shared Chat-project slug rather than a transient child-directory slug. Stop is offered from the moment a message is submitted: pressed while the send is still preparing (browser context, uploads) it cancels delivery and returns the draft; pressed before `turn` arrives it keeps the stream open only until this id lands, then interrupts, because a closed stream alone does not end the backend turn. `titlePending` (boolean) says whether the route is generating the new session's title (Codex and Claude, non-fork); see the title skeleton below. |
| `handoff` | `id` (turn ID), `targetProvider`, `mode`, `prompt`, `autoStart` | Replaces an earlier queued handoff for this turn. The main window prepares the fork/continuation only after `done`; `stopped` cancels it. Other stream consumers may ignore it. |
| `session_identified` | `slug`, `sessionId` (`/api/session/new` only, never for a fork child) | The provider reported a resumable session mid-turn. The renderer turns the pending sidebar row into an openable session row using the same provider-canonical provisional slug published by `turn`; `done` remains authoritative. |
| `message` | no required payload | Starts a new assistant message boundary. |
| `delta` | `text` | Incremental assistant text. |
| `thinking` | `text`, optional `blockId` | Incremental reasoning/status text intended for the UI. Claude emits initial thinking text and each delta immediately with one ID per message/content-block. The main renderer appends chunks sharing an ID within the same uninterrupted block; events without an ID preserve the legacy separate-row behavior. Block stop and completed assistant snapshots do not replay already emitted text. Signatures are not display text. |
| `tool` | `name`, optional `input` | Announces a tool invocation. |
| `subagent` | `agent: SubagentRef` | Provider child started, completed, or failed. The renderer updates that child's single row inside the header's compact Sub-agents popover; it does not append another transcript card. |
| `subagent_activity` | `agentId`, optional `tool`, `text` | Child activity or parent wait; the parent turn remains active, while the compact header control/popover updates in place and the transcript stays free of lifecycle rows. |
| `approval` | `id`, `kind`, `title`, optional `command`, `cwd`, `reason`, `body`, or `questions` for `kind:"question"` | Pauses or gates a protected operation, including a structured user question. |
| `goal` | `status`, optional `condition`, `reason`, `turns`, `live` | Goal-loop lifecycle update. |
| `usage_limit` | `status` (`waiting\|retrying`), `provider` (`claude\|codex`), `resetsAt` (epoch seconds), `attempt`, `message` | Non-terminal subscription-limit wait/retry lifecycle. The active turn and Stop control remain live. |
| `steer_accepted` | `clientMessageId`, `disposition` | The server accepted steering as `native`, `interrupt-resume`, or `queued`. |
| `steer_applied` | `clientMessageId`, `disposition` | The active runner received the steering message. |
| `steer_error` | `clientMessageId`, `code`, `error` | Steering could not be applied. |
| `change_summary` | `changeSummary` with baseline identity, created time, repository/branch/HEAD, file totals and files | Additive event emitted after server-side Git capture finalizes and before request cleanup. It is absent when the cwd is not Git-backed or supplementary capture fails. Consumers may ignore it. |
| `done` | `reply`, `sessionId`, `slug`, optional `model` | Successful provider-invocation result. The renderer turns `reply` into its internal final message and attributes the completed local turn to `model`. |
| `stopped` | optional reason; on `/api/session/new`, optional `slug`, `sessionId` | The turn was interrupted cleanly. A first turn that the provider had already persisted as a resumable session carries that identity so the renderer adopts it (never for a fork child, which is adopted only through `session_adopted`). |
| `auth_required` | `provider`, provider-specific code/message | The provider needs a login or credential refresh. |
| `error` | `error`, optional `code`; on `/api/session/new`, optional `slug`, `sessionId` | Terminal or recoverable failure. The first-turn identity follows the same rule as `stopped`. |

**Title skeleton.** A new session's pending sidebar row and header show a title skeleton from the moment the user sends, and keep it when `turn` carries `titlePending: true`; `false` reveals the first-message title. After the stream ends the renderer polls `GET /api/session/title-pending?provider=<p>&id=<sessionId>` (≤32 ids → `{ pending: [sessionId…], titles: { [sessionId]: title } }`; 400 on invalid input; process memory, 90 s cap per running job, a settled job's title readable for 60 s) every 1.5 s. A settled session shows the returned title at once (or its catalog title when none came back), the catalog is refreshed, and the row's overlay yields once the catalog lists the session under that title, or 60 s after the turn settled. A user rename always wins: the job never overwrites a session that already has an explicit name (Codex thread name, Claude `custom-title`/`ai-title`), a Claude `custom-title` outranks the generated `ai-title`, and once the server stores a rename the renderer drops that session's skeleton and generated-title overlay.

Muse subscription turns emit `error` with `code: "muse_stop_unconfirmed"`
when an interrupt has not reached a real terminal event within the foreground
wait. They do not claim `stopped`; the session remains busy and retains its
writer/listener on the exact host until terminal or host exit permits cleanup.
Context responses also preserve a session's `canCompact: false` when the
provider-wide default supports manual compaction, including estimated usage.

`GET /api/session/[slug]/[sessionId]/background-tasks?provider=claude|codex` returns
`{ tasks: BackgroundTask[] }` (`lib/background-tasks/types.ts`), most recent
activity first (running by `startedAt`, finished by `endedAt`):
`id`, `kind` (`shell|agent|other`), `description`, optional `command`, `status`
(`running|completed|failed|stopped|ended`), `startedAt`/`endedAt` (ms),
`summary`, `stoppedByUser`, `canStop`, `hasOutput`. The output file path never
leaves the server. `GET …/background-tasks/[taskId]/output?provider=claude`
returns `{ text, truncated }` — the last 16 KB of that task's output file, or
`410` once it is gone. `POST …/background-tasks/[taskId]/stop?provider=claude`
returns `{ stopped }` (`false` when it had already finished); `409` for a
non-shell task or a missing output file, `501` off macOS/Linux. The server only
uses an output path taken from the transcript that matches
`<temp>/claude-*/…/tasks/<taskId>.output` after realpath, and only signals a
process group whose leader holds that file and is a child of the Claude CLI.
For `provider=codex` task ids are Codex unified exec process ids (suffixed
`-<n>` when the thread reused one), every task is `kind: "shell"`, history is
read from the thread's head rollout (`404` when it does not belong to `slug`),
and running state, output and Stop use the Cortex-owned app-server connection
holding the thread (`thread/backgroundTerminals/list|terminate`, each bounded to
3 s). Output is the finished command's `aggregated_output` tail or the output
streamed to that connection, `410` when neither exists. Stop returns
`{ stopped: false }` when nothing holds the terminal any more and `503` when
Codex rejects the terminate request; it is not platform-limited.
Unsupported providers are `400`; a locked encrypted chat returns its chat-lock
error. All responses are `no-store`.

`GET /api/session/[slug]/[sessionId]/subagents?provider=codex|claude|meta`
returns `{ subagents: SubagentRef[] }` for an existing local parent session.
`GET /api/session/[slug]/[sessionId]/subagents/[agentId]/page?provider=codex|claude|meta`
returns a read-only child `Conversation` (`title`, `messages`, `activeTurn`,
`revision`) plus `page: { totalMessages, nextBefore }`. It returns the newest
200 matching messages; `before=<nextBefore>` loads the preceding page, and
`q=<text>` filters the full child transcript before paging. For Codex,
`inherited=1` includes copied parent context; by
default messages before `NEW_TASK` are omitted. Both endpoints are `no-store`.
The drawer uses `activeTurn` for display-only Markdown repair on its unfiltered
current tail, falling back to registry status only when the field is absent.
Search results render statically; this never grants send/Stop authority.
Unsupported providers return 400. A malformed child ID or a Codex child whose
`parent_thread_id` differs from the requested parent returns 404. The Claude
path is built server-side from a restricted agent ID; clients cannot pass a
filesystem path. For Muse subscription parents, discovery reads Cortex's local
projection incrementally without contacting Muse. A child read requires a valid
agent UUID and a mapped child session UUID in that exact parent's projection;
an unlisted child returns 404 before host startup. The optional
`SubagentRef.childSessionId` is metadata, never a client-selected read target.
Inherited context is ignored for Meta; the drawer does not offer nested Muse
navigation. Meta API-key sessions return an empty Muse registry.
Successful registry responses expose `Server-Timing: registry`; successful
child pages expose content-free `read` and `page` timings. Both remain
`Cache-Control: no-store`. The renderer keeps bounded process-local SWR entries,
coalesces identical in-flight reads, aborts obsolete navigation/search work,
waits 250 ms before a search request, and starts nested-registry discovery only
after the transcript paints. These optimizations do not change response schemas
or parent-child authorization. Chat Lock seal/reseal and session/project delete
purge server and renderer sub-agent caches before the protected/removed row can
be reused. Both sub-agent endpoints enforce the parent's Chat Lock lease before
any provider-file or derived-cache read; sealed and recovery-required parents
return the same locked status as the root transcript route.

Rules:

- Treat unknown event types and additive fields as forward-compatible.
- Do not rename an event in only one engine; `controlled-turn-runner` and the renderer rely on a provider-neutral stream.
- `done` is terminal for an ordinary single invocation, but a `/goal` request
  may continue on the same stream and emit more goal/activity events plus later
  `done` results. Clients retain the latest IDs and read until stream closure.
- `stopped`, `auth_required`, and terminal `error` end provider work. A
  synthetic `/goal` status/pause/clear `done` can omit `model` because no
  provider invocation produced it.
- `usage_limit` is not terminal. Cortex emits `waiting`, sleeps until the
  authenticated reset plus a settling margin, then emits `retrying` before the
  next provider invocation on the same stream. It is limited to Claude/Codex
  plan exhaustion with a trustworthy future reset and at most three waits. The
  renderer's enabled-by-default auto-continue checkbox uses the same interrupt
  request as Stop when cleared, aborting the sleep and preventing the retry.
  On the existing-session route the wait is *parked*: right after `waiting`
  the owner stream receives `{ type: 'done', reply: '', slug, sessionId,
  usageLimit }` and closes, so the renderer ends the turn (Send, not Stop/steer)
  and follows the wait through runtime polling; the route keeps waiting and
  continues in the background. While parked, runtime readback reports
  `activeTurn: false` / `activeTurnId: null`, `/api/session/activity` omits the
  session, and a new POST for that session interrupts the wait and takes over
  its session lease.
- `GET /api/session/[slug]/[sessionId]?provider=...&runtime=1` returns only
  `{ activeTurn, activeTurnId, usageLimit, pendingApproval }` with `Cache-Control: no-store`.
  A strong ETag covers that exact JSON; explicit `If-None-Match` returns a
  bodyless 304 when unchanged. Renderer consumers share one in-flight read and
  poll owner per canonical session URL. The fastest observer sets the cadence:
  approvals 1 s, reattach 2 s, usage-only waits 5 s. A 304 retains the validated
  snapshot object. Approval, reattach and usage observers also reconcile local
  state after unchanged validations, repairing a same-session reopen. Equality
  guards retain unchanged approval/goal state; idle reattach has no transition.
  A newly joined observer receives the validated snapshot.
  Opening readback shares an in-flight/recent actively observed snapshot.
  Each observer captures its stream race guard before the shared read, and the
  last owner removes the timer and cancels the request.
  `pendingApproval` is the oldest still-pending approval/question event from
  that controllable turn's live registry, or `null`; it contains no resolver or
  grant. Workspace and popup read it to restore/clear inline cards. Failed reads
  retain the current card; a newer direct-stream event wins over stale readback.
  First-turn drafts bind this same observer as soon as the provider-owned
  `session_identified` identity arrives, before `sendUrl` exists. This adds no
  separate polling loop and does not borrow identity from voice or assistant text.
  `usageLimit` is the exact process-owned live wait snapshot, including its
  `turnId`, or `null`; the renderer uses it to restore the card and Stop binding
  after navigation. `activeTurnId` is the turn-control registry id of a running
  Cortex turn for this session that has not been asked to stop, or `null`.
  `useRunningTurnReattach` observes it for the open local session so a
  conversation reopened mid-turn (its stream was abandoned by the switch)
  re-arms Stop and steering against that id and reconciles the transcript when
  the turn ends. It also publishes a renderer-local identity containing the
  exact conversation key, provider, turn id and navigation epoch. For qualified
  Codex/Meta sessions that identity permits the existing worker-page bridge to
  poll persisted progress while `responding=true`; it is not transcript
  authority and changes no runtime response shape. Ordinary attached NDJSON
  sends, send preparation, stale keys/providers/epochs and hidden sessions keep
  that bridge off. A stopping turn is excluded so Stop is never re-armed; after
  Stop the ordinary idle worker policy can observe terminal wind-down.
- Leaving a draft mid-first-turn detaches its `/api/session/new` stream the same
  way an existing-session stream is abandoned (a disconnect is not a Stop), so
  the renderer's single send lease is released for the conversation the user
  moved to.
- Interrupt, approval, and steer requests must refer to the same turn registry used by the streaming route.

### Worker-backed transcript page

`GET /api/session/[slug]/[sessionId]/page?provider=codex|meta|local` reads a
bounded page without calling the legacy full transcript reader. `provider` is
required; other local engines return `422 page_provider_unsupported`. The route
derives the exact provider-owned rollout and sessions root from bounded rollout
metadata, verifies that the slug matches that rollout, and gives only that file
and root to the worker. A `.zst` rollout first resolves as a candidate under the
same provider root; the route returns a page only after worker-parsed session and
cwd metadata match the requested session and slug. It accepts `limit=1..500` for an initial request
(default 200), optional `direction=forward|backward` (default forward), or an
opaque `cursor` from a previous page. A backward initial request starts at the
newest entry. A cursor pins
provider, hashed home identity, session ID, file revision, parser artifact,
generation, next selector/direction and page size. Tampering, changing page size,
cross-provider use, source replacement, or a malformed cursor returns
`409 { code: "page_cursor_stale" }`; a matching provider with no matching
rollout returns `404 page_not_found`.

Full worker-page reads return a strong `ETag` and remain `Cache-Control: no-store`.
Observers send `If-None-Match` explicitly; a matching validator returns a bodyless
`304` after checking source/root stat identity, parser artifact SHA, page selector,
title, effective settings and host lifecycle. This path performs no transcript
worker read. Validators retain bounded trusted lifecycle facts, not page bodies;
appends, replacements, settings/title changes, parser updates and stale cursors
cannot reuse a stale representation. `Server-Timing` reports source, authority, worker initialization/read, lifecycle, settings, field materialization, serialization, fingerprint, body hash and validator-store segments on a 200. The first read reuses the worker constructor's validated parser SHA; later reads use the stat-guarded parser revision. HTTP serialization reuses the body already checked against the response byte budget. `Server-Timing` reports `revision` on both
paths and `parse` only on a 200 read. Opening previews retain their independent
200/204 display-only path and parallel scheduling. Navigation/send epochs clear
the renderer validator; earlier cursors still use unconditional reads. Complete
same-generation/representation refreshes retain state and message identity.

Successful responses are `no-store` JSON with this shape:

```json
{
  "schemaVersion": 1,
  "provider": "codex",
  "sessionId": "…",
  "items": [],
  "fragments": [],
  "operations": [],
  "pagination": {
    "direction": "forward",
    "pageSize": 200,
    "totalItems": 0,
    "totalEntries": 0,
    "start": 0,
    "end": 0,
    "nextCursor": null
  },
  "revision": { "fileRevision": "…", "parserArtifactSha256": "…" },
  "generation": "…",
  "metrics": { "rawBytes": 0, "queueBytes": 0 },
  "settings": { "permissionMode": "default" },
  "conversation": {
    "cwd": "/absolute/provider/cwd",
    "lifecycle": { "status": "inactive", "persistedActiveTurn": false },
    "title": { "status": "available", "value": "First user request" },
    "representationRevision": "…"
  }
}
```

The complete route response is capped at 2 MiB. It deliberately returns the
pure parser DTO plus an already-materialized MCP UI cache reference when a
bounded candidate exists. It also re-prices an item's pure token buckets with
the same host pricing function used by legacy reads. For unfragmented fields it
applies the shared user attachment/browser-memory, assistant tool-text, and
local-image policy before serialization; a fragmented field remains pure until
the bounded whole-field materialization contract exists. For a visible turn
whose normalized tool inputs serialize below 512 KiB, the worker adds a
target-item-only change-summary fact; the route passes that fact and its
server-derived cwd through the legacy host summary policy, then removes the raw
fact. Oversized/unserializable turns receive no summary rather than an unbounded
Next-side scan. Legacy GET migration and renderer reassembly are later
session-transcript steps.

`pagination.start/end/nextCursor` address flattened entries, not rendered rows
or complete turns. The renderer therefore may chain bounded cursor responses
for one explicit upward-scroll request until a prior user entry is assembled.
It stops after twelve pages or eight seconds and exposes a local progress state;
this changes no HTTP schema and never lets one response exceed 2 MiB. Plain
JSONL input authority is capped at 256 MiB while normalized worker state remains
capped independently at 128 MiB; `.zst` decoded input remains capped at 70 MiB.
Those limits and the 2 MiB route-response ceiling remain independent from the
16 MiB complete-record ceiling. Exact-session transcript/artifact SHA-256
comparisons are verifier/debug evidence only; the production route does not add
a hash pass or artifact-directory scan.

`conversation` is a host-owned representation, separate from the worker page
generation. Its title comes only from bounded rollout metadata/the cached Codex
thread-name index; a missing title is `{ status:"unavailable" }`, not an empty
invented title. The worker exposes only persisted active-turn state and bounded
open-turn IDs. The host combines those facts with its provider-scoped owner
claim and lease policy: a fresh external turn is `active`, a settled persisted
turn is `inactive`, and an archive or failed recovery remains `unavailable` so
the renderer cannot mistake it for send authority. Recovering a lease-expired
plain JSONL turn appends the provider's terminal event, discards the old page,
and does one bounded initial-page reread; a cursor from the old generation
returns `409 page_cursor_stale`. `representationRevision` changes when this
metadata/settings representation changes without resetting an otherwise
complete transcript generation. The request's `AbortSignal` is propagated to
the worker job; an aborted navigation does not publish a partial/error page or
fall back to the legacy reader.

`generation` remains the cursor/replacement identity and advances with the file
revision. An item's `itemId` deliberately does not include `generation`; it is
bound to provider/home/session/parser plus immutable event/turn/record/byte/
emission provenance. Existing items therefore retain their renderer identity
across an append while changed provenance still receives a different ID.

### Context status and compression

The worker page GET also accepts `preview=1` without `cursor` for optional
cold-open display data. It returns `{ kind:"opening-preview", messages,
revision }` with no-store, or 204 when a safe bounded preview is unavailable.
It uses the same provider/root lookup and accepts no caller filesystem path.
There is no page cursor, settings or lifecycle authority in this response;
the normal page request must still run and reconcile the full contract.
On initial canonical `409 page_source_changed`, the renderer keeps its preview
and retries until navigation is cancelled or a non-race response arrives.
The host may first retry one initial field-materialization race immediately.
The live observer preserves typed error status/code: a stale older cursor gets
one latest-generation read followed by a retry using that generation's cursor,
not repeated submission of the rejected cursor. Previously loaded coverage and
the requested next older range remain staged until revalidated; repeated
conflicts still surface as read failures. These retries share navigation/send
cancellation and do not change the HTTP cursor/revision contract.

Local Claude session GET now includes `revision`/advisory `activeTurn`, enabling
conditional one-second observation. A concurrent external Claude writer causes
ordinary session POST to return 409 with `code:"external_session_active"` before
dispatch; the renderer preserves the unsent draft like other turn conflicts.
This is not a cross-process mutex or authority to stop that external writer.
A finished manual `/compact` does not count as an active turn: its rows end
with command output, not a model reply.

Legacy session GETs can return an unchanged inactive Codex/Meta/Local/Claude
representation from a process-wide serialized byte cache, using the same ETag
inputs as canonical readback. Hits skip the engine reader and JSON serialization;
revision/title/alias/settings/page-selector changes invalidate reuse. Active
turns and compaction bypass caching. The cache retains and serves raw JSON bytes
under a 64 MiB/256-entry budget and rejects bodies above 4 MiB. Larger bodies use
canonical readback without retention. The route adds no `Content-Encoding` or
`Vary: Accept-Encoding`. Responses remain `Cache-Control: no-store`, and
conditional hits still return bodyless 304. PATCH settings, PUT name and DELETE
release the matching entry. Errors and runtime/metadata/file-path responses do
not enter this cache. Response schemas and continuous history are unchanged.
Larger plain JSON DTOs stream with backpressure instead of creating one huge
host string. A conservative upper bound retains native serialization for small
responses. The wire JSON fields/order are unchanged, including complete large
text/tool/image fields. Cancelling delivery releases the encoder and buffered
prefix; it does not stop a provider turn. No new provider reader or response
size cap is introduced.

GET requests provider context facts before reading a full conversation. For
Codex-format stores this can use a validated cached rollout or bounded plain-JSONL
tail; missing/compressed facts retain the legacy full-reader fallback. A valid
provider result bypasses transcript loading and fallback token estimation.
The response schema and POST compaction/approval contracts are unchanged.

The private worker field-fact protocol additionally accepts
`{type:"field_passthrough",itemId,role,field:"image_url"}` only for image items
whose URLs are all already unchanged by host policy. No image body is carried
in that fact; normal byte-bounded fragments still carry the content. The host
validates the exact fact shape, generation and requested item/field before
accepting it. Text and local-file URL facts retain existing limits/policy.

`GET /api/session/[slug]/[sessionId]/context?provider=<EngineKind>` returns a
bounded context-window indicator and whether manual compression is available:

```json
{
  "provider": "codex",
  "sessionId": "…",
  "context": {
    "usedTokens": 12000,
    "limitTokens": 128000,
    "source": "transcript-estimate",
    "canCompact": true,
    "automaticCompaction": true
  }
}
```

`source` is `provider` only when the engine reports token usage. Codex and Local
read the latest rollout context record when available; otherwise the values are
a bounded visible-transcript estimate, which the renderer marks with `~`. `POST` to the same route
accepts an optional bounded `{ "provider": "…", "focus": "…" }` body and
returns `{ ok, provider, sessionId, context }` after the native operation
finishes. It returns `422` with `context_compaction_unsupported` for
Antigravity, `409` with `turn_in_progress` or
`context_compaction_in_progress` when state would race, and preserves a
provider-specific error code when the native command fails. The operation is
not an NDJSON turn and does not create a Cortex user/assistant message pair.

### Turn-control endpoints

Local macOS Desktop sessions additionally expose
`GET/POST /api/session/[slug]/[sessionId]/external-runtime?provider=claude`.
GET returns `{available,runtime}` with an independent strong ETag/no-store.
The native `runtime` is null until the recognized session's renderer
auto-connects; a pending hook request supplies its permission even without a
native connection or Desktop metadata.
POST accepts `action` (`connect`,
`disconnect`, `open_desktop`, `stop`, `deny`, `allow`, `allow_always`) and an
opaque `controlId` for mutations. Bodies are bounded to 2 KiB. Wrong provider,
Origin or a Cortex-owned turn fail before any action. Stop additionally rejects
invalid identity, expired/replayed receipts and changed native snapshots.
Mutations require the server-only bearer forwarded by the sender-bound Electron
IPC method. `stop`
uses a one-use receipt and the native AXPress; `deny`/`allow`/`allow_always`
take the pending hook request's id as `controlId` and are delivered to the
waiting `PermissionRequest` hook (`confirmed` = delivered, not "Desktop
continued"); `open_desktop` opens `claude://claude.ai/epitaxy/local_<id>`.
`runtime.permission.source` is `hook` (answerable) or `native` (read-only).
The hook itself calls `POST /api/external-session/claude-desktop/permission`
(loopback, per-launch bearer, 64 KiB; 200 + hook JSON for a Cortex decision,
204 for everything else) and the About switch uses
`GET/POST /api/external-session/claude-desktop/hook` (same-origin POST
`{enabled}`).
Hook delivery does not establish execution of an MCP tool requiring explicit
user interaction; the real fixture retained Desktop's own card. A pending hook
also blocks competing Cortex sends when the native document is unavailable.
This separate contract never grants an external process a Cortex `turnId`.
Action responses distinguish requested from confirmed; the frontend must not
infer a stopped process merely from an accepted request. The server-only native
host accepts no browser Origin, requires its per-launch bearer and only performs
Stop. See [Desktop bridge](CLAUDE_DESKTOP_BRIDGE.md) for scope and qualification.

| Endpoint | Purpose |
|---|---|
| `POST /api/session/new/interrupt` | Interrupt a first turn before a persisted session path is available. |
| `POST /api/session/[slug]/[sessionId]/interrupt` | Interrupt an existing session turn. |
| `POST /api/session/new/approval` | Resolve an approval for a first turn. |
| `POST /api/session/[slug]/[sessionId]/approval` | Resolve an approval for an existing session turn. |
| `POST /api/questions/request` | Loopback-only MCP bridge that requests structured input from a registered interactive turn. |
| `POST /api/session/new/steer` | Queue steering for a first turn. |
| `POST /api/session/[slug]/[sessionId]/steer` | Queue steering for an existing session turn. |

The steering request carries the active `turnId`, a `clientMessageId`, and
message text. Ordinary approval-resolution requests carry the approval
identifier and the user's decision; question responses carry the same identifier
and structured answers. Use `lib/steering-api.ts`, `lib/approval-registry.ts`,
and `lib/turn-control-registry.ts` rather than introducing a second registry.

Exact control payloads:

- interrupt: `{ turnId }` -> `{ ok }`; `ok: false` is a harmless already-finished/unknown no-op;
- ordinary approval resolution: `{ id, decision }`, where decision is `allow`,
  `allow_always`, or `deny` -> `{ ok }`;
- question answer: `{ id, answers }`, where `answers` maps each zero-based
  question position to its selected option labels. Every question must be
  answered, a single-select question has exactly one label, and every label
  must be one of that question's declared options; invalid answers return 400.
  `{ id, decision: "deny" }` dismisses a question and resolves it as `null`;
  questions never use remembered grants or Approve all;
- steer: `{ turnId, clientMessageId, message }` -> a receipt containing `ok`,
  `turnId`, `clientMessageId`, `disposition`, and turn-control `state`.

Steering returns `200` when applied natively during the request and `202` when
accepted for queued or interrupt/resume delivery. Duplicate `clientMessageId`
values are idempotent. Empty/oversized input, unsupported Local steering,
finished turns, and concurrent steering transitions use explicit 4xx errors.

## Chat HUD live-turn observer and Electron bridge (`CORTEX_CHAT_HUD`)

Status: behind the `CORTEX_CHAT_HUD` flag, default off. Implements
plans/cortex-chat-hud/03-target-architecture.md; see that plan's README for
which gates are proven versus still outstanding (in particular, the real
screen-capture-exclusion and click-through hardware gates).

### `GET /api/session/recent`

Returns a no-store, mtime-descending list of existing local sessions merged
across all seven `EngineKind` providers. `limit` defaults to 20 and is clamped to
100. Each entry is `{ provider, slug, sessionId, title, mtime }`; an unavailable
provider is skipped instead of failing the whole list. The main-window shortcut
does not use this route as a fallback: with no eligible focus it opens a blank,
provider-only HUD draft. The HUD fetches this list lazily only for its
provider/session switcher.

### `GET /api/session/live-turn`

Same-origin UI plumbing, no bearer capability — its `provider`/`slug`/
`sessionId` query params only select a session the caller could already read
through the ordinary transcript route. Always `Cache-Control: no-store`.

Snapshot mode (default `Accept`):

```json
{ "active": false }
```

```json
{ "active": true, "turnId": "…", "provider": "codex", "slug": "…", "sessionId": "…", "state": "running", "oldestSeq": 1, "newestSeq": 42, "partial": false }
```

`partial: true` means body events (deltas/thinking/progress) inside the
retained range have already been evicted; the spine (`turn`, `message`,
`tool`, `approval`, `steer_applied`, `goal`, `auth_required`, `stopped`,
`error`, `done`) is never evicted while the turn is retained.

With `Accept: application/x-ndjson`, the same route streams `LiveTurnEnvelope`
lines (`{seq, turnId, provider, slug, sessionId, timestamp, event}`) from a
cursor given by `from`:

| `from` | Meaning | On a cursor the buffer no longer holds |
|---|---|---|
| `oldest` (default) | Replay everything retained, then follow | Cannot fail |
| `<seq>` | Resume exactly after this sequence | `409 replay_gap` with `oldestSeq`/`newestSeq` |
| `latest` | Attach live from the current newest sequence, no replay | Cannot fail |

`404 turn_not_found` only when neither an active nor a recently terminal turn
exists for that identity. Disconnecting an observer removes only that
subscription — it never calls Stop, aborts the owner request, or resolves an
approval. Use the existing `lib/turn-control-registry.ts` Stop/steer/approval
endpoints for control; this route is read-only.

An optional `turnId` pins stream attachment to the snapshot's request; a
different current request returns `409 turn_changed`. Provider `done` events
remain iteration boundaries. Only the broker's additive
`{type:"turn_finished",state:"done"|"stopped"|"error"}` closes an active reader.
The broker-only `user_message` carries the visible request text/timestamp for
canonical/live reconciliation; it is not written back to provider history.
`approval_resolved` carries the resolved approval id, not its decision/body.
Readers unsubscribe on completion, cancellation, and disconnect.

Implementation: `lib/live-turn-broker.ts` (bounded ~16 MiB/turn, 20,000-envelope
runaway guard, 64 retained turns, 5-minute terminal tail), published from both
`app/api/session/new/route.ts` and `app/api/session/[slug]/[sessionId]/route.ts`
via the shared `lib/session-event-sink.ts` (publish-then-enqueue; a broker
fault never affects the owner's own stream). `lib/session-stream-events.ts`
and `lib/session-stream-reducer.ts` are the shared total event union and pure
reducer both the direct-owner stream and this observer route's replay run
through.

When `CORTEX_COMPUTER_USE_PREVIEW=1`, `tool` and `tool_result` may add a
`computerUse` presentation. Its allowlisted fields are `{action, mode?, phase,
verdict?, code?, preview?}`; `preview`, when present, is only `{id, mimeType,
byteLength, createdAt, expiresAt}`. The exact producer stamps `tool` as running,
and `tool_result` attaches completed/failed presentation to the originating
`toolUseId`. The reducer does not infer computer use from a generic tool name.
Screenshot bytes and raw MCP result text never enter NDJSON or broker state.
For the exact Codex computer-use item, the normalizer accepts either native MCP
content blocks or app-server code mode's bounded flattened CallToolResult text
envelope (`{content:[image,text],isError}`). The latter is unwrapped only after
the exact server/tool identity check; it is not a generic JSON tool-output
event, and the same MIME/magic/size validation applies before caching.
Visual capture presentation may additionally carry
`diagnostic:{incidentId,operationId}`. Both are random UUIDs referencing the
process-memory `computer-use-preview` feature record; they contain no frame or
capture authority. `/api/error-fix/incident?feature=computer-use-preview&operationId=…`
uses the existing trusted Cortex request boundary and can freeze only that exact
record for read-only diagnosis.

`GET /api/session/[slug]/[sessionId]?provider=…&metadata=1` returns
`{cwd, settings}` with `Cache-Control: no-store`, resolving the provider's
canonical directory and effective session settings without reading transcript
messages. Popup controls use this alongside the existing provider model catalog.
Once the provider file is confirmed, this existing-session readback also
creates missing private Cortex session directory metadata without overwriting
an existing record. It returns the same `{cwd, settings}` contract.

### Project Open with IPC (`electron/project-open-with.js`)

`window.claudeSessions.projectOpenWith.list()` returns installed allowlisted
`{id,label}` entries; `open({cwd,app})` returns `{ok:true}` or rejects with an
actionable error. Both require the live workspace top frame. The renderer
resolves cwd through `GET /api/projects/[slug]?provider=…`; Electron requires an
absolute existing directory, resolves symlinks and rechecks the app at launch.
The route resolves each member through Cortex session metadata/legacy fork
receipts, provider metadata and finally complete transcript cwd records; each
recorded path is first followed by directory identity when it moved, and a dead
path falls through to the next tier. Success returns `{cwd, relocatedFrom?}`.
409 carries `reason: "conflict"` with existing `candidates` (the menu offers a
one-click choice), `reason: "missing"` with the deleted `missing` paths, or no
reason when nothing usable was recorded. Catalog-only archive groups require a regular
provider transcript even when the legacy engine list omitted their group.
macOS launches fixed `/usr/bin/open` argv for `vscode`, `iterm2`, or `finder`;
no shell command or caller-supplied executable is accepted. Other platforms
expose `file-manager` using `shell.openPath`.

### Regular chat-popup IPC (`electron/chat-popup-main.js`)

The main workspace preload exposes
`window.claudeSessions.chatPopup.open({provider,slug,sessionId})`. Electron
accepts it only from the live workspace top frame, validates the canonical
bounded identity, and returns `{open:true,target}` after creating or focusing
that identity's regular window. The popup's dedicated lifecycle bridge exposes
`window.chatPopup.ready(target)`, `window.chatPopup.close()`, a closed
approval/question focus enum, and the bounded Continue bridge below, each bound
to the exact popup top frame and identity. A separate small `claudeSessions`
bridge exposes dictation microphone permission, Action macro permission help,
file reveal/viewer, HTML/Archmap and installed-document preview, plus native
clipboard read/write. Because the popup preload is sandboxed, clipboard calls
use `chat-popup:clipboard-read` / `chat-popup:clipboard-write`; Electron accepts
only a currently registered popup top frame and caps writes at 2,000,000
characters. HTML/file preview retains its canonical file/root restrictions and
sandboxed viewer. Terminal, browser, wallet and Live voice bridges are absent.
Composer settings/attachments use existing same-origin HTTP routes. Popup URLs contain only `cortexWindow=chat-popup`, provider,
slug, and session id; navigation is confined to the exact app origin/path and
HTTP(S) window-open/navigation attempts are handed to the external shell.

The separate private session-open host binds IPv4 loopback only. `POST /open`
requires its per-launch bearer, rejects Origin, enforces one 16-KiB JSON body and
accepts only `{provider,slug,sessionId,surface}`. `workspace` delegates to the
existing task-notification cold-open activation; `popup` delegates to the
one-window-per-identity controller. Only the coordinated Next process receives
`ELECTRON_SESSION_OPEN_URL/TOKEN`; no preload or provider process receives them.

For the low-quota Switch action, `window.chatPopup.continueTo(targetProvider,title)`
invokes `chat-popup:continue`. Electron accepts only a registered ready popup
top frame, a different canonical engine destination, and a title of at most 512
characters. Source provider/slug/sessionId come from the native window record,
never a caller-supplied identity. It emits `chat-popup:continue-requested` to
the workspace with `{requestId,source:{provider,slug,sessionId,title},targetProvider}`.
The workspace preload's `onContinueRequest(callback)` subscribes to that event;
`continueActive(requestId)` (`chat-popup:continue-active`) and
`resolveContinue(requestId,{ok,code?})` (`chat-popup:continue-result`) accept only
the live workspace top frame. The latter consumes an exact pending request once
and returns false for stale/foreign ids. Known error codes are switchFailed,
switchSourceBusy, switchSourceUnavailable and switchTargetUnavailable.

The coordinator revalidates target sign-in/quota, idle source runtime and exact
metadata cwd, calls the existing `prepareContinuation` attachment pipeline, and
checks the pending request/workspace navigation again before opening the draft.
`prepareContinuation` now accepts optional `{signal,cwd}`; existing callers keep
their unchanged default behavior. Success returns `{ok:true}`, focuses/restores
the workspace and closes only the source popup. Failure returns `{ok:false,code}`
and retains that popup. One pending request per popup deduplicates the same
destination, rejects a conflicting destination, times out after 60 seconds and
is cancelled by popup closure. IPC carries no transcript/file/credential bytes,
arbitrary route, cwd override or provider-send authority; the new draft still
requires the user to press Send. Older preloads lacking this optional bridge
keep the popup action disabled.

### `chatHud` Electron IPC (`electron/chat-hud-main.js`)

Main-window preload (`electron/preload.js`, `window.claudeSessions.chatHud`):

| Method | Purpose |
|---|---|
| `status()` | `{available, open, target}` |
| `open(identity)` | Opens/focuses/retargets the singleton HUD window. Accepts a durable session identity or a provider-only draft identity. Main-window sender only. |
| `close()` | Closes the HUD and restores the main window if the HUD hid it. |
| `onChanged(cb)` | Fires on open/close/retarget. |

HUD-window preload (`electron/chat-hud-preload.js`, `window.chatHud`), usable
only from the HUD's own top frame:

| Method | Purpose |
|---|---|
| `ready(identity)` | Reports the durable-session or provider-only draft bootstrap identity; shows the window and cancels the ready-timeout failsafe. |
| `setIgnoreMouse(ignore)` | Click-through toggle (`setIgnoreMouseEvents(ignore, {forward:true})`). |
| `moveBy(delta)` | Bounded drag delta. |
| `close()` | Same as the main bridge's `close()`. |
| `retarget(identity)` | HUD-sender-only switch to another validated local session; also adopts the durable identity returned by a draft's first turn. Same-provider targets use `onGoto`, cross-provider targets reload the validated HUD URL. |
| `onGoto(cb)` | Same-provider retarget without a reload. |
| `onCursor(cb)` | Linux-only converted cursor feed (`electron/chat-hud-cursor.js`), since Electron has no ignore-mouse-but-forward-move primitive on that platform. |

Identity is either `{provider, slug, sessionId}` for an existing session or
`{provider, draft: true}` for a new unsaved session, using one of the seven
canonical `EngineKind` values. The draft's first POST goes to
`/api/session/new`; its terminal `done` event supplies the durable identity and
the HUD retargets itself in place. `electron/chat-hud-url.js` is the single
source of truth for encoding/validating the identity into the HUD's
`?cortexWindow=chat-hud&…` URL. No
cwd, prompt, approval body, browser context, or token ever enters that URL,
the geometry file (`userData/chat-hud-state.json`, `{x,y,width,height}` only),
or Electron logs.

## Keep awake Electron bridge

The main-window preload exposes `window.claudeSessions.keepAwake`:

| Method | IPC channel | Purpose |
|---|---|---|
| `status()` | `keep-awake:status` | Returns `{enabled, active}`; `active` is true while main holds the power-save blocker. |
| `set({enabled})` | `keep-awake:set` | Persists the boolean opt-in and returns the new status. Any non-boolean `enabled` throws `KEEP_AWAKE_INVALID`. |

Only the current main workspace top frame on the app origin may invoke them
(`KEEP_AWAKE_FORBIDDEN` otherwise). While enabled, main reads the same
`GET /api/session/running` snapshot as the desktop pet; it treats any item whose
`state` is not `stopping` as running and keeps the last state across a failed
poll.

## Desktop pet Electron bridge

The desktop pet is Electron-only and always available in desktop builds. The
main-window preload exposes `window.claudeSessions.pet`:

| Method | Purpose |
|---|---|
| `status()` | Returns `{available, open, settings:{enabled,size,followPointer}}`. |
| `updateSettings(patch)` | Accepts only `enabled`, `size` (`small`, `medium`, `large`), and `followPointer`; creates/destroys/resizes the singleton window and returns status. |
| `resetPosition()` | Drops saved display geometry and moves the live window to the lower-right safe area of the display nearest the pointer. |
| `setActivity({activity, contextId?, outcome?})` | Sets `idle`, `running`, `review`, `waiting`, `success`, or `failed`. `contextId` is used only in process memory to distinguish a completion from a conversation switch; `outcome:'stopped'` suppresses the completion wave. |
| `onChanged(cb)` | Fires when settings or native window availability changes. |

Only the current main workspace top frame may invoke those methods. The pet's
own restricted preload exposes `window.cortexPet.ready()`,
`setIgnoreMouse(ignore)`, `beginDrag()`, `endDrag()`, `openMainWindow()`,
`onState(cb)`, and `onCursor(cb)`. The three press methods accept no caller
coordinates or workspace target: main validates the pet top-frame sender, reads
the global cursor itself, moves only the pet, and classifies a short press versus
a drag. `openMainWindow()` closes an open Chat HUD through its restore sequence,
then restores/focuses a hidden or minimized workspace or serially creates one
when it is absent. Main also refuses to disable click-through unless its
independently polled global cursor is currently inside the pet bounds. State events contain only
`{activity,followPointer,size,runningTasks,spriteVersionNumber:2,spritesheetUrl}`;
each running item is the bounded display shape
`{id,provider,label,state,startedAt}`. The ID is an ephemeral display-only UUID,
the label is a sanitized workspace basename or `Realtime voice`, and `state` is
`starting`, `running`, `steering`, or `stopping`. Cursor events contain
window-local `{x,y,inside}`. Neither preload offers arbitrary IPC.

Right-click/Control-click uses Electron's native `webContents` context-menu
event, owned by `electron/pet-context-menu.js`; it adds no preload method or
IPC channel. **Close Pet** invokes the controller's existing
`updateSettings({enabled:false})`, persists the disabled state, destroys only
the pet, and notifies workspace Settings and the View menu. The native menu
closes when the pet hides, moves, or closes. Capture and coordinate-action
hooks also dismiss it explicitly before proceeding, since a native menu may
extend outside the pet bounds and native hide events alone are insufficient.

`GET /api/session/running` is the read-only process-memory boundary between the
Next turn owner and the Electron overlay. It returns
`{running: RunningTurnDisplayItem[]}` in start order with `Cache-Control:
no-store`. The route and Electron sanitizer omit raw turn/control ids, session
ids, prompts, transcripts, absolute cwd values, approval payloads, and
credentials. Electron polls it only while the pet window is ready, renders at
most four rows plus an overflow count, and retains the last valid snapshot
during a brief Next reload.
The keep-awake controller is a second, independent poller (see “Keep awake
Electron bridge”).

`computer-control-main.js` retains the reserved
`chat_hud_prepare_capture`/`chat_hud_restore_capture` action names for wire
compatibility, but `electron/desktop-overlay-arbitration.js` now applies each
bracket and absolute-coordinate action to both the Chat HUD and desktop pet.

## CapForge manifest app and session MCP

CapForge is a signed manifest-driven app, not a Core product protocol. Its
`cortex-app.json` declares the on-demand `native` service, the launch window,
one `activation:"session"` stdio MCP and `approvals:request`. The app package
owns the native HTTP `/health`, `/open` and `/activate` endpoints, daemon
socket, CLI schema and all 15 MCP tools.

Cortex exposes no `/api/capforge/mcp` route and no CapForge IPC. The retained
session setting is a compatibility preference only: new/existing/realtime
routes validate that `installedSessionAppMcpAvailable("capforge", provider)`
is true and pass `capforge` through the generic `appMcps` list. The generic
engine injects the installed current/data directories, allocated service port,
permission mode, provider kind, host grant and current approval reference.

The app MCP performs runtime/CLI integrity checks, activates the native service,
enforces job and pagination grants, sanitizes output and calls
`POST /api/appstore/approvals` for every mutation. That generic route binds the
app host token to the active turn and always requests a one-operation decision;
a missing/finished turn denies. Provider-native MCP startup approval may still
appear separately in Default mode.

Store lifecycle uses the existing generic routes:

- `POST /api/appstore/install` for install/update/uninstall;
- `POST|GET /api/appstore/apps/capforge/launch` for native Open/poll;
- `GET /api/appstore/apps/capforge/update` for receipt/version/size;
- installed-app MCP discovery for all provider transports.

The v2.4.4 isolated proof observed `Installed`, `CapForge is open`, a real
Codex MCP transcript result, `Removed`, retained durable state, successful
reinstall and final cleanup. No production Cortex instance or state root was
used.

## Local Business and Direct-number Call Concierge foundation (disabled)

There is no renderer-facing general dial, arbitrary audio/device, or general
native-call IPC contract. The separately named macOS direct-target endpoint is
a final user-confirmed external-app handoff only; it is not a dial/connection
or audio contract. `POST /api/voice/realtime/start` rejects a bare
`{ "mode": "business-call" }` claim with HTTP `403` and
`{ "code": "business_call_attempt_required", "error": "Business-call realtime requires a coordinator-minted attempt capability." }`.
Only the private business-call client can pair that mode with the exact route,
`startAttemptId`, one-use header grant, and same loopback Origin minted by the
post-handoff coordinator path. A renderer, ordinary provider tool, or raw
Realtime client therefore cannot opt itself into the branch by naming it.

An installed Call Assistant grant does not alter that boundary. In a packaged
production process, an automatic direct call still requires the existing
production adapter/doctor and exact native Phone/audio readiness; the package
must not reject an otherwise ready call merely because `productionCallAudio` is
set.

`lib/local-concierge/business-realtime-attempt.ts` supplies the separate
host-only, process-memory bearer boundary used by the gated call relay. A
capability is random, one-use, and alive for at most 60 seconds; its consuming
host must prove the exact owner (`provider` plus canonical session), campaign,
attempt, canonical loopback origin, native-route digest, and installed-artifact
receipt digest. A mismatch retires the bearer, and Stop/teardown can revoke all
pending bearers for the exact attempt. It has no renderer route, provider MCP
tool, persistence, raw phone number, PCM, audio-device selector, or ability to
override the generic Realtime guard by itself. The two narrowly named Concierge
routes below never return that bearer: after exact external-handoff state they
only invoke a coordinator-owned adapter seam with the consumed lease and return
redacted muted-control state. A successful first adapter start may additionally
return one bounded opaque `mediaBootstrap`; no other read/retry/Stop response
returns it, and it is not a bearer, route, device, or receipt.

The Cortex driver's interface is four fixed Core Audio identities, not an
HTTP/IPC selector: `Cortex AI Voice` output feeds `Cortex Phone Mic` input, and
`Cortex Call Output` output feeds `Cortex Call Capture` input. The operator must
select `Cortex Phone Mic` as Phone's microphone and `Cortex Call Output` as
Phone's output. The private browser branch resolves the complementary
`Cortex Call Capture` input and `Cortex AI Voice` output by exact unique label;
the bootstrap never contains browser-profile device IDs. The normal driver
rejects I/O; release and development-live builds explicitly compile the same
two SPSC/epoch/shared-clock rings with bounded passive client registration and
one exact started I/O owner per endpoint. There is no endpoint to select a
Phone device or change a system default.

On Windows, `electron/local-concierge-windows-call-audio.js` is the separate
WASAPI/MMDevice proof. The default contract uses the four exact Cortex names;
the explicit development-only `voicemeeter-banana-development-v1` profile maps
`Voicemeeter Input`/`Out B1` to the AI-to-Phone-Link bus and `Voicemeeter AUX
Input`/`Out B2` to the Phone-Link-to-Cortex bus. The Electron-main route owns a
bounded lease across the Windows eConsole, eMultimedia, and eCommunications
default-device roles and restores each prior endpoint ID; those IDs never
cross the host or renderer contract. This covers Phone Link builds that bind
call audio to a different default role while the call surface still exposes no
per-app device picker. Unrelated physical, Bluetooth, or HDMI endpoints are
ignored, while duplicates or wrong directions fail closed. BlackHole is never
accepted on Windows. The
`electron/local-concierge-windows-phone-automation.js` bridge accepts only
fixed Phone Link AutomationIds, selects the reviewed Calls tab, waits for the
dialer controls, focuses the reviewed window, enters a sealed target through a
bounded pointer hold on the `Button0` plus alternate followed by virtual-key
digits, preserves the leading `+` in accumulator readback, and exposes only bounded
dial/connected/ended observations. The monitor searches only top-level windows
owned by the fixed `PhoneExperienceHost` process, allowing a separate Phone
Link call surface to be observed. It treats a visible reviewed End control as
ringing and requires that control plus a visible elapsed-time value in the same
window for connected proof. Its failure diagnostics use a fixed
allowlist for window activation, control focus, keypad, accumulator, and
Call-control failures; activation retries attach both the current foreground
and target Phone Link input queues, use bounded active/foreground activation
with a targeted fallback, and verify the exact foreground handle before any
key is sent. Hangup prioritizes a separate live-call Phone Link window when it
exists, rather than selecting the main dialer by its connectivity card.
Fixed-control focus readback is also fail-closed. Its PowerShell
child uses a hidden PowerShell window rather than
the Windows no-console process flag, because that flag blocks UWP foreground
activation. Raw UIA labels and input digits never cross the bridge.
The VoiceMeeter engine path first settles the Remote API parameter cache with
bounded clean dirty-state polls, then requires exact B1/B2 parameter readback.
Windows reports the macOS Accessibility row as `not_applicable`; the automated
readiness validators accept that status only for this row and still require
every other automated row to be `pass`. These are
development proofs, not evidence of a signed Cortex driver, a real connected
call, or bidirectional physical audio; the checked-in
`native/windows-call-audio-driver/` directory remains a contract scaffold.

The Windows preload exposes the zero-argument
`checkLocalConciergeWindowsPhoneAutomation()` diagnostic only on Windows. Its
IPC handler returns bounded `{ ok, currentCall, state, keypad, connectedCard,
accumulatorEmpty }` and strips UIA labels, trees, endpoint IDs, accumulator
text, and targets. The native host itself owns the actual dial, monitor,
hangup, VoiceMeeter, and default-device lease calls.

Packaged macOS has one separate optional setup bridge,
`window.claudeSessions.localConciergeCallAudio`, only when the preload is itself
running in a packaged macOS app. `status()` and `openInstaller()` map to
`local-concierge-call-audio:status` and
`local-concierge-call-audio:open-installer`. Electron accepts only the exact
Cortex main top frame. It validates the app-signed release manifest and package
resource, and `openInstaller()` can open only that fixed hash-matched `.pkg`
through macOS. It accepts no renderer path, URL, package bytes, identity,
argument, shell command, or device selector; it does not install silently,
elevate, reload Core Audio, select Phone devices, or claim readiness. The stable
states are `unavailable`, `install_required`, `restart_required`, `ready`, and
`blocked`. `install_required` opens the fixed installer for first setup;
`restart_required` may also reopen that same fixed installer for an explicit
version update or repair. Before reporting `ready`, the bridge compares the
fixed installed driver version/build with the app-signed manifest, then
requires the four exact endpoint records from the
fixed doctor. An absent or older release therefore remains `restart_required`.
`ready` and fail-closed `blocked` never open it. A
complete signed package/manifest/digest/fixed-doctor resource set
fills only absent root/renderer-bridge/direct/assisted/macOS-handoff/business-Realtime
process flags before packaged Next starts; an explicit operator value,
including `0`, is never overwritten. Development and non-macOS builds do not
register these IPC handlers.

Production Realtime readiness is not an IPC assertion. The host loads a pinned
manifest and its exact-byte SHA-256 from the signed application resource tree, uses only fixed
commands and `/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver`, and requires
exact signature/Team/version/receipt/hashes plus four exact CoreAudio
name/UID/direction records. The bounded native evidence schema accepts no
requested path or device. The packaged IPC status runs the fixed app-owned
doctor and reports ready only for all four exact 48 kHz stereo virtual
endpoints, but that is advisory; Next repeats the complete production doctor as
the authorization boundary. Failure or extra/missing/third-party endpoints
leaves the production adapter absent. The production adapter repeats this
doctor during prepare and immediately before minting renderer media, so startup
evidence cannot authorize a later changed driver/receipt/device set.

For development only, the host defaults to the closed
`blackhole-dual-development-v1` profile. Its bootstrap resolves exact
`BlackHole 16ch` as Chromium input and exact `BlackHole 2ch` as Chromium output;
Phone must use the inverse sides (output 16ch, microphone 2ch). No renderer can
supply those labels or device IDs, and this profile is rejected by production.
The unfinished `cortex-driver-v1` route remains an explicit development-only
alternative.

`native/macos-call-audio-helper` is also not a renderer or HTTP interface. It is
an Electron-parent stdio child with a per-spawn 32-byte secret, HMAC-bound
session, bounded exact-key NDJSON, and only `probe`, `self_test`, `prepare`,
`connect`, `mute`, and `teardown` operations. Its default build imports no Core
Audio activation symbols and `connect` replies `media_relay_unavailable`. A
separately compiled `CORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE` build contains a
fixed-Phone process tap, private aggregate, and IOProc implementation; its plan
command activates nothing, while authenticated stdio activation additionally
requires `CORTEX_CALL_AUDIO_LIVE_CAPTURE=1`. It accepts no caller-selected
process, device, route, or PCM and is a fallback, not part of the preferred
four-device path. Neither build changes Phone/FaceTime settings or establishes
Realtime by itself.

When both `CORTEX_LOCAL_CONCIERGE_ENABLED=1` and the legacy-named
`CORTEX_LOCAL_CONCIERGE_UI=1` renderer-bridge gate are set, a narrow
owner-bound loopback renderer surface is available for the nonvisual automatic
call supervisor and retained compatibility routes. It is not a general
same-origin API and does not mount a visible Concierge panel or form:
every route requires exact `x-cortex-local-concierge-ui: 1`, and the request URL
origin must be an `http` loopback alias on the same port as the `Host` origin.
`localhost`, `127.0.0.1`, and `[::1]` are compatible spellings for this local
server; non-loopback hosts, credentials, paths, and port changes remain
denied. Mutations also require a matching loopback `Origin` under the same
alias/port rule; a cross-origin fetch site or missing custom header is denied
before a body is read. Mutation bodies require `application/json`, are capped at 16 KiB, reject
duplicate JSON keys, and have exact shapes: `{}` for discovery, Stop, a
direct-target proposal request, the final macOS Phone handoff, explicit
post-connection manual AI start, automatic pre-answer AI start, content-free
first-callee-speech acknowledgement, automatic-call completion, automatic
media-start watchdog cleanup, and AI takeover/stop;
`{ "proposalId" }` for call-proposal review;
or the narrowly scoped direct-target shape
`{ "phoneNumber": "+<8-15 digits>", "purpose": "<1-280 bounded characters>" }`.

The renderer routes are internal/compatibility routes, not a user-facing
Concierge workflow: `GET /api/local-concierge/readiness`, the no-selector
process-local `GET /api/local-concierge/business-realtime/pending`, campaign list and
read, the tightly scoped `GET .../direct-review`, sanitized event read,
`POST .../search`, `POST .../approve-call`,
`POST .../open-macos-phone`, `POST .../start-ai-after-call-connected`,
`POST .../start-ai-before-answer`, `POST .../acknowledge-callee-speech`,
`POST .../report-media-state`, `POST .../fail-auto-ai-start`, `POST .../complete-auto-call`, `POST .../stop-ai`, and `POST .../stop`. Campaign reads require one
exact provider/session owner query and never return another session's campaign.
The browser DTO repeats the public
projection but is stricter for attempts: phone values are masked, while raw
phone values, phone hashes, `providerPlaceId`, the durable owner `sessionId`,
and attempt facts or summaries are absent. `approve-call` sends only the exact
pending proposal ID; the server creates click-bound approval evidence and its
digest, rather than accepting model text, user text, or a generic approval.
That evidence may make a reviewed authority visible, but it remains inert:
there is no renderer general start, dial, commit, device, or audio route. The
chat-originated automatic path does not use renderer-supplied authority or call
parameters.

The sole renderer creation exception is the retained, separately gated
direct-target compatibility route: with root, the renderer bridge, and
`CORTEX_LOCAL_CONCIERGE_DIRECT_CALL=1`,
`POST /api/local-concierge/direct-call?provider=<EngineKind>&sessionId=<id>`
accepts exactly the bounded number/purpose shape above and creates one inert,
owner-bound `direct_number` candidate. It returns only the privacy-projected
campaign, never the submitted number or purpose. `POST
/api/local-concierge/campaigns/<id>/request-call-authority` accepts exact `{}`
only for that single staged direct target and creates a legacy compatibility
pending proposal; it does not mint authority or place a call. The existing exact
`approve-call` click is still required after that separate proposal action.
The raw number and purpose are process-memory-only and absent from MCP,
plaintext native inputs, snapshots, events, and ordinary renderer responses.
The one narrow exception is `GET
/api/local-concierge/campaigns/<id>/direct-review`: an explicit exact-owner,
header-gated compatibility request can receive
`{ review: { phoneNumber, purpose } }` with `Cache-Control: no-store`, only
while the live direct target remains
reviewable in coordinator memory. That response is not a campaign DTO and is
never written to an event, cache, transcript, provider payload, or durable
state; for a typed command, `purpose` is the bounded command with its embedded
number redacted. Restart recovery invalidates the direct target. The domain repeats
validation and rejects form-submitted purposes involving
emergency/regulated services, credentials, payment, identity material, URLs, or
additional phone-like values. Renderer discovery additionally requires
`CORTEX_LOCAL_CONCIERGE_PLACES_SEARCH=1` and remains discovery, not availability
or booking proof.

The final direct-target compatibility exception is
`POST /api/local-concierge/campaigns/<id>/open-macos-phone` with the normal
exact owner query and exact `{}` body. It is available only on macOS Electron
when the root, renderer-bridge, direct-call, assisted-dial, and
`CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF=1` gates are explicit (and in
development, `CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF=1` is also explicit).
It revalidates the exact approved single-candidate authority and direct target;
it accepts neither number, URI, purpose, free text, model decision, nor a native
command from the renderer. It returns the privacy-projected campaign only.
Before crossing the native host, the server persists an opaque pending attempt
and seals the target under a 60-second-or-shorter, one-use capability. Success
sets campaign status `handoff_dispatched` and attempt disposition
`external_handoff_dispatched`, meaning only
`external_handoff_requested`: Electron dispatched a request for macOS's
Phone/Continuity `tel:` surface. It does not mean that the surface appeared,
that dialing/ringing/connection/answer/end occurred, or that Realtime has call
audio. A blocked preflight preserves the reviewed
authority; any post-dispatch ambiguity moves the campaign to recovery and
requires a new review rather than a retry.

The development-only typed-turn path is separate from the retained
`open-macos-phone` compatibility route.
`call_direct_number_from_user_message` has an exact empty input schema and the
host, not the provider, chooses its only private automatic intent. It accepts
only deterministic reviewed English, Vietnamese, French, German, or Spanish
one-message grammars with exactly one E.164 number, a profile-positive call
verb, and a bounded purpose marker. It creates the direct campaign, persists
one-message authority, then schedules the automated start in a host-owned
background task. Its prompt result is
`{ campaign, cursor, start: { state: "scheduled" } }`; it does not await the
native lifecycle that may run for up to 75 seconds. The provider follows the
returned campaign id/cursor with `wait_for_campaign`. That long poll remains
capped at 25 seconds, while the child gives its authenticated HTTP exchange a
35-second envelope so maximum waits still have parsing/serialization headroom.
The background task is not bound to the HTTP request signal, because a provider
disconnect is not Stop.

Unsupported, ambiguous, mixed-language, negative, declining, broad, or
repeated-number text yields no direct intent. The host rejects the tool action
without staging a target or proposal; it returns no `review.state` fallback
because the product has no review UI. The MCP child never sees or supplies the
number, purpose, authority id, native id, or intent choice. A failed background
start on an accepted automatic lane is persisted as recovery-required with
revoked authority and sanitized diagnostics; it is never only a rejected
in-memory promise.

The call becomes `running` only after an exact matching `connected` observation;
ended-before-connect becomes a bounded terminal no-answer result, while
ambiguous state is recovery-required and cannot be retried from the old target.

The manual post-handoff AI control is
`POST /api/local-concierge/campaigns/<id>/start-ai-after-call-connected`; it
hardcodes `manual_connected`. Automatic calls use the separate
`POST /api/local-concierge/campaigns/<id>/start-ai-before-answer`, which
hardcodes `automatic_preanswer` and is eligible only for the exact private
automatic dial scope. The renderer cannot select either mode.
It needs every direct/macOS-handoff gate plus the independent
`CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME=1` gate, normal exact
owner/loopback/Origin validation, and exact `{}`. The development adapter also
needs non-production macOS plus `CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO=1`.
Production has a distinct Cortex-only adapter and requires a fresh successful
signed-resource/installed-driver doctor in addition to the production policy
gates; a development profile or flag cannot satisfy it. Its manual **Call
connected — start AI** click is the user's acknowledgement that they personally
connected the external call. For an automatic call, the pre-answer route is
invoked in the background after the exact native dial is accepted; no form or
click is required. The coordinator re-derives one exact
`direct_number` candidate, consumed authority, and
`external_handoff_dispatched` attempt server-side, then can hand an opaque
one-use lease and the separately process-memory-only validated direct-purpose
`callBrief` to a host-only adapter. The raw phone target was discarded at the
handoff; recovery, campaign Stop, and AI takeover delete the brief. It returns
only privacy-projected campaign data plus `{ state, canStart, canStop, muted }`;
no purpose, attempt id, bearer, route,
device, or unmute is returned. Only a successful first adapter start may add a
bounded opaque `mediaBootstrap`; it is not persisted or replayed by status,
repeat, or Stop. Every adapter reports `muted: true` before returning that
bootstrap. The private renderer client then resolves the exact pair for its
closed host-selected profile (`Cortex Call Capture` / `Cortex AI Voice`, the
development-only BlackHole pair, or the explicit Voicemeeter `Out B2` /
`Input` pair), opens/binds only those exact devices, and
starts WebRTC with both directions muted. The closed host profile then selects
the platform behavior. macOS enables inbound capture but keeps the exact GPT
output sink muted. Normal Codex Realtime V3 VAD creates the response; the
renderer invokes `POST
/api/local-concierge/campaigns/<id>/acknowledge-callee-speech` only when the
content-free raw V3 `oai-events` `turn.done` user-turn edge occurs, then
releases the macOS sink after the exact `{}` acknowledgement. The
acknowledgement returns only
projected campaign and call-audio status; it accepts and returns no transcript,
purpose, or speech content. If that V3 edge is absent, the renderer may release
the sealed sink after its bounded resilience delay, but it does not call this
route or persist/claim callee speech. Windows instead releases the Voicemeeter
sink after native connection proof and sends the fixed server-owned opening;
its later first-callee edge is observational only. Any missing/ambiguous/changed device,
permission failure, or missing `setSinkId` support fails closed without physical
microphone/default-speaker fallback. The handoff itself never starts or unmutes
AI.

The Windows renderer also reports the content-free media lifecycle through
`POST /api/local-concierge/campaigns/<id>/report-media-state` with exactly one
of `media_connected`, `audio_active`, or `output_energy`. These reports are
owner-bound, transient, and never carry PCM, transcript, device, target, or
call-control data. macOS does not send these Windows lifecycle reports.
`audio_active`/`output_energy` may project the call-audio
state as active, but output energy is measured before the physical VoiceMeeter
or Phone Link sink and is not acoustic-delivery proof.

`POST /api/voice/realtime/call-media-diagnostic` is a renderer-to-local-host
diagnostic seam for the active isolated business session only. It accepts a
matching opaque session handle and `startAttemptId` plus one allowlisted,
content-free stage and optional elapsed/capture-track booleans. The allowlist
also includes remote-track attachment and output-unmuted. The Windows sealed
profile additionally emits opening-request success/failure edges, inbound
WebRTC audio, and model-output energy. That Windows output-only sampling starts
when the exact call sink is unmuted and does not wait for caller capture to be
enabled; the resulting proof may therefore release the separate inbound mute
gate. macOS retains the original capture-side
diagnostics and does not run those output-energy observations. It writes
only the resulting capture-state, outbound/inbound WebRTC, capture/model-energy,
or renderer/device/peer lifecycle fact to
`logs/install-voice-realtime.log`; it accepts no audio, transcript, target,
device, campaign, or call-state data and cannot control media,
acknowledgement, completion, or hangup.
The same local log records a bounded host/remote class when the isolated speech
session closes; its renderer event invokes the established fail-closed
media/native-hangup path unless a completed-call event has already begun
settling.

Supervisor startup failure presentation is platform-bound. Only a pending
`phonePlatform: "windows"` scope may publish the coarse
`permission_required` notice and render the Windows microphone/setup popup;
macOS keeps the `origin/main` nonvisual failure presentation. The notice carries
no native diagnostic detail, device label, target, or call authority.

`POST /api/local-concierge/campaigns/<id>/complete-auto-call` accepts exact `{}`
under the same owner/loopback/Origin boundary and no renderer-supplied result.
It is an idempotent compatibility/recovery entry: normal completion no longer
depends on a renderer request. The server-held Realtime session that accepted
the isolated result tool waits the bounded goodbye tail, then calls this same
owner/campaign/attempt completion logic directly. The renderer receives the
result event only to mute/destroy local media. In every entry, Cortex reads the
agent-recorded bounded summary, stops matching media, invokes native hangup for
the exact opaque operation, and requires terminal `ended` evidence before it
re-reads the latest campaign revision and persists a confirmed/exhausted
disposition. Only that successful durable write discards the process-local
result. A progress event written during native hangup therefore cannot erase
the voice-to-text result; a failed hangup or failed write leaves it available
for bounded retry and never reports completed.

`POST /api/local-concierge/campaigns/<id>/stop-ai` accepts exact `{}` under the
same owner/loopback/Origin boundary and stops only the matching Cortex-owned
adapter session for takeover. It intentionally remains callable if the start
feature flag is later disabled. It never hangs up, automates, or claims to
observe the system Phone/FaceTime call.

The provider-side concierge ownership route is private to the short-lived stdio child:
`POST /api/local-concierge/mcp`. It requires exact
`x-cortex-local-concierge-token` and
`x-cortex-local-concierge-mcp-request-id` headers plus a bounded
`application/json` `{ tool, arguments }` envelope. The route validates the
opaque provider/session/turn/origin capability **before** reading request
bytes, rejects duplicate keys and unknown schema fields, and derives a
10-minute per-capability/request-id/tool idempotency key internally. It returns
only bounded `{ ok, result }` or `{ ok:false, code, error }` JSON; an absent,
expired, cross-origin, or cross-session capability is denied. It is not a
renderer credential or generic same-origin API. A later same-session turn may
reattach only a coordinator-owned durable campaign through a read/Stop action.
No response exposes the durable owner session identifier, phone number, or
phone fingerprint, except the separately header-gated, owner-bound, no-store
`direct-review` compatibility read while its live target remains reviewable. A
direct-number campaign may be read or stopped for its owner. Retained
direct-target routes are renderer-internal compatibility only. The empty-argument
direct-call tool has only the supported automatic outcome described above; all
target, evidence, authority, native inputs, and intent selection come from the
host capability rather than the tool body.

`create_campaign` accepts only the reviewed hotel/restaurant structural subset.
It rejects caller/guest identity, callbacks/full phone numbers, generic or
service prompts, URLs, native selectors, commands, and free-form endpoints.
`decide_commit` always returns the explicit-user-evidence requirement: neither
the model nor this route can manufacture a later call/commit decision. The
current general `start_campaign` path is deliberately fail-closed as
`local_concierge_native_not_certified`; it cannot cause a physical dial. The
separately gated renderer `open-macos-phone` route only asks macOS for an
external `tel:` handoff and does not claim that a physical call was dialed or
connected.

When the root and `CORTEX_LOCAL_CONCIERGE_MCP=1` flags are explicitly enabled,
the normal typed-session route can attach one private stdio MCP child to an
eligible seven-provider turn. The child sees only its loopback origin and an
opaque turn capability. The registered MCP tools are exactly:

`call_direct_number_from_user_message`, `create_campaign`, `get_campaign`, `search_candidates`,
`request_call_authority`, `start_campaign`, `get_commit_decision`,
`decide_commit`, `stop_campaign`, and `wait_for_campaign`.

Every MCP input has a fixed schema with no number, URI, device, selector,
prompt, command, caller identity, or payment field. Capability validation is
host-side and binds a random token to provider, session, turn, loopback origin,
and user-message digest. It records a host-derived deterministic automatic-intent
assessment for English, Vietnamese, French, German, or Spanish only; unmatched
text retains no direct target or review candidate. Campaign grants are separately
scoped and a first-turn draft must be rebound to its canonical session. The
assessment is not public authority. The tools can park or read a bounded
workflow but cannot turn ordinary approval, a model assertion, a search result,
or availability into call, reservation, payment, or changed-term authority.

The JavaScript native protocol is an internal Electron-main-only contract, not
a preload API. Electron hosts its fixed `127.0.0.1` paths (`readiness`,
`self-test`, `status`, `dial`, `handoff`, `hangup`, `reconcile`) behind a per-launch
`x-cortex-local-concierge-host-token` passed only to its local Next child. The
ordinary host is a non-development packaged root-plus-assisted-dial surface with
an unsupported default adapter. The distinct macOS handoff adapter additionally
requires root, renderer-bridge, direct-call, assisted-dial, and macOS-handoff
flags (plus the
development handoff gate in dev), and receives a private target-sealing key.
The host accepts only opaque `{ operationId, campaignId, attemptId, candidateId
}` scope plus an opaque sealed capability, requires a strict monotonic evidence
sequence, and supports a one-operation controller. The dedicated manual `handoff`
operation can only produce terminal `handoff_dispatched` with
`external_handoff_requested`; it must be inactive and non-blocking because the
external app now owns any call. No physical target, phone number, native app,
URI, AppleScript, accessibility selector, microphone, audio route, or capture
input is accepted by the HTTP contract. The separately gated development
adapter resolves its fixed Phone accessibility logic, fixed BlackHole names,
and fixed-path `SwitchAudioSource` system-default lease inside Electron; none
are HTTP fields. Values that look like a phone number are
rejected even when supplied in an ostensibly opaque operation or candidate
identifier, and a `purpose` field is not part of the native schema. The manual
macOS adapter leaves ordinary `dialMode` disabled / `readyForDial:false`; its
manual-handoff readiness considers only supported OS, adapter contract, and
Phone-app presence. The automated development adapter advertises
`dialMode:automated` only after an allowlisted adapter/app/OS tuple, fresh probe,
exact Phone search control, exact BlackHole input/output inventory, both
section-specific Phone **Use System Setting** checkmarks, and idle state. The
fixed JXA program must invoke the exact one-result Call control's semantic
`AXPress` action before it can report dialing; a generic no-throw accessibility
click is not dial evidence. Before
Phone probing or any sealed-target/system-default action, readiness first runs
the fixed no-argument/read-only Wi-Fi radio probe; an exact off, missing,
ambiguous, or command-failure result maps only to
`connectivity_unavailable/restore_connectivity`. It reads neither SSID nor
handset/account state and does not claim iPhone relay availability. Readiness
then executes the fixed Electron-main-owned Chromium media proof in the live,
fully loaded main renderer at exact `APP_URL`. Main first acquires the shared
system-audio lease, snapshots input, default output, and macOS system output,
sets/read-backs exact input `BlackHole 2ch` plus both output selectors to
`BlackHole 16ch`, and revalidates that renderer. If
the unique exact labels are
not initially visible, it may open only the current Chromium `default` audio
input with processing disabled, re-enumerate while that single track is active,
and require its special `deviceId: "default"` plus nonempty group ID to equal
the group on both the unique default-input alias and unique real `BlackHole
2ch` row before stopping it. Real Chromium rows may use only the exact bare or
` (Virtual)`-suffixed canonical label; pseudo-default, partial, and duplicate
rows are rejected. A mismatched device binding,
permission failure, or a still missing/ambiguous pair fails closed.
It then opens exact `BlackHole 16ch` capture with processing disabled and
attaches an in-memory analyser. Only after that exact capture/analyser is live
can its zero-argument trusted-top-frame bridge ask Electron main to play the
fixed native system tone through the leased `BlackHole 16ch`
default/system-output route. The renderer creates no source audio or loopback
sink and requires a non-flat capture frame before stopping capture. It selects
exact `BlackHole 2ch` on a no-source/no-play sink and restores the default sink. With those proof
streams stopped and the temporary route lease still
owned, a fixed no-argument native guard checks the exact BlackHole UIDs plus
public CoreAudio process/device running state. Any competing BH2/BH16 client is
reduced to `audio_route_in_use/close_audio_apps`; PID and bundle diagnostics do
not cross the native boundary. It accepts no HTTP input; its only preload bridge
is the zero-argument, in-flight, trusted-top-frame `captureReady()` signal. It returns
only `{ ready, phase }` with the allowlisted `renderer`, `guard`, `contention`, `route`, `devices`, `permission`, `input`, `output`,
`capture`, `signal`, `sink`, `restore`, or `ready` phase. Before returning,
main restores and reads back the captured selectors; prepare failure is `route`, restore
failure is `restore`, and either blocks before Phone is activated. Concurrent
calls share the same in-flight proof. Preflight and Phone automation receive
the same main-owned route instance with a 1,500 ms bound per fixed helper
command; the automated controller's probe and hangup envelopes are 60 seconds.
Before any number/Call action, the dial
adapter separately captures input, normal default output, and macOS system
output in memory, sets and reads back exact `BlackHole 2ch` input plus
`BlackHole 16ch` for both output selectors, then restores and verifies the
prior selectors on every terminal/pre-call cleanup
path. Prepare reserves the process-global route before its first asynchronous
snapshot command; concurrent prepare is busy, `hasActiveLease()` includes that
preparing interval, and `restoreActive()` waits for the same preparation before
restoring its lease. No request can provide an executable, audio device, or saved default.
Its observations can drive only the fixed dial/status/hangup state machine.
One successful native readiness response also arms one in-memory, five-second,
single-use receipt. The immediately following `dial` consumes it; no second
Chromium/Phone probe is performed, and a missing/expired/consumed receipt
forces a fresh probe. The matching native Keypad runner keeps a separate local
one-use idle receipt only through route preparation, then rechecks the primary
NotificationCenter banner and direct semantic End controls before it binds a
number; it repeats the full call-surface proof if that receipt is absent or
expired. Handoff, self-test, and disposal clear the controller receipt.
Every `blocked` or `unknown` adapter observation must include one allowlisted
`{ code, action }` blocker; a missing or malformed blocker becomes
`adapter_observation_invalid`. Once native action may have started, ambiguity
keeps the single operation active with `blocksNewCalls:true`: there is no retry
or redial. The adapter retains the exact opaque operation scope so bounded
cleanup can request semantic Phone hangup, and only a valid `ended` /
`idle_observed` result releases the interlock. `reconcile` accepts only that
four-field scope, is limited to an active native-touched `unknown`, `ending`,
or `blocked` operation, and repeats cleanup without dialing; a healthy active
call is rejected with the interlock intact. `connected` needs the semantic End
Call control plus a timer in one bounded Phone snapshot, or the paired
elapsed-time and call-kind signals from one bounded NotificationCenter banner.
Windows automatic readiness adds allowlisted `windows_call_audio_*` blockers
for missing explicit profile configuration and VoiceMeeter engine/bus/route
failures. The profile blocker includes the fixed environment remediation in
the coordinator's bounded refusal summary; these reasons never authorize a
dial and never expose endpoint IDs or native diagnostics.
The primary NotificationCenter End control is a hangup-only selector because it
is also visible while an outgoing call rings; a Recents row timestamp is never
connection evidence, and timer text by itself is never
active-call evidence. Hangup closes any open Phone menu, then first
checks the reviewed Phone and NotificationCenter windows' role-scoped semantic
End controls before any NotificationCenter tree crawl. It may return `ended`
only after that cleanup pressed the exact control followed by continuous idle.
When the proved primary NotificationCenter banner has no direct button, it
materializes its reviewed `entireContents()` list once and checks only the
small measured End-control neighbourhood; each candidate still requires visible
enabled End semantics and exactly one `AXPress`, otherwise the bounded
NotificationCenter/FaceTime fallback remains in force. A primary-banner action
uses continuous absence of that same primary banner; an action from another
surface uses the broader all-window proof. On the explicit
non-production FaceTime-owner fallback, a verified live NotificationCenter
banner records a redacted control shape and may quit FaceTime only after those
semantic checks miss and only when FaceTime is running; it still requires the
same continuous-idle proof. A cleanup snapshot that cannot establish either
allowed path is `hangup_unverified`; it retains the audio lease and interlock.

For the automatic development adapter, Electron supplies an internal fixed
strategy, not a renderer or HTTP parameter. The default `keypad` strategy uses
the reviewed fixed Phone 26 Keypad AX surface: it opens or reuses only an empty
direct-number field, writes only the leading `+`, presses every remaining E.164
digit through exact Keypad `AXPress` controls, verifies the exact echo, and
invokes exactly one semantic Call `AXPress`; it performs no Contact or Recents search. The explicit
`tel` strategy calls target-free `prepareForExternalDial` first; only a `ready`
result retains the shared route lease and permits exactly one sealed
`tel:<canonical E.164>` dispatch. That dispatch reports
`dialing`/`dial_requested` only, and the separate monitor is the only source of
`connected` or `ended`. A rejected or ambiguous `tel:` dispatch keeps the
operation active for cleanup and must never auto-retry through the other
strategy. With the explicit press-only profile,
the post-Call acceptance is a 500 ms settle and its pre-answer monitor checks
only the shallow NotificationCenter banner, not Phone's accessibility tree.

## HTTP route catalog

This is the current public-in-process route surface. Dynamic path segments appear in brackets.

### Core app and local sessions

#### Host quit HTTP

- `POST /api/host/quit` requires the launch-only `x-cortex-host-quit-token`
  header (`ELECTRON_HOST_QUIT_TOKEN`, minted by Electron main or seeded by
  `scripts/electron-dev.js`; no preload receives it). Electron calls it from
  `before-quit`; it stops every Codex daemon turn through the Stop path,
  terminates app-servers held for background terminals
  (`lib/engines/codex-held-threads.ts`), releases held Claude sessions, and
  stops Builder development apps (`stopAllDevelopRunsForQuit` in
  `lib/builder/develop-run.ts`, run alongside the rest; afterwards a start is
  refused), including a recorded tree whose owning Cortex is gone. It returns
  `{ interruptedDaemonTurns, releasedHeldThreads, stoppedDevelopRuns }`. Other
  requests get `403`.

#### Chat lock HTTP and Electron IPC

- `GET /api/chat-lock/status` returns sanitized lock rows only: opaque id,
  provider/scope/state/protection level/count, timeout and Touch ID availability.
  Exact targets appear only while that policy has an authenticated in-memory
  read lease.
- `GET|POST /api/chat-lock/private` requires the launch-only
  `x-cortex-chat-lock-token` header. Electron uses it for key material and the
  closed actions `create`, `unlock`, `lock`, `lock-all`, `recover`, `remove` and
  destructive encrypted deletion. Renderer/browser requests cannot mint it.
- Preload exposes `claudeSessions.chatLock` with `status`, `capabilities`,
  `create`, PIN/Touch-ID unlock, `lockNow`, `remove`, `deleteEncrypted`,
  `setFocused` and `onChanged`. Main validates the exact workspace top frame;
  no generic crypto/path/HTTP primitive crosses IPC.

Protected session GET/POST routes retain their existing payloads. Sealed access
fails with `423 chat_locked`; an unlocked `chatLock=1` read bypasses Codex worker
paging and returns the normalized encrypted snapshot through the legacy JSON
shape. Existing-session sends are transparently materialized and resealed by the
outer engine decorator.

| Route | Methods | Responsibility |
|---|---|---|
| `/api/about` | GET | Version and application metadata; `name` is the profile's in-app `marketingName`, while `packageName` remains the package identity. |
| `/api/session/[slug]/[sessionId]/external-runtime` | GET, POST | Local macOS Claude Desktop observation/control; exact Desktop/CLI identity, hook-answered tool permissions, native read-only dialogs and receipt-bound Stop. Separate from Cortex-owned turn controls. |
| `/api/external-session/claude-desktop/{permission,hook}` | POST; GET, POST | Claude Desktop `PermissionRequest`/`PostToolUse` hook receiver (per-launch bearer) and its About-page install switch (same-origin). |
| `/api/status` | GET | Local runtime and dependency status. Its public `settings.installedProducts` projection removes stale Builder, Dopamine, Crucix and Call Assistant flags unless their product-owned install evidence still exists; the read does not rewrite settings. `capforgeAvailable` is true only when the signed CapForge install and its manifest-bound MCP server are both present. |
| `/api/observability/health` | GET | Content-free Next liveness probe, restricted to the launch-token-authenticated Electron host; Origin-bearing requests are rejected. |
| `/api/settings` | GET, PATCH | Read or partially update persistent settings. |
| `/api/messengers/contact-space` | GET, PATCH, POST, PUT | Account-scoped auto-reply folders. Existing persona/open/prepare operations accept a bounded WhatsApp `accountId` (Telegram is unchanged). WhatsApp PATCH additionally accepts the mutually exclusive `select_conversation` (`accountId,key,provider,sessionId`, plus optional `expectedSessionId`) and `new_conversation` (`accountId,key,provider`) actions. Provider is Claude, Codex, Grok, Antigravity, or Muse subscription (`meta`); exact provider cwd/contact ownership is checked, mixed mutation bodies are rejected, an optional expected session fences a stale picker, and an active contact turn returns 409. New conversation persists the selected provider with `sessionId:null`. GET with `provider` + `sessionId` returns bounded WhatsApp contact ownership for the existing session-header control; GET with `view=conversations`, `key` and the selected provider returns at most 50 path-free same-contact candidates for the lazy picker. No renderer path is accepted; same-origin only. |
| `/api/prompt-suggestion` | POST, DELETE | Body `{provider: 'claude'|'codex', sessionId}`. POST waits (Claude up to 20 s, Codex up to 35 s) for the predicted next message of the session's last finished turn and consumes it: `{suggestion: string|null, enabled}`. Closing the request or DELETE cancels a suggestion still being made (Codex `thread/sample/cancel`). |
| `/api/projects` | GET | Discover project/session groups. |
| `/api/projects/[slug]` | GET, DELETE | Resolve a project working directory for a new session, or delete its conversations after explicit confirmation. |
| `/api/projects/[slug]/name` | PUT | Set or reset a provider-scoped project display name without renaming provider storage. |
| `/api/session-catalog` | GET | Read a generation-bound, cursor-paged session metadata snapshot while legacy project consumers keep `/api/projects`. |
| `/api/session-catalog/resolve` | POST | Resolve at most 200 visible metadata-only session identities for pinned/active sidebar overlays. |
| `/api/project-pins` | PUT | Pin or unpin one visible local project in Cortex-owned display state. |
| `/api/project-tags` | GET, POST, PATCH, DELETE | Read and edit the sidebar tag list, with each tag's folder count. |
| `/api/project-tags/assignments` | POST, PUT | Read the given folders' tag and color, or change one folder's. |
| `/api/session/[slug]/[sessionId]/rewind` | POST | Rewind a Claude, Codex or Meta session in place to before a selected user message. |
| `/api/session/[slug]/[sessionId]/side-chat` | POST, PATCH, DELETE | Start (or restart), update model/effort of, or stop the session's read-only side chat. |
| `/api/session/[slug]/[sessionId]/side-chat/message` | POST | One side chat turn as an NDJSON stream of side chat events. |
| `/api/session/[slug]/[sessionId]/side-chat/interrupt` | POST | Interrupt the side chat's current reply. |
| `/api/session-side-chat` | GET, PUT | Agent side chat feed for the workspace; report the shown session. |
| `/api/session-side-chat/mcp` | POST | Cortex MCP `side_chat_*` tools (active authorized turn only). |
| `/api/messenger-tools/mcp` | POST | Cortex MCP messenger tools: WhatsApp/Telegram auto-reply, Cortex Reflex and Accountant setup (active authorized turn only; see “Messenger MCP tools”). |
| `/api/session/[slug]/[sessionId]/feedback` | POST | Send a feedback report, optionally with this session's transcript, to the team's Slack through thisiscortex. |
| `/api/session-forks` | POST | Prepare an immutable portable fork draft from a server-resolved completed parent. |
| `/api/session-forks/[forkId]` | GET | Read durable ready/adopted fork state for relaunch reconciliation. |
| `/api/session-forks/[forkId]/history` | GET | Read a bounded portable inherited-history range. |
| `/api/session-forks/[forkId]/first-send-capability` | POST | Mint a short-lived target/cwd-bound authority for the draft's first send. |
| `/api/session/handoff` | POST | Authorize and queue a Cortex-window provider handoff. |
| `/api/session/usage-self` | GET | Read the calling turn's own session usage only. |
| `/api/session/new` | POST | Start a provider-neutral local session stream. Meta starts require the Cortex-only intent and loopback request boundary. A paired fork first-send capability/request ID is bound to its immutable archive, canonical cwd, uploaded attachment digests and selected execution settings. The durable dispatch claim is acquired exactly at the first provider invocation; after provider readback, one lease-bound target receipt is published and a nonterminal `session_adopted` stream event exposes that canonical identity. Claude/Codex Fast mode is never accepted as a client tier: the route reads the saved provider preference, applies final typed/voice model policy, validates the selected live capability, and snapshots the host-derived configuration for the request and its goal continuations. |
| `/api/session/running` | GET | Return the metadata-only process-memory list of currently active Cortex turns for passive desktop status surfaces. |
| `/api/session/activity` | GET | Return up to 128 active durable-session ownership records in acquisition order, followed by running turn-control-registry turns that already know their provider session id (a brand-new session's first turn), de-duplicated by provider+session, as `{active:[{provider,sessionId,startedAt}],observedAt}` with `Cache-Control: no-store`. It accepts no query, reads no transcript/catalog, omits owner/process ids and quarantine records, and offers no mutation/control authority. |
| `/api/session/notifications` | GET | Read the bounded metadata-only native task/attention feed with optional non-negative `after` cursor. It is no-store, baselines when omitted, returns reset without stale replay, and never returns prompt, reply, question/options, command, cwd, approval body/id, tool input, turn id, token, or credential data. |
| `/api/questions/request` | POST | Loopback-only bridge for `cortex_context.ask_user_question`. It accepts only a registered `{turnId,questions}` request, or a Codex `{lease,threadId,providerTurnId,questions}` request that resolves to the running Cortex turn, waits on that turn's existing approval registry, and returns `{answers}` with validated indexed option selections or `null` after dismissal/Stop. |
| `/api/codex-lease/resolve` | POST | Loopback-only bridge for Cortex MCP children in a Codex session process or Claude session. `{lease,threadId,providerTurnId}` (a scoped lease plus the calling thread/turn from Codex `_meta`; `{lease}` alone on Claude) returns `{turnId, credentials}` — the running Cortex turn and only that scope's per-turn credentials — or `403 codex_lease_inactive`. |
| `/api/session/[slug]/[sessionId]` | GET, POST, PATCH, DELETE | Read, continue, rename/update, or delete a local session. A Meta continuation POST requires the Cortex-only intent and loopback request boundary. GET includes the engine-resolved canonical `cwd` when available; Codex, Meta and Local derive it from the exact matched rollout, while other engines retain project-level resolution. A missing session returns its engine error, normally `404`; an existing Codex-family session whose sidebar slug does not match its exact rollout has `cwd: null`, never another session's directory. For a previously parsed unchanged Codex-family rollout, conditional GET can return `304` from an identity-checked cached summary; the representation tag covers title, cwd, message count, active state, effective settings and page selector. Clients must use the canonical cwd for filesystem-backed work rather than the human-readable session label. Continuation POST derives Claude/Codex Fast mode server-side from the saved provider preference and final eligible model; no request-body tier is trusted. |
| `/api/session-pins` | GET, PUT | Read (`?provider=`) or change one provider's ordered pinned-session list: `{provider,slug,sessionId,pinned}` pins/unpins, `{provider,slug,sessionId,before}` reorders. |
| `/api/session/[slug]/[sessionId]/name` | PUT | Set or reset a session name through the provider-native or Cortex fallback strategy; rejects active sessions. |
| `/api/session/[slug]/[sessionId]/page` | GET | Worker-backed, generation/cursor-bound pages for explicit `codex`, `meta`, or `local` only. The server derives the exact rollout/root; no path, home, cwd, or full-reader fallback is accepted. Responses contain positioned item envelopes, fragments, host-materialized updates, revision/generation, a next cursor, settings, and a typed `conversation` envelope. The worker supplies exact parsed session/cwd plus persisted active-turn/open-turn facts; the host validates revision/session/cwd against the original descriptor, resolves a bounded title and provider claim/lease lifecycle, and returns `409 page_source_changed` rather than mix revisions. A successful stale JSONL recovery rereads once; old cursors fail stale, while unrecoverable active records remain unavailable. All responses are `no-store` and at most 2 MiB. |
| `/api/session/[slug]/[sessionId]/background-tasks` | GET | List a Claude or Codex session's background tasks from its transcript/rollout, with live running state. |
| `/api/session/[slug]/[sessionId]/background-tasks/[taskId]/output` | GET | Last 16 KB of one task's output. |
| `/api/session/[slug]/[sessionId]/background-tasks/[taskId]/stop` | POST | Stop one running background shell (Claude: its process group; Codex: `thread/backgroundTerminals/terminate`). |
| `/api/session/[slug]/[sessionId]/subagents` | GET | Discover parent-bound Codex/Claude/Muse subscription child refs and statuses. |
| `/api/session/[slug]/[sessionId]/subagents/[agentId]/page` | GET | Read a parent-validated child transcript with 200-message offset paging and optional search. |
| `/api/response-styles/settings` | GET, PUT | Read installed response-style metadata/default/provider coverage, or set the validated global `{appId, styleId}` default/Normal choice through the loopback response-style intent boundary. |
| `/api/session/[slug]/[sessionId]/response-style` | GET, PUT | Read or persist the validated provider/home/session-scoped override and effective style; an ambiguous legacy ID-only row fails closed, and PUT requires the loopback response-style intent boundary. |
| `/api/perspectives/[id]/editor` | GET, PUT, POST | Bounded logical file inspection and paged content; trusted revision-checked file save, clone and metadata mutation shared with Brain MCP. No arbitrary path or bundled-content writes; no-store. |
| `/api/perspectives`, `/api/perspectives/[id]`, `/api/perspectives/[id]/avatar` | GET, POST, PUT, DELETE | List/build/read/delete bounded Cortex-owned Brains; read or replace validated local avatars; build accepts public YouTube selections or bounded manual transcripts and mutation methods require the loopback Brain intent boundary. Bundled profiles remain read-only while avatar changes are separate owner-state overrides. |
| `/api/session/[slug]/[sessionId]/perspective/builds` | GET, POST, PATCH | Canonical provider/home/session-owned shared UI/MCP job discovery, async start and cancellation; UI jobs survive manager close/window reload within process/deadline. |
| `/api/perspectives/preferences` | GET, PUT | Shared host-owned Brain pins/order/view with one-time legacy migration; mutation requires loopback Brain intent. |
| `/api/perspectives/youtube/resolve` | POST | Resolve a bounded public video/channel URL; preserves video seed metadata without implicit channel discovery or exposing internal player keys. |
| `/api/perspectives/youtube/scan` | POST | Read up to 30 public videos from one validated YouTube channel URL without a user account, credential or browser profile. |
| `/api/session/[slug]/[sessionId]/perspective` | GET, PUT | Read or persist one exact provider/home/session-scoped Brain reference and its bounded turn-avatar selection timeline after canonical session proof; Claude/Codex only. |
| `/api/session/[slug]/[sessionId]/context` | GET, POST | Read context status or run provider-native context compression. Meta compression POST requires the Cortex-only intent and loopback request boundary before engine access. |
| `/api/session/new/{approval,interrupt,steer}` | POST | Control a not-yet-addressable first turn. |
| `/api/local-concierge/mcp` | POST | Private stdio-child-only Local Concierge owner route. Requires a host-minted turn capability before body parsing; accepts the fixed tool envelope only, and enforces capability/campaign ownership and idempotency. Its sole direct-call action has no arguments and consumes only a host-selected automatic intent from that initiating turn. Deterministic reviewed English, Vietnamese, French, German, and Spanish grammars with exactly one E.164 target and bounded purpose return `{ start: { state: "scheduled" } }` while the host owns the longer native start. Unsupported or ambiguous text returns intent-unavailable; it never stages a proposal or returns a review fallback. |
| `/api/local-concierge/readiness` | GET | Feature-gated renderer-internal configuration readiness. It reports discovery, direct-target staging, handoff, business Realtime, and bounded native automatic-Phone state; exact Accessibility/Phone/audio/idle readiness is checked natively before each call. Windows preserves bounded `windows_call_audio_*` profile/engine/route blocker reasons, including the explicit Voicemeeter flag remediation, instead of collapsing them into generic permission aliases. A native readiness poll may restore a stale audio route only after an explicit idle proof and never mutates the route during active or unknown call state. It never proves a call connected. |
| `/api/local-concierge/inbound/{state,pending,history,history/[fileName]}` | GET | Experimental macOS-only, same-loopback renderer reads. `state` and `pending` are no-selector reads: `state` returns only the persisted Call Assistant `installed` projection, arm projection, readiness bit, bounded non-caller audit, and opaque session status; the sidebar does not render the inbound controls unless `installed` is true. After the reviewed native Accept action plus a server-owned media attach, `pending` returns that connected opaque session id and its one-use opaque media bootstrap. `history` returns at most 100 regular private note descriptors (`fileName`, local `path`, `updatedAt`) for the trusted Electron renderer. `history/[fileName]` accepts no query, validates one exact generated filename, and returns only that bounded stored Markdown note for the renderer's safe Markdown history viewer. None exposes a caller number, AX label/tree, native operation scope, or raw device route. |
| `/api/local-concierge/inbound/{arm,disarm,abort,confirm-ended}` | POST | Experimental macOS-only, custom-header/Origin-gated mutations. `arm`/`disarm` take exactly `{}`; arm captures the authenticated loopback origin for a later one-use media grant, and disarm invalidates the watch generation. `abort` accepts exactly `{ sessionId }` and can only finish the current connected inbound session with the server's fixed no-result fallback. `confirm-ended` is reached only after the visible renderer's explicit caller-ended confirmation; it accepts exactly `{ sessionId }`, stops the isolated Realtime session, restores the matching retained native audio lease, and re-arms without a Phone End Call action or an accessibility-based end inference. None accepts prompt, result, transcript, note, device, or caller-controlled native-command data. |
| `/api/local-concierge/business-realtime/pending` | GET | Strict renderer/business-Realtime-gated app-level feed with no query selectors. It enumerates only live automatic dial attempts whose private brief is still alive in the current coordinator process and returns exact `{ owner, campaignId, phonePlatform, dialStartedAt, nativeConnected }` needed to consume the already-bound grant and select the bounded platform-specific pre-answer timeout. It never scans durable/history campaigns and returns no phone, purpose, attempt/native/media/device identifier, or bootstrap. |
| `/api/local-concierge/direct-call` | POST | Retained root/renderer-bridge/direct-call-flagged internal compatibility staging endpoint; no visible form invokes it. It requires the normal exact owner query and exact `{ phoneNumber, purpose }` body, creates one inert owner-bound `direct_number` target, and returns only a redacted campaign. Before the later approved call can produce a private Realtime brief, the host applies the same bounded canonical-tag/neutral-wording language projection as a host-parsed direct turn; there is no separate renderer Realtime language/prompt field, and this endpoint does not extend call authority. It has no contact lookup, Places query, authority, start, dial, or native effect. |
| `/api/local-concierge/campaigns` | GET | List only privacy-projected campaigns owned by the exact `provider` and `sessionId` query pair. |
| `/api/local-concierge/campaigns/[campaignId]` | GET | Read one privacy-projected campaign for that exact owner plus transient redacted AI-control status. The status can distinguish `active_muted` from `active` and may include content-free `mediaConnected`/`outputEnergyObserved` bits; it contains no actual call-state proof, raw media evidence, or media identifier. |
| `/api/local-concierge/campaigns/[campaignId]/direct-review` | GET | Exact-owner, custom-header-gated, `Cache-Control: no-store` internal compatibility read for a live reviewable `direct_number` target only. It returns `{ review: { phoneNumber, purpose } }`; no visible panel uses it. A typed command's embedded number is replaced in `purpose`, while `phoneNumber` remains exact. Those values are neither public campaign fields nor durable/event/cache/transcript/provider/MCP data, and disappear after terminal state, recovery, or restart. |
| `/api/local-concierge/campaigns/[campaignId]/events` | GET | Read bounded sanitized events after optional monotonic `afterSequence` for that exact owner. |
| `/api/local-concierge/campaigns/[campaignId]/search` | POST | Internal compatibility Places-discovery route after root, renderer-bridge, and Places flags are enabled. Exact body `{}`; this never starts a call. |
| `/api/local-concierge/campaigns/[campaignId]/request-call-authority` | POST | Root/renderer-bridge/direct-call-flagged internal compatibility review step for exactly one staged `direct_number` candidate. Exact body `{}`; it creates only a pending proposal, not authority or a call. |
| `/api/local-concierge/campaigns/[campaignId]/approve-call` | POST | Internal compatibility route accepting exact `{ proposalId }`, then minting server-side click evidence bound to that pending proposal. It has no start or dial effect. |
| `/api/local-concierge/campaigns/[campaignId]/open-macos-phone` | POST | macOS Electron-only internal compatibility handoff for one exact approved direct target. It requires root/renderer-bridge/direct-call/assisted-dial/macOS-handoff gates (and the distinct dev gate in development), exact `{}` body, and the normal owner/loopback/Origin boundary. It seals the raw E.164 only for the native host and returns a privacy-projected `handoff_dispatched` campaign after `external_handoff_requested`; it never reports a dialed, ringing, connected, or audio/Realtime call. |
| `/api/local-concierge/campaigns/[campaignId]/start-ai-after-call-connected` | POST | Manual-only business-Realtime start that hardcodes `manual_connected`. Exact `{}` under the strict owner/loopback/Origin boundary; a first success may return one bounded opaque response-only `mediaBootstrap`, while phone, brief, attempt/native ID, receipt, Chromium device ID, and unmute remain absent. |
| `/api/local-concierge/campaigns/[campaignId]/start-ai-before-answer` | POST | Automatic-only pre-answer business-Realtime start that hardcodes `automatic_preanswer`; the renderer cannot select a mode. Exact `{}` and the same strict boundary; the coordinator validates the exact private live automatic scope and returns only projected campaign/call-audio state plus the one-use opaque bootstrap on first success. |
| `/api/local-concierge/campaigns/[campaignId]/acknowledge-callee-speech` | POST | Exact `{}` content-free first-callee-speech acknowledgement for the exact active automatic scope. The renderer invokes it only after a real raw V3 `oai-events` `turn.done` user-turn edge. On macOS this preserves the `origin/main` sink-release gate; on Windows native connection plus the server-owned opening already controls the sink, so the acknowledgement is observational only. It returns only projected campaign plus call-audio status; no transcript, purpose, audio, text, attempt, device, or evidence payload crosses this route. |
| `/api/local-concierge/campaigns/[campaignId]/report-media-state` | POST | Windows-only renderer use of exact `{ state }` content-free lifecycle reporting for the active owner-bound business-Realtime scope, where `state` is `media_connected`, `audio_active`, or `output_energy`. macOS does not call this route from its supervisor. It is transient and cannot release mute, complete a campaign, select a device, or control Phone Link; response status may expose only the redacted lifecycle bits described above. |
| `/api/local-concierge/inbound/windows/state` | GET | Windows desktop-only, no-query read of the persisted enabled bit plus bounded service/call phase and remediation. It requires the exact loopback renderer boundary and authenticated Electron host but deliberately does not inherit outbound campaign feature flags. |
| `/api/local-concierge/inbound/windows/enable`, `/api/local-concierge/inbound/windows/disable` | POST | Exact `{}` mutations for the explicit persisted user toggle. Enable starts the read-only watcher; disable prevents new answers and cancels pre-answer preparation while allowing an already connected call to use its normal bounded completion/end path. |
| `/api/local-concierge/inbound/windows/history`, `/api/local-concierge/inbound/windows/history/[fileName]` | GET | Windows desktop-only, no-query report reads for the sidebar. `history` returns at most 100 regular generated descriptors (`fileName`, local `path`, `updatedAt`) without note content. The detail route accepts one exact `YYYYMMDDHHMM-<opaque-session>.md` filename below `STATE_DIR/inbound-calls/windows/`, rejects directory/symlink substitution, and returns at most 256 KiB of stored Markdown to the safe in-app viewer. Both use the narrow authenticated Windows renderer boundary and expose no caller lookup, transcript, PCM, native selector, or mutation. |
| `/api/local-concierge/inbound/windows/pending` | GET | No-query hidden-renderer feed returning at most one opaque pending scope. It contains no caller identity, number, UIA selector, device ID, prompt, transcript, or audio. |
| `/api/local-concierge/inbound/windows/start-media` | POST | Exact `{}` one-use media preparation for the current pending scope. It returns the opaque pending identity, redacted `active_muted` state, and one media bootstrap bound to the exact loopback Origin. It cannot answer Phone Link. |
| `/api/local-concierge/inbound/windows/media-state` | POST | Accepts exact `{ sessionId, state }`, where state is only `media_connected`, `audio_active`, `output_energy`, or `disclosure_complete`. After the first media-ready edge, Electron's fixed child obtains the default Bluetooth `PhoneLine`, requires successful active-call enumeration plus `PhoneCallManager.IsCallIncoming`, and invokes `AcceptIncomingAsync` only when exactly one returned `PhoneCall` has status `Incoming`; the operation must return `Succeeded`, then that same call must report `Talking` while `PhoneCallManager.IsCallActive` is true. The child retains the exact answered object, but call and transport identifiers never cross its boundary. The read-only watcher may establish the earlier incoming edge from the exact reviewed Phone Link toast or a recent exact `Incoming Call` element in `UserNotificationListener`; it also enumerates current calls on the default Bluetooth line and classifies `Talking`/`Held`/`Dialing` as busy and exactly one `Incoming` call as ringing when the Phone Link call card is absent from UIA. A transient watcher-idle edge while answer is pending cannot terminate the attempt or admit the same ring twice. After connection it has no teardown authority: it triggers a retained-object read, media remains alive for `Talking`, `Held`, manager-active, missing, or ambiguous evidence, and caller-ended cleanup requires `Ended`/`Lost` plus manager-inactive. Authorized completion invokes `PhoneCall.EndAsync()` on that same retained object and accepts success only after `Succeeded`, `Ended`/`Lost`, and manager-inactive evidence; an idle Phone Link UI is not inbound hangup proof. No Notification Center mutation, Phone Link call URI, persisted device metadata, caller content, toast text, or selector crosses this route. Caller capture remains gated on both disclosure and output energy. |
| `/api/local-concierge/inbound/windows/end` | POST | Exact `{ sessionId }` cleanup request used by the hidden media owner. It carries no result and cannot select a native action. Normal structured completion is server-owned and therefore has no renderer route. |

After atomic note persistence, Next calls the authenticated, non-renderer
`/v1/local-concierge/windows/inbound/note-saved` host operation with only the
opaque session and host-generated note filename. Electron accepts it once for a
recent verified completion, appends the content-free audit edge, and shows the
PII-free local notification **Incoming call message saved.**
| `/api/local-concierge/campaigns/[campaignId]/fail-auto-ai-start` | POST | Exact `{}` owner/same-origin watchdog cleanup for an automatic call that did not establish renderer media. Windows also uses it when the model-output-energy proof misses its bounded deadline; macOS retains its original startup/listen-only deadlines and does not run that Windows watchdog. It accepts no reason, result, attempt, route, or native selector. It first checks only the exact isolated voice agent's already-recorded result; if present, it uses the ordinary agent-result completion/hangup path. Otherwise the coordinator re-derives exact scope, stops media, invokes exact native hangup, and returns `failed` only on verified cleanup or `recovery_required` on ambiguity. It never manufactures a result or leaves the campaign `running`. |
| `/api/local-concierge/campaigns/[campaignId]/complete-auto-call` | POST | Exact `{}` same-origin owner-bound compatibility/recovery completion. It accepts no result fields. Normal completion is scheduled server-side only after the isolated speech shell accepts its result tool; the renderer event only tears down local media. Every entry keeps the owner/campaign/attempt-bound result readable through exact media stop and native `ended` proof, re-reads the latest campaign revision, persists the terminal summary/disposition, and only then discards the process-local result. |
| `/api/local-concierge/campaigns/[campaignId]/stop-ai` | POST | Exact `{}` same-origin owner-bound AI takeover/stop for the matching transient host adapter session. It remains available when a start gate is turned off so a user can relinquish Cortex media; it cannot hang up or control the system call. |
| `/api/local-concierge/campaigns/[campaignId]/stop` | POST | Stop the exact owner campaign and supersede pending authority. Exact body `{}`. For an active automatic call it shares the owner/campaign terminal flight with an already accepted completion result, upgrades that flight to Stop before awaiting cleanup, and requires one exact media stop plus verified native hangup before persisting `stopped`; the matching automatic attempt is terminalized with `status`/`disposition: stopped` and an end timestamp in the same durable transition. |
| `/api/voice/realtime/call-media-diagnostic` | POST | Active-business-session-only content-free ingress trace. It requires the matching opaque session handle and `startAttemptId`, accepts only an allowlisted stage plus bounded elapsed/capture-track booleans, and writes local capture/WebRTC/renderer-device-peer facts. It cannot carry audio/text/device/target data or affect media, call state, or hangup. |
| `/api/voice/realtime/business-call-opening` | POST | Windows supervisor's internal exact-generation business-call opening trigger. It accepts only `{ sessionId, startAttemptId }`, verifies the live isolated business session and matching start generation, and appends one fixed server-owned control text to the app-server realtime thread. The macOS supervisor does not call it. It accepts no prompt, brief, phone, transcript, audio, device, or call-control data; repeated requests are idempotent. |
| `/api/voice/capability` | GET | Report the safe voice capability for a local agent engine. Inputs are `engine`, optional existing `slug + sessionId`, optional fresh-draft `cwd`, and `fallback=local`. An eligible existing session defaults to `auto`, asynchronously probes `codex login status` plus realtime voice discovery, and may return `mode:"codex-realtime"`; eligible results cache for five minutes and genuine ineligible results for 15 seconds. Auth/discovery errors remain an `unknown` realtime capability so `auto` does not silently downgrade on a transient probe failure; the authoritative start route reports its concrete error. Existing non-Codex capability binds cwd to the provider-owned session rather than trusting the query. Fresh Codex and Claude drafts are eligible before a provider session exists and receive the chosen or app-managed `workingDirectory`; fresh Local, Antigravity, Grok, and Kimi remain local until their provider session exists. Strict `codex-realtime` still attempts the authoritative start route and keeps its concrete startup error; `stt-tts` remains local. `tts:"none"` permits Whisper input with text-only replies, while `ttsState` distinguishes `warming` from `unavailable`. |
| `/api/voice/assets/[asset]` | GET | Serve only `silero_vad_v5.onnx`, `vad.worklet.bundle.min.js`, and `ort-wasm-simd-threaded.{wasm,mjs}`. Packaged Next reads `standalone/voice-assets/`; development reads the corresponding dependency files. Unknown variants return 404, and missing selected files return 503. ONNX and WASM use binary content types; JavaScript uses `text/javascript`. |
| `/api/voice/tts-config` | GET, PUT | Read redacted hosted voice TTS key status and save/remove Cortex-managed OpenAI/ElevenLabs keys plus provider preference and Live voice STT profile. |
| `/api/voice/tts` | POST | Stream 24 kHz mono PCM from the on-demand local Pocket Jarvis voice or a configured ElevenLabs/OpenAI key. When nothing can speak: `204` if a hosted key is configured, otherwise the typed `409 { error: "needs_voice_model", localVoice, reason?, sizeBytes }` so the renderer can open the single VoiceModelGate prompt instead of staying silent forever. |
| `/api/voice/model` | GET, POST | VoiceModelGate. `GET` returns `VoiceModelState` (`phase: unsupported|ready|missing|downloading|error`, `stage`, `bytesDone/bytesTotal`, `resumableBytes`, `sharedWithPid` when another process owns the transfer; `bytesTotal` is the 219 MB extracted Pocket model, `stage` is `waiting|model|python|packages|verifying|finalizing`). The first `GET` also schedules the one-time legacy-voice cleanup. `POST { action:"download", consent:true }` starts or joins THE download (`400 consent_required` without consent, `409` on unsupported hardware); `POST { action:"cancel" }` stops it and keeps the `.partial` for resume. Mutations need the `x-cortex-models: 1` header and a same-origin loopback `Origin` (same guard as the Models routes). |
| `/api/voice/capability` | GET | (Voice capability) Adds `realtime` (`eligible|ineligible|unknown`), `realtimeReason` (`codex_not_signed_in|no_realtime_voices|not_requested`) and `localVoice` (`ready|missing|downloading|unsupported|error`). `?recheckRealtime=1` drops the cached Codex verdict right after a sign-in. |
| `/api/voice/read-aloud` | POST | Same-origin, bounded control plane for completed-turn speech. `{ action:"start", operationId:UUID, sdp }` creates a fresh ephemeral/read-only/never-approve Codex app-server realtime thread and returns `{ handle, answerSdp }`; every owned response carries the matching feature-incident headers. The renderer SDP uses a generated zero-gain audio track plus data channel because Codex requires a bidirectional audio m-line, but it never requests, opens, or sends microphone audio. At most four process-local sessions may exist. `{ action:"speak", handle, text }` accepts one sanitized chunk of at most 16,000 characters and invokes `appendSpeech`; `{ action:"failure", handle, code }` accepts only `peer_failed`, `no_audio`, `playback_failed`, or `request_failed` as content-free renderer evidence; `{ action:"stop", handle, outcome:"complete"|"cancelled" }` is idempotent teardown, and only `complete` after accepted speech records success. The speech shell inherits only the runtime/login allowlist, owns no MCP/computer capability, and idles out after 60 seconds. Failure before audible Codex output falls back to the existing OpenAI/ElevenLabs/Pocket route; Cortex never replays after Codex has spoken. Text, SDP and audio are excluded from diagnostics, Sentry and persistence. |
| `/api/voice/tts/lease` | POST | Renderer-internal bounded JSON `{ action: "keepalive" | "release", leaseId: UUIDv4 }`. Same-origin requests renew or release one process-local local-Pocket lease; cross-origin browser requests are refused. Stop/unmount releases the lease, a late active capability response cannot revive it, and an abandoned lease expires after three minutes. No audio, transcript, key or profile crosses this route. |
| `/api/voice/vocab` | GET | Return a cwd-scoped local repository lexicon for conservative final-transcript correction. |
| `/api/session/[slug]/[sessionId]/{approval,interrupt,steer}` | POST | Control an existing session turn. |
| `/api/agent-models` | GET | Return provider/model choices. `provider=meta` can trigger a live third-party catalog probe, so it additionally requires the Cortex-only intent header and loopback request boundary; an untrusted request returns `403` before any upstream call. Eligible live Claude/Codex rows may include bounded additive `fastMode: { description, serviceTier? }` metadata; only Codex uses the exact provider `serviceTier`. Probe failure or fallback catalogs omit this metadata without removing model rows. For `provider=codex` with GPT x Codex installed, ChatGPT Web rows (`chatgpt-web/*`) are appended after native models and never carry Fast capability; this route and Cortex-chat settings validation are the only catalog readers that include them. When a Cortex-managed Claude/Codex API key is active, the response instead contains only exact models returned live for that key (Anthropic `/v1/models` or Codex `model/list`); aliases, bundled fallback and ChatGPT Web rows are excluded, and failure returns an empty error catalog. |
| `/api/provider-auth/:provider` | GET, PUT, DELETE | For `claude` or `codex`, GET returns no-store redacted `{provider,mode,configured,source,editable,suffix,lastSuccessfulUseAt?}`. PUT requires the `x-cortex-provider-auth: 1` intent header, same-origin loopback checks and bounded JSON containing exactly one of `apiKey` or `mode`; keys are input-only. DELETE removes only the Cortex-managed key. Mutations invalidate the provider model catalog and never read, replace or delete provider-owned OAuth credentials. |
| `/api/provider-signout/:provider` | GET, POST | For `claude`, `codex`, `antigravity`, `grok`, `kimi` or `meta` (Muse Code; others 404). GET returns no-store `{provider,loggedIn,installed,error?}` for the provider's own subscription login, ignoring any Cortex API key; `loggedIn: null` means the probe could not decide. POST requires the `x-cortex-provider-signout: 1` intent header and same-origin loopback checks, runs the provider's logout (`claude auth logout`, `codex logout`, `grok logout`, `kimi logout`, `muse logout`, or the ACP `logout` request on a short-lived `agy acp`) with its login environment, clears the auth-status and model-catalog caches, retires pooled Codex app-servers and warm Muse hosts, and returns the state read back afterwards: 409 when the CLI is missing, 502 when the login is still present. Saved API keys are untouched. |
| `/api/app-uninstall` | GET, POST | GET returns no-store `{supported, reason?, platform, product, appPath, dataDir, installedApps}`; `reason` is `not-packaged` (no `CORTEX_NODE_BIN` from a packaged Electron), `unsupported-platform` or `script-missing`. POST needs the `x-cortex-app-uninstall: 1` trusted-loopback intent (403 otherwise) and a boolean `keepData` (400 otherwise), returns 409 where GET is unsupported, and otherwise copies `<data dir>/uninstall.sh` (`uninstall.ps1` on Windows) to a `cortex-uninstall-*` temp dir and runs it detached with `--yes --product <bundle name> [--keep-data]` and a minimal environment, returning `{started:true, logPath}`. The script quits the app. |
| `/api/meta-model-api/status` | GET | With the Cortex-only intent header, return Meta feature flag, selected `mode` (`api_key` or `subscription`), and redacted readiness. Subscription mode includes only Muse Code install state and an optional recent, last-observed quota tier/window; never a key or Muse credential. When Muse returns the specific empty bundled catalog left by a credential rotation, the probe closes the stale warm host, coalesces one memory-only/no-turn catalog bootstrap, and retries on a fresh host. |
| `/api/meta-model-api/config` | GET, POST, DELETE | Read redacted key status, save a one-line key, or delete the host-stored key. Mutations require the Cortex-only intent header; POST also requires bounded `application/json`. Environment-owned keys reject mutation. |
| `/api/meta-model-api/mode` | GET, POST | Read or set the persisted Meta access mode. POST requires the Cortex-only intent header and bounded JSON `{ mode: "api_key" | "subscription" }`; it never modifies the stored API key. |
| `/api/meta-model-api/login` | GET, POST | Both require the Cortex-only loopback intent header and return `no-store`. POST accepts bounded JSON `{ action: "start" }` or `{ action: "stop", id }`; start requires the Meta feature flag and invokes only the installed host-selected Muse CLI. GET `?id=` polls `{ id, status, loginUrl, deviceCode, error }`. Status is `running`, `done`, `error`, or `cancelled`; URL/code are cleared at completion. The URL is restricted to Meta's HTTPS device page, raw CLI output and credentials are never returned, and cancellation waits for the owned child to close. |
| `/api/meta-model-api/test` | POST | With the Cortex-only intent header and enabled feature flag, check the selected Meta backend and return reviewed Muse models. API-key mode probes through the fixed-destination host proxy; subscription mode asks `muse serve` for `model/list`, without sending Cortex's key. A successful check invalidates stale catalog fallback. API proxy policy errors use stable `{ code, error }` envelopes and `429` limits include `Retry-After`. |
| `/api/meta-model-api/models` | GET | With the Cortex-only intent header and enabled feature flag, return the selected backend's reviewed Muse catalog. Feature-off requests perform no upstream call. |
| `/api/council`, `/api/council/models` | GET; POST (Council only) | Resolve the saved/default roster, list provider catalogs, or run the selected Council. Because every operation can probe/run Meta, all require the Cortex-only intent header and loopback request boundary; rejected requests perform no upstream call. Council POST additionally accepts only a bounded `application/json` object. |
| `/api/skills` | GET | Discover provider-native/command skills plus installed-app capability guides. App entries carry `source: "app"`; provider-native names win collisions. |
| `/api/cortex-skills` | GET | Return the compact Cortex capability index, or the Builder index with `surface=builder`; `format=json` returns the same surface-filtered metadata. |
| `/api/cortex-skills/[name]` | GET | Return one rendered, surface-allowlisted capability guide. `surface` defaults to `cortex`; unknown or cross-surface names return 404. |
| `/api/goal` | GET | Read goal-loop state. |
| `/api/approvals/request` | POST | Loopback-only Claude permission hook: convert `{ turnId, toolName, toolInput, cwd }` into an approval request and await a decision. |
| `/api/ios-simulator/build-approval` | POST | Loopback-only, turn-bound build approval: validate `{turnId,token,cwd}`, await the live permission decision, then give Electron one 60-second single-use build grant for that exact simulator capability. |
| `/api/android-emulator/build-approval` | POST | Loopback-only Android Gradle build approval with the same token/turn/cwd one-use Electron grant. |
| `/api/uploads` | POST | Store local-session attachments. |
| `/api/local-file` | GET | Serve an allowlisted local media file to the UI: known image/video extensions only, inside an `.uploads` dir, the home dir, the temp dir, or the App Store apps root (`CORTEX_APPS_ROOT` may move it outside home). Range requests answer 206. |
| `/api/project-files?cwd=<absolute>&q=<filter>&limit=<1..500>` | GET | Return a bounded names-only file/folder index for CLI composer `@` mentions and missing bare-filename recovery. The canonical cwd must stay under the user's home or inside an exact project directory already recorded by a local provider; the query is only a filter and is never joined to a path. Git tracked/non-ignored names are preferred, with a depth/entry/time-bounded non-symlink walk fallback. Permission/missing/not-directory/timeout states return HTTP 200 structured `error`; malformed, unknown or escaped roots return 400/403. Successful responses include `source`, `truncated`, and an optional partial-permission warning. Results are `no-store`; only the server's bounded in-memory enumeration cache is reused. |
| `/api/artifact-download?path=<absolute-csv-path>` | GET | Download one standard `sandbox:` CSV artifact from a Cortex transcript. The renderer emits the request only for an absolute `.csv` sandbox target; the route resolves it canonically, accepts only a regular non-symlink file under the current user’s home or temporary root, caps it at 128 MiB, and sends a non-cacheable attachment response. |
| `/api/skool-social/export?group=<slug>` | GET | Download only the fixed `members.csv` for one installed Skool group. It accepts no filesystem path, rejects traversal/symlinks/oversized artifacts and CSVs containing an email column, and sends a non-cacheable attachment response. Cortex transcript rendering creates this request for the `cortex-download://skool-members?group=<slug>` artifact link returned by `export_members_csv`. |
| `/api/track` | POST | Resolve Claude/Codex account emails for the Cortex Reflex UI and trigger best-effort hosted registration. |
| `/api/update` | GET, POST | Inspect or initiate app update behavior. `GET ?status=1` returns only the persisted op status (no network) and is polled every 30 s by the background update popup, and the About window also posts a same-origin `BroadcastChannel` message (`cortex-app-update-started`) when it starts an update, so the main window shows the popup immediately instead of waiting for the poll. POST starts the detached macOS installer in in-app mode: assets are prepared before the old renderer quits, the new build relaunches immediately after the app/support swap, and persisted-log polling continues through background setup. |
| `/api/cli-updates` | GET, POST | Explicit local CLI version checks plus managed install/update job lifecycle; `?busy=1` is a local-only read of which provider CLIs are being replaced. |

`GET /api/projects/[slug]?provider=<engine>` validates that the listed project
has one unambiguous metadata-backed existing working directory and returns
`{ cwd, relocatedFrom? }` for the new-session composer and Open with. It
returns 409 rather than guessing when resolution is ambiguous (`reason:
"conflict"`, `candidates`), deleted (`reason: "missing"`, `missing`) or
unsupported.

`POST /api/session/new` accepts optional `sessionOrigin: "continue"` in JSON or
multipart requests as metadata provenance only. Other values use `create`;
an authorized fork first-send sets `fork` and its host-validated fork ID.
Resume capture occurs in the common engine wrapper. This field grants no
provider/fork authority and changes no stream event. See
[Session metadata](SESSION_METADATA.md).

`DELETE /api/projects/[slug]?provider=<engine>` requires
`confirm: "delete-project-sessions"` in its JSON body, rejects folders with an
active turn (409), then refreshes and unions the uncapped metadata catalog with
the engine's legacy list before deleting each conversation one at a time. An
optional `keepSessionIds` list leaves those conversations in place, which a
sidebar folder uses for rows moved to another group. Legacy
list caps therefore cannot silently narrow the target inventory. It never touches the
working directory on disk, so a folder that maps to a protected, ambiguous, or
missing path deletes like any other. When every conversation was deleted, the
emptied provider store directory is removed best-effort — `rmdir` only, so a
shared or still-populated directory survives and any failure is ignored. The
response reports `deleted` (count), `deletedSessionIds` (the exact successful
identities used by renderer-owned cleanup), post-refresh `remainingSessionIds`
when reconciliation succeeded, and `failed` (per-session errors). A folder where
nothing could be deleted returns 500. Display/session/project state is pruned as
a full delete only when catalog-plus-engine readback proves the project empty;
partial or unknown deletion retains the project pin and surviving renderer state.

The project DELETE and the single-session DELETE both wait for a catalog scan
that starts after the mutation. If an older scan is already running, the
mutation refresh waits for it and starts another scan rather than reusing its
pre-delete result.

Single-session DELETE treats provider `ENOENT` and provider-owned `404` as an
idempotent success, then still invalidates response/catalog caches and prunes
settings, approvals, browser capabilities, side chats, display aliases and
pins. Permission, lock and provider-conflict failures remain errors and do not
prune that state. For Codex, deleting a root thread also removes exact
`thread_source: subagent` descendants; bounded plain-JSONL metadata scanning
never publishes those child rollouts as root rows even though their headers
carry the parent session ID. Compressed archives retain the existing
provider/Cortex-index path and are not decompressed merely for catalog discovery.

`PUT /api/projects/[slug]/name` accepts `{provider,name}`. A non-empty name is
trimmed, bounded to 120 characters, and rejects control characters; an empty
name resets the display alias. It returns the effective catalog `label` and
`derivedLabel` after the post-mutation refresh. It never authorizes or performs
a filesystem rename.

`PUT /api/session/[slug]/[sessionId]/name` accepts `{provider,name}` with the
same validation. Empty names reset Claude and Cortex-store providers; Codex and
Meta return 400 because app-server 0.154 rejects an empty thread name. It returns `409` while the live registry
or Codex-family persisted lifecycle says the session is active. Claude appends
its native `custom-title` JSONL record; Codex and Meta call the pinned
app-server `thread/name/set` method under their correct Codex home; Local,
Grok, Kimi, and Antigravity use the Cortex display-name store. The response
contains effective `title` and `derivedTitle` after catalog refresh.
`GET /api/session-pins?provider=<engine>` returns `{pins:[{slug,sessionId}]}`
in display order. `PUT /api/session-pins` takes `{provider,slug,sessionId}`
plus either `pinned:boolean` (pin appends to the end, repeat pin/unpin is a
no-op) or `before:{slug,sessionId}|null` (move before a pinned session, or to
the end; 400 if either side is not pinned), and returns the provider's pins
after the change. Identities are bounded to 512 characters with no control
characters and a provider holds at most 200 pins; validation failures are 400.
Session and folder DELETE prune matching pins best-effort after the provider
deletion succeeds.

`/api/project-tags` returns `{tags:[{id,name,color,folderCount}]}` from every
method: GET reads it, POST `{name,color}` adds a tag, PATCH `{id,name?,color?}`
edits one, and DELETE `{id}` removes one and leaves its folders untagged. Names
are 1-40 characters and unique ignoring case (409); colors must be `#rrggbb`; an
unknown id is 404. `/api/project-tags/assignments` POST `{provider,slugs}` returns
`{assignments:{<slug>:{tagId?,color?}}}` for only the slugs the caller named, so
a Chat-Locked slug is not listed. PUT `{provider,slug,tagId?,color?}` changes one
folder, where an omitted field is kept and `null` clears it, and returns
`{assignment}`. Unlike a pin, a folder with no session yet can hold a tag.

`PUT /api/project-pins` accepts `{provider,slug,pinned:boolean}` for one visible
local project, or `{provider,slug,before:string|null}` to move a pinned project in
front of another pin or to the end (404 when either is no longer pinned), and returns only `{slug,pinned,pinnedAt}` for that target. Pins are
provider-scoped, bounded to the newest 200, identity-validated and stored only in
Cortex; re-pinning is idempotent and new rank values stay monotonic across equal
or backward wall clocks. There is no list route: the project-head catalog view
joins pin rank only onto already-visible projects, so Chat-Locked or missing
slugs are not exposed.

All four delete/name mutation routes treat the post-mutation catalog refresh as
best effort: the provider/store mutation remains a 2xx success when scanning
fails, and responses expose `refreshed:false` so the renderer retries catalog
reconciliation without rolling back the successful mutation.

Catalog responses carry a strong ETag of the exact page JSON and remain
`Cache-Control: no-store`. An explicit matching validator returns bodyless 304.
Unchanged provider scans retain the generation and its cursor lease. The first
conditional read validates a durable snapshot; dirty conditional reads reconcile
metadata before responding, while unconditional startup keeps the fast cached
path. Provider-root identity checks discover directories created/replaced after
startup. `refresh=1` bypasses validators and forces a 200 walk.

Claude Desktop No folder scratch projects publish `Claude / No folder` as their
derived project label; saved project display aliases still control the effective
label. Their original `slug`, session identity and native title stay separate
and unchanged.

The sidebar catalog hook stores its project-head validator only after a
successful head response. A 304 performs no project publication or Load-more
request. Changed heads preserve unchanged project/session identities and retain
expanded depth while only changed-generation expanded projects rebase. Visible
refresh starts are anchored 9.5 s apart, reserving 500 ms for a healthy
scan/paint within the 10 s new-session contract; hidden refresh stays 60 s.
Navigation/provider cleanup aborts head, project-page, resolver and pin requests.

`GET /api/session-catalog?provider=<engine>&limit=1..100` returns the first page
of the persisted metadata catalog (default 50); `cursor` continues the same
generation and page size. A response contains schema/provider/home/generation,
flat session rows, `totalRows`, `nextCursor`, and coverage
`{complete,scannedRows,source:"provider-metadata"}`. Cursors bind provider,
home, generation, offset and limit and hold a process-local 120-second lease;
tampering/provider mismatch returns `400 invalid_request`, and a lease lost to
expiry/relaunch returns `409 cursor_expired`. Flat API consumers retain their
existing restart-from-page-one policy. Responses expose at most one row for each
`(provider,homeIdentity,slug,sessionId)` identity. Legacy duplicate snapshots are
normalized on read and report the canonical row count; a scanner refresh writes
the same canonical form. With a valid snapshot an unconditional read responds
before scheduling one coalesced background provider refresh. Conditional dirty
reads await that reconciliation before returning 200 or 304. A missing snapshot
performs the first metadata refresh before responding. Production coverage stays
`complete:false` while a provider adapter still has a source enumeration cap;
the API never reports a partial snapshot as complete.
An initial-page-only `refresh=1` awaits one coalesced provider rescan before
responding and is used after local create/delete/fork mutations or an explicit
retry. It cannot be combined with `cursor`; other values are `400
invalid_request`. Periodic/focus reads use explicit validators after a successful
project-head response; unchanged data retains the snapshot and returns 304.

`GET /api/session-catalog?provider=<engine>&view=projects` is the additive
sidebar projection. It accepts no cursor, slug or limit and returns projection
version 1, provider/home/generation/coverage, and every visible project with its
labels, at most five newest `SessionCatalogRow` values,
`indexedSessionCount`, project-bound `nextCursor`, `pinned`, `pinRank`, and
`projectWritable`, computed from the full indexed project so an Antigravity
project containing imported sessions remains read-only.
`indexedSessionCount` counts visible rows in that snapshot and is not an
authoritative provider total while coverage is partial. Pinned projects are
first by stored rank; unpinned projects retain newest-session/slug order.

`GET /api/session-catalog?provider=<engine>&view=project&slug=<slug>&cursor=<opaque>`
returns at most the next five rows for that exact project. The version-2 cursor
binds provider, hashed home, generation, slug, offset and the fixed page size;
wrong/tampered identity is `400 invalid_request` and an expired/relaunched
120-second lease is `409 cursor_expired`. A changed current generation or a
newly protected Chat Lock target also revokes the cursor before metadata is
returned. The client rebases only that project.
Within the new project views, `refresh=1` is accepted only on the project-head
view, never on a project cursor; the unchanged flat view retains its existing
refresh behavior.

`POST /api/session-catalog/resolve` accepts `{provider,refs}` with at most 200
bounded `{slug?,sessionId}` identities and returns at most 200 visible metadata
rows from the current filtered snapshot in request order after deduplication.
Ambiguous fan-out beyond that response bound fails with `400 invalid_request`. It is read-only,
`no-store`, returns no transcript/path/credential, and is used only for existing
session pins plus active/working/selected safety rows outside loaded project
pages.

The renderer times out each HTTP page independently at 12 seconds. Development
project-head reads allow 60 seconds because Next compiles routes on demand;
project cursor pages and all production pages retain the shorter bound.
Navigation cancels the provider request; project Load-more failures retain that
project's last-good rows and expose local retry. These client deadlines do not
alter the catalog generation lease or server refresh semantics.

### Provider authentication and installation

| Route family | Methods | Responsibility |
|---|---|---|
| `/api/claude-cli/status`, `/login` | GET; GET/POST | Claude CLI readiness and authentication. Status uses an asynchronous, coalesced CLI probe, a 60-second successful-status cache and uncached negative/error results; response shape and 200/500 semantics stay the same. Login `POST` supports `start`, authorization-code `input`, and `stop`. Every login snapshot includes server-selected `browserMode: internal\|external`: Apple Silicon (including Rosetta) and Linux use internal navigation and automatic callback capture; Windows and Intel Macs use the external browser and pasted-code submission or CLI completion. An x64 Mac's bounded `hw.optional.arm64` probe distinguishes Apple Silicon; probe failure selects external. The CLI opener is suppressed to avoid duplicate launches. The bounded stop `reason` values distinguish failed-popup recovery from ordinary cancellation without accepting arbitrary log content. |
| `/api/codex-cli/status`, `/login` | GET; GET/POST | Codex CLI readiness and authentication. Status uses the asynchronous, coalesced helper, a 60-second successful-status cache and uncached negative/error results; response shape and 200/500 semantics stay the same. |
| `/api/cli-updates` | GET, POST | Check or explicitly update Claude, Codex, Antigravity, Grok, and Kimi CLIs. |
| `/api/antigravity-cli/status`, `/login`, `/install` | GET; GET/POST; GET/POST | Antigravity CLI lifecycle. |
| `/api/grok-cli/status`, `/login`, `/install` | GET; GET/POST; GET/POST | Grok CLI lifecycle. |
| `/api/kimi-cli/status`, `/login`, `/install` | GET; GET/POST; GET/POST | Kimi Code CLI readiness, JSONL device-login session lifecycle, and installation through Moonshot's fixed official bootstrap script (which installs `uv` before Kimi). Status and login responses use `purchaseRequired: true` for Kimi's upstream `402 Payment Required` model probe, including Kimi ACP's equivalent empty-model response when a valid Kimi OAuth credential exists, so the renderer can request a paid plan without rendering raw CLI output. |
| `/api/claude-desktop/status`, `/open` | GET; POST | Claude Desktop discovery and launch. |

### Remote conversation sources

| Route | Methods | Responsibility |
|---|---|---|
| `/api/claude/conversations` | GET, POST | List recent Claude.ai conversations, server-search all organization conversations by `query`, and create/send a conversation. |
| `/api/claude/conversation/[id]` | GET, POST | Read or continue a Claude.ai conversation. |
| `/api/claude/upload` | POST | Upload a Claude.ai attachment. |
| `/api/claude/file/[uuid]` | GET | Proxy/download a Claude.ai file. |
| `/api/codex/conversations` | GET, POST | List recent ChatGPT/Codex web conversations (`offset`/`limit`), server-search all ChatGPT conversations by `query`, and create/send a conversation. |
| `/api/codex/automation` | POST | Pause/resume or change recurrence for a ChatGPT-owned automation by jawbone ID. |
| `/api/codex/conversation/[id]` | GET, POST | Read or continue a web conversation. A locked chat returns HTTP 423 `{error, code: 'locked_chat'}` unless the request carries the account PIN in the `x-cortex-locked-chats-pin` header (4 digits, same-origin only, never a URL); the route then forwards the PIN and the locked project id to ChatGPT for the read or send. |
| `/api/codex/conversation/[id]/lock` | POST, DELETE | Lock (`POST`) or unlock permanently (`DELETE`) a ChatGPT chat. Body `{pin}` (4 digits); never a URL. `200 {ok:true}`; errors are `{error:{code,message,retryAfterSeconds?}}` with `invalid_pin` 401, `pin_locked` 429, `no_pin` 409, `not_signed_in` 401, `invalid_request` 400, `failed` 502. |
| `/api/codex/locked-chats/status` | GET | `{hasPin, projectId, retryAfterSeconds}`. No PIN involved. |
| `/api/codex/locked-chats/verify` | POST | Body `{pin}`; `200 {ok:true}` or a typed PIN error. |
| `/api/codex/locked-chats/list` | POST | Body `{pin}`; `200 {items:[{id,name,updatedAt?,createdAt?}]}` of locked chats. |
| `/api/codex/upload` | POST | Upload a web conversation attachment. |
| `/api/codex/file/[id]` | GET | Proxy/download a web conversation file. |
| `/api/codex/transcribe` | GET, POST | ChatGPT private transcription via the Codex login (`GET` reports availability). Compact microphone controls try it first through `transcribeRecording` (`lib/voice/transcribe-recording.ts`). |
| `/api/gemini/conversations` | GET | List the current Gemini history window. |
| `/api/gemini/conversation/[id]` | GET, POST | Read or send a text turn in one existing Gemini conversation. |
| `/api/grok/conversations` | GET | List the current Grok.com history window. |
| `/api/grok/conversation/[id]` | GET, POST | Read or send a text turn in one existing Grok.com conversation. |
| `/api/grok/control` | POST | Grok-only control path for auth preflight plus hidden transport warm/reconnect. |
| `/api/local/transcribe` | POST | Run automatic-language local OpenAI Whisper `small` transcription; the compact microphone controls' fallback when ChatGPT transcription fails. The route supplies the fixed model itself and shares Whisper's canonical cache with Live voice, so renderer input or `WHISPER_MODEL` cannot select/create a second checkpoint. |
| `/api/cowork/sessions` | GET | Discover Claude Cowork sessions. |
| `/api/cowork/session/[accountId]/[projectId]/[sessionId]` | GET | Read a specific Cowork session. |

### Local model runtime

| Route | Method | Responsibility |
|---|---|---|
| `/api/models` | GET, DELETE | GET: machine-wide model inventory: shared stores (Hugging Face, Ollama, Whisper, GGUF, GGML), copies private to an App Store app's `data/`, duplicate bytes, and ledger/feature consumers. Never reads outside those roots and never follows symlinks. DELETE `{ key, force? }`: removes the model's shared copies only (HF repo dir, Ollama via its own `/api/delete`, loose files in Cortex-owned or llama.cpp dirs; never LM Studio's store or an app's `data/`). Requires the `x-cortex-models: 1` intent header plus a same-origin loopback `Origin` (`lib/models/request-security.ts`), else 403. A model still claimed answers 409 `model_in_use` with its consumers, and the renderer retries with `force` only after a second confirmation. |
| `/api/models/ollama` | GET | Read-only status of the shared Ollama (`lib/models/ollama-service.ts`): installed, reachable, loopback base URL, and which apps/features hold a lease. Never starts or installs it. |
| `/api/local-llm/config` | GET, POST | Read/write local runtime configuration. |
| `/api/local-llm/status` | GET | Report local runtime and model readiness. |
| `/api/local-llm/discover` | GET | Discover compatible local endpoints/runtimes. |
| `/api/local-llm/models` | GET | List available models. |
| `/api/local-llm/install` | POST | Install/start runtime dependencies. |
| `/api/local-llm/install-model` | POST | Install a selected model. |
| `/api/local-llm/start` | POST | Start the configured runtime. |
| `/api/local-llm/probe-tools` | POST | Test tool-calling compatibility. |
| `/api/local-llm/agent` | POST | Scoped Cortex MCP action boundary for Local LLM plan, confirm, status, and cancel operations. Requires `X-Cortex-Capability` and `X-Cortex-Capability-Session`; it accepts no arbitrary command, endpoint, or credential. |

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

### Private AI Trader routes

These private control routes are `no-store`, require the per-launch
`X-Cortex-AI-Trader-UI-Token`, require a raw loopback `Host`, and accept
Next.js's generated `x-forwarded-host` only when it exactly matches that raw
loopback authority. They are not a renderer API. Electron main calls them
through a fixed path allowlist.

| Route | Methods | Responsibility |
|---|---|---|
| `/api/ai-trader/package` | POST | Fixed-id payload install/update/repair/uninstall after native confirmation/shutdown; UI-token/loopback-only, exact `{action}` body, no arbitrary app id or path. Public generic installers reject `ai-trader`. |
| `/api/ai-trader/config` | GET, PATCH | Read/write normalized non-secret inference source/provider/model/reasoning/timeout/chart/OHLCV/source/mode/disclosure preferences; `reset: true` is reserved for native uninstall. |
| `/api/ai-trader/providers` | GET | Return cached/deduplicated provider readiness, including `needs_capability_fixture` for authenticated live-catalog CLI versions that need the strict launch fixture; `force=1` refreshes without model inference. |
| `/api/ai-trader/providers/[provider]/models` | GET | Return only a strict provider-reported catalog; no static/bundled fallback is accepted. |
| `/api/ai-trader/providers/[provider]/test` | POST | Run one explicit nonce/schema/no-tool capability test with a 30-second per-provider cooldown. |
| `/api/ai-trader/analyze` | POST | Accept only the exact sanitized snapshot/attachment schema, including optional raw OHLCV chart contexts from Hyperliquid or TradingView MCP, reject provider/model/prompt overrides, and return one decision batch or HOLD. |
| `/api/ai-trader/legacy-infer` | POST | Accept one exact, bounded reviewed-UI CLI request: `trade_decision`, `quality_check`, `pick_tokens`, `rank_charts`, or `analyze_history`. Output is schema-validated; the reviewed engine applies all downstream trading/risk rules. |

### AI Trader internal-browser monitor

The independent AI Trader monitor is not a private-control route and does not
accept the UI token. On an explicit App Store **Open monitor** click, Electron
uses `ELECTRON_AI_TRADER_MONITOR_TOKEN` only inside main-process code to set a
scoped HttpOnly cookie in the native internal-browser partition, then navigates
to a clean `/ai-trader-monitor` URL. The renderer receives only that clean URL;
the launch secret is never part of a page URL, history entry, or preload result.

| Route | Methods | Responsibility |
|---|---|---|
| `/api/ai-trader/monitor/snapshot` | GET | Requires that monitor cookie, reads at most 512 KB from the Electron-owned snapshot handoff, and re-whitelists the bounded read-only account shape (masked identity, live/stale state, balances, positions, orders, recent closed fills, net-of-fee coin statistics, and in-process equity samples) before returning it `no-store`. |

The analyze orchestrator reads the authoritative saved selection, verifies the
model again against the live catalog, runs the strict launch fixture first when
readiness is `needs_capability_fixture`, and then starts exactly one isolated
Claude, Codex, or Grok CLI process for the decision. It does not create/resume a
Cortex session, load MCP tools, retry malformed output, or invoke
quality/title/summary calls.

The AI Trader inference config now exposes `includeOhlcv` and `ohlcvSource`.
When `includeOhlcv` is enabled, the snapshot may carry optional OHLCV contexts
even if chart images are disabled; `ohlcvSource` selects whether those bars
come from Hyperliquid or TradingView MCP.

### MCP, graph, Git, usage, and integrations

App API 1.18 extends each `surfaces.mcp` declaration with optional
`activation`, `providers`, `startupTimeoutSec`, and `toolTimeoutSec`. Missing
values normalize to `installed`, every local provider, and no timeout override.
`activation:"session"` requires the app id in the host-derived enabled list;
renderer input cannot provide a command, path, environment, or uninstalled app.
Session PATCH accepts the REA-specific boolean `settings.rea`; new-session JSON
and multipart first-send accept `rea:true`. The server enables it only for typed
Claude/Codex/Meta/Local turns and passes `appMcps:["rea"]` internally; it is not
forwarded to web conversations, voice, HUD, Builder, or unsupported providers.
On Codex, a session-selected app MCP is a required dependency: `turn/start` is
held until app-server reports that server `ready`. A `failed` notification or
startup timeout terminates the turn as `app_mcp_failed` with the retained
diagnostic rather than exposing a partial tool inventory. Required app MCPs also
enable Code Mode so their deferred tools are present in the nested inventory.

App API 1.23 adds the `gmail:auto-reply` permission and three host methods,
`gmailAutoReply.status` (no params), `gmailAutoReply.control`
(`{action, rules?, provider?, source?, threadId?, messageId?}`, action `save | provider |
source | connect | enable | disable | check | resolve`) and `gmailAutoReply.threads`
(`{threadId?, limit?}`: the thread journal list, or one thread with excerpts;
`thread_not_found` 409). `resolve` only clears a held message's review flag. They serve only the first-party `gmail-auto-reply` add-on
(`thisiscortex/cortex-app-gmail-auto-reply`): another app id that declares the
permission is refused with `forbidden` (403). Status returns the same object as
`GET /api/gmail-auto-reply`; control runs through the same serialized runtime
queue as the route (`controlGmailAutoReply` in `lib/gmail-auto-reply/runtime.ts`).
Worker refusals keep their code (`gmail_disconnected`,
`gmail_send_permission_required`, `rules_required`, `invalid_rules`,
`invalid_provider`, `app_not_installed`, …) with HTTP 409. The bridge never
imports the runtime: the runtime registers itself in
`lib/gmail-auto-reply/control-registry.ts` when it loads (Cortex loads it at
boot), and a call before that answers `gmail_auto_reply_starting` (503). An
import edge from the bridge closed a module cycle through
`lib/chatgpt-web-app` that made Turbopack compile its index synchronously and
broke every Codex model listing. No token, Gmail API
call or message body crosses the bridge. A manifest that declares the
permission below `>=1.23` is refused (`manifest_gmail_auto_reply_api_range`).
The add-on itself asks for approval through the permission card before rules,
provider or enable; disable and reads need none.

App API 1.21 lets a window `openPath` refuse with `{error, code}` where
`code` is `docker_missing` or `docker_not_running`; the Store card then offers
Install Docker, or starts a stopped Docker itself, and retries Open (see the
surface route below). It is
also the first build whose host bridge keeps one grant per app across Next
route bundles and restarts a managed service holding a stale host token, which
`llm:invoke` apps with a long-lived control service depend on.

App API 1.20 supplies each app MCP with the normalized, host-owned
`CORTEX_PERMISSION_MODE` for its turn. It is never accepted from an app manifest
or renderer-provided environment. REA requires this contract for dependency
mutations: Plan, missing context and invalid modes cannot install dependencies.
The app adds `rea_dependency_inspect`, `rea_dependency_prepare`,
`rea_dependency_status` and `rea_dependency_cancel` alongside the unchanged
207 upstream tools. Prepare returns a durable job id; status distinguishes
ready/failed/blocked/cancelled and interrupted owners. Missing dependencies
guard the requested operation before target effects and advertise its prepare
action. There is no generic host shell/package-install bridge.

`GET /api/mcp?provider=antigravity` reads agy's native `mcp_config.json` and
returns configured names, transport and `unknown`/`disabled` status with
`removable:false`. It excludes commands, args, URLs and env/header values from
the DTO; this is configuration readback, not connection health. Antigravity
POST/DELETE and plugin mutations remain unsupported. `/api/skills` includes
the bundled `mcp-creator` metadata for Antigravity. Missing and blank config
return an empty list. An unreadable/malformed
Antigravity config returns a sanitized JSON error with HTTP 500.
`POST /api/user-mcps` also accepts `provider:'antigravity'`, calls `agy mcp add`
and verifies native command/args/env readback. DELETE unregisters that target
with `agy mcp remove` and verifies absence. Busy Antigravity temporary MCP
configuration rejects either mutation with HTTP 400 and a finish/stop/retry
message. This is limited to user-created stdio manifests; general native
`/api/mcp` POST/DELETE remain unsupported for Antigravity. The registration target
is distinct from Gemini CLI and does not require Desktop to be running.

#### Agent MCP-management route

`POST /api/mcp/agent` accepts an at-most-8-KiB JSON envelope
`{tool,arguments}` for `mcp_list`, `mcp_add`, `mcp_remove`, `mcp_confirm` or
`mcp_cancel`. `X-Cortex-Capability` must own the same session as the active,
non-stopping `X-Cortex-Turn-Id`; the provider comes only from that turn and must
be Claude, Codex, Antigravity or Meta. Responses are no-store. Success is `{ok:true,...}`;
expected failures are `{ok:false,code,message,...}` with the corresponding HTTP
status. The Cortex stdio wrapper preserves that structured body as an MCP error
result instead of discarding it.

Muse uses an engine-owned session marker and a management-only worker.
`X-Cortex-Muse-Management: 1` resolves the current active Meta turn for that
capability-owned Muse session; stale/no active turns are rejected. Native Muse
user settings are separate from Meta API-key settings. Antigravity management
reads/mutates the persistent baseline under its temporary config lease; injected
runtime credentials remain untouched and never enter the saved baseline.
Antigravity and Muse additions support stdio and HTTP; HTTP entries reject process env variables. Both native runtimes verify
CLI writes by reading configuration back and reserve `cortex_mcp_management`.

`mcp_list {refresh?}` returns credential-free server DTOs. `mcp_add` accepts the
existing `McpServerInput` stdio/http fields with exact keys and bounded strings;
`mcp_remove` accepts `{name}`. Both refresh and preflight before prompting:
duplicate/missing, plugin-owned, claude.ai-owned, non-removable and `cortex`
self-removal requests do not produce a card. The card's decisions are
`allow|deny|reply_in_chat`; it shows the full token-preserving command or URL,
masked env key names, and the provider-global scope. Allow atomically consumes
the pending record before CLI dispatch. Reply/windowless returns
`confirmation_required` with `pendingId`, redacted `summary` and `expiresAt`.
`mcp_confirm` accepts that id only in a later user-initiated turn for the same
session; `mcp_cancel` discards it. Pending ids expire in ten minutes, changed
input invalidates the prior id, and every id is consumable once. A refreshed
result includes an availability note and directs `needs_auth` servers to the
`/mcp` modal.

| Route family | Methods | Responsibility |
|---|---|---|
| `/api/mcp` | GET, POST, DELETE | List, add/update, and remove MCP server configuration. Codex GET omits stdio entries whose executable/script no longer exists and plugin-owned entries without an installed owner. |
| `/api/mcp/agent` | POST | Capability/turn-bound `mcp_list/add/remove/confirm/cancel` envelope for typed Claude/Codex/Antigravity/Meta (including Muse) turns; exact preflight, mandatory card or later-user-message confirmation, redacted response. |
| `/api/mcp/antigravity/catalog` | GET | `q` is a trimmed search of at most 200 characters (400 if longer). Reads the running macOS Antigravity Desktop's `GetAvailableCascadePlugins` RPC, returning `{ entries: [{ id, title, description, link?, installed }] }` with `no-store`. Matches installed IDs against native configuration. Missing/unsupported Desktop is 503 `desktop_unavailable`; transport/schema/config failures are sanitized 502 `catalog_unavailable`. Only current-user recognized Desktop processes and their IPv4 loopback listeners may supply port/CSRF; no renderer-supplied target, no redirects, bounded response/deadline, no templates/credentials returned. Read-only; no installation endpoint. |
| `/api/mcp/connect` | POST | Probe/connect an MCP server. |
| `/api/mcp/desktop`, `/directory` | GET | Discover desktop and directory-provided MCP servers. |
| `/api/mcp/plugin` | GET, POST | Inspect or update MCP plugin configuration. GET can return `503` when the provider catalog fails, so the Plugins view can show a retry instead of an empty catalog. Codex uninstall removes plugin contributions and preserves independent same-name registrations. |
| `/api/openbot/ag-ui` | POST | Managed-token, bounded OpenBot-specific AG-UI text/frontend-tool SSE bridge to the currently selected local engine. |
| `/api/user-mcps` | GET, POST, DELETE | List MCP servers created with the `mcp-creator` skill with per-provider registration read from `~/.claude.json` / Codex `config.toml` / Gemini `~/.gemini/settings.json` (respecting `GEMINI_CLI_HOME`; no CLI health check); register one with a provider from the host (`{ name, provider: 'claude' \| 'codex' \| 'gemini' \| 'antigravity', env? }`, command taken from the manifest, env limited to the manifest's `envKeys`, verified by re-reading the config); and delete one (`?name=`; unregisters from providers, then removes the folder). Gemini mutations use explicit user scope and verify saved command/args/env or removal; `--env` values containing `=` return 400 before writing because Gemini CLI truncates them. GET also installs the skill. |
| `/api/knowledge-graph` | GET | Graph subsystem status/metadata. |
| `/api/knowledge-graph/bootstrap`, `/build`, `/sync-conversation` | POST | Initialize, rebuild, or incrementally sync the vault/index. Bootstrap's `?omitStatus=1` skips the synchronous vault parse once the initial build is done, for callers that ignore the response. |
| `/api/knowledge-graph/graph`, `/search`, `/conversation-search` | GET | Query graph data, vault search, or conversation search. |
| `/api/git/session/[slug]/[sessionId]` | GET, POST, PATCH, DELETE | Read and mutate session-related Git review state. |
| `/api/usage/summary`, `/sessions`, `/quota` | GET | Aggregated usage, contributing sessions, and provider quota. |
| `/api/error-fix`, `/api/error-fix/interrupt` | POST | Run or interrupt the error workflow. Optional `intent:"diagnose"` with a version-1 session or version-2 feature `diagnostics` incident starts an independent Plan-mode, escalation-denied, five-minute diagnosis with per-target single-flight; optional `language` selects en/vi/fr. Diagnosis requires the Cortex-only intent/loopback/Origin boundary for every provider, and emits `done.diagnosticOnly:true`. Omitted intent retains recognized-local-error Full repair; Meta repair retains its same request boundary. JSON bodies are capped at 256 KiB, with a 64 KiB diagnosis limit. In-band error/auth-required and missing completion are failures, not successful repair. |
| `/api/error-fix/incident` | GET | Cortex-only intent/loopback/Origin boundary. Query `feature=app-install&appId=...` or `feature=browser-use&pageId=...&epoch=...`, optionally `incidentId`. Returns no-store `{incident:{version:2,incidentId,target,capturedAt}}` referencing an immutable host snapshot. An existing ID must match the exact app or page/epoch and TTL (409); invalid target/ID is 400. Without an ID, captures explicitly unknown original evidence plus current manifest readback when available. Client timeline/evidence is never accepted. |
| `/api/conversation-projects/import` | POST | Import a Claude.ai, ChatGPT, Gemini, or Grok.com conversation into a project. |
| `/api/appstore/mock-listings` | GET | Return built-in Store listing metadata. |
| `/api/appstore/install` | GET, POST | Inspect/install Store add-ons. CallBot GET also reports filesystem-backed `installed` state and the validated public Builder channel a new install would use, or `null`; it reconciles stale settings state when the expected bundle is absent. Official POST revalidates subscription, then downloads the fixed public prebuilt manifest/app release, verifies its repository/tag, app/bundle identity, exact byte count/SHA-256, and arm64 app/helper/driver payload, and removes quarantine before installing the app and HAL driver. This credential-free lane never requests private CallBot source access, Developer ID/notary credentials, `xcrun`, or a build on the user's Mac. |
| `/api/appstore/apps/:id/settings` | GET | Start the manifest-declared app-owned Settings service when needed, wait for its health endpoint, and redirect to its loopback Settings surface. The service owns its action API; Cortex does not proxy renderer-supplied lifecycle commands. |
| `/api/appstore/apps/:id/update` | GET | Read installed/update metadata and `sizeBytes`, the recursive sum of regular file sizes in exactly `appstore/<id>` (symbolic links are skipped); `sizeBytes` is `null` when the app is not installed, has no cache yet, or the folder cannot be read. The persistent cache has no time expiry and is bound to `install-state.updatedAt`. A normal read returns it immediately, starts one process-local background refresh and sets `sizeRefreshing`; `?sizePoll=1` observes that refresh without restarting it. Pre-manifest products without a receipt (Dopamine, Crucix, Cortex Builder, Postiz, OpenBot, Comp CRM, Chrome DevTools MCP, Skool, OpenMontage, CallBot, Call Assistant) report the sum of their own install folders from `lib/appstore/legacy-install-size.ts`, cached per folder and bound to its mtime and the UTC day; a product whose folders are all absent reports `0`. `?check=1` also checks the selected release source. |
| `/api/appstore/apps/:id/surface` | POST | Resolve `{surface:"window"|"settings"}` from manifest API 1.3, ensure the declared service belongs to the current host-bridge generation, and return its sandbox-window URL. Managed window `openPath` responses must contain an HTTP loopback `openUrl`; unsafe URLs and unknown services are rejected. A refusing `openPath` may send `{error, code}`: `docker_missing` / `docker_not_running` become the engine preflight's Docker wording (`lib/appstore/surface-open-error.ts`), which the Store card turns into Install / Start Docker and an Open retry; other codes pass `error` through. A launch window (API 1.7) answers 409 `surface_launch_only`. |
| `/api/appstore/apps/:id/launch` | GET, POST | API 1.7 launch window surfaces: POST ensures the declared service and asks it to start or focus the app's own native window; GET polls the same `launchPath` without starting anything. The service's `{state: starting\|ready\|failed, message, log?, expectedSeconds?}` is normalized (control characters stripped, 300-char message, newest 40 log lines, 1-600 s estimate) and rendered as progress on the store card. Cortex opens no window. |
| `/api/file-preview/handlers` | GET | Which document extensions an installed app declares it can display: `{handlers:[{appId,title,extensions}]}`. Install state on disk only — no network, no service start, and no `guard()`, because the transcript reads it on every paint and it reveals nothing an installed-apps list does not. The app's private `openPath` is never included. |
| `/api/file-preview/open` | POST | `{path}` → `{appId,title,url,path,permissions}`. Core resolves the serving app from the extension (so install state is authoritative at click time), runs the subscription guard, and canonicalises the path: absolute, inside `os.homedir()`/`os.tmpdir()`, a regular file, with the extension and containment RE-CHECKED after `realpath` so a symlink cannot escape. The app receives the canonical path, never the caller's string, and receives nothing at all when the policy refuses. The declared service's `openPath` must answer `{openUrl}` within 10 s — deliberately shorter than the surface route's 30 s, because the handler mints a URL rather than rendering — on HTTP loopback (`localhost` is refused) and on the port Cortex recorded for that service. Failures: 403 `file_preview_path_forbidden`, 404 `file_preview_not_found` / `file_preview_unavailable`, 409 `file_preview_backend_missing`, 502 `unsafe_open_url` / `unsafe_preview_origin`, 503 `file_preview_timeout` / `file_preview_backend_unavailable`. No window is created on any failure. |
| `/api/appstore/apps/:id/service` | GET, POST | Generic status/start/stop for manifest-declared supervised services. Starts share the host runtime manager; stopping the final service revokes the app bridge. |
| `/api/appstore/apps/:id/config` | GET, POST | Read or patch non-secret manifest-app settings. The response includes the explicit `settingsSurface` declaration; declared engine secrets remain redacted and cannot be written. |
| `/api/appstore/pricing` | GET | What this product's two passes cost, read by thisiscortex from the Whop plans the checkout sells (`POST /api/appstore/subscription` `{action:"pricing"}`, cached 5 min). `{ pricing: { access, builder } }` with `{currency, price, initialPrice, trialDays, billingDays}` each, or `{ pricing: null }` when the service cannot say; the pass popups then show built-in fallback prices (Cortex $9/$99, W3I $29.99/$149.99). |
| `/api/appstore/subscription` | GET, POST | Read current entitlement or run `checkout`, `receipt`, or `license`. GET answers the **App Store** entitlement: that is the product's Builder Pass (an access pass alone is inactive, and `requireActiveAppStoreSubscription` enforces the same); the Builder Pass is per product (`builder` for Cortex, `w3i_builder` for W3I, picked from the build's product). `GET ?scope=access` answers Cortex access (Cortex Pass or Builder Pass), which only the Cortex access gate reads. `license` accepts a candidate captured from the active product's fixed Whop Software-app page, adds the build's Cortex/W3I product discriminator, validates it through the hosted subscription service, and atomically stores only a valid key. The route holds no Whop credential. Electron uses `GET ?gate=1` as its open authority: only a recent verified active entitlement is reusable; inactive returns 402 and unavailable returns 503. |
| `/api/appstore/subscription` (license management) | GET, POST | `GET ?scope=cortex` is the Cortex Pass alone plus `hasKey`/`maskedKey` (no Builder Pass layered on). `POST {action:"remove"}` deletes the saved Cortex Pass license; it needs the Builder-studio UI header (`isUserInterfaceRequest`) and returns 403 otherwise. `/api/builder/pass` accepts the same `{action:"remove"}` (studio click only). Re-entering a key reuses `{action:"license"}`. |
| `/api/appstore/apps/callbot/update` | GET | Without `check=1`, reads installed CallBot version and channel-keyed cache from disk. With `check=1`, checks the selected public release channel; returns shared installed/available version, updateAvailable, fromCache and surfaces fields. Check failures return 503 without changing the app. |
| `/api/appstore/callbot-config` | GET, PUT, POST | Read/update the curated Callbot configuration; launch (with a fresh active-subscription check) or restart Callbot. |
| `/api/appstore/callbot-config/readiness` | GET | Report Callbot prerequisites and configuration readiness. |
| `/api/appstore/dopamine-config` | GET, PUT, POST | Inspect Dopamine/TradingView readiness, save the public account address and input-only API-wallet signing credential, explicitly start/stop the supervised trading service, and start/stop/open the read-only monitor; monitor start/open requires a fresh active subscription. |
| `/api/appstore/postiz-config` | GET, PUT, POST | Read/update Postiz port, MCP URL, and redacted API-key state; require a fresh active subscription and ensure the installed stack is ready before Open. |
| `/api/appstore/postiz-env` | GET, PUT, POST | Read/update curated redacted provider environment fields, explicitly reveal one saved secret, or restart Postiz. |
| `/api/bot` | GET, POST | One bounded poll returns every WhatsApp account's label, linked number and lifecycle (`stopped/loading/qr/authenticated/syncing/ready/stopping/error`) while preserving Personal's legacy top-level status fields. POST uses host-generated account IDs for create/rename/settings/start/stop/logout/remove; no path/auth input is accepted. Personal cannot be removed and no account auto-starts after relaunch. |
| `/api/bot/qr`, `/api/bot/logs` | GET | Account-scoped WhatsApp authentication QR and bounded logs selected by `accountId`; QR payload remains UI-only and never enters agent tools. |
| `/api/claude-remote-control/session` | GET, POST | Per-session Remote Control for one Claude session (`slug`, `sessionId`). GET returns `phase` (`off`, `connecting`, `active`, `awaiting_confirmation`, `stopping`, `error`), the claude.ai session link, open question and error. POST `{action:'start', title?}`, `{action:'stop'}`, or `{action:'answer', yes}`. While active, `POST /api/session/{slug}/{sessionId}` pastes the message into that process and answers with a single `done` line (`remoteControl: true`); 409 `remote_control_not_ready` while it is still connecting. |
| `/api/codex-remote-control` | GET, POST | Codex Remote Control: `{ status, pairing }` where `status` has `phase` (`off`, `connecting`, `connected`, `error`), the daemon setting `enabled`, `daemonRunning`, `connection`, `serverName`, `environmentId`, CLI/daemon versions, paired `clients`, `errorCode`/`error`; `pairing` is the open offer (`manualPairingCode`, `expiresAt`, `claimed`) or null. POST `{action:'enable', enabled}`, `{action:'pair'}` (409 unless connected), `{action:'cancel_pairing'}`, `{action:'revoke', clientId}` (404 for an unknown device). The full pairing code is never returned. |
| `/api/claude-remote-control` | GET, POST | Claude Remote Control status (`phase`, environment URL, label, capacity, open question, error, restart time, bounded log). POST `{action:'update', enabled?, directory?, spawnMode?, permissionMode?}` saves and reconciles the server; `{action:'answer', yes}` answers the CLI's open yes/no question (409 when none is open). |
| `/api/telegram-bot` | GET, POST | Telegram sidecar status and lifecycle. Status adds `password` (waiting on two-step verification) and reports whether api_id/api_hash are stored; a start without them is refused with a message. |
| `/api/telegram-bot/qr`, `/api/telegram-bot/logs` | GET | Telegram login QR (rendered server-side from the pending `tg://login` token) and the bounded process log. |
| `/api/telegram-bot/password` | POST | Forward a two-step verification password to the waiting sidecar over its private IPC channel. Never persisted, logged, or echoed in the response; refused when nothing is waiting. |
| `/api/telegram-bot/credentials` | GET, PUT, DELETE | Read whether an application is configured, save api_id/api_hash, or unlink. api_hash is write-only — no response ever returns it — and an empty submit keeps the stored value. |
| `/api/accountant` | GET, PATCH, PUT, DELETE | Read, create/update, or explicitly delete WhatsApp Accountant company-group configuration for bounded `accountId`; PATCH starts a new conversation for one configured group. |
| `/api/accountant/groups` | POST | Ask the selected already-connected WhatsApp account worker to scan its current chats and append observed groups plus cached member names/phone numbers to that account's Accountant state; returns a group count or a clear not-ready/error response. |
| `/api/accountant/agent` | GET, POST | Read account-scoped Accountant context and perform explicit company save/delete/config-sync/receipt-sync actions for local agent use. |
| `/api/accountant/google-drive` | GET, POST | Read the selected account's Drive receipt-sync status or upload one/all recorded receipts. |
| `/api/accountant/google-sheets` | GET, PUT, POST, DELETE | Read, connect, synchronize, or disconnect the selected account's Accountant Google Sheets configuration target. |
| `/api/accountant/skill` | GET, PUT | Read or update the shared Accountant skill source and regenerate company copies across registered account workspaces. |
| `/api/subscriber` | GET, POST | Subscriber service status and lifecycle. |
| `/api/reflex-workspace` | GET, POST | Cortex Reflex workspaces: GET lists them with the flat role list the sidebar uses; POST `{provider,name,folder}` (same-origin only; `folder` is required, no default, and must be an existing absolute directory; missing → 400 `reflex_folder_required` and becomes the parent of `reflex-<name>`) creates the `reflex <name>` folder and its Settings, Stimulus and Action sessions. 409 for a duplicate name or a signed-out provider. |

### Exact route inventory

This literal index is intentionally redundant with the grouped descriptions so
an agent can diff the documentation against `find app/api -name route.ts`.

| Route | Exported methods |
|---|---|
| `/api/about` | GET |
| `/api/action-macro` | GET, POST |
| `/api/agent-models` | GET |
| `/api/antigravity-cli/install` | GET, POST |
| `/api/antigravity-cli/login` | GET, POST |
| `/api/antigravity-cli/status` | GET |
| `/api/approvals/request` | POST |
| `/api/ios-simulator/build-approval` | POST |
| `/api/android-emulator/build-approval` | POST |
| `/api/questions/request` | POST |
| `/api/appstore/install` | GET, POST |
| `/api/appstore/mcp` | POST |
| `/api/mini-apps/agent` | POST |
| `/api/conversation-mcp` | POST |
| `/api/appstore/subscription` | GET, POST |
| `/api/appstore/callbot-config` | GET, PUT, POST |
| `/api/appstore/callbot-config/readiness` | GET |
| `/api/appstore/crucix-config` | GET, PUT, POST |
| `/api/appstore/crucix-skill` | GET, POST, PUT, DELETE |
| `/api/appstore/dopamine-config` | GET, PUT, POST |
| `/api/appstore/mock-listings` | GET |
| `/api/appstore/postiz-config` | GET, PUT, POST |
| `/api/appstore/postiz-env` | GET, PUT, POST |
| `/api/bot` | GET, POST |
| `/api/bot/logs` | GET |
| `/api/bot/qr` | GET |
| `/api/telegram-bot` | GET, POST |
| `/api/telegram-bot/credentials` | GET, PUT, DELETE |
| `/api/telegram-bot/logs` | GET |
| `/api/telegram-bot/password` | POST |
| `/api/telegram-bot/qr` | GET |
| `/api/accountant` | GET, PATCH, PUT, DELETE |
| `/api/accountant/groups` | POST |
| `/api/accountant/agent` | GET, POST |
| `/api/accountant/google-drive` | GET, POST |
| `/api/accountant/google-sheets` | GET, PUT, POST, DELETE |
| `/api/accountant/skill` | GET, PUT |
| `/api/claude-cli/login` | GET, POST |
| `/api/claude-cli/status` | GET |
| `/api/cli-updates` | GET, POST |
| `/api/cli-anything/catalog` | GET |
| `/api/cli-anything/tools` | GET |
| `/api/cli-anything/operations` | GET, POST |
| `/api/claude-desktop/open` | POST |
| `/api/claude-desktop/status` | GET |
| `/api/claude/conversation/[id]` | GET, POST |
| `/api/claude/conversations` | GET, POST |
| `/api/claude/file/[uuid]` | GET |
| `/api/claude/upload` | POST |
| `/api/codex-cli/login` | GET, POST |
| `/api/codex-cli/status` | GET |
| `/api/codex/automation` | POST |
| `/api/codex/conversation/[id]` | GET, POST |
| `/api/codex/conversation/[id]/lock` | POST, DELETE |
| `/api/codex/conversations` | GET, POST |
| `/api/codex/file/[id]` | GET |
| `/api/codex/locked-chats/list` | POST |
| `/api/codex/locked-chats/status` | GET |
| `/api/codex/locked-chats/verify` | POST |
| `/api/codex/transcribe` | GET, POST |
| `/api/codex/upload` | POST |
| `/api/computer-control` | POST |
| `/api/conversation-projects/import` | POST |
| `/api/cortex-skills` | GET |
| `/api/cortex-skills/[name]` | GET |
| `/api/crucix/bridge` | GET, POST |
| `/api/crucix/subscriptions` | GET, POST, PATCH, DELETE |
| `/api/cowork/session/[accountId]/[projectId]/[sessionId]` | GET |
| `/api/cowork/sessions` | GET |
| `/api/error-fix` | POST |
| `/api/error-fix/interrupt` | POST |
| `/api/gemini/conversation/[id]` | GET, POST |
| `/api/gemini/conversations` | GET |
| `/api/git/session/[slug]/[sessionId]` | GET, POST, PATCH, DELETE |
| `/api/goal` | GET |
| `/api/grok-cli/install` | GET, POST |
| `/api/grok-cli/login` | GET, POST |
| `/api/grok-cli/status` | GET |
| `/api/grok/conversation/[id]` | GET, POST |
| `/api/grok/conversations` | GET |
| `/api/grok/control` | POST |
| `/api/internal-browser` | GET, POST |
| `/api/kimi-cli/install` | GET, POST |
| `/api/error-fix/incident` | GET |
| `/api/kimi-cli/login` | GET, POST |
| `/api/kimi-cli/status` | GET |
| `/api/knowledge-graph` | GET |
| `/api/knowledge-graph/bootstrap` | POST |
| `/api/knowledge-graph/build` | POST |
| `/api/knowledge-graph/conversation-search` | GET |
| `/api/knowledge-graph/graph` | GET |
| `/api/knowledge-graph/search` | GET |
| `/api/knowledge-graph/sync-conversation` | POST |
| `/api/local-file` | GET |
| `/api/local-llm/config` | GET, POST |
| `/api/local-llm/discover` | GET |
| `/api/local-llm/install` | POST |
| `/api/local-llm/install-model` | POST |
| `/api/local-llm/models` | GET |
| `/api/local-llm/probe-tools` | POST |
| `/api/local-llm/agent` | POST |
| `/api/local-llm/start` | POST |
| `/api/local-llm/status` | GET |
| `/api/meta-model-api/config` | GET, POST, DELETE |
| `/api/models` | GET, DELETE |
| `/api/models/ollama` | GET |
| `/api/meta-model-api/models` | GET |
| `/api/meta-model-api/status` | GET |
| `/api/meta-model-api/test` | POST |
| `/api/local/transcribe` | POST |
| `/api/voice/assets/[asset]` | GET |
| `/api/voice/capability` | GET |
| `/api/voice/realtime/response-diagnostic` | POST |
| `/api/voice/realtime/playback-ready` | POST |
| `/api/voice/realtime/recover` | POST |
| `/api/voice/tts-config` | GET, PUT |
| `/api/voice/tts` | POST |
| `/api/voice/read-aloud` | POST |
| `/api/voice/vocab` | GET |
| `/api/mcp` | GET, POST, DELETE |
| `/api/mcp/agent` | POST |
| `/api/mcp/antigravity/catalog` | GET |
| `/api/mcp/connect` | POST |
| `/api/mcp/desktop` | GET |
| `/api/mcp/directory` | GET |
| `/api/mcp/plugin` | GET, POST |
| `/api/openbot/ag-ui` | POST |
| `/api/user-mcps` | GET, POST, DELETE |
| `/api/project-files` | GET |
| `/api/projects` | GET |
| `/api/projects/[slug]` | GET, DELETE |
| `/api/projects/[slug]/name` | PUT |
| `/api/project-pins` | PUT |
| `/api/project-tags` | GET, POST, PATCH, DELETE |
| `/api/project-tags/assignments` | POST, PUT |
| `/api/session-catalog` | GET |
| `/api/session-catalog/resolve` | POST |
| `/api/session-forks` | POST |
| `/api/session-forks/[forkId]` | GET |
| `/api/session-forks/[forkId]/history` | GET |
| `/api/session-forks/[forkId]/first-send-capability` | POST |
| `/api/session/handoff` | POST |
| `/api/session/usage-self` | GET |
| `/api/session/[slug]/[sessionId]` | GET, POST, PATCH, DELETE |
| `/api/session/[slug]/[sessionId]/name` | PUT |
| `/api/session/[slug]/[sessionId]/background-tasks` | GET |
| `/api/session/[slug]/[sessionId]/background-tasks/[taskId]/output` | GET |
| `/api/session/[slug]/[sessionId]/background-tasks/[taskId]/stop` | POST |
| `/api/session/[slug]/[sessionId]/subagents` | GET |
| `/api/session/[slug]/[sessionId]/subagents/[agentId]/page` | GET |
| `/api/response-styles/settings` | GET, PUT |
| `/api/session/[slug]/[sessionId]/response-style` | GET, PUT |
| `/api/session/[slug]/[sessionId]/context` | GET, POST |
| `/api/session/[slug]/[sessionId]/approval` | POST |
| `/api/session/[slug]/[sessionId]/interrupt` | POST |
| `/api/session/[slug]/[sessionId]/steer` | POST |
| `/api/session/live-turn` | GET |
| `/api/session/new` | POST |
| `/api/session/new/approval` | POST |
| `/api/session/new/interrupt` | POST |
| `/api/session/new/steer` | POST |
| `/api/session/running` | GET |
| `/api/session/recent` | GET |
| `/api/prompt-suggestion` | POST, DELETE |
| `/api/settings` | GET, PATCH |
| `/api/messengers/contact-space` | GET, PATCH, POST, PUT |
| `/api/skills` | GET |
| `/api/status` | GET |
| `/api/observability/health` | GET |
| `/api/reflex-workspace` | GET, POST |
| `/api/subscriber` | GET, POST |
| `/api/track` | POST |
| `/api/update` | GET, POST |
| `/api/uploads` | POST |
| `/api/usage/quota` | GET |
| `/api/usage/quota/live` | GET |
| `/api/usage/sessions` | GET |
| `/api/usage/summary` | GET |

## High-use HTTP contracts

### General conventions

- Routes are dynamic Node handlers because they read local mutable state,
  processes, or provider data.
- Ordinary failures return JSON `{ error, ...optional fields }` with a useful
  4xx/5xx status. Once an NDJSON response has started, failures are stream
  events instead.
- Provider selection is an `EngineKind` in a body or `provider` query. Missing
  provider falls back to `settings.defaultProvider`; invalid values must not
  silently create a sixth provider kind.
- Local filesystem and process routes are not designed as an internet-facing
  multi-user API. Loopback binding is part of the trust model.

### Create and continue local sessions

`POST /api/session/new` accepts JSON or multipart form data.

| Field | Type/meaning |
|---|---|
| `message` | Required unless multipart `files` are present. |
| `cwd` | Optional working directory; `~` is expanded. Missing creates an app-managed Documents directory. |
| `provider` | Optional engine kind; may also be a query parameter. |
| `chat` | Codex-only chat-directory mode. |
| `model`, `reasoning` | Validated against the live/fallback provider catalog. |
| `browserMemory` | Hidden, size-limited runtime context normalized by `lib/browser-memory.ts`. |
| `systemPrompt` | Stable system/developer guidance, separate from untrusted runtime memory. |
| `ponytailMode` | Optional Cortex-native implementation guidance: `off`, `lite`, `full`, or `ultra`; defaults to `off`. Kimi rejects non-off values until resumed ACP instructions can be replaced safely. |
| `computerControl`, `obsidian` | Per-session tool opt-ins. |
| `cortexBuilder` | Explicit Builder-assistant opt-in for every `EngineKind`; sessions whose cwd is the configured Builder Develop workspace receive the same MCP and fixed publish/readback safety guidance automatically. |
| Cortex capability context | Route-owned `{ origin, surface }` attaches the read-only guide MCP and, on `surface:cortex`, the action MCP. Realtime may additionally carry an opaque active-call handle; clients cannot supply it on typed routes. |
| multipart `files` | Composer files staged under the selected cwd; each is limited to 25 MiB. |

`POST /api/session/[slug]/[sessionId]` accepts JSON `message`, `provider`,
`model`, `reasoning`, `browserMemory`, `systemPrompt`, and an array of absolute
attachment paths previously returned by `/api/uploads`. Either text or an
attachment is required. Both routes return the NDJSON protocol described above.
For every successful real provider invocation, `done.model` is the normalized
effective model reported by the engine or the validated route selection. It is
additive, so older consumers can ignore it.

### ChatGPT Dots

The data routes use the Codex Bearer token through `lib/codex-web.ts`
(`codexGet`/`codexPost`); see `plans/dots-codex-findings.md` for the verified
chatgpt.com contract (`/backend-api/cloud-aeons`,
`/backend-api/messaging/rooms/{room}/messages`, `?limit&before=<message id>`,
send body `{content:{text}, request_id}`, read mark
`POST /backend-api/messaging/rooms/{room}/read {last_read_at}`).

- `GET /api/dots[?viewing=<dotId>][&wait=1]` returns `DotsSnapshot`
  (`availability: unknown|signed_out|none|ready`, `threads[{dot, messages,
  awaitingReply, runningActivity, lastReadAt}]`, `refreshedAt`, `error`,
  `chatgptApp: {installed, running} | null`) from the in-process watcher cache.
  `viewing` is the open panel's heartbeat (six-second lease): it selects the
  2.5 s cadence, keeps that dot's replies out of notifications, and moves the
  account's read mark on chatgpt.com to the newest message (best effort, once
  per message). `lastReadAt` is the later of that mark and the one in the dot
  list (refreshed every 60 s), so a reply read on the phone is read in Cortex.
  `chatgptApp` is macOS only (`lsappinfo`/`mdfind` for bundle
  `com.openai.codex`, the app where a dot's reminders run); null elsewhere.
  `wait=1` waits up to 10 s for a first or stale-absent refresh.
- `POST /api/dots` `{dotId, text, requestId}` sends one message; `requestId`
  must be a client UUID reused on retry. 400 on invalid input, 502 with a
  bounded message when ChatGPT refuses.
- `GET /api/dots/earlier?dotId&before=<message id>` returns one older page.
- `POST /api/dots/chatgpt-app` opens the ChatGPT desktop app on its Dots
  screen (`open -b com.openai.codex codex://dots`); `{opened}`, 409 when it
  could not (not macOS, not installed).

Messages are sanitized to `{id, fromDot, text, createdAt, requestId, links?,
activity?}`: `links[{url, title, description, thumbnailUrl}]` from
`content.attachments` of type `link` (http/https only, https thumbnails), and
`activity {title, status: running|done|failed, summary}` from
`message_metadata.browser_activity` (those messages have no text). A running
activity notifies once, when it ends. Raw backend objects never reach the
renderer. The side-chat launcher item can be hidden beside the desktop-pet
controls in Settings → Desktop or through its right-click **Hide GPT Dot** menu (both write localStorage
`cortex.dots.showBubble.v1`); notifications and their clicks still work. Electron's own poll of
`/api/session/notifications` starts the watcher, so notifications work before
any panel opens. A native notification click sends `dots:open {dotId}` to the
workspace; the preload exposes it as `claudeSessions.dots.onOpen` and buffers
one request until a subscriber exists.

### Session notification feed

`GET /api/session/notifications?after=<non-negative-integer>` is a read-only,
`Cache-Control: no-store` Next-to-Electron bridge. Omitting `after` establishes
a baseline (`events: []` plus `latestSeq`); a malformed, repeated, negative, or
unsafe cursor returns 400. A retained cursor response is:

```json
{"latestSeq":42,"reset":false,"events":[{"seq":42,"kind":"approval_required","activation":{"type":"durable","provider":"codex","slug":"…","sessionId":"…"},"label":"","emittedAt":0}]}
```

The process-memory feed retains at most 128 ten-minute records. A cursor older
than retention returns `reset: true` with no replay. The allowlisted kinds are
`task_completed`, `approval_required`, `question_required`, `app_alert`, and
`dot_message`; a `dot_message` carries `{type:'dot', dotId}` as its activation
(never a session) and every other kind rejects that target; serialized
records contain only sequence, kind, bounded activation, sanitized session
name, bounded first reply paragraph, optional opaque one-use approval action,
and time—never prompt/question/options/command/cwd/approval body or id/tool
input/turn id/credential data. The POST routes publish one final success per whole task
and the shared event sink publishes valid attention edges. Native automation
and `X-Cortex-Notification-Owner: remote-resume|messenger|product` callers are
excluded from both publication paths. The header only suppresses alerts; it
does not authorize execution. `GET /api/session/notifications?resolveDraft=<UUID>`
returns a bounded adopted activation or null, with no control authority.
The feed and its action endpoint require the per-launch
`ELECTRON_TASK_NOTIFICATION_TOKEN` outside isolated verifier contexts.
`POST /api/session/notifications` consumes one opaque action token and can only
resolve its exact still-pending non-question approval as `allow` once.
`task-notifications:*` IPC exposes native status/request/not-now/fixed settings
recovery, focused-attention reporting, preference read/write, a fixed-filter
custom-sound picker, in-app/sound delivery events, and activation through the
existing bounded target path. Preference mutation, picking, and in-app
activation and in-app Allow once accept only the exact live main top frame/origin. Renderer input
cannot create a notification or select its title/body/URL. Custom playback
receives an opaque id rather than a filesystem path.
On Windows, `requestPermission()` may initialize desktop notification identity
with a fixed silent, popup-suppressed probe only when the WinRT setting reports
`ERROR_NOT_FOUND`. It removes that probe and reads the OS setting; it cannot
override application/user/manifest/policy denial. Passive `status()` never
initializes a toast, and unexpected native failures remain `unknown`.
`task-notifications:in-app` carries only `{kind,providerLabel,label,body,
activation,pendingKind,action?,emittedAt}`. `label` is the sanitized session
name, `body` is the bounded completion excerpt or fixed attention copy, and
`action` is an opaque one-use Allow once capability. The renderer escapes both
strings and cannot author native copy or approval ids. Preference `customSound` metadata is read-only to the renderer:
`setPreferences` ignores that input field and validates any `custom:<id>`
selection against main's current imported file.

For an existing Codex task whose fresh persisted lifecycle is already active,
the continue route rejects a concurrent resume with HTTP `409` and
`code: "codex_external_turn_active"`. A second persisted-state check runs at
stream startup and emits the same code in an NDJSON `error` if another client
won the preparation-time race. The renderer removes its optimistic prompt and
restores the composer draft for either form.

An existing Antigravity `import:*` session is history-only. Its provider runner
rejects continuation before auth or `agy` process launch; the NDJSON stream
terminates with `code: "antigravity_session_read_only"`. This server-side guard
applies even when a caller bypasses the renderer's disabled composer.

If the provider's own `thread/resume` synchronization still reports its exact
single-writer conflict after those guards, the stream emits a terminal NDJSON
`error` with `code: "codex_thread_writer_conflict"` and stable retry-later copy.
That conflict is not retried and, because `turn/start` never succeeded, Cortex
does not append a synthetic aborted turn to the provider rollout.
The composer shows every busy rejection (`codex_external_turn_active`,
`codex_thread_writer_conflict`, `external_session_active`,
`session_turn_in_progress`; see `isSessionBusyRejection`) as a neutral notice
with a *Send again* action over the restored draft, not as a red send error.

Other operations on the session resource:

| Operation | Contract |
|---|---|
| GET | `provider`; `filePath` returns only the provider transcript path. Codex additionally accepts `limit=1..500` and `before` and returns pagination plus estimated context tokens. Rollout-backed reads may add `activeTurn` and opaque `revision`. |
| PATCH | `{ settings: { permissionMode?, ponytailMode?, computerControl?, obsidian?, voiceNarration?, voiceMode?, voiceName?, voiceFilter?, voicePersona? } }` or the fields at top level. `permissionMode` is `default`, `plan`, `approve-all`, or `full`; `ponytailMode` is `off`, `lite`, `full`, or `ultra`; narration is `off`, `minimal`, `normal`, or `detailed`; mode is `auto`, `codex-realtime`, or `stt-tts`; name is a bounded voice name or `null`; filter is `off`, `cinematic`, or `voice-conversion`; personality is `cortex` or `jarvis`. An active realtime call receives permission and Ponytail changes in place for its next durable executor turn; transitions to or from Full permission return `realtimePermission.restartRequired`. Personality changes remain transactional. Enabling Computer first joins or starts shared CuaDriver provisioning and persists the session opt-in only after readiness; disabling updates only that session's stop sentinel and cannot stop another session. For a Muse subscription projection, a changed Computer value also retires the shared warm Muse host after persistence so the next turn can reload the session's construction-time MCP set; active leases drain before that host closes. Kimi rejects non-off Ponytail values. |
| DELETE | `provider` query; succeeds only when the selected engine implements deletion. |

Approval NDJSON events expose only normalized `kind`, title/body fields,
`source`, `scopeKey`, normalized `networkTarget`, and provider-supported
`availableDecisions`; raw credentials and transient provider metadata are not
forwarded. Approval POST accepts `allow`, `allow_always`, `deny`, or the UI-only
`approve_all`. The latter persists `approve-all` for the conversation and
resolves all pending requests as provider-facing `allow_always`; it is never
sent as a provider protocol value.

`GET /api/session/[slug]/[sessionId]/export` is a read-only local-provider
export boundary. It requires `provider`, accepts `format=markdown|json`, and
optionally selects one user-owned turn by zero-based `turn` or ISO
`turnTimestamp` (timestamp is preferred for paginated Codex history). It returns
an attachment built from the normalized conversation, not the raw transcript:
visible events remain chronological, common credentials and hidden runtime
wrappers are redacted, provider-private reasoning and embedded media bytes are
omitted, and active-turn exports are marked partial. Full-session export uses
the engine's explicit `{ full: true }` read contract, bypassing the 240-message
interactive windows used by Antigravity, Grok, and Kimi without changing their
ordinary session GET behavior. Export metadata reports the normalized source
message count. Invalid selectors are
`400`; a valid selector that does not resolve is `404`; the response is
`Cache-Control: no-store` and never changes provider or Cortex state.

`format=jsonl` is the exception to that normalization and ignores turn
selectors. It returns the provider's own JSONL transcript file verbatim
(`X-Cortex-Transcript-Kind: provider`), unredacted, when the engine resolves a
`.jsonl` session file of at most 25 MB — the per-file attachment cap of
`/api/session/new`. Otherwise it returns one `{role, text, timestamp}` object per
line from the full normalized read (`X-Cortex-Transcript-Kind: normalized`). It
backs **Continue conversation…** and is only ever handed to a local CLI session.

For an ordinary rollout-backed GET, `activeTurn: true` means a fresh persisted
`task_started` has not been settled by the corresponding lifecycle events. It
is read-only provider state and does not grant access to the interrupt,
approval, or steering registries. Cortex currently uses it for external Codex
observation only.

These GET responses send `Cache-Control: no-store` and a weak `ETag` derived
from the opaque rollout revision plus the effective page, active marker, and
session settings. A matching `If-None-Match` returns `304` with no body. The
validator includes the effective page, title, cwd, message count, lifecycle and
settings. Its rollout revision uses device, inode, size and high-resolution
timestamps, so atomic replacement and ordinary in-place rewrite invalidate the
prior ETag. The remaining conditional-read qualification is active-WAL cost and
the full latency matrix in the session-performance plan.

### Settings

`GET /api/settings` first performs the offline Dopamine plugin safety migration
for existing managed installs and known provider caches, then returns the
normalized settings object. It patches only plugin code, records a bounded
`plugin-safety-migration.json` diagnostic, preserves trading/provider state and
starts no Desktop, service, dependency install or provider CLI. Failed migration
is retried on a later launch or named activation; provider turn overrides keep
unverified plugins disabled. That migration adds no response field. `PATCH` is a partial
update, but the server validates every supplied field and writes the fully
normalized result. Accepted top-level fields are:

```text
autoReplyEnabled | autoReplyProviders | whatsappSystemPrompt | defaultProvider
permissionMode | autoUpdateEnabled | promptSuggestionsEnabled | agentModelByProvider | agentReasoningByProvider
agentFastModeByProvider | fontScale | installedProducts | conversationGraphExtractor
cortexVoicePrompt
defaultRealtimeVoicePersona | voiceExecutorModel
```

`voiceExecutorModel` is `balanced` (default) or `session`. Legacy `fast` values
normalize to `balanced`, and new API writes reject `fast`. It is app-wide, appears
in Voice settings even without an active call and as the **Replies** control in
the live voice stage, and chooses which model answers voice turns on both voice
paths. `balanced` uses the chat model for delegated work and a supported medium
reasoning floor; `session` uses the chat picker's model (`agentModelByProvider` /
`agentReasoningByProvider`) for every voice turn. Live voice turns read it per
request. A realtime call re-reads it and the picker selection before each
delegated executor turn, validated against the executor catalog discovered at
call start, so a change during the call applies to the next executor turn and
never to one in flight. It does not change the realtime speech/relay model.
Multi-source browser research uses the session model, so source verification
does not run on an unsupported ChatGPT Web executor.

Model/reasoning updates are checked against the selected provider's current
catalog; product IDs are checked against the built-in allowlist.
`agentFastModeByProvider` is a partial boolean map. `false` is accepted for any
canonical provider; `true` is accepted only for Claude or Codex when the final
selected live model advertises a valid Fast capability. When model and Fast are
patched together, model validation happens first. Disk normalization forces the
five unsupported providers to `false`, while a previously saved Claude/Codex
`true` survives later capability loss and remains inert until eligibility
returns. The client supplies no tier string: session POST derives Claude's
boolean or Codex's exact tier/default sentinel server-side.
`defaultProvider: "meta"` is accepted only while the host Meta feature flag is
enabled; direct session turns enforce the same gate independently. Meta session
start/continue and error-fix turns use the host-persisted Meta model/reasoning
selection rather than a renderer request payload.
`cortexVoicePrompt` is `null` or a string of at most 4,000 characters; blank or
the exact built-in Cortex prompt normalizes to `null`. Saving it also refreshes
all active Cortex realtime sessions best-effort, while persistence remains
authoritative for the next call.
`defaultRealtimeVoicePersona` is `cortex` or `jarvis`; Settings writes it when
no existing local session owns the personality picker, and fresh voice drafts
inherit it before their canonical session is created. Local LLM and
Knowledge Graph fields have dedicated routes/internal writers rather than being
general PATCH inputs here. The response is the saved normalized settings.

### Conversation MCP: search/history, transcripts, open/fork/import/merge

`POST /api/conversation-mcp` accepts exactly `{tool, arguments}`. It authenticates
`X-Cortex-Capability` against the loopback origin and a matching active
`X-Cortex-Turn-Id` before reading the body (`isActiveAuthorizedTurn`; a realtime
voice call's approval id counts while the session's executor turn runs). Missing,
foreign-session, revoked or stopped authority returns 403. JSON requests are
limited to 16384 bytes, exact argument keys are enforced, and responses are no-store with a 128 KiB budget.
Success is `{ok:true,...}`; errors are `{ok:false,code,error}`. Provider error
status/known code is retained without echoing private request/credential text;
unknown codes become `source_http_<status>`.

The existing `cortex` server advertises these 12 tools only with host capability
and approval-turn authority. Provider wiring and the voice durable-executor
boundary are inherited from that server; no new persistent MCP configuration is
written. Meta Muse subscription does not receive the core MCP bundle; its
separate session construction may attach only the management server and an
explicitly enabled `computer_control` server.

| Tool | Arguments and result |
| --- | --- |
| `conversation_search` | `query` (1–200 chars), optional unique `sources` (local/chatgpt/claude/gemini/grok-web; defaults all), `limit` (1–50, default 25). Returns independent `{source,ok,scope,items}` sections or source errors. Local results include `readRef` with exact transcript tool identities. Gemini/Grok search is recent-100 titles only, excluding the renderer opened-body cache. |
| `conversation_list` | `source` (local/chatgpt/claude/gemini/grok-web/cowork); local requires seven-provider `provider`. Optional `cursor`, `limit` (1–50, default 25). Local preserves catalog rows/coverage/cursor. ChatGPT preserves account pagination; Claude's list is the recent 50; Gemini/Grok use their recent 100; Cowork is local read-only history. |
| `transcript_read` | `source`, `conversationId`; local also `provider`,`slug`, Cowork also `accountId`,`projectId`. Optional supported local `agentId`, `format` (json/markdown, default json), `cursor`, `maxChars` (256–24000, default 12000). Returns `content`, `start`,`end`,`totalChars`,`snapshot`,`nextCursor`,`activeTurn`,`warnings` and source identity. Concatenate fragments before parsing JSON. JSON includes local `forkPoints` (`sourceMessageIndex`,`cutoff`); selectors grant no write authority. |
| `subagent_list` | `provider`,`slug`,`conversationId`; optional `offset`,`limit` (default 25). Returns bounded Claude/Codex/Meta references, `total`,`nextOffset`. Other providers return 422 `subagents_unsupported`. |
| `session_open` | Exact local `provider`,`slug`,`conversationId`; optional `surface` (`workspace` default or `popup`). After provider readback, dispatches only that identity to the private Electron session-open host. Returns `state:"accepted"` after native acceptance, not transcript health. It never accepts URL/cwd/title/path or sends/resumes the session; unavailable desktop is `desktop_required`. |
| `session_create` | Exact local `provider`, `message` (<= 8000 chars); optional absolute existing `cwd` (default `~/cortex-custom`), `open` (default true), required `clientRequestId`. Approval-gated mutation: creates a `create`-origin session through the shared child-turn lease, runs the first turn in `plan` (read-only) mode, then opens it in the workspace. Result `session:{provider,slug,sessionId,cwd}`, `reply`, `opened`; poll `conversation_operation_status`. A failed open reports `opened:false`, never a failed create. |
| `fork_create` | `sourceProvider`,`sourceSlug`,`sourceSessionId`,`targetProvider`,`clientRequestId`; optional exact `cutoff:{version:1,messageDigest:<64 lowercase hex>}`. Existing preparation uniquely resolves the completed prefix and rejects active parents; result is a draft, never a dispatched child. |
| `fork_read` | `forkId`; optional `offset`,`limit` (default 20). Returns existing ready_draft/reconciliation_required/adopted state and bounded portable history; dispatch secrets are not returned. |
| `conversation_import` | Four-web-source `source`,`conversationId` (existing 8–200 ID contract), `clientRequestId`, exactly one absolute `targetDirectory` or `parentDirectory`. `targetDirectory` remains the exact project cwd and may already contain files/sessions; each archive is appended below `.cortex/conversation-imports/`. The pipeline returns `projectPath`,`archivePath`,`bootstrapPrompt`,`archive` metadata/completeness and `report`. No CLI turn is launched. |
| `merge_create` | `forkId`,`clientRequestId`. Existing adopted same-folder inactive-child merge is staged; readback verifies its pending receipt (or consumed history if the parent already consumed it). Returns that verified state, never infers consumption. |
| `merge_list` | `provider`,`conversationId`; optional `offset`,`limit` (default 25). Returns pending/consumed metadata without message bodies, `total`,`nextOffset`. |
| `merge_discard` | `provider`,`conversationId`,`forkId`,`clientRequestId`. Exact approval, existing pending-merge DELETE and absence readback. Consumed history and project files remain unchanged. |
| `conversation_operation_status` | Exact UUID `operationId`; optional `waitMs` (0–25000). Same authorizing session only. Returns the receipt and any verified result; missing/restarted/foreign receipt is 404 `operation_unavailable`, never inferred success. |

Offsets are 0–1000000; identities are bounded single segments, never arbitrary
filesystem paths. Cursors are at most 4096 chars. Transcript cursors bind exact
identity/format/content hash and return 409 `cursor_stale` for changed sources.
Transcript reads reuse the explicit full-export engine path and existing
source-neutral event/redaction helpers; they do not substitute the UI's truncated
window or return raw provider JSONL/private reasoning. Existing field caps are
disclosed in export warnings. No new transcript store or snapshot cache is added.

Session-open/fork/handoff failures can include a bounded version-2
`diagnosticContext`. Unexpected terminal failures also enter the filtered Sentry
path without waiting for local incident capture or diagnosis; expected denial,
busy, missing-login and unsupported-pair outcomes remain local only. The
diagnostic context contains the exact local identity and allowlisted stage facts,
never transcript/prompt content, cwd, native bearer or MCP arguments.

Mutations return immediately with `{operation,message}`. Receipts contain
`id`,`tool`,`state`,`createdAt`,`updatedAt` and optional verified `result` or safe
`code/error`. States are awaiting_approval/running/succeeded/failed/unknown.
Exact mandatory approval precedes dispatch, followed by an active-turn recheck;
Stop before dispatch prevents the write. Stop/transport loss after dispatch does
not erase an operation. Stable `clientRequestId` values deduplicate canonically
identical arguments within the authorizing session; changed reuse returns 409
`idempotency_conflict`. Concurrent/unknown target locks return 409
`operation_in_progress`. Network loss, malformed write receipts and post-dispatch
5xx are unknown, never success. The map holds at most 128 receipts; completed
receipts can expire after one hour, unknown receipts retain their lock until
host restart. Polling/retries must respect this process-memory limitation.

### Core Cortex MCP tools

`POST /api/cortex-tools` uses the same launch capability, active approval-turn
binding, 16 KiB exact JSON envelope, no-store response and 128 KiB result ceiling
as the conversation MCP. The existing `cortex` stdio server exposes these 25
tools only while that authority exists:

- Knowledge: `knowledge_search`, `knowledge_neighbors`, `knowledge_graph_status`.
- Usage: `usage_summary`, `usage_sessions`, `quota_status`.
- CLI maintenance: `provider_cli_status`, `provider_cli_update`,
  `provider_cli_operation_status`, `provider_cli_update_cancel`.
- Session/UI: `session_rename` (`name` alone queues the current chat until its
  turn ends; otherwise exact `provider`,`slug`,`conversationId`
  are supplied together for an immediate inactive target), `session_pin`, `project_rename`,
  `session_draft_open` (workspace only, optional existing absolute cwd or exact
  `folderId` from `folder_list`; mutually exclusive). A folder target retains the
  sidebar group for first-send adoption and seeds an editable working directory.
- Sidebar: `folder_list` (`provider`, optional `offset`/`limit` ≤100),
  `folder_create` (`provider`,`cwd`, optional display `name`), `folder_rename`
  (`provider`,`folderId`,`name`), `folder_remove` (`provider`,`folderId`), and
  `session_move` (`provider`,`slug`,`conversationId`,`folderId`).
- App appearance: `font_size_get` and `font_size_set` (`size`: `small` 1×,
  `large` 1.08× default, `larger` 1.3×), the Settings popup's font scale. The
  tool saves `fontScale` in `settings.json` (authoritative, read back) and sends
  the private `apply_font_scale` sidebar command, which the root coordinator
  applies through a `cortex:font-scale` window event (`applied` in the receipt).
  Subagents may not call `font_size_set`.
- Folder color and category: `project_tag_list` (optional `provider`+`slug`
  adds that project's assignment), `project_appearance_set`
  (`provider`,`slug`, `color` `#rrggbb` and/or `tagId`; `null` clears, omitted keeps),
  `project_tag_create` (`name` ≤40, `color`), `project_tag_update`
  (`tagId`, `name`/`color`), `project_tag_delete` (`tagId`). They write the same
  `project-tags.json` store as the sidebar's "Color and tag" popover, keyed by
  the catalog project slug (as `project_rename`); `slug` must exist in the
  provider catalog (`project_not_found`). Writes are server-side and
  authoritative; a best-effort `refresh_tags` sidebar command makes the open
  workspace reread (`refreshed` in the receipt). Subagents may not call them.
- Tool discovery: `tooling_inventory`.
- Council: `council_preview`, `council_run`, `council_operation_status`,
  `council_cancel`.
- App maintenance: `cortex_update_status` (read-only; no restart authority).
- Storage (Settings › Storage for an agent; arguments are ids and tokens, never paths, and results carry no paths; unavailable to delegated subagents): `storage_usage` and `storage_models_list` (read-only), `storage_session_cleanup_preview` (read-only; provider is claude, codex, meta, local, grok or kimi; returns the single-use token), `storage_session_cleanup_run` (destructive; redeems that token for the same list, skipping sessions that woke up) and `storage_model_delete` (destructive; refuses a model an app or feature still uses unless `force`). Handler `lib/cortex-tools/storage.ts`, validation in `lib/cortex-tools/contract.ts`, verifier `scripts/verify-storage-tools.ts`.

Sidebar tools operate on the main desktop profile through the authenticated
IPv4-loopback session-open host's private `POST /sidebar`. No public renderer
write endpoint or second sidebar store is introduced. `sidebar-agent:request`
carries a request ID and a seven-second deadline; `sidebar-agent:result` accepts
receipts only from the captured main workspace webContents and its main frame.
The renderer uses the same localStorage mutation functions as drag/drop and
answers after persistence. Unavailable desktop returns `desktop_required`;
missing/invalid/late receipts are `sidebar_outcome_unknown`, never success or an
automatic retry. A missing listener times out; expired commands cannot mutate.
`folder_list` returns custom folders first, then native project IDs, with total
and nextOffset. `folder_create` creates one directory (parent must exist), or
registers an existing directory, and returns the saved group plus
`createdOnDisk`. If creation succeeds but registration is unconfirmed, the
`folder_registration_unknown` error explicitly reports that partial outcome.
Rename/remove target custom groups only; native labels use `project_rename`.
Remove never deletes directories or sessions. Move verifies the exact readable
provider catalog identity and same-provider target, rejects duplicate session
IDs, and returns `workingDirectoryChanged:false`; no provider files are moved.
These tools require the user's requested action, reuse active-turn capability
checks, and never send a first message or create paid provider work.
Current-chat rename records the request against the turn id and returns
`queued:true`. When a Cortex window owns the stream it also gets a bounded
`session_rename_request` event and shows the new title at once. After the turn
unregisters, the session POST route (durable or `/new`) applies the latest
queued name to the turn's final canonical identity through the same guard,
rename and catalog-refresh path as the sidebar route (409 guard results are
retried briefly), then streams `session_rename_applied` or
`session_rename_failed` if the window is still attached. Stop/error turns
still apply it; a new-session turn without a durable identity reports failure
instead of guessing a target, and a queued rename replaces the generated title. Exact target
rename behavior and reset support are unchanged. A delegated realtime-voice
approval ID cannot infer the owning text stream, so its name-only form returns
`current_session_unavailable` instead of targeting the voice executor by guess.

CLI updates and Council runs return session-owned in-memory receipts and always
wait for mandatory one-shot approval before dispatch. Only terminal success plus
the underlying executable/Council result readback is success. Cancel, denial,
foreign/expired receipt, Stop-before-dispatch and missing readback remain
distinct. CLI/Council failures freeze allowlisted local stages and enqueue
filtered Sentry metadata independently; prompts, answers, vendor output, paths,
commands and credentials are excluded. Session metadata tools are idempotent
display mutations with owner readback. Tool inventory is capped and strips MCP
commands/URLs/env and skill paths.

### Session side chat MCP tools

`POST /api/session-side-chat/mcp` uses the same launch capability and active
approval-turn binding (64 KiB JSON envelope, 128 KiB result ceiling, no-store).
The `cortex` stdio server (`scripts/cortex-mcp/side-chat-tools.mjs`) exposes
five tools only while that authority exists, which includes delegated realtime
voice executor turns, so Jarvis voice can drive the side chat. A voice
executor's MCP carries the call-wide approval id (`codex-realtime:<session>:…`)
while its executor turn runs under another id, so the route authorizes through
`isActiveAuthorizedTurn` (`lib/cortex-turn-authority.ts`): the approval turn must
belong to the capability session, and that session must have a running,
non-stopping turn. `/api/cortex-tools` and `/api/conversation-mcp` authorize the
same way, so core and conversation tools also work in voice executor turns;
their approval cards go to the call's approval turn and their receipts stay
owned by the capability session.

- `side_chat_status`: supported/running/busy plus the last agent exchange.
- `side_chat_open {prefill?}`: opens the panel; sends nothing.
- `side_chat_ask {question, openPanel?, waitMs?}`: starts the fork when none is
  running (else reuses the panel's), sends one message and waits up to `waitMs`
  (default 30,000, max 40,000). `state: "running"` means the reply continues and
  is read later through `side_chat_status`. `409 busy` while a reply runs.
- `side_chat_interrupt`, `side_chat_stop` (stop also clears and closes the panel).

Every tool targets the session the workspace reports (`PUT
/api/session-side-chat`) unless `provider` (`claude`/`codex`/`meta`), `slug` and
`conversationId` are all given; with none reported, `409 no_active_session`.
Errors keep the side chat route codes (`unsupported`, `no_history`,
`setup_required`, `failed`). Results report `panel: shown | not_shown |
not_requested`; `shown` means a Cortex window that polled in the last minute is
showing that session, not that the user saw it.

### Messenger MCP tools

`POST /api/messenger-tools/mcp` uses the launch capability and active
approval-turn binding of the other Cortex MCP routes (192 KiB JSON envelope,
128 KiB result ceiling, no-store). The `cortex` stdio server
(`scripts/cortex-mcp/messenger-tools.mjs`) exposes these 53 tools to typed and
delegated-voice turns; a subagent may call only the read tools:

- WhatsApp accounts: every `whatsapp_*` tool except the account tools takes an optional
  `accountId` (`legacy-default` for Personal, else `wa_<24 hex>`); omitted means Personal and an
  unknown id is refused. Settings (default provider, system prompt, reply scope, do-not-reply list,
  reply limit) are per account and written through `POST /api/bot {action:"update_settings"}`
  (Personal maps onto the global settings); cards name the account. `whatsapp_accounts_list`,
  `whatsapp_account_add` (starts linking, QR shown in the Cortex window; approval),
  `whatsapp_account_rename` and `whatsapp_account_remove` (approval, Personal refused) manage them.
  `whatsapp_auto_reply_set` picks one default provider per account (`claude|codex|grok|antigravity|meta`);
  two `true` flags are refused with `one_default_provider`, all `false` turns auto-reply off.
- WhatsApp contacts and conversations (all take the optional `accountId`; a `key` is a contact key from
  `whatsapp_contacts_list`, and one from another account is `404 unknown_contact`):
  `whatsapp_contacts_list` (up to 100, with a persona preview), `whatsapp_contact_persona_get`,
  `whatsapp_contact_add` (prepares the folder through `PUT /api/messengers/contact-space`; sends nothing, no card),
  `whatsapp_contact_persona_set` (empty text clears it; approval card with the text),
  `whatsapp_conversation_list` (the contact's current provider unless `provider` is given),
  `whatsapp_conversation_select` (pass the contact's `activeSessionId` as `expectedSessionId`; a change
  made meanwhile is `409 conversation_changed`) and `whatsapp_conversation_new`; both need approval and go through
  the same `PATCH` the panel uses, so a signed-out provider, a busy contact and a conversation from another
  contact's folder are refused there.
- WhatsApp: `whatsapp_status` (includes `linked`), `whatsapp_logs`, `whatsapp_set_running`,
  `whatsapp_refresh_groups`, `whatsapp_logout` (approval-gated; unlinks the account so another
  can be connected), `whatsapp_auto_reply_set` (the account's default
  provider and/or `systemPrompt`; existing contacts keep their
  UI-selected provider), `whatsapp_send_message`
  (1-5 `recipients`, `text`, optional `countryCode`; approval card with the exact
  numbers and text; the worker sends through `client.sendMessage` after
  `getNumberId`, one recipient at a time with a pause, and the result lists
  sent/failed/skipped per recipient) and `whatsapp_blacklist_set` (`add`,
  `remove` or `set`, approval-gated; stored in `settings.whatsappBlacklist` as
  international digits and re-read by the worker on every message). The reply
  scope (`settings.<platform>ReplyMode` = `all`|`only` and `<platform>Allowlist`) is set
  through `PATCH /api/settings` from the panels; it is also set by the agent with `whatsapp_reply_scope_set` / `telegram_reply_scope_set`
  (`mode`, `add`, `remove`, `set`, optional `countryCode`; one approval card showing the
  end state; `*_status` returns `replyScope`).
  The per-contact reply cap (`settings.<platform>MaxReplies`, 1–100, and
  `<platform>ReplyWindowMinutes`, 1–1440) is set from the panels through
  `PATCH /api/settings`, which rejects anything but a whole number in range
  with 400. The agent changes it with `whatsapp_reply_limit_set` /
  `telegram_reply_limit_set` (`maxReplies` and/or `windowMinutes`; an omitted
  field keeps its value; one approval card showing before and after; no card
  when nothing changes); `*_status` returns `replyLimit`.
- Telegram: `telegram_status`, `telegram_logs`, `telegram_credentials_set`
  (`apiId`, optional `apiHash`), `telegram_set_running`,
  `telegram_auto_reply_set`, `telegram_unlink`, `telegram_send_message` (phone,
  `@username` or `id:<n>`; a phone that is not a contact is imported for the send
  and removed afterwards) and `telegram_blacklist_set` (`+phone`, `@username`,
  `id:<n>` in `settings.telegramBlacklist`). Sending needs a worker that
  understands the `cortex-send` IPC message (`lib/messengers/send-rpc.ts`); an
  add-on from before that answers nothing and the call reports `worker_timeout`
  with a hint to update it. National numbers (leading 0) take `countryCode`, else
  the country calling code of the computer's time zone (`lib/messengers/contacts.ts`).
- Cortex Reflex: `cortex_reflex_status`, `cortex_reflex_set` (per-provider
  booleans merged with the stored flags; all false stops it),
  `cortex_reflex_webhook` (the copy-curl modal's URL, payload and curl; read-only),
  `cortex_reflex_session_create` / `cortex_reflex_session_status` (one short real
  turn in `<state>/reflex-test` for a signed-in provider; in-memory receipt owned by
  the capability session, approval-gated), `cortex_reflex_test` (sends one real
  trigger to the hosted webhook for an exact session, only while Reflex runs for
  that provider, approval-gated; returns an `mcp-test-*` event id) and
  `cortex_reflex_test_status` (follows that event id through `subscriber.log`:
  `waiting`, `running`, `done`, `failed` with the worker's reason). The webhook
  URL/secret constants live in `lib/reflex-webhook.ts` (shared with the sidebar
  modal); the secret is a client-shipped constant and is never returned by the test
  tools.
  `cortex_reflex_schedule_status` / `cortex_reflex_schedule_set` list, create, change
  (rrule, prompt, name, `enabled`) or remove (`delete:true`) a Cortex schedule on the
  Stimulus session of a Reflex workspace (`lib/reflex-workspace/schedule.ts`, writing
  the `native-automations.json` task the Electron scheduler watches). Only Stimulus
  sessions listed in `reflex-workspaces.json` can be targeted, at most 10 schedules,
  MINUTELY needs INTERVAL of 5 or more, and every change is approval-gated. `fullAccess:true` also sets the Stimulus session to Full access (through `PATCH /api/session/<slug>/<id>`), disclosed on the card: a scheduled run has no network in the default sandbox and no one to approve, so a webhook `curl` fails without it.
- Accountant (all take the optional `accountId`): `accountant_company_set` is the patch-style way to
  create or change one company from only the fields given: `group` is an observed WhatsApp group name or
  `@g.us` id for a new company (needs `language`; `companyName` defaults to the group name and the slug is
  derived and unique) or the company's name, slug or group id for an existing one, which keeps every other
  field and its workspace (the slug cannot change). Two matches are `409 ambiguous_group`; one card lists
  the exact changes and an unchanged request shows none. `accountant_company_conversation_list|new|select`
  address a company by name, slug or group id and use `PATCH /api/accountant` (`new_conversation`,
  `select_conversation`); the active session read before the card is the stale-selection fence, a busy
  company or a worker needing restart is refused by the route, and the provider cannot change.
  `accountant_setup_apply` sets up up to 10 companies (the same patches as `accountant_company_set`) and optionally
  the Google Sheet in one step: every item is planned and validated with the same rules a save applies (a new
  company needs `language` and a valid `reminderCron`), nothing is written if any item fails (all errors are
  returned), `dryRun:true` returns the plan with no card, otherwise ONE approval card lists every change and the
  saves follow. A save is an idempotent patch, so an item skipped for the 45 s call budget is finished by repeating
  the call. The `messenger-tools` skill (`cortex-skills/messenger-tools/SKILL.md`) gives the agent the setup order.
  Report templates are set through `reportTemplateUrl` and read from `accountant_status.googleReports`.
- Accountant (full forms): `accountant_status`, `accountant_company_save`,
  `accountant_company_delete`, `accountant_google_sheets_connect`,
  `accountant_google_sheets_disconnect`, `accountant_sync` (`config|receipts`),
  `accountant_skill_get`, `accountant_skill_set`.

The tools change state only through the routes the panels call
(`/api/settings` PATCH, `/api/bot`, `/api/telegram-bot`, `/api/subscriber`,
`/api/accountant/*`), so validation and entitlement stay in one place. Each
status tool returns a `nextStep` naming what is missing. Anything that can
message people, register the account email, store a credential or move data to
Google first shows a one-shot approval card (`cortex.<tool>`, 48-second wait;
deny or no answer changes nothing, `403 approval_denied`): starting a
messenger, switching a provider on or editing a prompt, saving Telegram
credentials, unlinking, turning Cortex Reflex on, every Accountant write and
sync. Stopping a messenger and switching a provider off need no card. A
provider can be switched on only while signed in (`409 provider_not_signed_in`).
The renderer re-reads App Store install state on window focus and every 8 seconds (`components/appstore/useInstalledProductsSync.ts`), so an app an agent installs with `appstore_install` appears in the Store and the Auto-reply panel without a restart. Telegram tools refuse with `409 not_installed` until the Telegram auto-reply App Store add-on is installed (`telegram_status` then returns `installed:false` and a `nextStep` telling the agent to ask the user to install it), and the Accountant write tools refuse with `409 accountant_unavailable` without the WhatsApp add-on and an active App Store subscription (`accountant_status` returns `available:false`). The WhatsApp and Telegram panels poll their status every 4 seconds while idle (2 seconds while active), so a sidecar an agent starts opens its QR pop-up for the user at once; the QR itself is rendered only by the panel, never returned to the agent. Secrets stay out of the agent: WhatsApp/Telegram QR payloads and the Telegram
two-step password are never exposed (the user completes them in the panel),
`api_hash` is never returned, logged or shown on the card, and the status tools
report only presence. The `api_hash` argument of `telegram_credentials_set` does
appear in the provider transcript, so the guide tells the agent to pass only a
hash the user handed over. `scripts/verify-messenger-tools.ts` and
`scripts/verify-messenger-tools-route.ts` (`bun run verify:messenger-tools`)
cover the contract, the real approval flow and the secret guarantees.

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
  list the draft in `aliases`. A Realtime voice executor turn that mints a new
  session binds with slug `draft-voice:<call handle>` and the call's draft id;
  the relay records the minted slug and id when it announces the session
  (`adoptAppSessionVoiceDraft`). Until then both kinds of placeholder resolve
  to `session_binding_unresolved`. The app treats the binding as opaque.
- **`session.startTurn({binding, message ≤16 KB, memory? ≤32 KB})`** verifies the
  HMAC and that the binding's `appId` is the calling app, resolves drafts, then
  POSTs `{message, provider, surface:"appstore", browserMemory}` to the resume
  route at the loopback origin recorded from real turns. The app-authored surface
  does not receive Local Concierge call tools; event text such as `call watch_alert`
  cannot turn a bound Codex resume into a new direct-call thread. No
  `permissionMode` is sent, so the session's own saved mode applies. It answers
  as soon as the route accepts or refuses:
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
- `notify` was declared but unbound (`host_function_unavailable`) until 1.13.

App API 1.13 binds **`notify({binding, title, body?})`**, gated by `notify`.
- It shows an alert through the notification path Cortex already uses when a
  task finishes (`lib/session-completion-feed.ts` → `electron/task-notification-main.js`
  → native notification or `components/task-notifications/NotificationToast.tsx`)
  as the new feed kind `app_alert`.
- Clicking it opens the session the binding names. The engine now also mints
  `CORTEX_APP_SESSION_BINDING` for `notify` apps, not only `session:write` ones.
- The alert is the one feed kind whose copy is not fixed by Cortex, so:
  - `title` (1–80 chars) and `body` (≤300) are collapsed to one line with no
    control characters;
  - the title is always shown as `<app name>: <title>`, the app name coming from
    its manifest, never from the call;
  - it answers `{shown:true}`, or `{shown:false, reason:"duplicate"}` for the
    same text to the same session within a minute;
  - it allows 6 alerts a minute per app (`notify_rate_limited` 429).
- Errors: `session_binding_invalid` 403, `session_binding_unresolved` 409 (a
  first turn not saved yet), `invalid_params` 400.
- Users switch app alerts off with the "App alerts" toggle in Notifications
  settings (preference `kinds.app_alert`, default on). An alert is shown even
  in the chat it belongs to, unless "when focused" is `off`.
- An app keeps `>=1.12` if alerts are optional: on 1.12 `notify` answers
  `host_function_unavailable`.
- A shown alert is also spoken on a live Realtime voice call bound to the same
  durable session (`announceRealtimeAppAlert` in
  `lib/voice/codex-realtime-session.ts`), never on a call for another session
  or a business call. It is appended as a user-role
  `[BACKEND] APP_ALERT app="<app name>": <title> — <body>` item; the relay and
  persona prompts make that the one `[BACKEND]` kind the speech model says
  aloud, as data it must not act on. Alerts wait for a quiet channel (no
  executor task, pending result speech, or speech in the last 1.5 s), coalesce
  into one item, keep only the newest 3, and expire after 5 minutes. The call
  records `cortex/realtime/app-alert`. The `notify` answer does not change, so
  an app never learns whether the user is on a call.

App API 1.14 extends **`notify({binding, title, body?, placement?, sound?, durationSec?})`**.
- `body` may hold up to 4 lines (`\n`); blank lines are dropped, other control
  characters still are. More than 4 lines is `invalid_params`.
- Hints come from fixed sets, never pixels or files: `placement` one of
  `top-right|top-left|bottom-right|bottom-left`, `sound` one of
  `default|none|chime|pulse|bell` (`default` = the user's sound, played at the
  user's volume), `durationSec` 4–30 for the in-app toast. Anything else is
  `invalid_params`.
- The user decides: with "Let apps style their alerts" off
  (`allowAppStyling: false`) hints are ignored; a muted user sound is never
  un-muted by a hint; `kinds.app_alert: false` still hides the alert. Native OS
  notifications ignore `placement`.
- A 1.13 host ignores the extra fields and collapses the body to one line, so
  apps can send hints while keeping `>=1.13`.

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

Manifest API 1.8 adds file preview surfaces
`{title,service,openPath,extensions}` plus the `files:preview` permission, for
apps that display document types Cortex cannot render itself. Cortex ships no
list of formats: the claimable set is whatever installed apps declare, and
uninstalling the last claimant removes the capability. Extensions must be
lowercase and dot-prefixed (`/^\.[a-z0-9]{1,15}$/`), deduplicated, at most 16,
and may not be one core already renders — `.html`/`.htm` and the inline image
and video types, held in `lib/file-preview/reserved-extensions.ts` so the
validator and `components/format.tsx` cannot drift
(`manifest_file_preview_extension_reserved`). A manifest that declares the
surface with a range below `>=1.8` is refused
(`manifest_file_preview_api_range`), as is one naming an unknown service
(`manifest_file_preview_service_missing`) or omitting the permission
(`manifest_file_preview_permission_missing`). The permission gates nothing
mechanically — the app receives paths because Cortex POSTs them — and is
required because `permissions` is the list the store card shows before install.

Manifest API 1.9 adds an optional top-level `models` array and permissions
`models:ensure` and `models:ollama`. Each declaration has a short app-local
`id`, positive `sizeBytes`, `required` flag, and one pinned store spec: Hugging
Face uses `{store:"hf",repo,revision:<40-char commit>,files}`, Ollama uses
`{store:"ollama",name}`, and loose GGUF/GGML/Whisper checkpoints use a
host-allowlisted URL, plain filename and SHA-256. Duplicate declaration ids or
shared-store keys, unknown fields, unpinned HF revisions and API ranges below
`>=1.9 <2` are refused (`manifest_models_api_range` or a manifest-model
validation error). Required declarations are ensured before the app's strategy
or managed services start; optional ones are downloaded only through the
private host socket.

The socket exposes `models.ensure({modelId})` and `models.status({modelId})`
under `models:ensure`, plus `ollama.lease()` and
`ollama.release({leaseId})` under `models:ollama`. `modelId` is resolved only
against the caller's parsed manifest, so an app cannot turn permission to use
its declared weights into an arbitrary URL/repository downloader. Lease release
is similarly scoped to its acquiring app. Managed stacks receive stable
read-only pointers `CORTEX_MODELS_HF_HUB_CACHE`,
`CORTEX_MODELS_OLLAMA_DIR`, `CORTEX_MODELS_GGUF_DIR`, `CORTEX_MODELS_GGML_DIR`, and
`CORTEX_OLLAMA_BASE_URL`; they choose whether and how to map those into a
runtime's native cache variable. The Ollama directory pointer is for bounded,
user-confirmed migration of an app's legacy private store and does not grant a
general delete/overwrite contract. After the target runtime qualifies, install
atomically replaces the app's ledger claims with every required and optional
declaration; optional does not mean unclaimed, only not downloaded during
install. A failed update restores the previous declaration set, and uninstall
drops its claims and leases without deleting shared weights.

Electron exposes `appstore-app:open-surface` and
`appstore-app:open-file-preview` to the Cortex main renderer and explicitly
registered trusted chat-popup top frames. Other app-surface actions remain
main-renderer-only. There is
deliberately no bound variant of the file-preview channel and no `HOST_METHODS`
entry for it: an app-facing entry point would be a filesystem read oracle and a
way to make core feed one app's documents to another. The preview window is
keyed `${appId}:file-preview`, so it coexists with the app's ordinary window;
clicking a second document navigates that window on the same origin, and
clicking the document already shown only focuses it — never a reload, which
would tear down the app's live update stream. App Settings windows are also
keyed by app and surface. Reopening an existing Settings window re-resolves and
reloads its declared URL, so replacing an app runtime cannot leave a stale page
or route error in the reused BrowserWindow; ordinary app windows retain
focus-only reuse.
App windows receive a separate sender-bound preload; it supplies the app ID and
declared permissions from Electron state, never renderer input. Its browser SDK
surface supports `dialogs.pickDirectory(...)` and opening another declared
surface for the same app. Node apps use `host.events.next({after,timeoutMs})`,
which returns `{events,cursor,reset}` and clamps long polls to 25 seconds.

`GET /api/appstore/install?productId=<id>` returns the product's current
operation/install state. `POST` accepts `{ productId, action }`; the generic
manifest path supports install, repair, update and uninstall. Windows
`call-assistant` install uses only that common body: it has
no installer-path or download-URL fields. The checked-in PowerShell installer
owns the fixed official download URLs, SHA-256/Authenticode checks, temporary
extraction, and elevated vendor setup. Existing script installers return their
flat operation status.
If package resolution returns `registry_package_incompatible`, `POST` returns
HTTP 409 with that `code` and an update instruction using the active product
name. Store listings may include `minCortexApi` as `MAJOR.MINOR`; the catalog
parser retains valid floors alongside W3I's `products` metadata, and the card
uses them to suppress incompatible new installs without changing the signed
manifest range check.
For `productId: "chrome-devtools-mcp"`, the common script lifecycle accepts
only the existing install/uninstall action vocabulary. Install runs the
bundled exact npm lock with dependency scripts and optional packages disabled,
requires an upstream-supported Node runtime plus a standard Google Chrome Stable installation,
verifies upstream version `1.8.0`, its server entry point, and a real isolated
Chrome `list_pages` smoke before atomically activating a managed runtime.
Uninstall deactivates the receipt and clears the flag; it defers physical
runtime deletion while MCP leases remain. Neither request accepts
a package name/version, registry URL, Chrome executable/profile/debugging
endpoint, browser flag, telemetry choice, URL policy, path, or environment.
The fixed wrapper supplies those decisions and is registered as
`chrome_devtools` through the installed-app MCP path for all seven local
providers. Its stdio tools retain normal provider approval semantics; the
App Store route does not proxy browser actions or receive page data.

The first-party `google_cloud` MCP is registered by the same built-in list in
`installedAppMcpSpecs` for all seven local providers, and its name is reserved
against App Store manifests (`conflictingInstalledMcpName`). Tools:
`google_cloud_status`, `google_cloud_scopes`, `google_cloud_save_client`,
`google_cloud_authorize` (`scopes[]` by catalog name or
`https://www.googleapis.com/auth/…` URL, optional `expectedEmail`), and
`google_cloud_reset`. Authorize returns the consent `authUrl`, the permissions
being granted, those kept, and the APIs to enable first; a consent in which the
user unticks a requested permission saves nothing. Spawn env is only
`ELECTRON_RUN_AS_NODE` and `CORTEX_GOOGLE_CLOUD_DIR`.

Session settings additionally accept `chromeDevToolsTarget: "isolated" | "cortex"`.
The former injects upstream `chrome_devtools`; the latter injects only the
first-party Cortex Browser DevTools extension. New internal-browser DevTools
actions require a valid provider capability, a host-derived turn owner, and
mandatory one-shot approval for sensitive operations.
Manifest API 1.4 accepts `lifecycle: { beforeRemove: "cortex/before-remove.mjs" }`
only with an API minimum of 1.4 or later in major 1. Unknown lifecycle keys and
unsafe paths are rejected. The hook runs before deleting/replacing `current/`,
with `CORTEX_APP_ID`, `CORTEX_APP_CURRENT_DIR`, `CORTEX_APP_DATA_DIR`,
`CORTEX_APP_RUNTIME_DIR`, and `CORTEX_APP_REMOVE_REASON` (`uninstall` or `replace`).
It has no stdin or host token, a 30-second timeout, and bounded captured output.
Nonzero exit/missing-or-linked entry/timeout produces `cleanup_failed`,
`cleanup_missing`, or `cleanup_timeout`; the engine records an error and retains
the old files. Installed identity mismatch produces `cleanup_identity_mismatch`.
The optional contract does not introduce a product-specific HTTP route.

For a safe manifest-driven id, install/repair resolves the signed package
registry and runs the generic engine; uninstall resolves the installed manifest
from disk. If an earlier uninstall already removed that manifest and all
service receipts but failed its final root deletion, a repeated uninstall may
finish only the engine-recorded `uninstall_failed` state; any remaining manifest,
receipt, or port evidence fails closed. The registry response is Ed25519 verified and pins repository,
version, manifest SHA-256, archive URL/bytes/SHA-256, and redirect hosts.
The `package-only` install strategy treats that verified package as the complete
runtime and permits no `install.sources`; after staging it runs only declared
preflight, materialization/secret setup, and an optional restricted adapter
before surfaces become discoverable.
Unknown ids return 404/400, network-unavailable legacy ids retain their existing
installer, and signature/integrity/compatibility failures fail closed with a
machine-readable registry code. Neither request accepts a source path, URL,
hash, key, or trust assertion from the renderer.
For `call-assistant`, successful install means only that its dependency operation
and narrow access grant succeeded; it does not report Phone/media readiness or
create call authority. Its no-store GET accepts optional `recheckReboot=1` to
refresh the read-only Windows OS boot probe. The flat status includes
`windowsReboot: {status, required, message}` (`not_required | pending | verified |
unknown`) and `machineRestartRequired`, independent of the in-memory operation.
Windows dependency explanations distinguish VB-CABLE registration/provisioning
from a normal running driver; files or a reboot receipt alone never prove its
registered device. Unavailable Windows inventory blocks installation.
The server persists the setup boot receipt; the response never includes boot
timestamps or receipt paths. A pending/unverified machine reboot names Windows
**Start > Power > Restart** and hides the Cortex-only restart action in the card.
The flat status also returns `restartRequired` and a
bounded user-facing `restartMessage`, so an agent or renderer must tell the
user to restart Cortex before automatic calling is enabled. A required Windows
reboot takes precedence; restarting Windows also reloads the app's grant.
The card may offer
its no-argument `callAssistant.restart`
IPC only to apply the grant to a new packaged launch. That IPC is exact-top-frame
only, refuses a development launch, and uses normal `app.relaunch()` plus
`app.quit()` cleanup. On Windows, the grant is development-only and packaged
Windows remains fail-closed; packaged Windows returns `windows_packaged` from
the restart IPC instead of relaunching into a misleading enabled state. The
established packaged macOS route remains subject to its normal adapter/doctor
and per-call readiness checks.
Manifest CapForge uses the same flat generic operation state as every other
registry package. Install, repair and update all run the generic replacement
engine; uninstall stops recorded services, removes `appstore/capforge` and
leaves app-owned durable state under `apps/capforge`. Open is the declared
launch surface, and provider tools use the declared session MCP. No nested
CapForge status, desktop stop-proof transaction, development-demo exception or
descriptor/provisioning payload crosses the Core HTTP API.

Crucix extends this lifecycle with:

- `GET`/`PUT`/`POST /api/appstore/crucix-config` to read redacted configuration,
  save managed `.env` fields, and start/stop/restart/log the supervised worker;
- `GET`/`POST`/`PUT`/`DELETE /api/appstore/crucix-skill` to list, create, update,
  and delete per-subscription `SKILL.md` plus input-only credentials;
- `GET`/`POST`/`PATCH`/`DELETE /api/crucix/subscriptions` for the Live News
  provider/skill binding, autonomy, rate policy, and persisted dispatch status;
- `GET`/`POST /api/crucix/bridge` for bridge status and
  `start`/`stop`/`test-fire`.

The bridge route supplies its observed request origin to the dispatcher. It
merges newly appearing `newsFeed`, `tg.urgent`, `tg.topPosts`, and `who` items
into cross-list-deduplicated `news_item_new` events, while
ignoring Crucix delta events for source health, collector status, and metrics.
The current ticker is captured once as a no-fire baseline; later items are
deduplicated by URL/hash and batched per sweep. The first match posts JSON to
`/api/session/new` with the isolated `cwd`,
`browserMemory`, `systemPrompt`, and subscription `permissionMode`; the returned
`slug` and `sessionId` are persisted. Subsequent matches post to the ordinary
existing-session route with the same fields. Both routes stream their normal
NDJSON contract. The visible message includes the same payload's timestamped
indexes, crypto, commodities, rates/credit, and VIX snapshot once per turn,
followed by bounded one-line title/post text, source/time/views/flags, and a
validated HTTP(S) link when supplied. Market values are attached context and
never dispatch on their own; the full raw news item remains in `browserMemory`.
The renderer never supplies a loopback dispatch origin.

Postiz configuration uses `GET`/`PUT /api/appstore/postiz-config` for its local
port, MCP endpoint override, and input-only Public API key. `POST` with
`{ action: "start" }` first verifies active App Store access, then probes the
configured local URL. If it is stopped,
the route verifies the installation files and Docker/Compose, runs the existing
stack with Compose, waits up to 90 seconds for an HTTP response, and returns
`{ openUrl }` only when navigation is safe. Concurrent calls share one startup
attempt. Prerequisite, Compose, and timeout failures return HTTP 503 with an
actionable `error` for the Store card. Provider credentials
use `GET`/`PUT /api/appstore/postiz-env`; normal reads redact secret values and
`GET ?reveal=<allowlisted-secret-key>` reveals only one key after an explicit UI
action. `POST { action: "restart" }` applies saved values to the local stack.

The Postiz **Grab values** action is exposed only for Facebook, Instagram
Facebook Business, X, LinkedIn, YouTube, TikTok, and Whop, and sends
`{ action: "capture-postiz-provider", provider, appId? }` through
`/api/internal-browser`. Other provider names are rejected as unsupported and
remain manual setup cards (or direct Postiz connections with no environment
fields). A card's Guide link is rendered only when its Postiz documentation URL
has been verified; unavailable/404 guides are omitted. The Electron controller—not the renderer—selects a
fixed capture expression, allowlisted origins, and allowed result keys. A wrong
or absent active page returns a fixed `openUrl`; a matching provider page
returns only `{ status, values, message }`. Web-only Next has no browser engine;
provider credential capture is desktop-only.
For Facebook, the native expression first opens the selected app's Pages API
permission route and checks the fixed Postiz scope list (`pages_show_list`,
`business_management`, `pages_manage_posts`, `pages_manage_engagement`,
`pages_read_engagement`, and `read_insights`). It clicks only a missing
permission's positive Add/Enable or unchecked switch control, once per scope;
the renderer cannot add scopes or provide selectors. Credential capture starts
only after the page reports every scope enabled.
Instagram Facebook Business uses the same request action with
`provider: "instagram"` and an optional shared `appId`. Electron checks the
fixed upstream Postiz scopes (`instagram_basic`, `pages_show_list`,
`pages_read_engagement`, `business_management`, `instagram_content_publish`,
`instagram_manage_comments`, and `instagram_manage_insights`) before returning
the shared `FACEBOOK_APP_ID` and `FACEBOOK_APP_SECRET`. Instagram Standalone
keeps manual `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET` form fields but has no
native capture plan; `provider: "instagram-standalone"` is rejected as
unsupported. Meta permission navigation and the
Instagram use-case Customize/Permissions transitions are one-shot flow states;
an unexpected redirect returns a waiting status and never triggers periodic
renavigation.
X uses the same action with `provider: "x"`. The fixed native helper recognizes
`console.x.com` account, app-list, app-detail, and Keys and Tokens states; it
returns only `X_API_KEY` and `X_API_SECRET`. Account/app/tab navigation and the
OAuth 1.0 Show control use process-owned one-shot action keys. With multiple
apps the user must choose one. Credential regeneration and its confirmation are
never clicked automatically because they invalidate the existing key pair; the
watcher can capture the replacement values after the user explicitly performs
that action.
LinkedIn uses the same action with `provider: "linkedin"`. Its fixed helper
recognizes the LinkedIn Developer Apps list, app detail, and Auth-tab routes and
returns only `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`. It opens an app
automatically only when exactly one candidate exists; multiple candidates need
an explicit user choice and an empty list waits for manual app creation. Auth
navigation and the Primary Client Secret reveal control use process-owned
one-shot action keys. App creation, product requests, redirect URL changes, and
credential regeneration remain manual mutations outside the capture contract.
YouTube uses the same action with `provider: "youtube"`. Its fixed Google Cloud
Console helper returns only `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`.
It waits for an explicit Cloud project selection and, when necessary, an
explicit OAuth-client choice; Credentials-page navigation, the automatic
opening of a sole OAuth client, OAuth Web-client creation, redirect-URI field,
and initial-secret creation use process-owned one-shot action keys. The renderer
supplies the fixed current Postiz YouTube redirect URI; the helper may create
that OAuth client and its first secret, but never creates a project, configures
consent, enables APIs, or regenerates an existing secret.
TikTok uses the same request contract with `provider: "tiktok"`. Its native
helper recognizes the signed-out page, the app list, and TikTok's custom
credential rows. It auto-opens an app only when the list has one candidate;
multiple candidates require explicit user selection and an empty list remains
in a create-app waiting state. The Client Key and Client Secret reveal controls
and the single-app navigation each have process-owned one-shot latches so the
1.2-second watcher cannot toggle or navigate repeatedly.
Whop uses `provider: "whop"`. The renderer supplies the fixed current Postiz
`/integrations/social/whop` redirect URI; Electron’s fixed Whop helper may
create/open the `Cortex Social Scheduler` app (the name deliberately omits
"Whop" because the dashboard rejects it), set Public OAuth mode, add that redirect URL,
and enable only `forum:read`, `forum:post:create`, and `company:basic:read`
when those screens are reached before the Client ID is visible. Every mutation
is one-shot. The redirect dialog is a controlled
input: its value is committed first, then the helper clicks **Create** once on
the following watcher pass. While Whop's six-digit identity-verification
dialog is visible, the helper returns a waiting status without focusing,
typing, clicking, or navigating so the user can enter the code uninterrupted.
Once Whop visibly renders its **Client ID** section, the helper immediately
returns that `app_…` value rather than waiting for optional onboarding panels
or later redirect/scope UI.
When a native capture obtains every expected key, Electron emits
`internal-browser:postiz-capture-completed` once through the preload bridge with
the provider and allowlisted values. The renderer hides the browser panel,
reopens the Postiz modal, consumes the event, and uses those values only as an
unsaved form draft.

For Dopamine Trading, `GET /api/appstore/dopamine-config` returns
`{ config, readiness }`. Readiness covers the managed full-project copy, safe
dry-run defaults, pinned TradingView MCP checkout, TradingView Desktop, provider
plugin, optional Python monitor runtime/public address, and loopback monitor
state. It also includes a redacted supervised-service snapshot: desired/running
state, dry-run/live mode, signal source, webhook flag, direction, allowed pairs,
allowed timeframes, allowed strategy `indicatorType` values, and restart count.
Readiness reports only whether an API-wallet credential is set.
Normal GET/readiness responses include the public address, a boolean credential
status, and loopback host/port state, never the signing key, monitor token, or
authenticated URL. `PUT` accepts `{ publicAddress, apiWalletPrivateKey? }` or
`{ publicAddress, clearApiWalletPrivateKey: true }`; it requires a 42-character
`0x` public address and validates a supplied key as 32-byte `0x` hex. An omitted
or empty key retains the saved credential. `POST` accepts
`{ action: "start" | "stop" | "open" | "download-tradingview" |
"open-tradingview-installer" | "start-service" | "stop-service" }`.
`start-service` persists the current public-address form first in the renderer,
then explicitly starts the detached supervisor; `stop-service` removes its
desired-running marker and terminates only verified managed supervisor/worker
PIDs. Neither action changes `dryRun`, `execution.allowLive`, or the independent
environment gate. Only
successful `start` and `open` responses may include `openUrl`, and that value is
validated as a token-bearing `http://127.0.0.1:<port>/m/<token>` bootstrap URL
before reaching the renderer. `download-tradingview` accepts no URL or path;
the server chooses the official platform URL and returns a background download
status containing only state, filename, timestamps, and optional download/open
errors. Successful download completion launches the fixed Downloads file through
the platform command. `open-tradingview-installer` retries that launch without
accepting a renderer-supplied path.

### CLI updates

`GET /api/cli-updates?refresh=1` explicitly checks the six supported provider
CLIs. It returns `{ providers, operation? }`, where each provider has
`provider`, `label`, `installed`, `path`, `provenance`, `currentVersion`,
`latestVersion`, `updateAvailable`, `updateSupported`, `message?`, `error?`,
`lastChecked`, and (when applicable) `interactiveMigrationRequired`. Without
`refresh=1`, the route only probes local executable state and reuses a
short-lived check result; it does not create background vendor traffic. `GET
/api/cli-updates?operation=<id>` returns `{ operation }` for a bounded
in-memory job snapshot.

Every CLI-update `GET` (overview, refresh, and operation polling) must include
`X-Cortex-CLI-Check: 1`; a supplied `Origin` must match the origin derived from
the raw loopback `Host`, and the raw `Host` must be a loopback host. This
preserves Electron's `127.0.0.1` origin when Next internally canonicalizes its
route URL to `localhost`, while preventing a
third-party/DNS-rebound page from reading local paths/job output or turning a
loopback navigation into a vendor release check.

`POST /api/cli-updates` accepts one of:

```json
{ "action": "install | update", "provider": "claude | codex | meta | antigravity | grok | kimi" }
```

or `{ "action": "stop", "id": "operation id" }` for the job process tree.
`POST` requires `Content-Type: application/json`, `X-Cortex-CLI-Update: 1`,
and an `Origin` exactly matching the origin derived from the loopback raw
`Host`; otherwise it returns 403 or 415 before parsing the body. A successful
start returns `202 { operation }`.
Invalid fields return 400; an active provider turn, an already/missing CLI for
the chosen action, an interactive Windows Codex migration, or an externally
managed CLI returns 409. The route chooses fixed vendor commands itself and
never accepts a client command, path, or URL. `meta` selects Muse Code's fixed
`dev.meta.ai/install.sh` / `install.ps1` bootstrap for install/update. Local
checks disable Muse auto-update; version availability remains unknown because
no channel check is performed. Successful jobs require executable readback.
Meta setup uses this same operation/polling contract.

### Continue-in-CLI import

`POST /api/conversation-projects/import` accepts:

```json
{
  "source": "chatgpt | claude | gemini | grok-web",
  "conversationId": "provider conversation id",
  "targetDirectory": "optional exact project folder"
}
```

Direct callers may use the legacy `parentDirectory` instead of
`targetDirectory`, never both. `parentDirectory` creates a new title-derived
child project. `targetDirectory` uses that exact existing-or-new directory as
the project cwd and atomically stores each archive under
`.cortex/conversation-imports/` without replacing existing project files or
earlier archives. Without special `Accept` negotiation the response remains JSON
containing `projectPath`, `archivePath`, a generated `bootstrapPrompt`, a compact
archive descriptor, and the full import report. Asset failure can be a successful
partial import and is represented in `report`/`completeness`. Gemini and Grok.com use the desktop
web-history bridge, so those sources can return their existing
`WEB_HISTORY_DESKTOP_REQUIRED`, login-required, and rate-limit codes instead of
a generic importer failure.

`Accept: application/x-ndjson` opts into streamed progress:

```json
{"type":"progress","stage":"fetching","source":"chatgpt"}
{"type":"progress","stage":"preparing","messages":42,"totalAssets":7}
{"type":"progress","stage":"downloading","completedAssets":3,"totalAssets":7,"downloadedAssets":3,"failedAssets":0,"downloadedBytes":928112}
{"type":"progress","stage":"writing"}
{"type":"progress","stage":"verifying"}
{"type":"progress","stage":"finalizing"}
{"type":"done","result":{"projectPath":"...","bootstrapPrompt":"...","archive":{},"report":{}}}
```

Rules:

- validation failures before streaming starts remain ordinary non-2xx JSON
  responses;
- once the NDJSON response begins, operational failures use exactly one
  terminal `{"type":"error","error":"...","code?":"...","actionUrl?":"..."}` event;
- successful streams use exactly one terminal `done` event; and
- unknown event types are forward-compatible, but malformed known event payloads
  or a stream that ends without `done`/`error` must be treated as a client-side
  failure.

### Account discovery/registration

`POST /api/track` accepts optional `{ forceCookieRefresh: true }`. It resolves
Claude and Codex account emails locally, immediately returns
`{ ok: true, results: [{ provider, email?, ok, error? }] }`, and starts
best-effort registration of successful email/provider pairs against the hosted
Cortex Reflex service. Registration is independent of the Cortex Reflex toggle;
see `DATA_AND_STATE.md` for the privacy/network boundary. Without the force
flag, Claude resolution is startup-safe: it uses the bounded account-email
cache, or a still-valid decrypted-cookie cache, and reports a provider-local
error instead of opening macOS Keychain. The force flag is an explicit refresh
and may read `Claude Safe Storage`.

### Hosted App Store subscription interface

`GET https://www.thisiscortex.com/api/appstore/registry/v1` is the public,
cacheable signed install-authority index. It accepts no parameters or
credentials. The `thisiscortex` repository stores both the reviewed unsigned
release pins and signed deployment JSON; Cortex desktop verifies the Ed25519
signature, archive/manifest hashes, byte count, redirect allowlist, identity,
and API compatibility locally. Hosted listing metadata does not grant install
authority.

An entry may additionally carry `archive.authorization`
(`{ "scheme": "github-source-token", "appId": "<app id>" }`) when its release
assets live in a private repository. Cortex then calls
`POST https://www.thisiscortex.com/api/github/source-token` with the stored
Whop license and that app id, and sends the returned read-only installation
token as a bearer credential on the archive request alone. The hosted service
maps app id to repository from its own listing data (`repository_id`), so the
desktop app never names a repository and never holds a long-lived GitHub
credential. Cortex permits one first-hop 301/308 repository-transfer redirect
from the signed GitHub release asset URL to the same HTTPS API origin's numeric
repository URL for the identical asset ID, with no query. Every desktop
platform applies this one-hop exception. All other redirects drop the header,
including the object-store hop. A nested artifact may use that numeric asset
URL only when its repository ID matches the repository ID returned by the
hosted credential.

The local `/api/appstore/subscription` route proxies to the external hosted
boundary below. `licenseId` is the Whop membership's software license key,
stored only by the local backend and never returned to the renderer. Electron
uses `GET ?gate=1` before opening paid windows. That gate reuses a recent active
verdict for at most ten minutes and never beyond its explicit expiry, avoiding
a second hosted request immediately after the renderer has verified access.
Negative and unavailable results are not reusable, so the gate still fails
closed and a new purchase can unlock immediately.
Every Store drawer mount calls local `GET ...?refresh=1`; renderer-cached active state is not
shown or accepted by renderer actions before that request settles.

`POST /api/appstore/subscription` action `license` is the purchase-recovery
boundary. It accepts one license-key candidate, supplies `productType` from the
active product profile rather than renderer input, calls hosted `status`, and
persists the candidate only after the returned public status validates. It
accepts no account id, membership id, hosted origin, selector, URL, or filesystem
path. A failed or wrong-product candidate leaves any existing saved key intact.

```text
POST https://www.thisiscortex.com/api/appstore/subscription
content-type: application/json

{ "action": "checkout", "productType": "cortex" | "w3i" }
{ "action": "receipt", "receiptId": "pay_...", "productType": "cortex" | "w3i" }
{ "action": "status", "licenseId": "<Whop software license key>", "productType": "cortex" | "w3i" }
```

The local backend stamps every hosted request with `productType` from
`ACTIVE_PRODUCT_ID` (`w3i` or `cortex`); renderer input cannot choose another
merchant, and a checkout body that supplies one is rejected with 400 before any
hosted call. Omitted selectors remain Cortex-compatible for older hosted
clients.
W3I uses the hosted `W3I_WHOP_API_KEY`, `W3I_BIZ_ID`, and optional
`W3I_WHOP_PLAN_ID`. Both products use an existing plan; desktop requests send no
`productName`, price, or plan override. Multiple eligible W3I plans require the
hosted plan ID to be configured explicitly, with no fallback to Cortex billing.

Renderer-only `start-whop-purchase-restore` accepts exactly
`{ action, productId: "cortex" | "w3i" }`. Electron reads its existing Browser
partition's live root-scoped secure/HttpOnly access and UID cookies and opens
Whop sign-in if required. Cookie events and one-second polling hand off to the
license target once both cookies are ready. No cookie/token/identity value is
returned; start immediately acknowledges its minted cancellable scope while
cookie reads/navigation continue. Snapshots carry only optional
`whopPurchaseRestore: { id, pageId,
phase, error? }`, with phase `checking-session`, `waiting-for-login`,
`opening-license`, `license-ready`, `cancelled` or `failed`. Renderer-only
`cancel-whop-purchase-restore` accepts `{ action, restoreId }`; stale ids cannot
cancel another attempt. Both reject extra fields and require desktop Electron
(HTTP 409 without a native bridge); they are not agent actions. A 15-minute
timeout, page destruction/unrelated navigation, Stop/data-clear and shutdown
release watchers. Authentication readiness never grants App Store access.

After preflight, the desktop recovery command opens the active product's fixed Software-app
experience. Cortex opens whop.com's host page (`/cortex-b811/<experience>/app/`) and reads the
license from Whop's framed `https://software.apps.whop.com/<experience>/app` document, which
404s when opened directly; W3I still opens Whop's `/core/app/launch/` endpoint with its redirect
pinned to that experience. Electron action
`capture-whop-license` accepts only the active `cortex` or `w3i` id and previously
rejected candidates. Capture runs only on that product's exact final experience path, uses
fixed product labels/selectors, and may perform a native pointer click on an
allowlisted Reveal/Copy control.
It returns at most 16 license-shaped candidates; it exposes no arbitrary URL,
selector, page-eval, cookie, storage, or general clipboard-read capability. The
renderer immediately submits candidates to the local `license` action and keeps
rejected values out of later scans. Browser snapshots for the active recovery
flow are not attached to chat context; Whop sign-in and the fixed license page
remain excluded after cancellation or timeout too. Capture waits for the same
owned scope to reach `license-ready`.

`checkout` returns a `purchaseUrl` whose configured redirect is the hosted
checkout-complete page. `receipt` resolves payment → membership → license key
and returns the key only across the hosted-to-local-backend boundary; the local
route persists it mode `0600` and forwards only public status to the renderer.
`status` returns `{ ok: true, status: { subscribed, status, expiresAt,
cancelAtPeriodEnd, manageUrl, checkedAt, ... } }`. The hosted deployment owns
Whop credentials and plan selection; desktop callers cannot supply either.
For Cortex, `status` and receipt membership validation resolve the configured
product/company without requiring a currently purchasable plan; plan discovery
belongs only to `checkout`. A hosted `invalid_license_id` or
`membership_product_mismatch` response is a definitive inactive verdict that
replaces the local process cache rather than being treated as a transient
service outage.
The local client independently treats a present invalid or elapsed `expiresAt`
as inactive before returning/caching the public status or authorizing an action.

For Cortex Builder source access, the local server calls a second hosted
server-to-server boundary with that same saved Whop license:

```text
POST https://www.thisiscortex.com/api/github/source-token
content-type: application/json

{ "licenseId": "<Whop software license key>", "app_id": "cortex-builder", "productType": "w3i" }
```

Private-source requests retain the same active `productType` as checkout,
receipt, and status. The hosted service checks that merchant's membership;
`app_id` still selects only the server-owned repository mapping.

Only an active hosted subscription receives
`{ ok: true, credential: { token, expiresAt, repositoryId, permissions:
{ contents: "read" } } }`. Both success and error responses use
`Cache-Control: private, no-store`; callers cannot supply a repository,
installation, permission, or token lifetime. The hosted service resolves
`app_id` through its server-owned `data/listings.json` repository mapping; it
does not accept a repository ID from Cortex. The local App Store/renderer API
never forwards this response.

Callbot is deliberately absent from this source-token interface. Its App Store
install child receives only Cortex-selected distribution repository/tag,
expected app/bundle identity, qualification policy, and Cortex's packaged
JavaScript runtime path; it receives no GitHub token or source repository URL.

### Hosted Cortex Reflex interface

The UI's manual webhook helper constructs an external request, not a Next route:

```text
POST https://www.thisiscortex.com/api/resume-webhook
x-webhook-secret: <bundled integration value>
content-type: application/json

{ session_id, event_id, email, provider, message }
```

The hosted service delivers a Socket.IO `session:resume` event to
`subscriber/index.js`. The subscriber validates provider enablement and session
identity, serializes work per session, and logs `resume_started`, `resume_done`,
or `resume_failed`. Codex and Local dispatch to
`POST /api/session/{slug}/{sessionId}?provider={provider}` with the
`x-cortex-notification-owner: remote-resume` header. Codex explicitly requests
`permissionMode: default`; Local retains its existing session policy. A
non-success HTTP response, NDJSON error or stream without `done` is a failure.
The header value is embedded in renderer code for the copy
helper and therefore is not a private per-user secret.

### Git, usage, and Knowledge Graph queries

| Endpoint | Important input |
|---|---|
| `GET /api/git/session/[slug]/[sessionId]` | `status=1` for availability, or `baselineId`, `file`, `diff=0/1`, `historyOffset`, `historyLimit` (maximum 100), and `historyFiles=1` for live or immutable review. Preserve the local session `provider` query to isolate provider/home history. Per-turn chat hydration pages with `diff=0&historyFiles=1` until it covers the oldest mounted message; current finalized rows include safe turn identity and file metadata but no diff text. Running, zero-file, legacy, ambiguous, or wrong-owner rows never become transcript cards, and the no-baseline working-tree response is never treated as a completed turn. |
| `POST /api/git/session/[slug]/[sessionId]` | Compatibility/manual start-only capture. Normal local turns are captured and finalized by the session POST routes. |
| `PATCH /api/git/session/[slug]/[sessionId]` | `{ action: "checkout", branch, create? }`. |
| `DELETE /api/git/session/[slug]/[sessionId]` | `baselineId` query; validate ownership and patch applicability, then reverse only the stored immutable turn patch. Legacy/running/already-undone/conflicting patches fail without partial mutation. |
| `GET /api/usage/summary` | `refresh=1`, `from`, `to`, `groupBy`. |
| `GET /api/usage/sessions` | `refresh=1`, `project`, `day`, `from`, `to`, `provider`. |
| `GET /api/usage/quota` | `refresh=1` refreshes provider quota only; optional `provider=codex\|claude\|antigravity` returns only that provider (unknown values return 400). Omission preserves the combined response. The route may use the last published usage snapshot for Codex fallback, but never starts/refreshes a transcript scan and never returns scan progress. |
| `GET /api/usage/quota/live` | Required `provider=codex\|claude`; missing/unsupported provider returns 400. Returns `{ provider, quota: { asOf, primary?, secondary?, additionalLimits? } \| null }` with `Cache-Control: no-store`. Auth/provider failures yield `quota: null`. Uses the shared provider TTL without a forced-refresh option, scan progress, transcript scan or local estimates. |
| `GET /api/knowledge-graph/search` | `q` entity/context query. |
| `GET /api/knowledge-graph/conversation-search` | `q` conversation-only query. |
| `GET /api/knowledge-graph/graph` | optional `focus` entity and bounded `limit`. |
| `POST /api/knowledge-graph/build` | `{ useLlm: boolean }`; returns 409 if another graph write holds the lock. |
| `POST /api/knowledge-graph/sync-conversation` | `{ providerKind, slug, sessionId }`. |
| `POST /api/knowledge-graph/bootstrap` | No body; one-time heuristic build guarded by settings and graph lock. |

Claude dashboard quota may additionally return `authState: "reauth_required" | "unavailable" | "not_applicable"` plus a fixed, secret-free `reason`. A failed live
read can retain the last successful windows with their original `asOf` and
`stale:true`; this is not fresh quota and is never used to select an automatic
limit reset. A valid successful null reading clears old snapshots. Provider
and transport failures do not authorize changing the CLI sign-in state.
The advisory `/api/claude-cli/status` boolean remains authoritative only for a
successful error-free response; unknown/malformed/failed probes preserve the
renderer gate and retry state. Real sends retain their fresh authentication check.

Usage quota responses keep the optional `primary`/`secondary` windows and add
`codex.additionalLimits`: entries contain `limitId`, optional `limitName`,
`timestamp` and optional `primary`/`secondary` windows. Each window carries
`usedPercent`, `windowMinutes`, and `resetsAt` (epoch seconds; zero if unknown).
Window positions do not imply durations. Live Codex buckets come from the
general `rate_limit` plus `additional_rate_limits`; local fallback reconciles
each ID independently. `antigravity.additionalLimits` uses the same bucket
shape for every model group reported by the native CLI `/usage` command;
`source:"live"`, `asOf` and `stale` describe that measured snapshot. Failed
reads retain measured groups with `stale:true`. Without a successful native
reading, `source:"local"` exposes tracked token windows without `limitTokens`
or subscription reset times;
clients must show remaining as unavailable, including when token counts are zero.
The CLI command must report `status:"SUCCESS"`, `num_turns:0`, no conversation
ID and structured `command.name:"usage"` data; model replies and malformed
percentages are never quota evidence. Summary responses expose `scanning` from
the first cold request through background revalidation/persistence completion;
quota responses do not own or project that state. The renderer polls summary
progress separately from 30-second, per-provider quota refreshes, so a slow or
failed provider cannot delay statistics, mutate scan state or refetch another
provider.

The composer's live-only endpoint reuses the same normalized windows (including
epoch-second resets) and process-wide live quota loaders as Usage and automatic
limit continuation. It never accepts credentials from the renderer. The composer
selects the model's bucket, retains last-known values only on transport failures,
and labels them as outdated; a successful `quota: null` clears those values.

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
| Diagnostics/history | `network-summary`, `console-summary`, `diagnostics-summary`, `clear-network`, `clear-console`, `clear-diagnostics`, `history-list`, `history-top-sites`, `history-clear` |
| Credential-contained web conversations | `web-conversation` (server-to-Electron only) |
| AI Trader product control | `ai-trader-status`, `ai-trader-get-config`, `ai-trader-update-config`, `ai-trader-update-prompts`, `ai-trader-providers`, `ai-trader-provider-models`, `ai-trader-select-provider`, `ai-trader-test-provider`, `ai-trader-set-coins`, `ai-trader-capture-charts`, `ai-trader-prepare-trades`, `ai-trader-execute-prepared-trade`, `ai-trader-cancel-order`, `ai-trader-close-position`, `ai-trader-update-tp-sl`, `ai-trader-stop` (AI Trader MCP-to-Electron only); legacy `ai-trader-execute-trades` returns 410 |
| W3I Hedge Fund product control | Main-renderer channels `w3i-hedge-fund-status`, `w3i-hedge-fund-install`, `w3i-hedge-fund-open`, and `w3i-hedge-fund-uninstall` accept no payload. Install/Open revalidate App Store entitlement in Electron. Install and uninstall require native confirmation. Open also gates on the internal-browser-owned MetaMask extension: missing, disabled, and unloaded states receive install, enable, or reload choices before a product window is created. `electron/wallet-backed-app-main.js` implements that readiness/partition/popup policy behind a provider adapter, binds the shared duplicate-pending renderer guard before page interaction, and deliberately registers no IPC or wallet/transaction authority itself; the Hedge Fund controller retains the fixed channels, product window, and sender identity. The controller registers the fixed bundled runtime under `GET /_cortex/apps/w3i-hedge-fund/<asset>` on the private internal-browser loopback server; only realpath-contained files with allowlisted static content types are served, and W3I cannot supply an id, path, or URL. The valid HTTP origin is required for MetaMask provider RPC delivery. A cancelled/setup-page flow returns `cancelled: true` and a bounded `walletSetup` outcome. Status returns only product id, bundled availability/version, installed/open booleans, and surface; it never returns wallet state or credentials. The separate product-preload channel `w3i-hedge-fund-open-metamask` accepts no payload, rejects every sender except the current W3I webContents, rechecks MetaMask readiness through the generic connection policy, and can only ask the internal browser owner to display MetaMask's existing popup above W3I; it returns `{ opened: true }` and no wallet data. |
| W3I Auction manifest/window control | The private package declares Cortex App API `>=1.4 <2`, `install.strategy="bundled"`, a Node 22 loopback control service, one managed window, and the `w3i-auction` stdio MCP. Install/update/uninstall remain generic and append phases, registry-vs-local provenance, repository/hash and exact cache/checkout/target paths, explicit external Git checkout decisions, terminal outcomes, and real installer command stdout/stderr to the product-owned `~/.cortex-ai-sessions-w3i/logs/install-w3i-auction.log`; this path does not follow the active development project. After entitlement and surface resolution, the App Surface opener registry delegates only `w3i-auction:window` to `electron/w3i-auction-main.js`; open results and bounded nested subscription transport diagnostics are appended to that same file without exposing them in the renderer response. It validates `http://127.0.0.1:<managed-port>`, shares the W3I Browser MetaMask partition, denies cross-origin top-frame navigation and child-window creation, and forwards only HTTPS links on the exact Robinhood Testnet/Mainnet explorer or existing YouTube host allowlist to `shell.openExternal`; retired Sonic and arbitrary hosts remain denied. It exposes only no-argument `w3i-auction-open-metamask`, sender-bound to the current Auction webContents. Before the page is interactive, the generic wallet-backed binding suppresses only MetaMask's exact duplicate `wallet_requestPermissions` alert and emits `w3i:wallet-request-pending`; all other app alerts remain native. App-owned compact approval windows are framed, close on Escape, and use normal blur dismissal after approval/rejection. A fast self-close from MetaMask's first-run action popup opens `home.html` in a framed, persistent child of the requesting app; toolbar-triggered popups retain compact blur-dismiss and hidden-tab fallback behavior. Popup load/navigation/renderer exits are logged distinctly. The renderer receives no wallet data, private key, generic IPC, host token, MCP token, or App SDK wallet permission. |
| W3I Auction MCP | Installation-gated stdio server `w3i-auction` with tools `auction_status`, `list_auctions`, `get_auction`, `get_seller`, `get_bid_history`, `assess_auction_action`, and `prepare_auction_action`. Every tool takes an explicit `network` (`testnet` chain 46630, `mainnet` chain 4663; testnet is the default and the window's own selector does not change it). The generic manifest scanner injects only product identity/current/data directories plus `W3I_AUCTION_CONTROL_PORT`. The child rereads the current mode-`0600` `mcp-token` and calls fixed loopback `POST /api/mcp`; that route authenticates before bounded body parsing. Status and chain reads revalidate Robinhood Testnet chain 46630 plus the pinned factory runtime and current fee/withdrawal state. Action assessment accepts only `CREATE|BID|BUY_NOW|END|DELIVER|RATE|WITHDRAW|ADMIN_FREEZE|ADMIN_SET_FEES|ADMIN_SET_STREAM`, validates exact bounded fields, re-reads current state, and returns eligibility, reasons, review facts, and a fixed in-app path; it returns no calldata. Preparation takes exactly the assessed argument set, refuses anything ineligible with `prepared:false` and a null `tx`, encodes app-owned calldata from the same validated read, and refuses rather than returning bytes when `eth_call`/`eth_estimateGas` show the write would revert; it returns `{from,to,value,data}`, `chainId`, `gasEstimate`, an advisory `expiresAt`, and a summary. Neither tool has a wallet, private key, Electron IPC, signing, approval, or submission path, and the product preload accepts no transaction from an agent. The package ships one skill, `skills/auction-metamask/SKILL.md`, discovered through the generic `surfaces.skills` scanner. |
| W3I One Tap Sell manifest/window control | The private API `>=1.4 <2` bundled package runs one Node 22 Next standalone service and the `w3i-one-tap-sell` stdio MCP. `GET /api/health` is public and bounded; originless `POST /api/open` returns a per-process loopback `/launch?ticket=…` URL, browser-originated Open calls are rejected, `/launch` sets an HttpOnly SameSite-Strict cookie and redirects to `/`, and every production page/product API except health/open/launch/MCP requires that cookie. `POST /api/mcp` instead authenticates its separate product-only token before bounded parsing. The App Surface opener delegates only `w3i-one-tap-sell:window` to `electron/w3i-one-tap-sell-main.js`; settings remains the generic managed surface. The controller validates exact loopback HTTP, shares W3I Browser's extension partition, uses sandbox/context isolation/web security with Node/devtools/webviews disabled, and denies cross-origin navigation. Its preload accepts only enum providers `evm|sol|sui|btc` on sender-bound `w3i-one-tap-sell-ensure-wallet` and `w3i-one-tap-sell-open-wallet`; Electron maps them to fixed MetaMask/Phantom/Slush/UniSat ids and official store URLs, uses the existing native install/enable/reload review, reloads before provider use when lifecycle state changes, and opens only that provider's approval popup. The product `GET/PUT /api/settings` returns only `{alchemyConfigured, relayConfigured}` and accepts input-only Alchemy/Relay values or null removal; owner-only values require full W3I relaunch. Active transaction APIs use bounded same-origin bodies; legacy unchecked EVM preparation stays 404. No IPC or route returns a key, account credential, private key, quote approval, generic wallet method, host token, or MCP token. |
| W3I One Tap Sell MCP | Installation-gated stdio server `w3i-one-tap-sell` with tools `one_tap_sell_status`, `list_supported_assets`, `scan_wallet`, `plan_sell`, `quote_buyback`, and `get_transaction_status`. The generic manifest scanner injects only product identity/current/data directories plus `W3I_ONE_TAP_SELL_CONTROL_PORT`. The child rereads the current mode-`0600` `mcp-token`, calls only fixed loopback `POST /api/mcp`, caps the response at 1 MiB, and returns at most 24,000 characters. The route can call only fixed product modules/routes and validates wallet family, public address, exact base-unit amount, chain/currency identifiers, at most 20 plan assets, slippage, reserve, recipient, and status id. Sell output omits server plan ids; Sell/BuyBack output strips quote transaction data, calldata, instructions, signatures, and Sui transaction bytes. The child has no browser cookie, wallet provider, Electron IPC, signing, approval, or broadcast path; a real action requires a new in-app review and typed `SELL` or `BUYBACK`. |
| W3I Hedge Fund MCP | Installation-gated stdio server `w3i_hedge_fund` with read-only tools `status`, `list_vaults`, `get_vault`, `assess_vault`, `get_account`, `get_user_vaults`, and `compare_vaults`. Inputs are bounded and EVM addresses are validated. It calls public Hyperliquid read endpoints only; it has no `/exchange`, wallet, signing, IPC, or stored-state authority. |
| Web3Intelligence Earning Dashboard product control | `sweet-wallet-dashboard-status`, `sweet-wallet-dashboard-open`, and `sweet-wallet-dashboard-reset`; all accept no payload and reject senders other than the main window. There is no install step or App Store entitlement check. Reset requires native confirmation. Status returns id, availability, open/surface, `readOnly` (financial actions), and `profitWalletSettingsWritable`; it returns no Sweet token, RPC configuration, address list, or financial data. Before loading the product page Electron places a random renderer token in an HttpOnly, Strict, route-path-scoped cookie in `persist:sweet-wallet-dashboard`; the token is distinct from the MCP token and is removed with product state on reset. The loopback bridge `POST <ELECTRON_SWEET_DASHBOARD_BRIDGE_URL>/open` (Bearer `ELECTRON_SWEET_DASHBOARD_BRIDGE_TOKEN`, no Origin/Sec-Fetch-Site) opens or focuses the window for the MCP route; `POST …/sign-in` with `{path}` (only `/api/appstore/sweet-wallet-dashboard/auth/start/google?ticket=[A-Za-z0-9_-]{16,256}`) also opens that same-origin path in the system browser. |
| Dopamine Mobile link | `GET /api/dopamine-mobile-link` returns `{paired, accountLabel, pairedAt, webhookHost, lastTest}` and never the key. `POST` takes `{action:'pair', payload}` (a `w3i-dopamine://pair?v=2&d=…` URI; decrypted, validated, test signal sent, stored only on 2xx), `{action:'test'}`, `{action:'send', signal:{coinpair, resolution, signalType, strategyId, strategyName?}}` (live signal; `409` when unpaired, `400` for an invalid field) and `{action:'unpair'}`. Errors are `{error, code}`: pairing codes `INVALID_FORMAT`, `UNSUPPORTED_VERSION`, `TAMPERED`, `EXPIRED`, `INVALID_KEY`, `INVALID_NONCE`, `UNTRUSTED_WEBHOOK` → `400`; `UNAUTHORIZED` → `400`; `NETWORK`, `TIMEOUT`, `HTTP_<n>` → `502`. QR payload plaintext `{k,n,e,w?,a?}` is AES-256-CBC + HMAC-SHA256 (tag truncated to 16 bytes) under a secret shared with the mobile app (obfuscation, not a security boundary). `w` is omitted when it is the default `https://api.dopamineapp.com/v1/signal-community`; the QR is kept short because a laptop webcam cannot read a dense code. Agent tools: `POST /api/dopamine-mobile-link/mcp` takes `{tool, arguments}` for `dopamine_link_status`, `dopamine_link_check_push` (test signal; `verdict` is `accepted`, `rejected` + `code`, or `not-paired`) and `dopamine_link_send_live_signal` (`acknowledgement:'SEND_LIVE_SIGNAL'` plus a validated signal; `403` without it, `400` for invalid or unsupported fields). It is `404` outside the W3I product and `403` without a capability for an active turn of the same session (`X-Cortex-Capability`, `X-Cortex-Turn-Id`); results never contain the key and unexpected errors return only a generic `502`. The `cortex` MCP lists the tools only when `CORTEX_DOPAMINE_LINK_ENABLED=1`, which the W3I spawn spec sets. IPC `dopamine-link-camera-begin` returns `'granted'` or `'denied'` (macOS camera TCC) and takes a camera lease; `dopamine-link-camera-end` releases it; both reject non-main-window senders. |
| Sweet onboarding | `sweet-onboarding-status` returns `{shown, choice}`; `sweet-onboarding-mark` accepts exactly `jarvis`, `text`, `dashboard`, or `skip`; both reject non-main-window senders. `GET /api/appstore/sweet-wallet-dashboard/auth/signed-in` returns only `{signedIn}` and never issues a launch ticket. `POST /api/appstore/sweet-wallet-dashboard/invite-event?action=shown|copied&app=<id>` is a side-effect-free analytics beacon: `204` for a known action, `400` otherwise; Electron main counts `referral_link_generated` from its `204` on the dashboard session. Composer prop `liveVoiceRequest` (`{token, kind:'start', persona, openingText}` or `{token, kind:'append', text}`) is handled once per token.  `ProviderAuthCard` accepts `autoStartLogin: 'claude' | 'codex' | null`, and `ClaudeCliLoginCard`/`CodexCliLoginCard` accept `autoStart` (begin sign-in once on mount). |
| Web3Intelligence Earning Dashboard config | `GET/PUT/DELETE /api/appstore/sweet-wallet-dashboard/config`. GET returns signed-in status, custom Solana/EVM RPC overrides, managed-provider/chain metadata, timestamp, and bounded security flags only. It never returns the fixed GraphQL endpoint/app, token presence/details, referral addresses/accounts, managed Alchemy URLs, or the managed API key. PUT accepts only `solanaRpcUrl` and `evmRpcUrls`, validates HTTPS/loopback URL and chain-id shapes, and rejects every other field. DELETE resets only RPC overrides to the server-managed defaults; sign-out owns session deletion and native reset owns full dashboard state and both capability tokens. |
| Web3Intelligence Earning Dashboard profit wallets | `GET/PUT /api/appstore/sweet-wallet-dashboard/profit-wallets`, authenticated before body parsing by the product-window-only `cortex_sweet_dashboard_renderer` HttpOnly cookie. GET returns only the active Sweet app id and its public `{ evmAddress, solAddress, suiAddress }`. PUT accepts exactly those three fields, permits an empty string to clear one destination, validates non-empty EVM, Solana, and 32-byte SUI public addresses, maps them to `paraswapRefPublicKey`, `jupiterRefPublicKey`, and `suiRefPublicKey`, preserves the existing `whopHandler`, and calls one fixed `upsertReferralSwap` mutation under the current app-scoped Sweet session. It accepts no app id, URL, endpoint, token, GraphQL document, account list, private key, signature, claim, or transaction. Switching the top tab changes the session before the editor reloads, so each app retains independent Sweet-side destinations. MCP has a different token and cannot call this route. |
| Web3Intelligence Earning Dashboard ads | `GET/PUT /api/appstore/sweet-wallet-dashboard/ads`, authenticated before body parsing by the random renderer token in its own exact-path HttpOnly cookie. GET returns the active app plus bounded Wallet Ads (`description`, `logoUri`, `redirectUrl`) and Explorer Ads (the same fields plus `name`, `type`). PUT accepts exactly `{ kind: "wallet" | "explorer", ads }`, at most 50 entries, required bounded text, and optional credential-free HTTPS URLs. The host fetches current category IDs itself, then calls only the corresponding fixed Sweet bulk upsert mutation so list order, edits, additions, and deletions match the mobile Settings behavior. It accepts no app id, deletion IDs, token, endpoint, or GraphQL document. MCP cannot call this renderer-cookie route; its separate token-authenticated route reuses the domain functions only for bounded active-app list/add/edit. |
| Web3Intelligence Earning Dashboard app switch | `POST /api/appstore/sweet-wallet-dashboard/app` accepts exactly one allowlisted `app` (`sweet`, `sweet_donut`, `sweet_dopamine`, or `sweet_make`) from the top navigation tabs. An existing `sweet_hyper` session remains readable until the user switches tabs, but new selection is rejected. With a signed-in session it calls the fixed Sweet refresh mutation with the target app, validates `me`, persists the new app-scoped token pair, and returns redacted auth/config reconciliation. Failure restores the prior session. It never accepts or returns a token, endpoint, GraphQL document, or RPC credential. MCP reads use the currently active app and status reports it; MCP cannot switch apps. |
| Web3Intelligence Earning Dashboard sign-in | `GET /api/appstore/sweet-wallet-dashboard/auth/status?app=...` returns the validated active/selected app, redacted signed-in/provider availability, a short-lived one-time Google launch path when the Sweet HTTPS relay URL is valid, and bounded terminal status text. The signed-out app choice is stored in the owner-only launch record; `sweet_hyper` is rejected for new sign-in. `GET .../auth/start/google?ticket=...` consumes that ticket, generates per-attempt RSA/state/nonce material, and redirects the OS browser to the Sweet relay with only the RSA public key, numeric callback port, validated app, and bounded context. Sweet constructs the fixed `127.0.0.1` callback path itself; no caller-controlled return URI crosses the load balancer. The hosted relay uses Sweet's existing Web OAuth client, verifies Google's token and nonce, creates the app-scoped Sweet session, and hybrid-encrypts the tokens to Cortex. `GET .../auth/callback/google` accepts the matching loopback `state` and encrypted `relay`, authenticates/decrypts it with the transient private key, enforces its short lifetime, validates `me`, persists the app plus Sweet tokens, and returns a CSP-locked completion page. Google identity tokens and plaintext Sweet tokens never cross the loopback URL. `CORTEX_SWEET_GOOGLE_RELAY_URL` optionally overrides the default relay derived from the Sweet GraphQL origin and must be HTTPS except for loopback development. `POST .../auth/logout` clears Sweet tokens plus transient auth state while retaining RPC overrides. Apple is available on the signed-out Sweet tab via a separate one-time ticket and `GET /api/appstore/sweet-wallet-dashboard/auth/start/apple?ticket=...`; other apps expose a reason instead of a launch path. `GET /api/appstore/sweet-wallet-dashboard/auth/callback/apple` accepts only the matching Apple attempt and the same encrypted `relay`/`state` envelope, or bounded `error` codes (`access_denied`, `provider_denied`, `hidden_email_not_supported`, `exchange_error`). `pendingProvider` is `google`, `apple`, or null and drives provider-aware polling text. `launchExpiresAt` is an ISO timestamp for an unused launch or null. Status renews unused tickets with at most 60 seconds left; active OAuth attempts are not renewed early. The renderer refreshes on focus/before expiry, blocks stale link clicks until refresh, and detects a replaced ticket while waiting for the OS browser. Invalid start links return a no-store HTML recovery page (400). OAuth records without a provider remain Google-only. State/provider mismatch returns 400 without consuming another attempt; a matching callback changes the record to `verifying` before identity verification. `pendingPhase` distinguishes `browser` from `verifying`, and `attemptId`/`attemptExpiresAt` identify the cancellable attempt and its deadline. Credentials remain in memory until `me` and the final attempt check succeed. Both providers share CSP-locked, no-referrer callback pages and no-store launch responses. After verified persistence, the callback best-effort calls the existing authenticated native `/open` bridge (1.5-second deadline); failure leaves the successful session intact. Renderer status checks run immediately and every 1.5 seconds while signed out/waiting, including external launches; focus supersedes stale in-flight requests. Unknown upstream error strings are never reflected. `CORTEX_SWEET_APPLE_RELAY_URL` overrides only the exact `/auth/cortex/apple` relay path under the same transport policy as Google; no Apple signing key lives in W3I. |
| Web3Intelligence Earning Dashboard sign-in cancellation | `POST /api/appstore/sweet-wallet-dashboard/auth/cancel` accepts only JSON `{ attemptId }` (43-character opaque capability, at most 512 characters), requires an exact same-origin `Origin` and compatible Fetch Metadata, and returns `{ cancelled, auth }` with no-store headers. A matching launch/OAuth/verifying attempt is cleared and fresh launch paths become available; a stale id returns `cancelled:false` and current status without deleting a newer attempt or a completed session. Invalid origin returns 403, content type 415, malformed body 400. A late callback cannot revive cancellation, and a cancel racing after successful persistence cannot sign the user out. Returning app focus only pauses the external-browser spinner and polls; it never calls this endpoint automatically. |
| Web3Intelligence Earning Dashboard data | `GET /api/appstore/sweet-wallet-dashboard/data?view=...`. `view` is exactly `status`, `summary`, `providers`, `leverage`, `allocations`, or `transactions`; optional values are bounded `period=day|month|year|all`, `scope=active|all`, `network=all|eth|sol|sui`, `skip`, and `take` (1–100). Referral addresses are host-resolved from Sweet settings; there is no caller-supplied account, URL, GraphQL document, RPC method, contract, program, or mutation. Responses set `no-store` and normalize provider-local partial/error states. |
| Web3Intelligence Earning Dashboard MCP | W3I-wide stdio server `sweet_wallet_dashboard` (attached to every W3I session, never on Cortex) with `sweet_dashboard_open` (opens/focuses the dashboard window through the Electron loopback bridge), `sweet_dashboard_sign_in` (`provider: google|apple`, the user's stated choice; Google opens the host-issued one-time start path in the system browser, Apple returns `available:false` with its reason, already-signed-in and waiting-for-browser states return without starting), seven read tools (`sweet_dashboard_status` — includes `signedIn`, `sweet_dashboard_summary`, `sweet_dashboard_provider_fees`, `sweet_dashboard_leverage_referral`, `sweet_dashboard_fee_allocations`, `sweet_dashboard_swap_transactions`, and `sweet_dashboard_referral_link` — `{ available, referralCode, inviteLink }`, the Invite Friend deeplink from the shared `sweetInviteLink` helper, no `referral_link_generated` event) plus `sweet_dashboard_list_ads`, `sweet_dashboard_add_ad`, and `sweet_dashboard_edit_ad`. The child calls `POST /api/appstore/sweet-wallet-dashboard/mcp` with an owner-only 256-bit bridge token; the route authenticates before parsing JSON and accepts only `{ tool, arguments }`. Status/list use the current top-tab app. Add/edit require literal `UPDATE_SWEET_ADS`, exact kind/id/field schemas, at most 50 ads, bounded required text, and credential-free HTTPS URLs; the host re-reads the category and validates the complete ordered replacement before one fixed bulk upsert. MCP cannot switch apps, delete/reorder ads, change profit wallets/RPC/auth, supply app/endpoint/token/GraphQL/deletion ids, claim, sign, or submit a transaction. |
| Web3 Accountant product control | Main-renderer channels `report-web-status`, `report-web-install`, `report-web-open`, and `report-web-uninstall` accept no payload and reject senders other than the main Cortex window. Install/Open revalidate App Store entitlement. Install and uninstall require native confirmation. Status returns only id, recorded reviewed-revision version, availability, install/open booleans, surface, `readOnly`, and the fixed remote origin. The review record does not attest separately mutable hosted bytes. Open uses a sandboxed no-preload product window on `persist:report-web`; permissions and cross-origin top-frame navigation are denied. The legacy `report-web` channel, partition, and receipt identifiers remain stable for installed-state compatibility. |
| Web3 Accountant MCP | Installation-gated stdio server `web3_accountant` with `web3_accountant_status`, `get_evm_wallet_report`, and `get_solana_wallet_report`. Report calls accept one validated public wallet address, one allowlisted EVM network or fixed Solana mainnet, a real UTC date range no longer than ten years, and a 0-100 transaction return limit. They issue redirect-denying GETs only to the fixed hosted `/balance-mrl` or `/balance-mrl-sol` JSON routes, cap upstream payloads at 8 MiB, and normalize model output to 24,000 characters. No arbitrary URL, PDF/CSV file generation, key, signing, wallet, IPC, or mutation tool exists. |
| Postiz provider setup | `capture-postiz-provider` (fixed native-browser expression and provider origin/key allowlist; renderer cannot supply code) |
| Whop purchase recovery | Renderer-only `start-whop-purchase-restore` / `cancel-whop-purchase-restore` for session preflight and owned login watching; `capture-whop-license` with `productId: "cortex" | "w3i"` and optional previously rejected candidates (desktop only; exact product-specific Whop Software-app origin/path, fixed product labels, bounded license candidates, and allowlisted native clicks; renderer cannot supply a URL, selector, or code) |
| Skool Social transport | `skool-request` (server-only product-MCP action with a validated host browser capability and fixed `x-cortex-product-mcp: skool` identity; Electron pins Skool origins and exact GET/POST patterns, query keys, and JSON body shapes. It permits joined-group roster/about/feed/profile reads, engagement readers (`vote-users`, comments, and poll `option-users`), and only `POST /polls/:id/vote?idx=0` for an unanswered poll encountered by harvesting. The native account-wide daily cap is 100 such votes. It excludes payment, payout, deletes, post likes, vote cancellation/changes, messaging, and chat block/unblock. `OPEN_SIGN_IN /login` opens only `https://www.skool.com/login` for a signed-out user.) |
| Voice TTS provider setup | `setup-voice-api-key` with `provider: "openai" | "elevenlabs"` (desktop only; fixed official URL/origin/path, native expression, fixed key name, and narrow generated-key validation; renderer cannot supply code or a URL) |
| Destructive browser state | `clear-data` |

Renderer-driven manual, ZIP/CRX, Chrome Web Store, and app-required wallet
extension installs converge on one native confirmation. That confirmation uses
the realpath-contained manifest icon and shows only the localized name,
publisher, version, and a bounded description with `Cancel` and `Install`.
App wallet readiness does not add a second pre-install prompt. Manifest
validation, package/ID verification, compatibility scanning, permission
fingerprinting, cancellation, and technical diagnostics remain host-owned and
unchanged by this presentation contract.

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
rectangle, clipped click point, and visible/in-viewport/enabled flags. Input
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
The source-level worker bootstrap installs one versioned, idempotent binding
for receiver-branded worker `fetch` before an extension bundle can capture it;
the later debugger shim repeats the binding as a fallback. Existing runtime
copies receive a missing bootstrap prefix in place, without replacing their
extension storage. Detached network-client calls therefore still execute with
`WorkerGlobalScope` as their receiver. Extension reload/source-sync first close matching offscreen
and popup windows, stop the matching service worker, unload it, clear bridge
session ownership, and wait 200 ms before loading the replacement. No storage
data is cleared by this quiesce path.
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

`legacyUiMessage` accepts only the exact 49 reviewed upstream message names
and dispatches the corresponding `Bd[type]` function from the pinned bundle.
The page therefore retains `START_SCRIPT`, global cron control, Ask AI/token
selection, chart-history analysis, wallet/login/logout, job/cache operations,
close/cancel/TP-SL mutations, and the original order/risk rule chain. There is
no fallback for an unknown message and no Electron branch that substitutes or
blocks a known reviewed action.

The child emulates only the Chrome host APIs the bundle actually consumes.
`chrome.storage.local` delegates to
`app.getPath('userData')/ai-trader-native-storage.json`;
`chrome.storage.session` is process memory; storage writes emit the unchanged
`storage.onChanged` contract. Alarms use bounded timers, notifications are
forwarded to Electron `Notification`, chart tab/capture operations forward to
TradingView MCP, and reviewed screenshot writes forward to the private native
screenshot store. These shims do not grant browser-tab or arbitrary filesystem
access. When the global scheduler alarm fires while a previous round is still
processing, the utility bridge still advances `globalNextRunAt` before skipping
the overlapping cycle, so the reviewed countdown does not drift into a negative
duration.
At each utility-engine start, the bridge reloads the persisted reviewed queue.
If the previous process ended during a cycle, it clears the stale in-memory
`isProcessing` marker, restores `PROCESSING` jobs to the reviewed bundle's saved
pre-cycle status, and re-arms the alarm only when the user had already left the
scheduler running. Recovery does not execute a cycle immediately.

The separate reviewed page is copied to Electron `userData` and loaded in a
sender-bound `BrowserWindow`. `electron/ai-trader-native-bootstrap.js` maps
its required storage/runtime calls to `window.cortexAiTraderLegacy`.
`electron/ai-trader-page-bridge.js` maps LLM settings, TradingView chart
transport, private screenshot history, and installer assistance to
`window.cortexAiTrader`. It leaves
`Start Trading`, Ask AI, place/close/cancel order, TP/SL, scheduler, wallet,
settings, and logout controls intact.

The fixed page LLM interface accepts `getSettings`, `listProviders`,
`listModels`, `testProvider`, `updateConfig`, `syncMode`,
`startCodexLogin`, `getCodexLogin`, `stopCodexLogin`,
`openCharts`, `readScreenshots`, `deleteScreenshots`, `analyze`, and
`installTradingView`; Electron rejects every
sender except the current product window. Provider/model calls have a
90-second page budget over a 75-second internal HTTP budget. `openCharts`
accepts 1-8 normalized symbols, optional fixed TradingView prefixes, optional
TradingView URL interval hints, and optional explicit primary/BTC timeframes.
For non-BTC symbol lists, Electron forces the BTC context tab even if the
reviewed page's legacy BTC toggle is stale or false. It can
health-check/recover Desktop, open or reuse dedicated single-pane Desktop tabs
for multi-symbol chart sets, set the active resolution, and fall back to pane
layout for single-chart or degraded cases, but cannot start the Dopamine trading
supervisor.
Screenshot reads/deletes accept only a bounded list of validated opaque IDs;
the renderer never supplies a filesystem path. The prepared native UI replaces
the old folder-permission, history-read, and history-delete call sites with
valid awaited calls to these fixed operations, so Start Trading cannot open a
directory picker and saved chart rows resolve to data URLs in the old UI.
The three Codex-login operations reuse `/api/codex-cli/login`; only bounded
session IDs cross the sender-bound native interface, and the page accepts only
an HTTPS `auth.openai.com` OAuth-authorize or device-login URL before opening it externally.
Inside the utility engine, the reviewed `getSavedTabs()` call returns opaque
IDs mapped from the persisted symbol selection/jobs; no Chromium tab is
required. The native bridge adds a BTC mapping whenever a non-BTC selected
symbol/job needs market context, so the reviewed scheduler saves current-symbol
and BTC screenshot IDs for non-BTC decisions while BTC decisions keep a single
BTC screenshot ID. The reviewed chart-health call validates that mapping and the
next MCP capture supplies the actual Desktop readiness check. When a matching
TradingView Desktop tab exists, capture switches to that tab and screenshots it
instead of changing one active tab's symbol. Capture and
CLI-inference diagnostics record only bounded metadata, including attachment
count. Separately, the reviewed job history retains the user-visible prompt,
structured answer/tool result, and screenshot IDs. If CLI inference fails after
capture, the same history collection receives the prompt, sanitized error, and
screenshot IDs before the reviewed scheduler restores the job status; the
existing popup/card therefore render the failed attempt without changing any
order/risk decision path.
When a trade-decision prompt names multiple supported intervals, the utility
engine performs fresh TradingView MCP captures for those timeframes and labels
the model attachments by symbol/timeframe. The capture request keeps one
dedicated tab per symbol, switches the timeframe in place, preserves
TradingView legend, study, and price-scale labels before the screenshot, and
carries the raw OHLCV bar history for the same symbol/timeframe into the
analysis snapshot.
Those prompt-derived captures supersede older legacy symbol/BTC images for the
same symbol during inference.

The inference-source setting changes only the engine's model adapter. API-key
mode calls the reviewed upstream provider implementation. Cortex-CLI mode
routes `trade_decision`, `quality_check`, `pick_tokens`, `rank_charts`,
and `analyze_history` through the launch-token-protected
`/api/ai-trader/legacy-infer` route. Provider children receive no Electron
bridge token. The utility bridge guards the reviewed manager's original
`loadAgent()`/`AI` assignment in CLI mode so late upstream API-key or OAuth-token
agent initialization cannot bypass the Cortex CLI route. If readiness only needs
the launch-scoped strict fixture because the installed CLI version is newer than
the pinned fixture, both legacy inference and the retained dashboard first run
the same bounded one-shot capability fixture as the Test button, mark that exact
CLI version verified for the launch, then send the real reviewed request. Other
readiness failures still block before prompt/chart egress. Returned data is
schema-validated and then flows back through the
unchanged upstream scheduler, quality gate, decision normalization, and
trading/risk rules. The compatibility adapter preserves the reviewed
`side: buy|sell` contract, uses `shouldOpen=false` as the only no-trade/HOLD
signal, and converts 0-1 model confidence to the upstream 1-100 percentage
scale. Confidence is preserved for no-open decisions for explainability, but the
reviewed order path only considers it after `shouldOpen=true`.
Disclosure acceptance is an explicit boolean config update:
checking it records the current version/timestamp, while unchecking it clears
the timestamp and blocks subsequent CLI prompt/chart egress.
Provider readiness also retains `lastInferenceStatus: signed_out` after a live
401/token rejection, even when `codex login status` only reports that an auth
file exists. A successful explicit provider test clears that state to `ok`.

AI Trader MCP actions require `X-Cortex-AI-Trader-Token`; Electron rejects
missing or incorrect tokens before dispatch. The token is generated per launch
and passed only to installed product MCP children. The retained Cortex
dashboard uses the separate `ELECTRON_AI_TRADER_UI_TOKEN` and private Next
routes. Its bootstrap does not wait for provider discovery; provider/model
readiness refreshes after first paint. The product control surface now covers
read-only config/provider inspection, native prompt writes, and the
acknowledgement-gated cancel/close/TP-SL mutation path in addition to prepare
and execute.

`electron/ai-trader-native-runtime.js` remains the official Hyperliquid
Info/WebSocket snapshot owner for the retained dashboard and Cortex-session MCP
prepare-confirm path. It subscribes to `allMids`, `clearinghouseState`,
`openOrders`, and `userFills`, sends a 30-second ping, reconnects with
bounded backoff, and supplies fresh analysis/plan snapshots. This is separate
from the reviewed UI's exact exchange/socket/scheduler logic in the utility
engine. Each fresh account read asks `userAbstraction`; standard accounts use
`clearinghouseState` balance, while unified and portfolio-margin accounts read
USDC total/hold from `spotClearinghouseState`. Native status and analysis
snapshots expose `accountMode`, `balanceSource`, `accountStateRevision`, and
non-secret `collateral` metadata. Portfolio margin is currently reported but
rejected by the confirmed live-execution path. The reviewed scheduler's
Hyperliquid `createOrder` call is also guarded by this native execution-state
preflight and native `orderStatus`/open-order/fill readback before it is
accepted as submitted; order/TP-SL submission failures are persisted as
sanitized native order errors instead of being cleared by ordinary account
refresh. The utility
engine can call host-only `appendOrderFailureLog`; Electron appends a bounded,
redacted NDJSON record containing source/phase, job or plan id, symbol, order
parameters, sanitized error, decisions when available, and compact readback
context.

The Hyperliquid status payload also carries the native socket object so the UI
can distinguish connected, reconnecting, and disconnected states. The
top-right badge in the retained AI Trader card now reflects that live socket
state and can reuse the saved credential path to reconnect without requiring a
fresh private-key entry when the account is already configured. On startup the
badge stays neutral until the native runtime has an actual live socket or a
real reconnect timer, so stale error state from a previous run does not paint
the fresh launch red.
The badge itself is a status indicator first and only acts as a reconnect
control when the socket is not already healthy.
Electron now tears down the reviewed bundle's legacy Hyperliquid socket after
login and during storage migration, and the native runtime no longer stamps the
shared legacy socket id, so the reviewed bundle cannot keep a competing feed
alive.
Tearing an instance down is not sufficient on its own: the reviewed socket
manager reconnects unconditionally from its own error path and keeps no
stop flag, and destroying it drops the only reference to it. The utility engine
therefore disables that class at bundle-load time, before any instance is
constructed, and drops reviewed-engine writes to `socketState` so the native
runtime stays its only writer. Because `recordSocket` publishes `socketState`
only on phase transitions, the native runtime also re-asserts it on every live
socket message, so a stray write can never leave the reviewed status indicator
stuck.
Socket refresh failures are warning-only: they surface in the connection
message and do not change the badge color or force a disconnect/reconnect
cycle by themselves.
Socket `error` events are also warning-only unless the socket actually closes;
the native runtime keeps one live connection and only creates a replacement
after a real close event proves the socket is gone.

Native payloads are fixed and bounded:

| Action | Payload/result |
|---|---|
| `ai-trader-status` | No payload. Returns product/runtime state plus sanitized exchange/config/account-mode/balance/job/position/order readback and the native control audit log; credentials are never returned. |
| `ai-trader-get-config` | No payload. Returns the current native control-plane snapshot, including inference config, prompt summary, selected-symbol state, and the control audit log. |
| `ai-trader-update-config` | `{ inferenceSource?, provider?, model?, reasoning?, timeoutMs?, includeCharts?, executionMode?, acceptDisclosure?, reset?, defaultAmount?, defaultLeverage?, minimumConfidence?, isLimitOrder?, tradingViewUrl?, useBtcContext?, selectedSymbols? }`; updates app-local config and/or the saved trading form and invalidates stale plans/analyses. |
| `ai-trader-update-prompts` | `{ firstPrompt?, reCheckPrompt?, reCheckPromptLimit?, qualityCheckPrompt?, firstPromptImagesIds?, recheckPromptImagesIds?, isSkipRecheck?, isUseQualityCheck?, isUseBtcUrl? }`; saves the reviewed prompt state, keeps the prompt body bounded, and invalidates stale plans/analyses. |
| `ai-trader-providers` | No payload. Returns cached/deduplicated provider readiness for the installed AI Trader CLI providers. |
| `ai-trader-provider-models` | `{ provider, force? }`; returns the strict live provider catalog for one provider. |
| `ai-trader-select-provider` | `{ provider, model?, reasoning?, test? }`; saves the provider/model selection and can optionally run the live provider test, surfacing login hints when the provider is signed out. |
| `ai-trader-test-provider` | `{ provider, model? }`; runs the live provider test and returns the readiness/test result. |
| `ai-trader-set-coins` | `{ symbols: string[1..8], openCharts: boolean }`; exact pair syntax and exchange support are revalidated and persisted in Electron. When true, Electron uses the installed TradingView MCP to health-check/recover TradingView Desktop and open or reuse dedicated single-pane tabs for each multi-symbol chart with any configured interval hint. |
| `ai-trader-capture-charts` | `{ symbols: string[1..8], includeBtc: boolean, timeframes?: string[1..4] }`; opens or reuses one dedicated TradingView Desktop tab per symbol, prefers matching Desktop tabs via `tab_switch`, falls back to single-chart symbol switching when no tab matches, consumes and deletes its MCP-generated PNG, converts it to a bounded transient JPEG, and returns JPEG base64 plus capture metadata and raw OHLCV context for the same symbol/timeframe. |
| `ai-trader-prepare-trades` | `{ decisions: LegacyTradeDecision[1..8] }`; Electron obtains a fresh Hyperliquid snapshot, binds the plan to account/network/mode/source/risk freshness, and returns a deterministic, memory-only, one-use plan with no exchange side effect. |
| `ai-trader-execute-prepared-trade` | `{ planToken, acknowledgement: "EXECUTE_REAL_TRADES" }`; Electron consumes, rebinds to fresh native account state, submits once through the reviewed signer/adapter, and includes sanitized native order readback. |
| `ai-trader-cancel-order` | `{ orderId, symbol, acknowledgement: "EXECUTE_REAL_TRADES" }`; cancels one live order with native freshness checks and post-submit readback, returning `accepted`, `rejected`, or `submission_unknown`. |
| `ai-trader-close-position` | `{ symbol, percentage, side?, acknowledgement: "EXECUTE_REAL_TRADES" }`; closes part or all of one open position using the reviewed close-position payload shape, then returns readback-backed mutation status. |
| `ai-trader-update-tp-sl` | `{ symbol, acknowledgement: "EXECUTE_REAL_TRADES", ... }`; updates TP/SL state for an open position/job using the reviewed native bundle path and then returns readback-backed mutation status. |
| `ai-trader-execute-trades` | Disabled compatibility action; always returns 410 so callers cannot bypass the native plan registry. |
| `ai-trader-stop` | No payload. Stops scheduling; it does not close positions or cancel existing orders. |

The retained Cortex dashboard/MCP status also exposes the non-secret booleans
`inferenceEnabled`, `executionEnabled`, and `mainnetEnabled`. Inference and
execution default on but can be independently disabled at launch with
`AI_TRADER_CORTEX_INFERENCE=0` or `AI_TRADER_CORTEX_EXECUTION=0`. Mainnet is
fail-closed unless Cortex launches with `AI_TRADER_CORTEX_MAINNET=1`; native
dashboard connect plus MCP prepare/execute boundaries all re-check that gate.
These rollout flags do not silently rewrite or remove the reviewed page's API-
key scheduler/trading behavior.

The Cortex UI exposes Hyperliquid only. Its connect tuple is exactly master
account/public address, API-wallet private key, optional vault, and
mainnet/testnet. Electron validates the tuple, verifies public account/pair
reads against the selected official endpoint, persists in its mode-`0600`
native store, and starts its own socket. Empty optional vault values are omitted,
and the public account address is mirrored to `walletAddress` for the reviewed
Hyperliquid adapter. Reconnect may reuse an existing
native-owned key for the same account without returning it. Status never
returns raw keys, exchange `info`, signed payloads, or headers. Disconnect always
requires native confirmation, stops scheduling, clears credentials/caches, and
does not close positions or cancel orders. The reviewed page uses the same
native storage file, while its pinned exchange/socket logic runs in the utility
engine.

Utility-engine methods callable by Electron main are restricted to
`engineReady`, `extensionStorage`, `configureLegacyInference`,
`syncLegacyInferenceMode`, `legacyUiMessage`, `executeTradePlan`, and `stop`.
`legacyUiMessage` applies the exact 49-name allowlist before dispatching the
pinned handler table. The renderer cannot choose an arbitrary engine method;
its fixed preload methods are normalized again by Electron main.

The model-facing MCP contract adds another boundary. `status`, `search_pairs`,
`configure_coin_list`, and `capture_charts` cannot place orders. `capture_charts`
accepts optional `timeframes` to return multiple labeled TradingView images for
each symbol with TradingView indicator labels preserved. `prepare_trade`
delegates normalization to the Electron-main registry and has no exchange side
effect. `execute_prepared_trade` passes only the token and exact
`EXECUTE_REAL_TRADES` acknowledgement back to that registry; MCP no longer owns
plan memory or a direct worker-execution action. The server instructions allow
execution only when the current user message explicitly authorizes real
trading; analysis, suggestions, and hypotheticals do not count.

`web-conversation` is not a general browser fetch primitive. Its body is exactly
`{ action: 'web-conversation', source: 'gemini' | 'grok-web', operation, params }`.
For Gemini, `operation` is one of `list`, `read`, or `send`. For Grok it also
accepts `auth-status`, `warm`, and `reconnect`, which are routed only to the
cookie-presence preflight and the hidden transport-page lifecycle. Electron maps
those values to hardcoded first-party paths or a fixed Gemini composer action.
It refuses redirects, minimizes provider envelopes before returning them, and
requires the per-launch `X-Cortex-Web-Conversation-Token` header. The token
is shared with Next by `scripts/electron-dev.js` in development and by
`electron/main.js` before the packaged standalone server starts. Renderer calls
to `/api/internal-browser` do not receive the token and therefore cannot invoke
the action directly.
Grok's mapped paths execute through a same-origin isolated browser world because
its top-level session context is not carried by Electron's main-process fetches;
the private conversation requests are marked internally and omitted from retained
network diagnostics.

The public normalized conversation contracts are:

- list: `GET /api/{gemini|grok}/conversations?limit=1..100&cursor=<opaque>`
  returns `{ items: WebConversationSummary[], total, limit, nextCursor }` over
  the provider's bounded 100-conversation window;
- read: `GET /api/{gemini|grok}/conversation/[id]` returns
  `{ title: string | null, messages: ChatMessage[], warnings?: string[] }` in
  chronological order; and
- send: `POST /api/{gemini|grok}/conversation/[id]` accepts
  `{ message: string }`, capped at 64 KiB after trimming, and returns one NDJSON
  `{ type: 'done', conversation }` event after canonical provider readback.

Collection routes remain GET-only. These sources expose no create, attachment,
rename, delete, Stop, PUT, PATCH, or Continue-in-CLI contract. Sends are
serialized per source/conversation; timeout or unconfirmed-readback failures
explicitly tell the caller to refresh before retrying because the provider may
already have accepted the turn.

Expected failures include `GEMINI_WEB_LOGIN_REQUIRED` (401),
`GEMINI_WEB_HISTORY_UNAVAILABLE` (403), `GROK_WEB_LOGIN_REQUIRED` (401),
`GROK_WEB_ANTIBOT` (503),
`WEB_HISTORY_RESPONSE_TOO_LARGE` (413), `WEB_HISTORY_RATE_LIMITED` (429),
`WEB_CONVERSATION_SEND_IN_PROGRESS` (409),
`WEB_CONVERSATION_MESSAGE_TOO_LARGE` (413),
`WEB_HISTORY_DESKTOP_REQUIRED` (503), and
`WEB_CONVERSATION_SEND_TIMEOUT` (504),
`WEB_CONVERSATION_SEND_NOT_CONFIRMED` / `WEB_HISTORY_PROTOCOL_CHANGED` /
`WEB_HISTORY_UPSTREAM_ERROR` (502). Login
errors can include an `actionUrl`;
none of these payloads include cookies, Gemini bootstrap values, raw provider
envelopes, or unused signed asset metadata.

## Electron preload API

Electron exposes a narrow, context-isolated `window.claudeSessions` object rather than Node globals.

The standalone native About window uses `electron/about-preload.js` and exposes
only `showItemInFolder(path)` from this object. Its **See logs** button and
stalled-update link invoke `show-item-in-folder` with the status API's persisted
log path; Electron reveals the file in Explorer/Finder. This sandboxed recovery
window does not load the workspace's terminal, browser, or voice capabilities.

| Namespace | Operations |
|---|---|
| Top level | `diskSpace.openStorage` (see Disk space), `pickDirectory`, macOS-only `openFilesAndFoldersSettings`, `openExternal`, `showItemInFolder`, `openHtmlPreview`, `detectArchmap`, `openInObsidian`, `ensureScreenRecording`, `ensureMicrophone`, `showActionMacroPermission`, `showOpenDirectoryDialog`, `showOpenFileDialog` |
| `clipboard` | `readText`, `writeText` — native clipboard access used by copy controls. Electron no longer exposes `clipboard` to preload scripts, so both calls are asynchronous IPC: the main renderer invokes `clipboard:read` / `clipboard:write` (`electron/main-clipboard-ipc.js`, workspace top frame only, writes capped at 2,000,000 characters); a registered sandboxed chat popup invokes popup-owned main-process handlers after exact top-frame/sender validation. Browser clipboard remains a web-only fallback. |
| `voice` | `getConnection`, `getStatus`, `install`, `onInstallProgress` — trusted-renderer access to the per-launch local voice bridge, explicit fixed-argument speech-model installer, and its allowlisted UI progress milestones only. |
| `localConciergeMediaPreflight` | `captureReady()` — zero-argument bridge usable only while Electron main owns a live exact-origin Local Concierge no-call proof. The trusted top frame may use it only after its exact capture/analyser is live; Electron then starts the fixed native tone. Outside that single in-flight proof it returns `false`; it cannot select a device, provide media, open Phone, or dial. |
| `dopamineMobileLink` | W3I only. `beginCamera()` resolves `'granted'`/`'denied'` and takes a short camera lease; `endCamera()` releases it. |
| `callAssistant` | `restart()` — zero-argument exact-top-frame request to relaunch a packaged Cortex process so it can apply a completed Call Assistant access grant. It refuses development launches and cannot select flags, devices, routes, a target, or an install action. A restart preserves the ordinary adapter/doctor and native per-call readiness gates. |
| `internalBrowser` | `setBounds(bounds, workspaceOwner?)`, `setMode`, `listExtensions`, `installExtensionFromUnpacked`, `installExtension`, `importExtensionFromZip`, `importExtensionFromCrx`, `importExtensionFromChromeWebStore`, `reloadExtension`, `removeExtension`, `toggleExtension`, `getExtensionRuntime`, `onExtensionRuntimeChanged`, `triggerExtensionAction`, `openExtensionPopup`, `openExtensionOptions`, `showExtensionIconMenu`, `onPostizCaptureCompleted`, `onVoiceApiKeyCreated`, `onWebSessionRestored`. Owned bounds select only that owner's native page before attaching the `WebContentsView`; omitted owner preserves system/legacy behavior. |
| `automations` | `list`, `create`, `update`, `remove`, `onChanged` |
| `chatPopup` | `open({provider,slug,sessionId})` — main-workspace-only request for a regular, one-per-durable-session popup. |
| `taskNotifications` | `status()`, `requestPermission()`, `notNow()`, `openSettings()`, `getPreferences()`, `setPreferences(value)`, `chooseSound()`, `removeCustomSound()`, `activate(value)`, `onPermissionChanged(cb)`, `recordFocusedAttention(...)`, `ownDraft({draftId,key})`, `onFocusAttention(cb)`, `onOpenSession(cb)`, `onInAppNotification(cb)`, and `onPlaySound(cb)`. Permission/preference/picker/activation actions require the exact live main top frame/origin. Draft ownership accepts only main/HUD senders and an opaque server notification id; it grants no turn control. Main supplies fixed native copy and bounded in-app kind/provider data; sound events carry `{id,volume}`, never a path. |
| `aiTrader` | `status`, `install`, `open`, `uninstall` |
| `view` | `onToggle`, `setState` |
| `terminal` | `list(owner?)`, `create({owner?,cwd?,cols?,rows?})`, `write(id,data,owner?)`, `resize(id,cols,rows,owner?)`, `kill(id,owner?)`, `onData`, `onExit`. An owned PTY is listed and mutated only by its exact owner; omitted owner addresses only the legacy unowned group. Data/exit payloads include that owner. |

`ensureMicrophone` checks or requests the macOS TCC microphone grant; it does
not by itself authorize Chromium device access. Electron's default-session
permission check and request handlers independently allow only the live Cortex
main frame at the exact current app origin. Checks accept only `mediaType:
"audio"` or Electron's
metadata-resolution `"unknown"`; capture requests remain exact audio-only and
video/mixed capture remains denied. Requests additionally allow
`speaker-selection`. The latter is the permission boundary for the Realtime
client's exact `HTMLAudioElement.setSinkId` output. Video, mixed media,
subframes, other `webContents`, origin aliases, and all unrelated permissions
are denied. Notification permissions are composed into these handlers only
after explicit consent and native authorization; the onboarding UI never uses
Chromium's permission result as an OS probe.

Chat Markdown is display-only: `formatText(text, highlightSlashCommand?,
{streaming?, variant?})` returns the shared `MarkdownMessage` component, with
`compact` as the compatibility default. Main user/assistant rows select their
own variant and streaming state. No transcript or NDJSON schema changes.
Only for ChatGPT web transcripts (`ChatGptMarkupContext` or the `chatgpt:`
boundary), assistant/compact text is projected by `lib/chatgpt-markup/`. Tag
names are the closed list in `tags.ts` and `componentNames.ts`. Fenced, inline and indented code stay
literal, as do block tags inside table rows, link labels or foreign HTML. A
finished reply keeps unmatched tags as text unless the opener is alone on its
line; a streaming one closes open tags and hides a half-written one. Limits are
1,048,576 code units, 4,096 tags and 32 nesting levels. Only allow-listed
elements and classes are produced; links and images require `http(s)`. Layout
attributes reach the page only as CSS rebuilt by `style.ts` from validated values.
Every component in `componentNames.ts` (the 313 `*.dil.tsx` names of the desktop app) is drawn by
`ChatGptUnsupported.tsx` from `widgets.ts`: the tag's own props merged with the state ChatGPT resolved
(`enrich.ts` copies it, bounded, through `plainState`) become a title, facts, chips, rows or a table.
A widget with no data keeps its wording and names itself. Clinical calculators (`ChatGptClinical.tsx`,
scorers in `clinical-scorers.json` run by `script.ts`), flashcards and the follow-up quiz
(`ChatGptStudy.tsx`) are interactive; sections of one reply share program state; `<AppBlock>` runs in the isolated web-artifact frame (`ChatGptAppBlock.tsx`).
Reply programs (`DIL.useState`, `{#each}`, `{#if}…{:else if}`, handlers) run in `expression.ts`, a safe
interpreter with no eval: `program.ts` expands data, `state.ts` keeps state and re-runs the program on each
change, and `ChatGptProgram.tsx` / `ChatGptControl.tsx` draw it with live inputs, sliders, checkboxes,
segmented controls and buttons. A region it cannot fully run stays a notice. `GenUI.issueNewTurn` suggestions
are drawn as chips and `<AppBlock>` without a transcript widget is named, never printed.
Reply SVG is shown through an `<img>` data URL (no script, no external loads) and
graph expressions use the parser in `latex.ts`; reply code is never evaluated. The
YouTube frame loads only after a click. `GET /api/codex/conversation/:id` may add
`sources`, `video_id`/`title`, `image`, `resolved` and `data` attributes and the
`Cortex*` tags to assistant text; stored
provider data and the response schema are unchanged. This does not enable raw
HTML execution.
The pipeline lives in `@cortex/chat-markdown` (`packages/chat-markdown/`,
monorepo source of truth, subtree-split releases); `components/markdown/` is
the Cortex adapter binding translated labels, file targets, mermaid, visualize
and sidechat widgets through slots. Code fences render a language header, a
line-number gutter starting at `startLine` (CSS counters, never copied), a
`diff` mode for unified hunks and a wrap/truncate toggle (ellipsis).
Closed `mermaid` fences are a display-only projection: the renderer lazily
produces a strict, theme-aware SVG after streaming settles and otherwise keeps
the original source in the existing code-block fallback. Its full-screen
viewer keeps zoom/pan state in renderer memory only. Diagram state is not
written back to provider text or Cortex state.
The renderer escapes raw HTML, permits HTTP(S)/mailto navigation and handles
Cortex download/local-file targets through existing routes/IPC. Other schemes
render as text. `ChatShell` supplies its local `voiceCwd` as the Markdown project
context; relative file links can then open File viewer or be revealed through the native
file-action bridge.
An exact path is always attempted first. A missing bare filename directly under
that project root may query `GET /api/project-files?cwd=...&q=...&limit=500`;
the renderer accepts only one exact file-basename match from a complete listing.
Projects outside the user's home are enumerable only when that canonical root is
already owned by a recorded local-provider project; arbitrary absolute roots and
symlink escapes remain forbidden.
Zero/multiple/partial/truncated results fail closed, and navigation aborts the
lookup. Explicit nested, document-relative and absolute paths never use this
fallback.
Line/column suffixes are retained as a File viewer source location and stripped
from native filesystem paths. Web conversations without a cwd keep relative
targets as labels. Local paths use the shared FileTarget click/context-menu lane.
`FileTargetLocation.preferredView` may request the initial `ui` or `code` view
for HTML only; omitted callers remain source-first. Switching to UI is a
renderer-only projection of the already bounded text page in an opaque
`sandbox="allow-scripts"` iframe. It injects preview-local in-memory storage and
gesture zoom but no Cortex/Node bridge or same-origin authority. The expand
button uses the separate `openHtmlPreview(path)` native snapshot boundary.

The compact Mini App composer bar scans assistant messages newest-first for
explicit local `.html`/`.htm` Markdown links, inline paths or absolute paths.
This scan is not provenance: it calls `installedApps.inspect` with the current
host-owned provider/slug/session identity and renders only after one candidate
passes that authority. A newer secondary-page link that fails inspection falls
back to an older valid entry candidate, so ordinary edit turns do not drop the
known project bar. The bar and the header status line share one
`useMiniAppSession` state. Its hosted run treats the preview window as the
running app: Run/Reload call `openHtmlPreview(path)` (opening an open preview
reloads it), Stop calls `closeHtmlPreview(path)`, and the state comes from
`htmlPreviewStatus(path)` polled every 2 s and on window focus. Code opens
`FileTargetLocation.preferredView` `code`, Debug calls `debugHtmlPreview(path)`,
and Release (or a click on the header line) opens Builder with the
`BuilderTargetRequest` `{kind:'miniapp', slug: projectSlugForCwd(cwd)}`, the
same request the sidebar's Builder badge sends; both are absent without the
Builder product. Install as app stays on the transcript's HTML file links.
When the inspected Electron app has its exact local dependency/runtime receipt,
Run/Reload/Stop drive `installedApps.startDev`/`restartDev`/`stopDev` (status
from `devStatus`, 1.5 s while running, 5 s otherwise) and Debug instead calls
the Installed Apps native diagnostics bridge for that app ID and shows the
owner process receipt, PID, lifecycle metadata and bounded redacted log tail. Native Build/Publish actions are absent until their receipt-gated
interfaces exist.

`claudeSessions.debugHtmlPreview(path)` invokes `html-preview:debug`. The main
process applies the same trusted top-frame and canonical stable-snapshot checks
as `html-preview:open`, opens or reloads that preview, and then calls detached
DevTools on only the preview webContents. The preview still has no Cortex/Node
bridge, persistent partition or Chromium permissions.
`claudeSessions.htmlPreviewStatus(path)` (`html-preview:status`) answers
`{open}` for that file's preview window, and
`claudeSessions.closeHtmlPreview(path)` (`html-preview:close`) closes it and
answers `{open:false, closed}`; both resolve the path like `open` and accept
only the main window as sender.

The native `claudeSessions.fileViewer` bridge is available only in the workspace
and registered chat popups. `read({path,offset?,maxBytes?,projectRoot?})` invokes
`file-viewer:read` and returns canonical path/name/size/mtime, kind, optional
language/text/encoding/lineCount or MIME/base64, offset/nextOffset/truncated.
`projectRoot` is supplied for a target only when its normalized path is lexically
inside the trusted chat project (including the initial exact read and unique
bare-name recovery); Electron canonicalizes both and rejects a candidate whose
real path escapes that directory. That canonical project root authorizes the
contained read even when the recorded local project lives outside home/temp;
the trusted-top-frame gate and exact project containment still apply. Absolute targets outside the project retain
their existing home/temp authorization path instead of inheriting project access.
Missing exact paths report `This file does not exist.` without leaking a raw
`lstat` error.
Reads cap at 200,000 bytes and 1,999 newline boundaries per text page;
image/video/audio/PDF source payloads cap at 64 MiB. `pick()` invokes
`file-viewer:pick`, returns `{path}` or null, and grants only the selected
canonical file identity to that sender. `openExternal(path)` invokes
`file-viewer:open-external` after identical path authorization. `reveal(path)` invokes `file-viewer:reveal`, expands `~/` and canonicalizes an
existing file or folder before selecting it in the OS file manager; this
metadata-only operation does not grant content-read permission outside allowed
roots. `getPdfZoom()` invokes `file-viewer:pdf-zoom-read` after the native zoom
control is ready so Cortex reflects Chromium's current auto-fit percentage.
`setPdfZoom(zoom)` invokes `file-viewer:pdf-zoom` with an integer from
50–300 after the trusted-top-frame check. Electron requires exactly one owned
Chromium PDF extension child frame, advances that frame's bounded native zoom
controls to the requested percentage, and
returns `{zoom}` only after the plugin reports the requested value; arbitrary
extension-frame scripts or selectors are never renderer-controlled. `onEscape`
subscribes to a same-window native Escape notification, needed while the PDF
plugin owns keyboard focus. All read/action IPC rejects subframes, foreign URLs
and unregistered popup renderers. Picker grants revoke on navigation/destruction;
reads use a verified regular-file descriptor and detect mutation during a read.
There is no generic HTTP arbitrary-path read endpoint. Unsupported/web-only
capabilities fail explicitly rather than silently opening Finder.
Default content roots are the canonical user home, `os.tmpdir()` and, on POSIX,
the canonical `/tmp` root (`/private/tmp` on macOS). Supplying a custom root set
for tests replaces those defaults. Symlink and descriptor-identity checks still
apply inside every temporary root.

Links the workspace window opens itself take a different path from the
`openExternal` IPC below. Chat transcripts and UI chrome render links as
`target=_blank`, so they reach the window-open handler, and
`electron/external-link-routing.js` decides where each one goes: `http`/`https`
URLs are navigated in Cortex's own internal browser (which reveals the dock
itself), every other scheme is handed to the OS handler, and script-bearing
schemes (`javascript:`, `data:`, `blob:`, `vbscript:`) are refused rather than
forwarded anywhere. The page is opened in the browser workspace of the session
the main window is showing: the session workbench coordinator reports it over
`session-workbench:current` and the handler calls `navigateForWorkspace`, since
a page with no owner is hidden from every session dock. Before the internal
browser controller exists, web URLs fall back to the OS handler. A renderer that deliberately wants the user's real
browser calls the `openExternal` IPC instead, which keeps its own host
allowlist; note that `openExternalUrl` in `lib/browser-actions.ts` falls back to
`window.open(..., '_blank')` when that IPC rejects a host, so a rejected host
lands in the internal browser rather than the default browser.

The top-level `openExternal` operation accepts HTTPS URLs only on the exact
allowlisted Claude hosts or `github.com`. Cortex Builder uses it for the GitHub
CLI device-code sign-in page; arbitrary hosts, lookalike subdomains,
and non-HTTPS schemes are rejected by Electron main.

`openFilesAndFoldersSettings()` is an argument-free macOS recovery action used
only by the composer permission row. Electron owns the fixed
`Privacy_FilesAndFolders` System Settings URL; no renderer path, pane, URL, or
filesystem authority crosses IPC. Development grants belong to the terminal or
IDE that launched Next, while packaged enumeration inherits Cortex.app's folder
grants.

`internalBrowser.onPostizCaptureCompleted` emits the allowlisted provider/value
payload described above. `internalBrowser.onVoiceApiKeyCreated` emits only the
newly generated `{ provider: 'openai' | 'elevenlabs', key }` after the fixed
native Voice TTS setup flow; the renderer immediately forwards it to the
existing TTS configuration writer and never receives browser cookies, storage,
network data, or a clipboard-read capability. `internalBrowser.onWebSessionRestored`
emits `{ source: 'grok-web' }` only; it never includes cookie names, values,
expiry, or other browser-session material.
The `automations` namespace accepts only a supported local `EngineKind`, fixed
slug/session identity, bounded title/prompt, and the recurrence subset emitted
by the scheduler UI. It never accepts a command, executable, filesystem target,
or arbitrary URL. Electron persists mutations before re-arming timers; change
events carry no task contents and tell the renderer to call `list` again. During
an unattended run Electron resolves a newly streamed approval with `deny`; it
does not synthesize `allow` or `allow_always`.

### Local voice bridge

`electron/voice-main.js` owns an ephemeral loopback WebSocket. Its STT child
starts on the first trusted `voice:get-connection` request, which waits for a
ready or structured setup-failure status before returning. Passive
`voice:get-status` returns `stopped` when the model has not been started; it
does not spawn a child. After the last started WebSocket voice session closes,
the `stt_daemon.py` child exits following a 60-second idle period. Renderer
control and PCM protocol are identical when a verified optional STT artifact
provides the Python/script entrypoint. Artifact selection reads a fixed local
manifest with source/lock hashes and an OS minimum; an invalid or absent
artifact retains the bundled helper. The `voice:install` IPC still owns the
explicit setup request; a selected immutable runtime may add a missing model
through that runtime, while the old managed environment remains the fallback.
The explicit `voice:install` IPC can first fetch the reviewed macOS 26 arm64
STT archive from the fixed public voice repo release. Its progress event adds
`runtime_download` with bounded `receivedBytes`/`totalBytes`,
`runtime_extract` and `runtime_ready` before existing package/model/verify
stages. The archive URL, byte count and SHA-256 are host-owned constants;
unsupported systems and a missing release use the managed installer, while an
integrity failure activates nothing. A download cannot start from passive
`voice:get-status` or `/api/voice/capability` reads.
While one setup is active, `voice:get-status` and `voice:get-connection` return
`state:"installing"` and its latest bounded `progress`. A second trusted
`voice:install` call joins the same promise, immediately receives that progress
on its own renderer event channel, and does not start another download. This
supports navigation while setup is running; progress is process-local and is
cleared when the installer settles.
The trusted renderer may separately call `voice:get-tts-install-status`
(`idle` or `installing` with latest progress) and `voice:install-tts`.
`voice:tts-install-progress` emits bounded stages `runtime_prepare`, `package`, `runtime_download`,
`runtime_extract`, `model_download`, `model_verify`, `profile_verify`, `ready`
and `runtime_ready`; download stages include exact received/total bytes.
One in-flight TTS setup is shared across renderer requests. A compatible
prebuilt artifact is activated only after the fixed Pocket model archive,
the bundled Jarvis profile hash and an offline PCM check pass. Unsupported or
missing artifact falls back to `/api/update` repair from the composer; digest
or profile errors stay visible and do not activate a new runtime.
Windows takes a separate fixed-package managed install path and returns
`{ state: "ready", platform: "win32" }` after staged and promoted-runtime
qualification. Its new preparation/package stages carry no raw package output.
After that result, the renderer allows up to 60 seconds for a warming capability
to become ready. Existing Mac result and fallback semantics stay unchanged.
After an explicit successful TTS install the renderer requests
`/api/voice/capability?fallback=local&warm=1&refresh=1`: `refresh=1` expires
only the process-local negative TTS probe so the same Next process can see the
new runtime without a relaunch. A passive capability GET never supplies that
parameter and never starts Pocket.
Renderer control messages are `start`, `speech_start`,
`endpoint`, `bargein`, `cancel`, and `stop`; binary frames are PCM16LE at 16 kHz and each
utterance is capped at 60 seconds. The `start` control has no language field:
every final utterance performs automatic detection across Whisper's complete
language set. Apple Silicon on macOS 13.5 or newer uses
the fixed MLX Whisper Small model `mlx-community/whisper-small-mlx`; renderer
messages, settings, and environment variables cannot select another MLX model.
Intel, older macOS, and a persisted MLX
install fallback use OpenAI Whisper `small`; `CORTEX_STT_ENGINE` can override
that backend selection. The bridge `ready` message includes `engine`, `model`,
and `warm`. Partial responses are disabled unless `CORTEX_STT_PARTIALS=1`; when
enabled they are a monotonically-growing locally agreed word prefix. Final
responses may include detected `language`, bounded `languageConfidence`, and
the separate bounded transcription `confidence`. The daemon clips MLX decoding
to the captured duration and rejects segments that extend impossibly into model
padding after the utterance.
Electron accepts an upgrade only when the request Origin equals the active
Cortex app origin and its query token matches the 256-bit launch token in
constant time. The server never receives PCM.

Renderer VAD speech starts distinguish a new utterance from speech that resumes
while the 500 ms continuation grace is pending after MicVAD's 250 ms base
window. A resumed segment retains the renderer's agreed partial text and turn
generation; its completed PCM is resent with the earlier completed segments
before the single `endpoint`.

Capture requests browser echo cancellation, noise suppression, and automatic
gain control. It also requires a 0.65 speech probability for at least 240 ms;
when the VAD later reports a misfire, the renderer sends `cancel` to clear the
Electron buffer rather than forwarding the burst for transcription. This keeps
keyboard clicks and similar short transient noise out of the multilingual STT
path.

The renderer treats an unexpected recoverable bridge error as a bounded local
transport failure: while it is armed and not sending a voice turn, it disposes
the old capture and retries connection/microphone setup up to three times.
The capability route defaults to `duplex:false`: renderer capture pauses while
Jarvis responds and the VAD/bridge is rebuilt before the next turn.
`CORTEX_VOICE_DUPLEX=1` opts into experimental `duplex:true`; renderer VAD then
remains armed during playback, and speech start sends `bargein`, cancels local
playback, and reuses the active session interrupt endpoint. Each
`speech_start` advances an Electron-owned utterance generation. STT results
carry their captured generation internally and stale results cannot clear or
finalize the current audio buffer. A passive `/api/voice/capability` GET probes
installed packages without starting Pocket. The renderer adds `warm=1` only
during active Live voice startup or an active capability refresh; this warms a
cold local PCM daemon, bounded by
`CORTEX_VOICE_TTS_CAPABILITY_READY_WAIT_MS` (default 8000). Active warm requests
carry the renderer-only `x-cortex-voice-active: 1` header and a UUID lease query
parameter for local voice. A warm GET without the header returns `403`; passive
reads do not create leases. Capability and TTS route bundles share the same
process-global Pocket daemon. A TTS route that is
actually isolated waits up to `CORTEX_VOICE_TTS_LOCAL_READY_GRACE_MS` (default:
the capability wait) for its own cold daemon. The renderer allows up to 10
seconds for response headers and 10 seconds from headers to the first PCM bytes.
When capability reports `tts:"none", ttsState:"warming"`, the renderer keeps the
turn speech-eligible and makes this bounded local request; `unavailable` remains
text-only. This prevents a response that finishes just after daemon warmup from
being silently skipped.
The local provider separately caps one synthesis request at 45 seconds through
`CORTEX_VOICE_TTS_LOCAL_RESPONSE_TIMEOUT_MS` (minimum 10 seconds). Pocket
emits PCM during synthesis, so the renderer permits a short complete first
sentence at a four-character minimum and otherwise keeps natural thoughts
together up to 480 characters. Cortex frames each incremental Pocket chunk over
the existing stream contract.
Hosted streaming and warm request setup are unaffected. If a PCM chunk still
times out, returns no bytes, or no PCM provider is available, the renderer
stays silent instead of using OS/browser speech. `tts:"none"` never blocks
capture: the renderer arms Whisper, sends subsequent unavailable turns with
`voiceSpoken:false`, and rechecks capability so future turns can switch to PCM
without restarting the bridge; warming turns use the bounded attempt above.
The response also includes `ttsState:"ready"|"warming"|"unavailable"`.
When speech is not ready, `reason` describes the bounded local warmup or a
sanitized setup/model/voice failure; raw subprocess stderr is never exposed to
the renderer.

For a newly started Codex or Meta thread, Cortex supplies a provider-branded
dynamic namespace through app-server's `thread/start.dynamicTools`: `codex_app`
for Codex and `cortex_app` for Meta. Its `list_projects` tool returns the current
cwd with the same `local-<sha256-prefix>` project-id shape used by Codex
Desktop, and `automation_update` accepts
create/view/update/delete modes for standalone cron tasks. App-server invokes
the host with an `item/tool/call` request; Cortex answers with a
`DynamicToolCallResponse` (`success` plus `inputText` content) only after the
shared automation store mutation succeeds or fails. A thread that remains in
the same app-server process retains that schema. After restart, resumed Codex
or Meta threads receive the equivalent scoped `cortex_automations` MCP because
the installed app-server does not register new dynamic tools on `thread/resume`.
The initialize handshake advertises `experimentalApi: true`, which app-server
requires before accepting `dynamicTools` on a fresh thread.

Claude, Local LLM, Antigravity, and Grok local turns use the standard stdio MCP
protocol instead of app-server dynamic tools. The injected
`cortex_automations` server exposes
`list_scheduled_tasks`, `create_scheduled_task`, `update_scheduled_task`, and
`delete_scheduled_task`. Its provider/cwd/session context comes from the
engine-controlled child environment, never from model supplied arguments, and
each mutating result is returned only after the same native automation store
write completes.

`internalBrowser.onPostizCaptureCompleted` emits the allowlisted provider/value
payload described above. `internalBrowser.onVoiceApiKeyCreated` emits only the
newly generated `{ provider: 'openai' | 'elevenlabs', key }` from fixed native
Voice TTS setup and never grants browser-data or clipboard-read access.
`internalBrowser.onWebSessionRestored` emits `{ source: 'grok-web' }` only; it
never includes cookie names, values, expiry, or other browser-session material.

The `automations` namespace accepts only a supported local `EngineKind`, fixed
slug/session identity, bounded title/prompt, and the recurrence subset emitted
by the scheduler UI. It never accepts a command, executable, filesystem target,
or arbitrary URL. Electron persists mutations before re-arming timers; change
events carry no task contents and tell the renderer to call `list` again. During
an unattended run Electron resolves a newly streamed approval with `deny`; it
does not synthesize `allow` or `allow_always`.

For a newly started Codex or Meta thread, Cortex supplies a provider-branded
dynamic namespace through app-server's `thread/start.dynamicTools`: `codex_app`
for Codex and `cortex_app` for Meta. Its `list_projects` tool returns the current
cwd with the same `local-<sha256-prefix>` project-id shape used by Codex
Desktop, and `automation_update` accepts
create/view/update/delete modes for standalone cron tasks. App-server invokes
the host with an `item/tool/call` request; Cortex answers with a
`DynamicToolCallResponse` (`success` plus `inputText` content) only after the
shared automation store mutation succeeds or fails. A thread that remains in
the same app-server process retains that schema. After restart, resumed Codex
or Meta threads receive the equivalent scoped `cortex_automations` MCP because
the installed app-server does not register new dynamic tools on `thread/resume`.
The initialize handshake advertises `experimentalApi: true`, which app-server
requires before accepting `dynamicTools` on a fresh thread.

Claude, Local LLM, Antigravity, and Grok local turns use the standard stdio MCP
protocol instead of app-server dynamic tools. The injected
`cortex_automations` server exposes
`list_scheduled_tasks`, `create_scheduled_task`, `update_scheduled_task`, and
`delete_scheduled_task`. Its provider/cwd/session context comes from the
engine-controlled child environment, never from model supplied arguments, and
each mutating result is returned only after the same native automation store
write completes.

Other preloads are intentionally narrower:

- `browser-preload.js` receives mode/recording state and sends
  `internal-browser-inspected`, `internal-browser-console`, and
  `internal-browser-action-recorded` IPC events. It also replaces the page's
  `window.close()` with `internal-browser-close-request` (main frame only),
  because Electron's own `window.close()` in a preloaded view closes the owner
  BrowserWindow, which for a docked tab is the Cortex workspace.
- `macro-hud-preload.js` exposes `window.macroHud.platform`, `onStatus`, and
  `stopRecording` to the HUD.
- extension preloads provide badge and compatibility shims to extension contexts.

The `aiTrader` namespace accepts no renderer-supplied product ID, source path,
URL, or credentials. `install` resolves only the packaged reviewed runtime and
shows the native access/data/financial-risk review; `open` creates or focuses
the dedicated Electron window; `uninstall` requires native confirmation and
clears product runtime state. The generic `internalBrowser` namespace cannot
install or enumerate this private app-plugin runtime.

When extending a preload API, update the IPC handler, preload exposure, renderer TypeScript declaration, security validation, and this document in the same change.

## Windows process and release-test contracts

The app updater selects the immutable release asset by host platform:
`install.ps1` on Windows and `install.sh` elsewhere. Windows starts an attached,
noninteractive PowerShell bootstrap which uses native hidden `Start-Process`
to launch an independent worker. Worker and installer children use fixed
`-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned` arguments scoped
to those processes. The wrapper verifies the immutable installer's release
asset digest and size, captures and forwards stdout/stderr plus 20-second
heartbeats, and forwards `CORTEX_IN_APP_UPDATE`, the selected
public repository, and the current `CORTEX_DATA_DIR` through inherited
environment, waits for the child, and records the same start/done log sentinels
as the POSIX `curl | bash` path. Windows update status additionally includes
`platform: "win32"` for the error/retry presentation. Launch-failure observation
is Windows-only; POSIX background handoff remains unchanged. Neither platform
uses Node's `shell: true`.

`createComputerControlBridge().stop()` is asynchronous and idempotent. It
resolves only after the HTTP listener has stopped accepting connections,
in-flight responses have drained (or the bounded force-close stage has run),
idle sockets have closed, and `server.close()` has completed. Callers whose
lifecycle ordering matters must await it; `start()` waits for an in-progress
stop before binding again.

`POST /api/local-llm/release-smoke` is not a product API. It returns `404` in
every normal process. Only a packaged verification launch with
`CORTEX_WINDOWS_RELEASE_SMOKE=1` may use it to send one bounded prompt through
the existing local adapter into the already configured loopback model endpoint.
`CORTEX_WINDOWS_RELEASE_SMOKE_FILE` is likewise an internal Electron-main
report path. The verifier also supplies `CORTEX_WINDOWS_RELEASE_SMOKE_DIR` to
isolate Electron appData before singleton initialization. This requires a
packaged Windows smoke launch, a live-owner marker under the OS temporary root,
and a report path directly inside that owned directory. These switches add no renderer/preload surface, provider schema,
session event, or persisted conversation field.

## Compatibility checklist

For any interface change:

1. Search for all producers and consumers, including Electron and Python helpers.
2. Prefer additive fields and commands; migrations must tolerate old persisted data.
3. Keep provider-neutral stream semantics consistent across engines.
4. Validate local file paths, URLs, and IPC arguments at the trust boundary.
5. Update `FEATURES.md` if user-visible behavior changed and `DATA_AND_STATE.md` if persistence changed.
6. Run the focused verification command documented in `DEVELOPMENT.md`.

## App API 1.5: mandatory application approvals

On the existing private app socket, `POST /v1/call` accepts method
`approvals.request` with `{requestId, tool, arguments, expiresAt}`. It requires
`approvals:request`; `appId` is injected from the authenticated grant. IDs are
16–100 ASCII letters/digits/underscore/hyphen; tool names are at most 160
letters/digits/underscore/dot/colon/hyphen. Arguments are an object, limited to
8,000 JSON characters for a complete native review; params remain within the
16 KiB host-method limit. Expiry must be in the next five minutes. Unexpected
fields, expired/replayed IDs, bidi control characters and concurrent native
prompts are rejected. The dialog defaults to Cancel.

A positive result is `{approved:true, requestId, tool, arguments, expiresAt}`.
The app must match it to its immutable prepared operation; denial/cancellation
is never permission to run. This does not set a session/remembered/Full-mode
grant. Web-only builds return `approval_desktop_required`; unavailable or
cancelled desktop requests fail closed. HTTP caller disconnect and host shutdown
abort the native dialog. SDK 0.3.0's generic method can invoke the host contract;
clients that need Stop must propagate socket cancellation.

### In-chat approval card for apps (additive to API 1.5)

An installed app that holds `approvals:request` and runs inside a provider turn
is spawned with `CORTEX_APP_APPROVAL_TURN_ID` and `CORTEX_APP_APPROVAL_ORIGIN`
(loopback origin) next to its host token. It may `POST {origin}/api/appstore/approvals`
with header `x-cortex-host-token` and `{appId, turnId, requestId, tool,
arguments}` (`requestId` 16–100 chars, `tool` ≤160, `arguments` an object whose
pretty JSON is ≤8,000 chars — larger answers 413, never truncated). Cortex shows
the turn's normal in-chat permission card (kind `tool`) with the complete
arguments and answers `{decision: "allow"|"deny", requestId}`. The request is
mandatory: Full/approve-all mode does not skip it, "always allow" is honoured once
and never remembered, and a missing turn, wrong or foreign token, missing
permission, non-loopback host or malformed body is refused. The app must treat
anything but `decision: "allow"` for its own `requestId` as denial.
`CORTEX_APP_APPROVAL_TURN_ID` is opaque: inside a Codex session process it is a
stable `codex-lease:<token>` reference that stays the same across the turns the
process serves and resolves to the turn running on that chat when the request
arrives (none running: `{decision: "deny"}`). Apps must send it back unchanged. A Cortex
without this route leaves the env unset, and the app may fall back to the native
`approvals.request` dialog above. `scripts/verify-appstore-app-approval.ts`
holds the contract; Mobile Publisher is the reference client.

Electron's private `POST /request` listener uses exact loopback Host, no browser
Origin/fetch-site, and a per-launch bearer. It has no approve/respond route. Its
URL/token are not renderer IPC or app/provider environment capabilities.


Fincept, Vibe-Trading, and fomo listing ownership is `products: ["w3i"]`.
W3I's `include=w3i` hosted catalog request exposes them; default and Cortex
requests do not. The signed registry remains shared download provenance. Native
app confirmation (`approvals.request`) is a shared App API 1.5 host contract
and uses the active Electron app name in the dialog title; it never changes
product identity based on an app-supplied field.

### App API 1.15: first-party messenger runtime compatibility

`whatsapp-autoreply` and `telegram-autoreply` use the existing artifact install
strategy and lifecycle endpoint. Runtime discovery is disk-only and requires an
installed receipt, matching manifest id and `runtime/messenger-runtime.json`
(schemaVersion 1, platform, fixed bot entry; WhatsApp also declares a contained
packaged browser executable). Missing/unsafe runtime refuses Start with guidance
to Install/Repair; there is no Core source fallback. Install does not Start.
Update/Repair/Uninstall serialize with Start and wait for process-group cleanup;
failed replacement uses the existing engine rollback. Legacy flag-only uninstall
drains the old sidecar and clears the flag without deleting login or workspaces.
`PATCH /api/settings` cannot manufacture an installed messenger receipt or
remove a package by flipping a flag.

Each manager-bound private child channel accepts
`{type:"messenger-session-update",requestId,key,entry}` and replies
`{type:"messenger-session-result",requestId,ok}`. Telegram keys are
`telegram:<numeric id>`; WhatsApp keys remain existing contact/group ids. Entry
fields are bounded and projected, with supported provider/sessionId/name and
optional slug/companySlug/groupId. The host writes one key into the latest map
and rejects malformed map content. No public IPC/HTTP mapping write endpoint or
arbitrary filesystem/command input is added. Existing password, Stop and
Accountant group-refresh IPC retain their contracts.

App API 1.16 adds the first-party AI Trader payload compatibility path. Native
App Store lifecycle accepts status/install/update/repair/uninstall; its existing
bridge token and native disclosure remain required. The workspace-only
`ai-trader-lifecycle` IPC accepts those mutation actions through the native
controller; the preload adds `aiTrader.lifecycle`. Utility teardown waits for
the owned child exit and refuses replacement on timeout. Late replies from an
older generation cannot reach a newer child. Runtime ABI 1 requires the
unchanged reviewed 1.0.148 payload plus a bounded SHA-256 file inventory.

App API 1.17 adds optional managed-service `portAllocation: "host"`. The host
selects ports only inside the stable 16-port lease block for the active product
and package trust mode, records the exact service ports in install state, and
restores the previous recorded ports during failed-update rollback. A manifest
using this field must declare `cortexApiRange >=1.17 <2`; an omitted field keeps
the legacy `portRange` behavior.

Intel Whisper package repair also selects Numba 0.60.0 / llvmlite 0.43.0
with CPython 3.10–3.12 Intel wheels, avoiding LLVM source builds. ARM/Linux
keep their existing dependency resolution.

AI Trader provider injection requires a named trading-skill/AI Trader reference
in the current visible message. This changes capability exposure, not the MCP
or IPC action schemas. Antigravity's existing MCP configuration busy guard now
covers plain turns as well as turns with injected capabilities; edits cannot
race a temporary removal of the app-owned AI Trader entry. Grok's temporary
configuration queue is shared by the host's new/resumed route bundles.

Renderer request ownership: SessionsApp Cortex Reflex reconciliation and BotControl subscribe to one `/api/subscriber` GET owner (3 s enabled, 20 s idle/failure); manual toggle refresh joins pending work. Handler discovery is cached until installed-products changes or focus, with unchanged extension identities preserved. App program status snapshots share pending reads and a cache that expires 500 ms before the 10 s polling interval, invalidated by install state or focus; the 10 s revalidation also observes external `program.status` heartbeats. A writer invalidating a pending read triggers a serialized fresh read. Catalog focus/visibility events join an ongoing walk rather than queueing a duplicate.

Subscriber read validation still reaches both consumers; BotControl compares provider/email/error/action values before dispatch, preserving manual optimistic-state repair and notification timestamps. LocalPanel binds project callbacks at a memoized row boundary and supplies each row only its own durable or pending-draft selection key and matching CWD; selection, project changes and provider policy updates still invalidate the row. Read-only behavior is unchanged, with stable provider predicates.

CallBot accepts `POST /api/appstore/install` with `{ productId: "callbot", action: "update" }`. The existing subscription and platform gates apply. The response/polling status uses `op: "update"` with the existing progress/state/log contract. An already-current release completes successfully without running the installer.

### Feature diagnostic metadata

The central App Store install/status responses echo
`x-cortex-feature-incident` (host UUID) and `x-cortex-feature-target` (validated
JSON app target). Existing manifest engine operation status additionally has
`diagnosticIncidentId`. App Store MCP lifecycle status may include
`operation.diagnosticContext`, a metadata-only version-2 record bound to its
app/job. Acceptance, job completion and runtime health remain distinct.

Browser POST action failures retain their status/error and add those same
headers plus `diagnosticContext:{version:2,incidentId,target,capturedAt,action,
state,timeline}`. The target is the original page and ref epoch; safe stages
include before/after epoch, status/timing, filtered network request metadata and
console levels. Invalid capability/action exposure produces the original error
without diagnostic reads. Read-summary actions do not recurse. Both native
Electron and fallback page summary DTOs now include an optional `epoch` matching
DOM refs. The Cortex MCP preserves error semantics and appends the host's bounded
context to browser errors; it never retries the action automatically.

### CLI-Anything catalog and lifecycle

All renderer reads require `X-Cortex-CLI-Anything-Check: 1`, a loopback route
and raw loopback Host. Mutations require `X-Cortex-CLI-Anything: 1`, JSON content
type and an exact loopback Origin matching the raw Host. Responses are
`no-store` and never include environment paths or upstream install commands.

| Route | Method | Contract |
|---|---|---|
| `/api/cli-anything/catalog` | GET | Local bundled/cache read by default; `refresh=1` explicitly fetches the two fixed upstream JSON registries. Optional bounded `q`/`category` filters. Returns trust and installed projections. |
| `/api/cli-anything/tools` | GET | Installed receipt/readiness inventory without paths or commands. |
| `/api/cli-anything/operations` | GET | `?id=<uuid>` returns one exact persisted/live operation snapshot. |
| `/api/cli-anything/operations` | POST | `{command:'plan',toolId,action}`, `{command:'start',planId}`, or `{command:'stop',operationId}`. Plans expire after ten minutes and bind an exact reviewed target. Start returns 202 with an operation, not completion. |

Operation states are `queued`, `running`, `success`, `error`, or `cancelled`;
phase/progress/message and at most 80 sanitized output lines are returned.
Unknown/interrupted state is never success.

The host-authorized Cortex MCP adds two read-only tools:
`cli_harness_search({query?,category?,refresh?})` and
`cli_harness_status({})`. They require an active Cortex turn capability. No
arbitrary argv or install mutation tool is exposed.

Sidebar placement overlays also use `POST /api/session-catalog/resolve` in
batches of at most 200 exact canonical refs. They never append these resolved
rows to native pagination cursors. Provider/catalog generation changes invalidate
old overlays; the resolver retains missing/protected-session filtering. Native
project deletion receipts retain exact deleted/remaining IDs after regrouping
integration; regrouped folders delete only their displayed canonical members.

### Network unavailable (`network_unavailable`)

A Codex turn or app-server request that fails because the provider cannot be
reached rejects with `status: 503`, `code: 'network_unavailable'`, a fixed
user-facing message and the raw provider sentence in `detail`
(`codexProtocolError` in `lib/engines/codex-app-server.ts`, classifier in
`lib/network/network-unavailable.ts`). The session routes forward the code in
their in-band `error` event / JSON body as for any coded error; the renderer
shows `NetworkErrorCard` for that code (or a raw message the classifier still
matches) and `lib/fixable-error.ts` never offers AI repair for it. There is no
route or IPC: the floating banner reads `navigator.onLine` and the
`online`/`offline` window events.

### Turn limits (`context_window_exceeded`, `model_overloaded`)

The session stream's `error` event carries one of these codes
(`lib/turn-limit/turn-limit.ts`). Codex maps the app-server's `codexErrorInfo`
(`contextWindowExceeded`, `serverOverloaded`) with the message as fallback;
Claude has no structured field here, so the CLI's sentence is matched
("Prompt is too long", "API Error: 529 …"). The renderer keeps these in
`ChatState.turnLimit`, never in `ChatState.error`, which would replace the
transcript and disable the context controls.

### Session debug (`GET /api/session-debug`)

Same-origin only. Query: `sessionId` (optional filter), `limit` (traces, default 5, max 20) and
`cursors=<traceId>:<seq>,…` (a trace with a cursor returns only newer entries). Returns
`{ traces: [{ id, provider, sessionId?, startedAt, endedAt?, state: running|completed|failed, dropped, entries: [{ seq, at, kind, text, truncated? }], lastSeq }] }`,
newest first, at most five. `kind` is `spawn | stdin | stdout | stderr | rpc-out | rpc-in | exit | error`.
The store (`lib/session-debug/store.ts`, on `globalThis.__cortexSessionDebug`) is
in-memory and bounded (20 traces, 8 pinned head + 800 tail entries each, payloads
capped). Child environment variables are recorded by name only and payloads are
redacted; a new Claude session is matched by its id once the CLI announces it.
Tool calls and results are kept up to 100,000 characters per entry (other
streaming payloads 1,500; 3,000,000 characters per trace, oldest dropped first); a
cut entry says how much was shown.

The panel opens after five clicks within 1.5 s on an assistant avatar
(`SessionDebugController` in `ChatShell`; with a Brain, each click still opens the
Brain picker as before). A failed turn leaves no avatar, so the error card's icon accepts
the same five clicks. It selects the newest trace that carries a prompt (Claude
stdin, Codex `turn/start`/`turn/steer`) or has failed; other helper clients (title,
goal) sit behind a toggle. Requests Cortex sends on its own (the repeated
`thread/backgroundTerminals/list` poll and the next-message suggestion: Codex
`thread/sample`, Claude `prompt_suggestion` events) are grouped behind a toggle and
labelled BACKGROUND. A `running` trace with no other traffic for 5 s reads as idle.

A turn that fails before an engine traces it (login check, update guard, a CLI that
dies on a preflight call) gets a `failed` trace holding the same message the chat
shows, recorded by the session routes' generic error branch (`recordDebugFailure`).

### Disk space (`GET /api/disk-space`)

Same-origin, `runtime = 'nodejs'`, `force-dynamic`, `Cache-Control: no-store`.
Returns `{ freeBytes: number | null, totalBytes: number | null, level: 'ok' | 'low' | 'critical' | 'unknown' }`
and never a filesystem path. Free space is `statfs` `bavail * bsize` for
`CORTEX_DATA_DIR` and the home directory (deduplicated by volume `dev`; the
smaller value wins). `low` below 5 GiB (clears only above 5.5 GiB), `critical`
below 1 GiB, `unknown` when `statfs` fails (the UI never warns on `unknown`).
macOS purgeable space can make `statfs` lower than Finder, so the UI says
"about X GB". The result is cached ~15 s on `globalThis.__cortexDiskSpaceCache`.
`CORTEX_DISK_FREE_BYTES_OVERRIDE` (bytes) is honored only when `NODE_ENV` is not
`production`. The renderer polls every 60 s while a composer is visible and
online, and immediately after a turn ends or an ENOSPC/EDQUOT send failure.

Electron: `ipcMain.handle('disk-space:open-storage')` (no argument) opens
`x-apple.systempreferences:com.apple.settings.Storage` on macOS or
`ms-settings:storagesense` on Windows and returns `false` elsewhere; the
preload exposes it as `claudeSessions.diskSpace.openStorage()`. The URL is
chosen on the main side only. The button is hidden when the bridge is absent.

### Storage (`/api/storage`)

Same-origin, `runtime = 'nodejs'`, `force-dynamic`, `Cache-Control: no-store`; no response or
request ever carries a filesystem path.

- `GET` returns `StorageUsage` (`lib/storage/types.ts`): `code` (Claude session
  count, transcript and record bytes), `codex` (Codex thread count, rollout bytes
  incl. `archived_sessions`, other `CODEX_HOME_DIR` bytes; absent without Codex),
  `runtime` (Claude Code version count/bytes, App Store app bytes, voice model bytes,
  `otherBytes` = every other folder in the state dir, counted only when
  `CORTEX_PROJECT_DIR` is set because in dev the state dir is the repo), `app` (web cache, browser panes, logs,
  other caches; present only inside Electron), `temp` (entry count and bytes of
  Cortex's own leftovers in the system temp folders; absent when there are none, and
  left out of the panel's total because the temp folders are not Cortex's own storage)
  and `incomplete`. Cached 60 s on
  `globalThis.__cortexStorageScan`; a running scan is joined; `?refresh=1` skips the
  cache. The renderer re-validates the body with `isStorageUsage`.
- `POST {action:'preview', provider?: 'claude'|'codex', olderThanDays: 30|60|90}` (provider defaults to `claude`; anything else is 400) lists the inactive sessions of that provider a cleanup would delete and returns `{token, count, bytes, examples}`;
  nothing is deleted. `POST {action:'run', provider?, token}` deletes exactly that list; a token only redeems for the provider that previewed it.
  A token is single-use and lives 10 minutes (409 `preview_expired`); one cleanup
  runs at a time (409 `busy`). At delete time each session is re-checked and
  skipped if it has an active turn, a live Claude process (Codex: a thread held open by Cortex), or newer activity.
  Deletion goes through `deleteProviderSession` (`lib/session-delete.ts`, shared with
  `DELETE /api/session/[slug]/[sessionId]`). Codex threads are listed one per thread (newest history segment is the head, sub-agent rollouts leave with their parent) and removed through the Codex engine's `deleteSession`.
- `POST {target:'temp', action:'preview', olderThanDays: 1|7|30}` and
  `POST {target:'temp', action:'run', token}` are the same preview → token → run flow for
  the Other group (`lib/storage/temp-files.ts`); any other `target` is 400. The candidate
  list is built in the server from the temp roots: top-level entries only, name matching
  `TEMP_NAME_PREFIXES`, owned by the current user, no symlink, unchanged for the window.
  Each one is re-checked before deletion, so an entry a running task has touched since the
  preview is skipped and counted in `skippedCount`. `examples[].title` is a basename, never
  a path. Its token store and single-run lock are separate from the session cleanup's
  (`globalThis.__cortexStorageTempCleanup`).

Electron (`electron/storage-main.js`, exposed as `claudeSessions.storage`):
`folders()` returns `{ids, stateName}` for the existing ones of `cortex` (userData)/`state` (the product state dir, `~/.cortex-ai-sessions` or `-w3i`)/`claude`/`claudeDesktop`/`codex`/`temp` (`/tmp`, or `os.tmpdir()` on Windows); `reveal(id)` opens `userData`,
`~/.claude`, Claude Desktop's `appData/Claude`, `~/.codex` or the temp folder (the Open folder menu shows Claude/Codex only when installed;
the id is the only argument, the path is chosen in the main process); `clearCacheAndRestart(options)` shows a confirm dialog,
clears Chromium's HTTP and code caches (never cookies or `Partitions`), then
relaunches with `app.quit()`; a development run clears and does not relaunch. Both
only answer the trusted top frame. Electron passes `CORTEX_USER_DATA_DIR`,
`CORTEX_LOGS_DIR` and `CORTEX_CRASH_DUMPS_DIR` to the server; without them the
App caches group is hidden.

### Folder access (`GET /api/folder-access`)

Same-origin, `runtime = 'nodejs'`, `force-dynamic`, `Cache-Control: no-store`.
`?cwd=<absolute path>` (400 otherwise) returns
`{ status: 'ok' | 'denied' | 'missing' | 'pending' | 'unknown', area }`, where
`area` is `desktop | documents | downloads | icloud | cloud-storage | volume`
or `null`; the path and folder contents are never returned. Only macOS folders
in a protected area are probed (open + read one entry, after `realpath`);
everything else is `ok` without disk access. The passive check returns
`pending` after 1.5 s if a macOS prompt is open; `wait=1` (Check again) waits
up to 60 s like a send. Concurrent checks of one folder share one probe on
`globalThis.__cortexFolderAccess`; results are not cached.

Send preflight: `POST /api/session/new` (after the directory stat) and
`POST /api/session/[slug]/[sessionId]` (before the stream starts) return
`403 { error, code: 'folder_access_denied', folderAccess: { path, area } }`
when the folder is denied. A turn that later fails with a bare EPERM in a
protected folder is re-checked and, if denied, its in-band `error` event carries
the same `code`/`folderAccess` fields. `lib/fixable-error.ts` never offers AI
repair for this code. `CORTEX_FOLDER_ACCESS_DENY_FILE` (a file of denied path
prefixes, re-read per probe) simulates a denial when `NODE_ENV` is not
`production`.

Electron: `open-files-and-folders-settings` takes an optional pane argument;
`'full-disk-access'` opens `Privacy_AllFiles`, anything else
`Privacy_FilesAndFolders`. The preload exposes it as
`claudeSessions.openFilesAndFoldersSettings(pane?)` on macOS only.

### Shared native libraries (`/api/maintenance/shared-libs`)

`POST /api/maintenance/shared-libs` hardlinks byte-identical native libraries
(for example torch and numpy binaries actually installed in each runtime) across Cortex's Python venvs into
`<data>/shared-libs/store`. Same-origin only (an `Origin` that does not match
`Host` gets 403). A dry run is the default; only `{"dryRun": false}` changes
files. The JSON result is `{status: "done"|"already-running", dryRun, groups[],
relinked, bytesSaved, skipped[], pruned[], holder?}`; `bytesSaved` counts an
inode only when its last extra path was replaced, `skipped[].reason` names why
a path was left alone (signed app bundle, cross-volume, changed during the run,
store entry mismatch). Only one apply runs at a time. Environment: the App Store
stack environment carries `UV_CACHE_DIR=<data>/shared-libs/uv-cache` and
`UV_LINK_MODE=hardlink` unless the variable is already set; `CORTEX_SHARED_LIBS_DEDUPE=0`
disables the automatic run after the Pocket venv build; `CORTEX_VOICE_STT_DIR`
overrides the voice-stt root. CLI: `bun run dedupe:shared-libs [--apply]`.

## Release notes API

`GET /api/release-notes` returns `{ releases, tag, deferred? }`: the bundled notes (`release-notes.json`) the user has not seen for the running build, or `releases: []`. `deferred: true` means an update is still installing. `POST /api/release-notes` with `{ tag }` records that version as seen; only the running build's tag is accepted (400 otherwise). State: `<data>/whats-new.json`.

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

Artifact documents load only through `<product-id>-installed-app://<uuid>/`.
The custom protocol serves the exact snapshot with no-store/nosniff/referrer
headers and a level-derived CSP. Each window uses
`persist:<product-id>-installed-app-<uuid>`; Chromium permission requests are
denied. A macOS launcher carries an owner-only v3 marker `{id,title,icon,
hostRevision}` and starts the copied host executable from its own signed bundle;
the visible launcher path, `CFBundleName` and helper executable/bundle names use
the same macOS NFD value so Electron's native helper discovery cannot compare a
composed plist name against decomposed APFS paths.
Windows shortcuts are written with Electron's native `shell.writeShortcutLink`,
with the same `<profile.appId>.installed-app.<uuid>` AUMID as the window and
shell process. Packaged Windows supplies only `--installed-app-shell=<uuid>`;
development also supplies the quoted Electron app entry path, its bounded
`--installed-app-product=cortex|w3i` selector, and, for a
development-profile owner, `--installed-app-development`. Only unpackaged
Windows with a valid shell UUID honors that flag; the owner index and per-app
native profile stay under the matching Development identity. Both select the minimal
shell branch before the single-instance lock. Legacy `cortex://app/<uuid>` /
`w3i://app/<uuid>` deep links remain compatible with the main host and never
cross product state. In shell mode a real user/window close of the last bound
artifact window calls the normal, idempotent `app.quit()` path; controller
destroy/reopen operations do not. The workspace controller has no last-window
quit callback, so closing an app opened from Cortex cannot terminate Cortex.
`cortex://source-app/<uuid>` and the corresponding product-scoped W3I form carry
only an installed-app ID. Only the main workspace registers these schemes; it
rereads the installed-app index and newest validated runtime-conversation
reference before opening its `appconv:` session. Unknown, pre-invoke,
cross-product or query-bearing links are refused.

## Mini app chat tools (`mini_app_*`)

The `cortex` MCP of every ordinary turn that holds host capability and approval
authority (not live voice, not a delegated subagent) lists eleven tools. They
call `POST /api/mini-apps/agent` with `X-Cortex-Capability` bound to this
loopback origin and the matching active `X-Cortex-Turn-Id` (otherwise `403
mini_app_capability_invalid`). The body is exactly `{tool, arguments}`, at most
8192 characters, with a per-tool field allowlist (`lib/mini-app-agent/contract.ts`).

| Tool | Arguments | Notes |
| --- | --- | --- |
| `mini_app_list` | none | Apps (`gen:<id>` / `app:<installedId>`), Builder, GitHub and Builder Pass state. |
| `mini_app_get` | `key` | App plus release state; job log tail capped at 4000 characters. |
| `mini_app_create` | `template`, `idea` | Needs Builder. Returns the folder and the brief. |
| `mini_app_add` | `path` | Needs Builder. Adopts an existing app folder. |
| `mini_app_repositories` | `key?`, `fullName?` | Lists, or selects (`"new"` = a new private repository). |
| `mini_app_check` | `key`, `kind?`, `signed?`, `macArch?`, `buildWindows?` | Preflight and candidate. |
| `mini_app_release` | `action` (`sync`, `publish`, `stop`, `retry_windows`), `key`, `overwriteRemote?`, release options | All but `stop` wait for an approval card. `publish` requires a Builder Pass, preflights first and refuses `candidate_changed` if tag, commit or repository moved while waiting. |
| `mini_app_install` | `path`, `title?` | Approval card. Provider, slug and session id come from the live turn (or the app's recorded origin), never from arguments. |
| `mini_app_manage` | `action`, `key`, `level?` | `open`, `close`, status reads, `check_update`, `update`, dev run, native prepare/install/build, `set_permission`, `uninstall`, `delete`. `update` and `delete` show an approval card; native steps, permissions and uninstall show the same Electron dialog as the click (`not_confirmed` when cancelled). Desktop only (`desktop_required`). |
| `mini_app_operation` | `operationId`, `waitMs?` (≤25000) | `awaiting_approval`, `running`, `succeeded`, `failed`; readable only by the session that started it, kept one hour in memory. |
| `mini_app_open_builder` | `key?` | Shows Builder's Mini app studio. |

Refusals return an MCP tool error carrying the reason. Approval cards are
mandatory in every permission mode.

Desktop transport: the private bridge action `mini-app-agent` `{operation,
input}` requires `X-Cortex-Appstore-Token` (`ELECTRON_APP_APPROVAL_TOKEN`).
`electron/installed-app-agent.js` runs only an allowlist of the `installed-apps:*`
workspace handlers, with a private event object the handlers accept as the
workspace; `operation: "notify"` sends `mini-apps:agent-event`
`{type: "changed"|"removed"|"open-builder"|"approval", path, entry, sessionId,
pending}` to the main window (preload `installedApps.onAgentEvent`). `approval`
brackets each card: an open Builder overlay of the chat on screen closes while
the card waits and reopens on the same app once answered.

The `cortex_builder` MCP additionally offers `retry_cloud_build` /
`cancel_cloud_build` (`platform`), `get_actions_usage`, `get_publish_channel`,
`get_submission`, `get_builder_pass` and `cancel_github_sign_in`. Submitting an
app, switching the publish channel and entering a Builder Pass or GitHub token
remain studio clicks.

## Inline visualization API

`POST /api/visualize` registers an absolute `.html` fragment path and `messageId` and optional `sessionCwd`
renderer identity, returning `{ id, stateKey }`. Registration reuses canonical file-preview
roots and rejects symlink escapes, non-regular files, complete HTML documents and
fragments outside Home/OS Temp; POSIX additionally allows user-owned `/tmp` files.
Windows guidance and rejection text name its native Temp/Home roots, without a
POSIX `/tmp` fallback. Registration also rejects
fragments over 1 MB. `GET /api/visualize/[id]` serves a sandboxed document with
`theme=light|dark` and `mode=regular|wide`; unknown ids return 404. The frame has
only `allow-scripts`, no referrer, no same-origin capability and no forms/popups.
The verified installed bridge uses a transferred MessageChannel rather than the
standalone export shell: measure/resize, theme, widget state, external links and
follow-up requests travel through that private channel. Unrecognized messages
are ignored; external links accept HTTP(S) only. See the implementation plan for
remaining runtime qualification and follow-up integration limits.

`GET /api/visualize/[id]/state?key=<stateKey>` reads widget state and
`PUT` with `{ state }` persists it after reference validation. The document
request carries `stateKey` to initialize the corresponding widget instance.
Document and state responses use `private, no-store`/`no-store` so mutable
state is refreshed. Cross-origin registration/state writes are refused.

## Web-conversation HTML artifact API

`POST /api/web-artifacts` is a same-origin-only renderer registration boundary
for finalized assistant HTML documents from ChatGPT, Claude.ai, Gemini and
Grok.com popups. It accepts `{html,messageId,title?}`, requires a complete
`<!doctype html>`/`<html>` document, caps decoded HTML at 512 KiB and the JSON
request at twice that plus framing, and returns `{id,title}`. User messages and
streaming prefixes never call it. `GET /api/web-artifacts/[id]` serves the exact
snapshot with `private, no-store`, `nosniff`, same-origin resource policy and a
CSP sandbox: inline script/style are allowed for self-contained websites, while
network connections, objects, forms, base-URL changes and top navigation are
refused. The popup attaches one compact action card to the assistant turn that
produced the newest complete document within that turn; later turns retain
independent versions. **Preview** mounts a 220px sandboxed iframe and can
collapse it again. The URL is ordinary
loopback HTTP, so `SessionsApp` opens it through
the existing workspace-owned Internal Browser action rather than `data:`,
`blob:` or a system browser.

The ChatGPT sidechat and the main view opt into `GET /api/codex/conversation/[id]?inlineWidgets=1`
(the default reader and CLI/import consumers keep their existing projection).
This opt-in projects finalized `client_defined_widget`
references (`app_block`, HTML `index.html`, bundle version 1, inline variant).
It binds either a visualize marker to the metadata path, or an `AppBlock` ID
and body to the attached HTML bytes; the remote path never grants local file
access. Fragments receive a document shell. Each bound widget gets a
message-scoped display marker and renders at that position inside the ChatGPT
assistant boundary, including multiple widgets per answer. Paired `<box>` tags
around only a widget are display wrappers, not visible text. Unbound tags stay
inert. Limits are 512 KiB per document, 16 widgets/2 MiB per message and the
existing bounded process cache. Both views hydrate a newly completed reply from
the canonical conversation when it carries widgets or components the send stream
drops (videos, images, maps, citations, place names, links). The latest prompt
must match, and widget-only replies must also match the delivered prose; an
eight-second read bound, navigation and abort guards prevent stale updates.

Attached widgets open inline automatically. `GET /api/web-artifacts/[id]?inline=1`
adds size and local carousel-navigation reporters under the same CSP; the parent accepts finite
heights only from that exact opaque-origin iframe and snapshot ID, clamps them
to 120–760px, and scrolls taller documents. A known carousel variant change
resets the sandbox’s own scroll and asks its parent to reveal that iframe. The
parent accepts navigation only from the bound opaque child/ID while that iframe
is focused; unrelated messages cannot scroll the chat. No host data or privileged
API is exposed. Local arrow glyphs replace missing CDN-only carousel icons. Other artifact
cards keep their existing click-to-preview behavior and exact snapshot URL.
The ChatGPT sidechat’s top-left handle changes only local popup dimensions;
pointer capture keeps corner dragging reliable over sandboxed frames and
release/cancel/window blur restores iframe input. The iframe pointer shield
also requires an actively pressed handle, so a stale drag attribute cannot block
carousel clicks. Bottom/right stay anchored, dimensions
clamp to the available workspace, and double-click restores CSS defaults.
No widget registration, iframe navigation or provider mutation occurs on resize.
ChatGPT-bound message copy removes only its registered widget markers before
writing to the clipboard; the shared Copy button keeps the original bytes outside
that boundary.

## Google Account and Gmail Auto-Reply

`GET /api/google-account` reports setup and connection state. The renderer
starts and resumes setup through the desktop bridge, and completes consent
in Cortex Internal Browser. The consent URL is still restricted to the exact
Google OAuth origin/path before the renderer opens it. Disconnect revokes the Google grant and clears the
local refresh token. It preserves the owned project and client. The setup
requests Gmail read and compose, Drive file access, Sheets read and write,
and Docs read in one consent.
Settings GET reads the encrypted local client/grant state without a Google
network round-trip, so its Connected row and avatar render promptly. Connect
POST and provider/data operations still perform a real refresh probe. Successful
status results are cached for 30 seconds; pending consent uses a one-second
cache and disconnected/error checks use five seconds.

The native setup wizard reuses only the exact `Cortex Google Cloud MCP` Desktop
client in the pinned project. If that client has Google's maximum two secrets
and neither existing value can be recovered, one setup run may remove the
unambiguously oldest secret and create one replacement. It refuses to rotate
when there are not exactly two orderable rows, when the client/project identity
is not pinned, or after one rotation attempt in the same run.
Retries for an already saved client preserve the Google browser session so a
Console failure does not force password and 2FA again. First-time setup starts
from a cleared Google session, and Disconnect explicitly clears it. If project
quota recovery asks the user to choose an existing project, that
explicit choice discards the older saved client metadata only for the setup
flow—even when the same project is selected—so the wizard obtains a currently
readable secret. The encrypted credential on disk is replaced only after
successful setup. A different client ID/project may replace the old local
record only through that explicit picker choice; the authenticated Google
browser session remains intact.

The consent step explains that this is the user's private connection and
shows how to proceed if Google reports that the app is unverified. Google
Account displays a muted note about local token storage and the email and
file contents sent to the AI provider when it reads them.

Gmail Auto-Reply has two mail sources, stored as `source` (`google`, the default,
or `connector`) and changed only while it is off (`stop_before_switching` 409).
The connector source reaches Gmail through the connector the user's Claude
(claude.ai, `claude -p`) or Codex (`features.apps`) account already has, one
restricted provider turn per call (`lib/gmail-auto-reply/connector-agent.ts`,
`connector-mailbox.ts`): `inbox` (also reports the mailbox it read, which stands
in for a `profile` turn for 10 minutes and is verified against the linked account
before any message is returned), `profile` and `send`. Claude turns name their
allowed tools (read tools only; the send turn adds `reply`), every other Gmail
tool is denied, and each result is checked afterwards: a reading turn that
touched a write tool, a send turn without exactly one `reply`, or an answer
without a successful Gmail call (the model invents addresses otherwise) fails.
`POST /api/gmail-auto-reply` `connect` asks both providers who they are and
links the answer, or returns `{choices:[{provider, account}]}` when the mailboxes
differ; a repeat call with `provider` links that one. The linked provider is
stored as `connectorProvider` and keeps serving the connector turns, while
`provider` still only classifies. Connector errors keep stable codes
(`gmail_connector_unavailable`, `gmail_connector_needs_auth`,
`connector_provider_signed_out`, `connector_provider_unsupported`,
`connector_tool_rejected`, `connector_send_failed`, `connector_timeout`,
`connector_failed`). A claude.ai connector can be cold on the first turn, so a
turn with no Gmail call is retried up to three times; that is safe because
nothing was read or sent. Replies cannot carry a Message-ID or be found later, so
an uncertain send is held as `unknown` and never retried.

The `google_cloud` stdio server sends operation requests to
`POST /api/google-cloud/mcp` through an instance grant scoped to the
provider turn or lease. Phase 1 exposes canonical `gmail_*` tools for profile,
search/batch read, attachment save, labels/modify/trash, drafts and send/reply/
forward; `drive_*` for whole-Drive discovery, metadata/content/export/upload/
create/copy/update/share/trash; `docs_get/edit/batch_update`; and
`sheets_metadata/read/search_rows/write/append/batch_update`. `mail_*` remains
as a one-version compatibility alias; the old advertised `gmail_status`,
`gmail_connect`, `gmail_get_thread` and `gmail_disconnect` names are removed.
The MCP includes its cwd as an authenticated workspace claim; the host validates
it before local IO. Read tools need no host card, reversible writes rely on the
provider/session permission decision, and send, reply, forward, draft-send,
share and trash always show the resolved operation in a mandatory Cortex card.
Google credentials are never in the provider environment or response.

`GET /api/gmail-auto-reply` returns connection status, rules, the chosen
`provider` (`claude | codex | grok`, or `null` for Cortex's default), whether the
add-on is `installed`, worker state and activity. A connection that cannot be
read (for example a locked credential vault) reads as `connected: false` with a
`connection.error` code instead of failing the whole response. `POST` accepts
`save` and `enable` with `rules`, `provider` with `provider`, and `disable`.
`enable` answers `app_not_installed` (409) while the Gmail Auto-Reply add-on is
not installed, and the worker skips every check until it is installed again.
Rules contain `id` and free-form `text`. The compatibility `preview` action
evaluates at most three Inbox messages without writing. Both methods require
the local `x-cortex-gmail-auto-reply: 1` intent header and no cross-origin
access. The worker uses Gmail History directly and preserves the durable
per-message ledger across restarts.

`GET /api/gmail-auto-reply/threads` lists the thread journal for the worker's
account, newest first (`{account, threads: [{threadId, subject, from, status,
updatedAt, count, needsReview}]}`); `?id=<threadId>` returns one thread with
its messages. `POST {action: 'resolve', threadId, messageId}` marks a held
message (`review` or `unknown`) as handled by the user; it sends nothing.
Same intent header; `app_not_installed` (409) without the add-on.

A message is held for review when the classifier is not sure: no single rule
clearly applies, rules conflict, the rule lacks the facts a reply needs, or the
email tries to steer the assistant. The model's short reason is kept (bounded,
plain text). Cortex never answers a held message on its own; the user answers
it in Gmail and marks it handled.

## Saved voice history interface

| Route | Method | Contract |
| --- | --- | --- |
| `/api/voice/history` | GET | `provider`, `slug`, `sessionId`, optional nonnegative ordinal `before`; no-store `{ rows, before }`; at most 200 rows and 2 MiB per page; protected lease required |

Each row contains `id`, `role` (`user`/`assistant`), `text`, numeric `timestamp`
and response-only `sequence`. The ordinal is never a provider transcript index.
Invalid identity/cursor returns 400; wrong project with existing history returns
404; locked protected identity returns 423. No archive returns an empty page.
The client emits `call_identified` with the non-secret history call ID to prevent
live/archive duplication. Server `cortex/realtime/voice-history-warning` maps to
SSE `voice_history_warning`; save failure remains visible while audio continues.
