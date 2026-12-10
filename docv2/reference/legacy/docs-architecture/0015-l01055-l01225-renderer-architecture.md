## Renderer architecture

`app/page.tsx` server-renders the main shell with initial settings and wraps it
in `NativeViewOcclusionProvider`. `components/SessionsApp.tsx` is the principal
client coordinator. It owns:

- selected source/provider/session and project polling;
- local/web conversation loading and streaming;
- composer attachments, voice, skills, model/reasoning, permission mode;
- auth/setup cards for every local provider;
- browser, terminal, Git review, usage, store, and automation panels;
- local persistence of panel sizes/visibility/theme; and
- stream reconciliation, Stop, steering, goals, approvals, and turn baselines.

For a local-CLI turn, the coordinator keeps the durable/canonical transcript in
its normal chat state but publishes transient reveal, thinking, tool, and
steering rows through the conversation-keyed `lib/live-turn-tail.ts` store.
`components/chat/ActiveTurnTail.tsx` is the only subscriber for those delta
updates. Finish and cancellation attempt a single canonical commit guarded by
the renderer's terminal flag. This path is only partially qualified: the shell's
one-time tail read can leave its waiting indicator stale during first reveal,
and terminal/navigation handoff still needs mounted React tests. The external
store verifier does not yet prove zero sidebar/composer/completed-row commits;
S07 owns the remaining component profiling, frame batching and hidden behavior.

The size of `SessionsApp.tsx` is architectural debt, not a signal that all
features should be implemented there. Reusable or server-side behavior belongs
in its owning module. New UI sections should be extracted when they have an
independent state machine or API surface.

`components/ChatView.tsx` is the transcript/composer renderer. It must preserve
turn chronology: completed assistant work is collapsed behind “Worked for …”,
but the expanded content retains the actual order of assistant messages,
thinking, tools, and progress. Final answers remain visible; commentary and
tool activity remain work detail. The closed disclosure is intentionally one
compact line; usage/cost/model metadata is revealed with the work detail.
A running turn renders through `components/chat/composites/ActiveTurnRow.tsx`:
`splitActiveTurn` keeps the turn's chronological prefix of finished work behind
a `Working for …` disclosure and shows only the last message's in-flight tool
call or streaming text. The same row mounts the optional Computer Use preview,
so the main workspace and Chat HUD consume the same presentation metadata and
frame reference rather than maintaining separate transports.

`components/NativeViewOcclusion.tsx` coordinates overlays with Electron native
views. A native `WebContentsView` can otherwise paint above HTML dialogs. Every
modal or overlay that overlaps the browser must participate through
`AppOverlay`/the occlusion hooks.

Agent-generated HTML previews use a separate Electron trust boundary. An
absolute `.html`/`.htm` inline-code or Markdown-link transcript path is sent through sender-checked preload
IPC to `electron/html-preview-main.js`. The host accepts a canonical regular
non-symlink HTML file at any absolute location because the explicit preview click
does not pass the original file authority into Chromium: it reads through a
bounded descriptor, captures only same-directory referenced assets, and serves
an in-memory snapshot from `<product-id>-html-preview://<uuid>/`. The dedicated
sandboxed `BrowserWindow` has context isolation, no Node integration, no webview,
and no preload, except that a snapshot whose HTML or captured scripts reference
`miniAppCli`/`connectCli` gets `electron/html-preview-cli-preload.js`, which exposes only the
`window.miniAppCli` transport of `@cortex/miniapp-cli-sdk/browser`, the same one an installed app
has. Its main-process host (`electron/html-preview-cli.js`) accepts only that window's top frame on
its own `<product-id>-html-preview://<uuid>/` origin, runs the SDK with a read-only sandbox in a
private scratch folder deleted when the window closes, takes only `prompt` and `model` from the page,
allows one run at a time and cancels it on close. The preload also draws one closed-shadow-root "AI" pill over the page (the page cannot reach or fake it) listing the installed provider CLIs via `html-preview-cli:providers`/`:select`; the choice is shared by every preview and kept in `<userData>/html-preview-cli.json`. A window created without the bridge is recreated,
not reloaded, when its page starts using the CLI. Its dedicated non-persistent Chromium partition
shares no workspace/browser cookies, cache, permissions or service workers and
denies every Chromium permission request. CSP denies object/base/frame authority; an
out-of-folder local reference becomes a protocol 404. Navigation stays on the snapshot;
HTTP(S) links are denied in-window and handed to the system browser. Reopening
the same canonical source replaces its memory snapshot, then focuses and reloads
its existing window. `html-preview:debug` uses the same trusted-top-frame gate,
opens that exact snapshot if needed, and attaches detached Chromium DevTools to
the sandboxed preview webContents; it does not add a preload, Node integration,
workspace authority or a new file-read path. Closing it drops the snapshot. The local-file
Next route remains media-only, so model-authored HTML never shares Cortex's HTTP
origin, cookies, local storage, or `/api/*` authority.

