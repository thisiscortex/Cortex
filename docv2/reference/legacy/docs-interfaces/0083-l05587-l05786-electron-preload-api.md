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