**Install as app** is a separate, stronger boundary rather than an extension of
HTML preview. Next verifies provenance against the provider-owned transcript.
A chat surface receives only a candidate `{provider,slug,sessionId}` built from
the canonical local-session URL or the provider-owned `session_identified`
event for a fresh draft. That candidate is independent of realtime voice state;
assistant text cannot mint it, and Next still rereads the exact transcript
before accepting the source path.
A source inside the canonical provider Project or Home can install directly. A
source outside both requires an Electron-owned native confirmation; the renderer
cannot forge its private `projectCopyConfirmed` field. Acceptance writes an
immutable HTML/assets copy beneath the Project's non-symlink
`.cortex/installed-app-sources/` tree before Next writes the runtime snapshot and
index under the active Electron userData. Cancellation writes nothing.
Before returning inspection metadata, the server also runs the read-only
`project-detector.ts` boundary. It begins at the already canonical,
transcript-proven HTML entry and the engine-owned session cwd; the renderer does
not supply a root. The detector reads only bounded non-symlink marker files,
never walks above that cwd, keeps nearest app and workspace roots distinct, and
returns a path-free public summary. Missing markers mean `simple-html` and
`hosted-web`; exact Electron/Tauri markers identify an existing source runtime,
while conflicting or malformed metadata returns `ambiguous` with a hosted
fail-safe. An optional adjacent `cortex-miniapp.json` has exact fields, normalized
relative paths and a runtime-to-compiled-adapter binding; it cannot carry a
command, environment, token or arbitrary adapter. `runtime-decision.ts` is pure:
source capability evidence may create a non-mutating Cortex suggestion, whereas
an explicit user turn records its message ID and requested runtime/capabilities.
Neither decision grants native trust or starts code. Project inspection
is refreshed for a committed transcript revision even when the HTML candidate
path is unchanged, so a mounted Web app bar observes newly authored Electron/
Tauri project markers without a session reopen. Native project execution
is connected for the compiled Electron and Tauri adapters after their trust,
dependency, artifact and install gates. Tauri shares the native lifecycle but
not the Electron socket bridge. `local-runtime/project-source.ts` is the
read-only boundary in front of native execution. It canonicalizes the detected
project/session roots, walks a
sorted bounded tree, refuses symlinks/special files/escapes and hashes each path
and stable file byte with the compiled adapter ID/version. Dependency, build,
cache and credential-config paths are excluded before any future workspace copy.
`local-runtime/electron.ts` applies compiled `cortex-electron-v1@1.3.0` policy:
authored source, root `index.html`, exact `packageManager:"bun@1.3.14"`, only
`bun.lock`, exact Electron 45.x.y, `package.json#main:"electron/main.cjs"` and
required `cortex:build`/`cortex:run` entries. It rejects npm/pnpm/Yarn/legacy
Bun lockfiles and standard scripts that invoke those package managers, then
inventories lifecycle hooks and likely native
dependencies without executing them. Inspect returns only the path-free summary
and checks. `local-runtime/service.ts` re-resolves an Installed App ID to that
same source and `workspace.ts` owns exact-revision native trust plus the managed
copy. Renderer IPC carries only the app ID; Electron main rereads preflight,
shows a default-Cancel native dialog and sends the private confirmation with the
exact hash/adapter. The host rehashes again, stable-reads every manifest file,
copies through a private temp directory and atomically promotes an app/hash-owned
workspace. Trust, workspace and current-pointer receipts are owner-only. Exact
retries reuse; source changes make the prior receipt stale. No dependency or
project command executes during this trust step and no native app child exists.
`local-runtime/dependencies.ts` owns the next explicit gate. Electron main
fetches authoritative source/workspace/lock status, presents a second
default-Cancel native dialog, then adds the private exact-hash confirmation.
The host re-resolves source again and coalesces one job per app/source hash. Its
fixed child command is `bun install --frozen-lockfile --ignore-scripts` with
app-owned HOME/temp/cache, a credential-free environment allowlist, bounded
output, a ten-minute deadline and process-tree termination. Only a successful
`node_modules` result promotes the owner-only dependency receipt; failures are
retryable and keep build/dev/lifecycle/native/Builder execution disabled.
`local-runtime/tauri.ts` applies the parallel compiled
`cortex-tauri-v1@1.2.0` source policy: the same Bun/root-entry/script contract,
`build.frontendDist:"../dist"`, authored Tauri v2 config/crate, exact CLI,
Cargo/frontend locks, capability JSON plus plugin/sidecar inventory.
`tauri-dependencies.ts` then runs only frozen script-disabled Bun install and
locked Cargo fetch under pinned cargo/rustc 1.92.0 with private app/hash-owned
HOME, Cargo home/target, Bun cache and temp roots. On Windows x64,
`windows-rust.ts` shares one host-owned setup job between Builder's explicit
Install toolchain action and the confirmed native dependency step. It verifies
the pinned official rustup 1.28.2 installer SHA256 before installing minimal
Rust 1.92.0 into private product-owned homes. Download/output/deadline bounds,
exact-child-tree cancellation and installer removal apply on failure too.
No caller-supplied path, command or URL is accepted. The Mac resolver and
native artifact platform gates remain unchanged. Native host checks stay
consistent with provisioning: Windows recognizes
the private installed compiler, and a missing x64 toolchain is a warning until
the confirmed dependency step installs it. Windows source inspection accepts
Cargo's literal `=2.x.y` exact pin; the prior Mac predicate is unchanged.
On Windows, both dependency adapters use a temporary verified junction for
the frozen dependency commands, avoiding Bun's legacy path limit while keeping
the trusted source and receipts in their original managed revision directory.
The junction is removed in `finally`; the macOS execution path is unchanged.
The shared workspace receipt records the runtime/adapter pair, so Electron trust cannot authorize Tauri
or vice versa. `tauri-artifact.ts` and `installed-app-tauri-artifact.js` own the
separate compile gate: Electron main removes stale managed output, invokes only
`bun run cortex:build`, bounds and snapshots its regular `dist/index.html` tree,
then combines that snapshot with an adapter-owned icon and conditional default
window for pinned Tauri app-only/Cargo-locked compilation;
identity/architecture/hash/signature readback precedes atomic promotion. The
generic native installer and dev runner then provide exact-owner install/update/
rollback/open plus PID/log-aware Start/Restart/Stop for both runtimes.

