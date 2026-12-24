# Data, persistence, and sensitive state (legacy omnibus)

> Use [`../docv2/architecture/state-ownership.md`](../docv2/architecture/state-ownership.md)
> and the owning feature card for maintained state contracts.

## Voice startup memory cache

`lib/voice/context/startup-memory.ts` stores derived summaries only in process
memory, keyed by product/provider/provider-home/session/cwd identity and a visible
completed-transcript SHA-256 revision. At most 32 entries hold a 4,000-string-unit
summary each; source inference is bounded to 32,000 text units. Evidence references
are checked against supplied source rows. Source omissions are explicit;
citations do not themselves prove a model summary correct. No source text or
summary is logged. Only size, duration, coverage and success/fallback metadata
reach the local voice log.

Encrypted chats are excluded even while unlocked. Publication rechecks source
access, identity and revision; a two-second sweep cancels/evicts entries on lock,
provider-home change or ten-minute expiry. Deletion makes publication fail and
prevents later reads; remaining process entries expire. Restart drops all summaries.
`CORTEX_VOICE_STARTUP_MEMORY=0` disables inclusion/new generation without touching
provider history. This cache stores no audio.

Full Codex compressed transcript reads use private `cortex-codex-read-*`
temporary directories and 0600 decoded JSONL files, removed in `finally` on
success, decoder failure or parser failure. The decoder writes to disk rather
than retaining its whole stdout, and has a 30-second kill deadline. Cache
publication rechecks the original compressed archive revision. Provider source
archives are never rewritten by this read path.

Legacy-client playback-ready nonces, health observations and recovery counters are ephemeral
per-call state. At most 32 pending nonces expire in five seconds; acknowledgements
require the exact live voice handle. Neither nonces nor microphone identity is
persisted or included in memory inference. Device/group IDs are compared locally
only. Diagnostic logs may contain bounded capture level/energy, RTP packet delta
and a live-track boolean; they never contain captured audio or device IDs.
Recovery rebuilds the speech transport, retains the durable provider transcript
and does not replay an incomplete instruction. Cold orientation/recall spend
remaining space on older visible evidence within their existing 8,000/10,000
string-unit budgets, including corrections with weak cross-language overlap.

Four-provider skill recipes install immutable source snapshots under
`<CORTEX_DATA_DIR>/skill-bundles/<name>/<source-sha256>/` and atomically write
`<name>.receipt.json` with dependency/provider outcomes. Native skill roots are
Claude `.claude/skills`, Codex `.agents/skills`, Antigravity
`.gemini/config/skills`, and Muse `<XDG_CONFIG_HOME or ~/.config>/muse/skills`.
Complete payload copies carry `.cortex-bundle.json` provenance; conflicting
existing contents are preserved. Provider-native CLIs own registration and
readback; secrets must not be placed in recipes. Install commands receive argv
without a shell. Dependencies are probed first, installed only when missing and
probed again. A failed provider leaves an explicit partial receipt for retry.

Receipt v2 distinguishes created/adopted skill and MCP state, stores exact argv
and skill payload hashes, and records dependency ownership/probe/uninstall steps.
Managed releases contain their own venv, node_modules, downloaded apps and libs;
removing the release reclaims these together. Pre-existing resources are retained.
For shared external resources, cleanup authority transfers to remaining bundles;
the final owner executes recorded uninstall steps and reprobes. Changed skills
or MCP entries are preserved with a partial removal receipt. Legacy receipts
without ownership are not sufficient proof for deleting global dependencies.
PID-bearing per-bundle locks recover only after their owning process is gone.

YouTube Brain build progress adds only process-memory snapshot metadata: bounded
display name/input kind and selected-transcript total/processed/succeeded/failed
counters. Manager and its background popup read the same owned jobs. Popup
acknowledgement and transient stale-read state remain renderer memory. A bounded
window-global registry keeps at most 100 observed owner routes, only YouTube
build receipts, and a pending request to reopen the owning Manager. The workspace
observer polls each original scoped route only while that session hook is absent;
it does not collect media transcript text or auto-select background results.
No storage schema or migration is added. Existing session scoping, job retention and loss on
server restart remain unchanged; closing Manager never cancels accepted work.

## Filtered error-reporting state and egress

Sentry reporting state belongs to product Electron `userData/observability/`, not
the Cortex project root. App Store app failures use a separate `queue-apps/`
(sent to the same `cortex` project unless an apps DSN is configured), with only
host-owned app id/version/lifecycle metadata. Only projected error events are queued; owner-only
preferences, a bounded signed queue/integrity key and generation-owned launch
marker stay out of source/release/support archives. Packaged configured Cortex
defaults on with Settings opt-out; dev defaults off and W3I has no Cortex DSN.
The EU Sentry destination receives code locations/types and fixed operation/build
metadata, with free-form error values, request data, conversations, credentials,
user/session identifiers, media and dumps excluded. The build-only upload token
and private host grant are scrubbed from provider/sidecar environments. Detailed
fields, limits, cancellation and network boundaries: [OBSERVABILITY.md](OBSERVABILITY.md).
## Architecture staging and Intel diagnostics

`.next/target-modules/arm64|x64` contains disposable, locked target dependency
installations. `.next/electron-app/node_modules` points at the selected staging
tree only while packaging; checkout `node_modules` and provider state remain
host-owned. Packaged smoke uses a marked/live-owner OS temporary appData root
via `CORTEX_MACOS_RELEASE_SMOKE_DIR` or the Windows verifier's
`CORTEX_WINDOWS_RELEASE_SMOKE_DIR`; ordinary launches keep their product
userData/singleton. These paths are ignored build output, not persistent product state.

`<data>/runtimes/uv/<version>-<target>/` holds the managed uv (marker `.cortex-uv.json`); safe to delete. `<data>/runtimes/ffmpeg/<build>-<target>/` holds the managed FFmpeg/ffprobe downloaded on demand (marker `.cortex-ffmpeg.json`, GPL `NOTICE.txt`); safe to delete. `<data>/runtimes/python/<version>-<target>/` holds the managed CPython downloaded on demand (marker `.cortex-python.json`; `<data>/runtimes/.locks/` holds single-flight locks); safe to delete, it is re-downloaded. `.cortex-run/appstore-bun-runtime/1.3.12/` is the matching cache for the pinned bun archive. `.cortex-run/appstore-node-runtime/24.22.2/` is a rebuildable build cache for
the exact official Node archive used by App Store products. It contains no user
or provider data and never enters support archives. Packaging verifies the
source-pinned SHA-256, then writes the selected architecture under the signed
application resource `Resources/appstore-node/`; that resource is immutable
application code, not Electron `userData` or an app-owned runtime directory.
`CORTEX_APPSTORE_NODE_ARCHIVE` may name an offline build input only when it is
a regular file with the same pinned digest.

Windows local releases hold an exclusive handle on the ignored
`.cortex-run/windows-release.lock`; the inert file remains after the handle closes.
They temporarily stamp `version.json`, preserving and restoring its exact original
bytes, including a valid unstaged stamp left by an interrupted older release.
An owned OS temporary `cortex-windows-release-*` home isolates build-time tracing;
Self-debug request/stage records are ephemeral memory under
`lib/self-debug/`: each renderer retains its same-origin session/catalog GET
ring, and Next uses process-global AsyncLocalStorage plus a separate server
ring so route bundles correlate the same request ID. Each ring is capped at
200 records/256 KiB, with ten-minute retention. An error surface freezes up to
20 same-provider catalog/exact-session records. The server revalidates the
incident's fields and attaches only matching, unexpired host records.
No request headers/bodies, arbitrary query strings, successful transcript
responses, raw provider payloads or credentials are retained. Scoped session
identity and allowlisted resolver decisions remain local until the user clicks
diagnosis; that action sends the sanitized packet and application/state roots
to the selected diagnostic provider. The provider may persist its independent
diagnostic conversation through its ordinary transcript policy. Cortex adds no
diagnostic file, automatic upload or disk log.

Feature records use a separate process-global, ten-minute, 200-record/256-KiB
store with at most 32 stages per record. Live retention is refreshed by
observation; repeated poll responses are coalesced and later phases/result
replace older intermediate stages, preserving the start. A completed/frozen
record expires ten minutes after its last capture. A live App Store operation retains its
own ID; freezing creates a new immutable record, so polling/retry cannot alter
an error's evidence. Version-2 inputs contain only a host ID and exact app ID,
page ID/ref epoch, or local provider/slug/session operation identity.
Session-operation records add only allowlisted stage metadata such as provider,
target provider, mode and surface; no prompt, transcript, cwd, URL or tool
arguments are retained. The server rejects expired/mismatched records. On capture
expiry/restart the UI requests an explicitly unknown snapshot, with any current
manifest receipt identified as current readback rather than original evidence.
A missing manifest receipt does not imply a native app is uninstalled.

API 1.19 app-MCP fatal reports retain only app identity, canonical provider and
one of two fixed codes; stderr, stack, tool arguments/results and conversation
content are never stored. They reuse the app-bound target so existing diagnosis
and expiry rules apply without a new file.

Install log lines, page text/title/path/query, selectors, headers, cookies,
request/response bodies and console text/stacks never enter feature evidence.
Browser logs are projected to request ID, method, status, resource type and
HTTP(S) origin (without path/query), plus console level; only the same page in
the action interval with an unchanged known epoch qualifies. The same bounded
projection is returned to a browser/MCP caller on action failure or in App Store
MCP job status. The diagnostic provider receives the host projection only after
the user clicks diagnosis. Existing browser logs retain their original owner
and retention rules; the feature observer adds no persisted diagnostic store.

Mounted verifier screenshots
live only under ignored `.cortex-run/self-debug/`.

it is removed in cleanup. HOME/USERPROFILE, heap/runtime paths, product overrides,
publication credentials and other changed environment values are process-local
and restored to the caller. GitHub tokens remain in the release process and are
removed from the build subprocess environment; no credential is written to the
release artifacts or temporary build home.

`scripts/collect-intel-diagnostics.sh` writes a private archive in Downloads (or
an explicit output path). Its Node companion uses a fixed allowlist: OS/CPU/RAM,
main executable architecture, public About metadata, bounded install/update logs,
one fixed app-log path if present, and an explicitly supplied checklist. It
never reads config, provider transcripts, cookie stores or credential files;
log sanitization retains Builder's GitHub credential filters and also removes
credential-bearing lines, common API/JWT secrets and URL credentials. Symlinked
logs are rejected. Missing log/endpoint evidence is recorded as unavailable.
The tester reviews the archive before sharing; screenshots are provided
separately. Generated archives never belong in Git.

Codex and Claude sub-agent transcripts remain provider-owned files. Codex
children are separate rollouts under `~/.codex/sessions/`; Claude children are
`~/.claude/projects/<slug>/<sessionId>/subagents/agent-<id>.jsonl` with optional
`.meta.json`. Cortex only reads them and keeps the UI registry in memory; it
does not create a second persisted transcript or decrypt Codex messages.

Sub-agent acceleration remains process-local. Server memory retains at most 512
small Codex header facts and 64 derived registries, keyed by exact file revision;
neither contains raw rollout text. Renderer memory retains at most 12 child
pages (2 Mi characters each, 8 Mi characters total) and 32 registries (512 Ki
characters each, 2 Mi characters total), plus ref-counted in-flight requests.
Chat Lock seal/reseal, session/project deletion, renderer revocation,
reload/process exit clear them and abort client reads; an in-flight Muse read is
epoch-fenced from repopulating a purged cache. Cortex writes no decoded child
projection or second transcript file.

Codex's provider-owned rollout history can include native developer-role items
that Cortex appends through app-server `thread/inject_items` to refresh resumed
host guidance. They are not `session-settings.json` data or user-authored
transcript rows; they remain provider history and consume provider context.
The same rollout can also hold user-role items that carry a turn's hidden
runtime-memory/surface-context block, written just before that turn starts.
They contain the exact marker text, so the Cortex reader strips them to empty
and skips them; they likewise remain provider history.

## Storage panel

Settings › Storage persists nothing: the last scan lives in process memory
(`globalThis.__cortexStorageScan`, 60 s) and the open Details/cleanup state in the
renderer. It reads, without modifying, `~/.claude/projects`, `SESSION_METADATA_DIR`,
`~/.local/share/claude`, the whole state dir (desktop app only), all of Electron
`userData`, and `CODEX_HOME_DIR` (sessions, archived sessions and the rest). It also
reads the top level of the system temp folders (`/tmp` and `os.tmpdir()`) for the Other
group, looking only at entries whose names match `TEMP_NAME_PREFIXES` in
`lib/storage/temp-files.ts` and that the current user owns. The
data it deletes is inactive Claude session transcripts (`<slug>/<id>.jsonl` plus the
`<slug>/<id>/` artifacts) and inactive Codex rollouts (with their history segments and
sub-agent rollouts) through `deleteProviderSession`, which also
removes the session's settings, pins, display name and brain history — and, for the Other
group, those matched temp entries that are still unchanged after the window, removed with
`fs.rm` recursively. Deletion is
permanent; a cleanup preview token is held in memory for 10 minutes (the temp group keeps
its own token store, `globalThis.__cortexStorageTempCleanup`).

## Session-open previews

Worker-backed session history is renderer-memory only, keyed by the session read
URL (provider/slug/session, with page/cursor parameters removed). The assembled
loaded window and its oldest opaque cursor are retained for up to eight sessions,
under a 32 MiB estimated body-cost budget (not a measured total-heap ceiling).
Accounting covers UTF-16 DTO/fragment bodies, wrapper allowances and newly
materialized fragmented fields; ordinary message fields share their DTO values
and are not charged again as a second complete body. Immutable stored items
reuse materialized message objects through weak-key caches, and an unchanged
page state reuses its snapshot. Fragment/envelope/MCP-UI replacements invalidate
the affected item; weak keys do not extend an evicted state's lifetime.
There is no time expiry while resident. Up to 64 small loaded-range hints survive
body eviction, so a return automatically rereads the previously requested range.
Source generation changes stage a fresh range before replacing visible history;
generations are never merged. An automatic backfill can overshoot the range by
one bounded page, without advancing the sticky requested boundary each refresh.
If a live poll races automatic backfill, the older read waits for that poll and
then continues with the current cursor. An unchanged poll must not strand the
staged range until another source revision arrives. Navigation cancels this
pending ownership so the previous conversation cannot fetch or publish later.
Cached content is display-only; fresh readback and settings are required for Send.
No transcript copy is written to localStorage or disk; app reload clears these
caches. The older four-page/60-second opening-preview cache remains a fallback
only until an assembled history is available.

The older-history progress record (`loading` or safety-budget `limited`, pages,
flattened entries, rendered messages and crossed user turns) is React memory
owned by the worker observer. It is cleared on navigation/reload and never
written to provider files, Cortex state, renderer localStorage or the history
body cache. It carries counts only, not transcript text or tool input.

The main chat additionally keeps a process-local conversation-view owner
`{key, epoch}` beside its React chat value. It is neither persisted nor sent to
providers. Real navigation increments the epoch; explicit draft adoption may
retain it while replacing the provisional key. History, live-tail consumers,
worker snapshots and late async writers render/update only for that exact
owner, while provider transcript files remain the durable source of truth.
`workerPageRequest.ts` additionally shares pending identical renderer GETs and
buffers their response until complete, keeping each reader's cancellation
independent. It stores no completed-response cache. The renderer's
`transcriptReady` flag means complete canonical readback plus fresh settings,
not a preview or permission to Send, and is reset on navigation.

## Session notification feed

`lib/session-completion-feed.ts` is a `globalThis`-backed process-memory ring
for Electron native task and attention notifications. It retains at most 128
ten-minute `{seq,kind,activation,label,emittedAt}` records plus a private
expiring dedup map. Activation is either a canonical durable identity or an
opaque first-turn draft id (separate from the Stop/steer turn id); it is not a
transcript/control authority. Up to 128 ten-minute draft-to-session aliases
support late notification activation, and dedup keys remain only for the same
ten-minute TTL so a feed-evicted edge cannot notify twice.
Session names and first-reply paragraphs remove control characters, collapse
whitespace, and are bounded. Prompt, question/options, command/cwd/reason,
approval body/id, tool input, turn id, and credentials never serialize. An
approval event may carry a random one-use action token; its approval-id mapping
lives only in the ten-minute server-memory feed and is consumed before the
decision is applied. The feed/action route is authenticated by a per-launch
Electron-to-Next token that is never exposed through preload. Electron `userData` persists the
permission onboarding schema/version/choice in
`task-notification-permission.json` and user delivery preferences in the
separate `task-notification-preferences.json`; neither stores event content or
an authoritative cached OS grant. Schema 2 of the permission file discards
schema-1 renderer-reported grants. Preferences schema 2 stores focused policy,
presentation style, per-kind toggles (`dot_message` added later and defaulting on when absent), `{id,volume}`, and at most one
`customSound:{fileId,displayName}`. Schema 1 migrates in place. A selected
custom MP3/WAV/M4A/OGG file is copied (maximum 2 MiB) into the owner-only
`notification-sounds/` directory under an opaque random id. The source path is
not retained or sent to the renderer; only its bounded basename is displayed.
A successful replacement removes the prior managed file, startup removes
managed strays, and explicit removal falls back to the bundled chime. A
restricted Electron protocol serves only the current opaque id. Missing custom
files fall back to the bundled chime.

Electron `userData` also holds `keep-awake-preferences.json`
(`{schemaVersion:1, enabled}`), written atomically with owner-only mode. A
missing, corrupt, or unknown-schema file means off. The power-save blocker
itself is process memory only and is released on quit.
Native permission is re-read on startup/focus, manual Settings refresh, and
before native delivery. The macOS compiled adapter lives in
ignored `native/notification-permission/build/` during development and signed
app resources in a package; it stores no permission state itself.
Windows installer shortcuts and packaged startup use the active profile's
`appId`. Registration owns only the app's per-user Start Menu link and HKCU
`Software/Classes/AppUserModelId/<appId>/DisplayName`; shortcut repair preserves
another executable's same-name link. On explicit Allow, the first-use WinRT
probe has fixed tag `cortexSetup`, group `permission`, suppressed popup, silent
audio, and a 15-second expiration, and is removed in `finally`. It contains no
session metadata. Registration never persists a grant or modifies OS blocking
settings. Later checks query WinRT afresh.

The shared approval registry holds an in-memory question prompt and its
validated indexed answers only until the user answers, dismisses, Stops, or the
turn is cleaned up. A passive owner-stream disconnect leaves it intact so a
background session can still notify and later reconcile; an aborted MCP caller
settles only its own pending question. That transient state never enters the
notification feed or Electron `userData`; a provider may retain its own MCP
tool/result transcript under its existing transcript policy.

## Session sidebar activity

The renderer's provider project cache contains only successful project-head and
per-project catalog pages or explicit local updates. It keeps each project's
memory-only desired depth, cursor, loading/error state and retained exact safety
rows; the initial request contains five durable rows per project and no cursor
is followed until the user asks. A failed initial request may show an empty
error placeholder, but does not store it as a valid empty provider catalog.
Request/page deadline handles remain effect-local and are cancelled on provider
changes or unmount. No cursor, depth, timeout or error state is persisted.

`lib/session-turn-gate.ts` remains the one process-memory owner for active
durable session leases. Its sidebar projection and `/api/session/activity`
expose only provider, session id, and acquisition time; they neither persist
state nor scan provider transcripts/catalogs. Quarantines, owner/process ids,
prompts, paths, output, approvals, and credentials remain outside that
projection. The renderer's derived working-key set is local component state and
expires after a short last-good TTL when the read-only route is unavailable.
The route also appends running turn-control-registry turns that already know
their provider session id, because a new session's first turn never takes a
durable lease. Pending sidebar rows for just-sent drafts are renderer-only
state (`usePendingSessionRows`): never persisted, dropped once the catalog
lists the session or 60 s after their draft stream ends.

`turn-endings.json` (in the state directory, untracked, mode 0600) holds at most
512 `{provider}:{sessionId}` markers — `running` with the owning server pid, or
`ended` with a timestamp — written by the turn-control registry for providers
whose activity is observed from a transcript Cortex cannot annotate (currently
Claude). It stores no prompt, path or output. Losing or corrupting it only
disables the stopped/crashed-turn shortcut until the next write; it is safe to
delete.

## Chat-popup state

Popup window handles, ready timers, and the `provider + slug + sessionId`
window map are Electron process memory only. Geometry is intentionally not
persisted. The popup has no second session/transcript store: it reads the same
provider transcript/page routes and bounded live-turn broker as the workspace;
its local React state, observer cursor, and pending direct request disappear
when the window closes. Popup lifecycle URLs and identity records never contain
cwd, prompt, response, approval body, token, or credential data. Composer
controls read/write existing session settings and global provider model defaults;
attachments use the existing uploads store. Approval prompt snapshots remain in
the process-global pending registry only until resolved, and runtime readback
returns the selected active turn's prompt. The narrow desktop composer bridge
may carry a cwd/file path for Archmap detection or file/HTML preview. HTML
preview captures bounded bytes and same-folder assets into Electron process
memory and serves them from a per-window custom-protocol ID; it persists no
source path or snapshot. Its dedicated non-persistent Chromium partition shares
no workspace/browser cookies or permission state; the snapshot drops when the
window closes. Project Open
with also carries canonical cwd to Electron but persists no app choice.

The optional file-tail opening preview is transient and never written to disk;
its read is bounded to 1 MiB and its output to 512 KiB. If the user boundary is
outside the tail, one complete standalone assistant text record can be shown;
it is not a complete-turn claim. A changing file, missing safe preview or
compressed source uses canonical readback instead.
Claude observation snapshots are process-memory only, keyed by exact transcript
path and dev/inode/size/mtime/ctime. At most four files, charged against a 32 MiB
source-byte budget, are cached; this is not a measured total-heap ceiling. No
observation path appends to or repairs a Claude-owned transcript.

## Claude Desktop control state

Claude Desktop control connections, pending outcomes and one-use action receipts
are process-memory state only; they expire after inactivity and are not restored
as authority after restart. Desktop session metadata/JSONL remain read-only.
Always allow returns only the CLI's suggested rules, saved by Claude Code to
its chosen destination (normally project-local settings), never in Cortex's
`approvals.json`. Website consent stays in Desktop; its rules are visible and
removable under Desktop Settings > Claude Code > Allowed sites.
`ELECTRON_CLAUDE_DESKTOP_HOST_URL`, `ELECTRON_CLAUDE_DESKTOP_HOST_TOKEN` and
`ELECTRON_CLAUDE_DESKTOP_HOOK_TOKEN` are one-launch values, shared only by
Electron and Next, never renderer-visible, and removed from provider child
environments. The native host bearer stays in process memory; the hook bearer is
written to the private transient runtime file described below so the hook can
reach Cortex. The native adapter reads bounded permission/control
AX text without screenshots, cookie access or transcript-body logging and only
presses Stop. The Desktop permission hook persists three things outside Cortex's
own state: a managed script in `<data dir>/hooks/`, three hook entries in
`~/.claude/settings.json` (plus a one-time `settings.json.cortex-backup`), and
`<data dir>/claude-desktop-hook.env` (URL + token, 0600, removed at quit) or
`claude-desktop-hook.disabled` after the user turns the switch off. See
[Desktop bridge](CLAUDE_DESKTOP_BRIDGE.md).
Uninstall removes only Cortex's command, preserving other commands and matcher
metadata even inside a shared hook group. A live Desktop hook request remains
authoritative activity for the competing-send guard without native visibility.

## Response-style state

`settings.json` holds `defaultResponseStyle` and a crash-recovery pending
activation reference; `session-settings.json` holds `responseStyleOverride`.
They contain app/style identifiers only. Bodies remain under the installed App
Store package. Removal makes resolution fail closed immediately and clears the
global reference after successful package deletion.

App API 1.4's shared AG-UI gateway keeps provider credentials inside Cortex and
hands only permission-scoped host capabilities to trusted app Node services.
Installed HTML miniapps reach that same gate through sender-bound IPC; their
renderer receives neither the host token nor a provider selection/credential.
The Vibe-Trading wrapper persists its local gateway descriptor and research
state under its managed app data root; that capability is not an LLM account
key. Detailed owners, egress and removal semantics are recorded in
[APPSTORE_FINANCE_APPS.md](APPSTORE_FINANCE_APPS.md).

Vibe's Hyperliquid connector keeps saved connection metadata, mandate/audit/
counter state and `hyperliquid/` signer-nonce/client-ID journals under its
managed `VIBE_TRADING_HOME`. Signing keys use Vibe's existing OS credential
vault and are never MCP arguments or renderer provider settings. Account reads
use the selected asset-owning address, independent of the signing wallet.
Unresolved order journals survive service restarts and block automatic retries;
explicit reconciliation requires matching exchange evidence. Repair preserves
this state; uninstall removes managed data, so resolve uncertain orders before
uninstalling rather than treating removal as an exchange cancellation.

## State roots

W3I reads and writes data owned by providers, by the W3I support
directory, and by Electron/Chromium. These roots have different lifecycle and
security rules.

### Product state root

The Windows graphical installer derives `%LOCALAPPDATA%\Programs\<product>`
and default support state from its embedded profile. `CORTEX_INSTALL_CONFIG`
selects the reviewed setup's env file: `~/.cortex-ai-sessions-w3i.env` for W3I
and `~/.cortex-ai-sessions.env` for Cortex. Graphical public installs remove
inherited GitHub developer tokens; authenticated CLI installs retain their
existing override interface. Embedded payload resources are staged under a
generated `cortex-installer-payload-<guid>` temporary directory and cleaned on
finish/close. Build receipts, outputs and fixture directories are generated
files, not application state.

### Install footprint and uninstall

`install.sh` and `install.ps1` record what they created in
`<data dir>/install-footprint.tsv` (owner-only on macOS): a
`# cortex-install-footprint v1` header, the identity records `product`, `app`,
`data`, `config`, `userdata` and `bundleid` (rewritten on every run), then records merged
across runs — `link` (a `~/.local/bin` symlink and its target), `runtime`
(`bun`/`node` the installer downloaded), `brew`/`brew-cask`/`winget` packages it
added, and on Windows `shortcut`, `path-entry` (User PATH) and `registry` (HKCU
keys). It is written once the support files are in place and again at the end,
so a run that fails later can still be uninstalled.

`uninstall.sh` (macOS) and `uninstall.ps1` (Windows) live in the source tree and
ship in the support bundle (they are not synced to the dist repo). Windows registers
`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<product>` with a
copy of `uninstall.ps1` in the app directory, so the app appears in
Settings → Apps. The uninstallers trust the footprint only after checking each
path against the shape the installer writes; without a footprint (installs that
predate it) they remove only the default app, data, `.env` and userData
locations. They stop processes by executable path (never by argv), take down
Docker Compose stacks whose compose file is inside the data dir, remove
Cortex's Claude Desktop hook entries through the app's own `uninstallHook()`
(Electron Node mode) and marker-owned skill folders (`.cortex-obsidian-skills`,
`.cortex-mcp-creator`) in the Codex and Claude skill roots — the latter only
when no other `~/.cortex-ai-sessions*` product remains. The macOS script also
unregisters the app and its nested helper bundles from LaunchServices and, when
removing data, the per-bundle-ID items macOS keeps outside userData
(`~/Library/Preferences/<id>.plist` through `defaults delete`, `Caches`,
`Saved Application State`, `HTTPStorages`, `WebKit`). The Claude Desktop hook
script always lives under `~/.cortex-ai-sessions/hooks/` (the hook installer
does not read the product profile), so a W3I or renamed-build uninstall finds
no hook of its own and leaves that shared entry to Cortex. Links and
shortcuts go only while they still point where the installer left them.
`--keep-data`/`-KeepData` keeps the data dir, `.env` and userData and drops
only the footprint.
Settings → Uninstall runs the same script from the packaged app
(`lib/app-uninstall.ts`). With “Keep my data” off it first uninstalls each
installed App Store app through the Store's own lifecycle
(`components/app-uninstall/storeAppUninstall.ts`: `/api/appstore/install`
polled to success, AI Trader through its native confirmation, `flag` products
skipped because they live only in settings), one at a time, stopping at the
first failure for Retry or Skip and continue; keeping data keeps the apps.
The script then runs detached from a temp copy, and appends its output to
`~/Library/Logs/<product> Uninstall <timestamp>.log` (`%TEMP%` on Windows),
which outlives the app, and removes its staged copy when it finishes. Without
a footprint, both scripts refuse a pinned data dir that is not the product's
default and a data dir with no `settings.json`: the app location is shared by
every HOME, so a development instance or a scratch HOME can never resolve to
the installed app. Provider CLIs, their sign-ins and transcripts, Homebrew
and winget packages are never removed; the downloaded Bun (and, on Windows,
`cortex-node`) go only with `--remove-runtimes`/`-RemoveRuntimes`.

Server-side paths use `STATE_DIR` from `lib/paths.ts`:

`STATE_DIR/session-metadata/` holds write-once, owner-only JSON records keyed
by a hash of provider, provider home and session ID. Records contain the
absolute cwd, slug, first-capture creation time and create/fork/continue/resume
origin; fork records reference their existing immutable fork archive. They
contain no prompt, transcript, credential or capability token. Publication is
atomic and preserves existing records. The directory is excluded from Git,
Next standalone tracing and packaged releases.
`STATE_DIR/session-metadata/directories/<sha256>.json` is the one mutable part:
keyed by an original directory, it holds that directory's identity (volume,
file ID, birth time) and where it was last found, so a renamed or moved project
is followed without rewriting session records. It also stores the `projectId`
from `<project>/.config.cortex.json`, the one file Cortex writes inside a user
project: a random ID, the folder path and a creation time, excluded through
`.git/info/exclude`, so a project copied elsewhere and then deleted can be found
again. It is safe to delete. See
[Session metadata](SESSION_METADATA.md) for Windows paths and capture timing.

```text
CORTEX_PROJECT_DIR, when set; otherwise the active product state directory in packaged runtime, or process.cwd() in ordinary web development
```

In a packaged install, `electron/main.js` sets `CORTEX_PROJECT_DIR` to the
configured support directory or the active profile's hidden state directory.
The historical variable name is a compatibility interface, not Cortex product
ownership. Cortex and W3I profiles use different state, Electron `userData`,
`sessionData`, and Chromium partition roots; no product may read or migrate the
other product's root. The one exception is session fork lineage: both products
list the same provider transcripts, so a fork made in one must nest under its
parent in the other. `electron/main.js` sets `CORTEX_SHARED_STATE_DIR` to
`~/.cortex-ai-sessions-shared` for the released Cortex and W3I profiles, and
`lib/paths.ts` places `session-forks/` and `session-merges/` there
(`SHARED_STATE_DIR`, falling back to `STATE_DIR`). Nothing else is shared. A
renamed develop build and ordinary development keep both stores in their own
root. On launch, `electron/shared-session-fork-state.js` copies this product's
own pre-existing `session-forks/` and `session-merges/` entries that the shared
root lacks: shared entries win, symlinks are skipped, each new entry is staged
then renamed, and the product's own copy is kept so an older build still finds
its forks. It never reads the other product's root. Chat Lock derivative capture
of a locked parent's fork archives therefore also applies to the other product.
In ordinary Next
development it comes only from an explicit process override or that checkout's
`.env`, and otherwise uses the repository root. Development intentionally does
not read the packaged app's `~/.cortex-ai-sessions-w3i.env`.

W3I is a separate source and packaged owner. Its selected `ProductProfile`
makes `electron/main.js` derive `~/.cortex-ai-sessions-w3i` and config file
`~/.cortex-ai-sessions-w3i.env`; Electron separately owns the standard W3I
`userData` directory (`~/Library/Application Support/W3I` on macOS or the W3I
directory below `%APPDATA%` on Windows). W3I settings, sessions, update/install
logs, persistent browser partitions, and single-instance lock therefore do not
reuse Cortex state. The Windows installer mirrors that boundary under
`%USERPROFILE%\.cortex-ai-sessions-w3i` and
`%LOCALAPPDATA%\Programs\W3I`. An explicit `CORTEX_DATA_DIR` remains an
operator override and can intentionally select another state root.

The retained `CORTEX_*` environment-variable prefix is a compatibility
interface shared with upstream code. It does not select Cortex identity by
itself; only an explicit operator path override can intentionally collapse a
state boundary.

`DATA_DIR`/`SCRIPTS_DIR` are different: they derive from the running server cwd
so bundled helper scripts can be found inside the standalone resources.

The installed support/state root contains release-owned `subscriber/`,
filtered Core `scripts/`, launcher files, a generated runtime-only
`package.json`/`bun.lock`, and `support-runtime.json` (schema 1: entrypoints,
source files and bare imports with line evidence). These are release inputs,
not conversation/auth state. `setup.command` recognizes the inventory marker
outside a source checkout and installs only the runtime manifest into the
root `node_modules/`. That module tree is generated and untracked. Updates
replace support inputs while preserving settings, credentials and messenger
profiles. `scripts/install-support-runtime.mjs` stages a fresh generated module
tree, strips TypeScript declarations, standard JS/CSS source maps and fluent-ffmpeg's
coverage report from that generated runtime (JS, data, native binaries and
licenses remain). Runtime errors use compiled locations when maps are absent.
It then validates inventory imports, swaps `node_modules`, and reclaims obsolete
dependencies. `.support-runtime-install.lock` stores the
installer PID; `.support-runtime-backup` supports rollback/interrupted-rename
recovery. `.support-runtime-stage-*` holds generated install inputs and modules,
with a `.cortex-support-stage.json` PID/schema marker; a later install reclaims
a marked stage only after that owner is dead. Symlinked module/backup containers
are rejected. These generated files never include conversation or login state
and remain untracked. Repository setup retains its full development manifest
and postinstall skip; unmarked legacy setup is unchanged.

Old provisioned bot source may remain inert after an update; managers never
execute that fallback. Messenger dependencies/browser provisioning belong to
their App Store `current/runtime/` trees. This migration touches only Core's
generated root modules; existing browser/Python caches are not deleted.

Do not conflate the read-only packaged application/resources directory with the
writable state directory.

See `PRODUCT_VARIANTS.md` for resolver precedence and the baked packaged
profile contract.

Sensitive Builder and AI Trader state uses the shared private-state boundary.
Private-file replacement is atomic and fail-closed on every platform. On
Windows the writer first creates a collision-resistant empty `wx` staging file,
removes inherited ACLs and verifies current-user plus SYSTEM-only access from a
locale-neutral SID-based SDDL export while the same handle remains open, writes
and flushes through that handle, closes it, and uses rename as the final commit.
No fallible filesystem cleanup or ACL operation follows the rename. A
pre-commit ACL, write, flush, close, or rename failure therefore keeps the
previous canonical bytes and attempts staging-file cleanup best-effort without
masking the primary error. Cortex-owned parent
directories are cached only after their hardened ACL passes verification, and a
cache hit revalidates the live DACL so path replacement or ACL tampering cannot
bypass repair;
existing shared parents retain their ACL and only the new file is hardened.
For Cortex-owned containers, POSIX retains exact `0700` directories/executable
helpers and `0600` files. Windows does not treat `chmod` bits as proof: creation
removes inherited broad ACL entries with direct `icacls.exe` argv and grants full
control only to the current user SID plus LocalSystem, then rereads the effective
ACL and fails closed if inheritance, Everyone, Authenticated Users, or the
built-in Users group remains. Symlink targets are rejected and sensitive file
replacement is atomic. A private file deliberately placed below an existing
shared/user-owned state parent instead uses file-only hardening: the file keeps
the same `0600` or current-user-plus-LocalSystem protection, but Cortex never
changes that existing parent directory's mode or ACL. A missing parent created
for that purpose is hardened; an existing state-root symlink remains usable.
Root-level `project-pins.json`, `session-pins.json`, and `display-names.json`
use this shared-parent path because development may intentionally point
`STATE_DIR` at a checkout. The JavaScript implementation deliberately writes no
private bytes until the new file's DACL passes, but Node's `openSync` cannot pass
a Windows `SECURITY_ATTRIBUTES` descriptor at object creation. Therefore this
does not prove race-free metadata enumeration or exclude a handle opened between
creation and DACL hardening. Full Windows staging confidentiality requires a
native `CreateFileW(..., SECURITY_ATTRIBUTES, CREATE_NEW, ...)` boundary with
the current-user/LocalSystem DACL attached atomically at creation; do not claim
that stronger property from the JavaScript writer alone.
This applies to Builder credentials/config/MCP tokens/release plans and logs,
plus native AI Trader install/config/screenshot/order-failure and inference
temporary state; a security failure aborts the owning operation.

Windows setup stores or reuses only an interpreter that passed the bounded
Python version/architecture probe. `PYTHON_BIN` is an explicit candidate, not a
blind trust override; the selected literal executable path is reused for
package and voice provisioning. Generated Python environments and model caches
remain replaceable runtime state and are not packaged or tracked.

Comp AI CRM uses `CORTEX_DATA_DIR/apps/comp-crm/` (the `DATA_DIR`-derived
Cortex application data root) as a mode-`0700` managed root. Its replaceable
`source/` checkout, `config.json`, mode-`0600` `crm.env`, `postgres-runtime/`,
`postgres-data/`, install receipt, and bounded runtime log are Cortex-owned. The
overlay, embedded-Postgres package lock/helper, and MCP sidecar are read-only
packaged scripts; upstream source, downloaded native binaries, builds, and
generated databases are never packaged.

Configuration updates atomically replace `config.json` and retain a mode-`0600`
`config.backup.json`. If the primary cannot be parsed, Cortex preserves it as a
timestamped corrupt artifact and recovers the last valid backup; secrets remain
in the separately protected environment file. The install receipt records the
pinned upstream identity, manifest digest, exact output hashes, build markers,
and embedded Postgres runtime used for fast reactivation. It contains no secret
or CRM business data and is revalidated before runtime startup.

Business data belongs to `postgres-data/`, served only at `127.0.0.1:45432` by
default by the pinned native runtime under `postgres-runtime/`. Cortex shutdown
stops app/API/Eve/Postgres but retains the cluster data. Deactivate additionally
clears only the installed flag. Purge is the sole deletion boundary: it requires
the exact phrase, proves the root is precisely the Cortex-owned `comp-crm`
directory and the data directory is its exact `postgres-data` child, then
deletes the managed root. OAuth credentials and bridge/database secrets are
input-only, owner-readable files and must never enter logs, receipts, renderer
status, argv, or MCP responses.

Comp CRM dedicated-window OAuth setup is transient state rather than a second
credential store. Its provider, mode, fixed callback, partial allowlisted values,
one-shot mutation keys, bounded reversible-attempt keys, and 30-minute expiry live only in the
Electron main process; a completed pair crosses preload IPC into the CRM modal
draft. Provider project/app/client identifiers are not persisted as Cortex
state. Closing the CRM setup window removes the watcher, and values reach
`config.json`/`crm.env` only after the owner presses Save. The browser helper
never writes provider-console values to logs or MCP.

Chromium state is separated from the Internal Browser and stored by Electron
under the persistent partitions `persist:cortex-comp-crm` for product/login
content and `persist:cortex-comp-crm-oauth-setup` for provider-console setup.
No cookies are copied from the Internal Browser partition. Window handles,
setup values, lifecycle transactions, the lifecycle URL/token, and runtime
failure counters are process-memory only; no secret window metadata is stored.
An orphaned prepared transaction retains its barrier in memory until Electron
can read fresh terminal runtime/installer evidence after the bounded recovery
delay; stale installer timestamps cannot authorize completion.

### Antigravity MCP composer surface

Antigravity's `/mcp` modal reads `~/.gemini/config/mcp_config.json` and projects
server names/transport/configuration status only. It does not expose command
args, URL queries, env values or headers. Its configured-server view is read-only.
Active turns can temporarily inject Cortex entries into this same file; the
existing runner owns restore. This file is separate from Gemini CLI settings.
Store discovers only the current user's standalone Antigravity Desktop process
from `/Applications/Antigravity.app` or `~/Applications/Antigravity.app` on macOS,
then reads its own IPv4 loopback listener with its transient CSRF token. Ports
and token stay in server memory; they never reach the renderer or logs. The TLS
certificate exception is confined to that fixed loopback connection. No catalog
or credential is persisted. Desktop owns upstream catalog access; Cortex sends
only OS and a bounded search string through the local RPC. Catalog DTOs expose
ID/title/description, safe HTTPS documentation links and installed booleans,
excluding templates, env/header values and credential-bearing links. The native
configuration is unchanged by browsing or search.
The `mcp-creator` command uses the packaged `SCRIPTS_DIR` skill bundle directly
through hidden runtime guidance; normal transcript text retains the user command.

### User-created MCP servers

`<Cortex state root>/user-mcps/<name>/` (`USER_MCPS_DIR` in `lib/paths.ts`) holds
one folder per server made by the `mcp-creator` skill: `server.mjs`,
`package.json`, `node_modules/`, and `cortex-mcp.json`
(`name`, `description`, `createdAt`, `providers`, `command`, `args`, `envKeys`).
The manifest never contains env values; those live in the Claude/Codex/Gemini/Antigravity MCP
config. Gemini user registration uses `~/.gemini/settings.json`, or
`$GEMINI_CLI_HOME/.gemini/settings.json` when that replacement home is set.
Antigravity registration uses `agy mcp add/remove` and the separate
`~/.gemini/config/mcp_config.json`. `lib/antigravity-mcp-config-lock.ts` owns a
single host-process queue on `globalThis` across Next route bundles/hot reload.
The runner acquires it before temporary injection and releases after restore;
user MCP mutations synchronously check it is idle before CLI write/readback.
Deletion preflights this lock before unregistering other providers. Env values
are only CLI argv/config inputs and never copied into the manifest or error output.
The provider CLI owns writes, and My MCPs reads only the user-scope server
names for registration status (not connection health). A malformed config
produces `unknown`; a missing config means `not_registered`. Names match `[A-Za-z0-9_-]{1,48}` and deletion resolves strictly inside
this directory. Inside an app session `mcp-tool.mjs` resolves the folder from
the `CORTEX_DATA_DIR` the host passes to the provider, so Cortex and W3I keep
separate folders even though they share `~/.claude/skills` and `~/.codex/skills`.
The installed skill copy also carries a `config.json` with the path of the
product that last installed it, used only when the script runs outside a
session. Provider registrations are global per user, so a server created in one
product is callable from the other but listed only in its own My MCPs tab.

### Agent MCP-management pending changes

`lib/mcp-agent-management.ts` keeps pending `mcp_add`/`mcp_remove` confirmations
only in host-process memory on `globalThis`, so separately evaluated Next route
modules share one map. Each record contains an opaque id, active provider and
session id, exact operation/input, canonical SHA-256 input hash, creation time
and ten-minute expiry. A changed request from that session invalidates the old
record; card Allow or a later user-turn `mcp_confirm` consumes it before CLI
dispatch, and cancel/deny discards it. Host restart loses pending changes and is
never treated as confirmation or success. Env values may exist transiently in
the pending input because the confirmed CLI command needs them, but are never
returned, logged, persisted by Cortex, placed on the card, or included in error
text. The provider CLI remains the only durable configuration owner.

Muse pending entries additionally pin the engine-owned `muse` runtime so Meta
API-key settings cannot become their mutation target after a preference change.
The engine's process-local Muse session registry binds management requests to
that runtime; resumed sessions are marked again. Muse's management-only session
MCP override stores a one-use handoff path, never a capability bearer in user
settings. A WeakMap keyed by the host connection tracks sessions with an attached
management worker, avoiding conflicting construction-time overrides on warm
resume. A replacement connection receives a fresh handoff. The warm-host key
includes native Muse `mcpServers` content.
Antigravity keeps a process-local persistent-config overlay during its global
temporary MCP lease. Synchronous native CLI mutations update that baseline and
restore the active temporary bytes; normal completion and Stop/error restoration
write the updated baseline. Injected runtime secrets never enter the baseline.

### Google Cloud credential

`<CORTEX_DATA_DIR>/google-cloud/credentials/` (directory 0700, files 0600)
holds encrypted `client.json` and `adc.json` records, the platform-wrapped
`device-key.safe`, and metadata and consent progress with no secret fields.
The host replaces readable legacy plaintext records with AES-GCM records.
It refuses to operate when the platform keystore or the device key is
unavailable. The Google Account disconnect action revokes the grant at Google
and removes the local token. The project and encrypted desktop client remain
for reuse. Providers and third-party MCPs receive no credential or key.
When the pinned Desktop client is already at Google's two-secret limit, setup
can replace only its oldest secret before saving the new encrypted value. That
server-side rotation is limited to once per setup run and is skipped unless the
two creation dates are distinct and orderable; another installation still using
the removed secret must reconnect. The host accepts the replacement only when
the OAuth client ID and project ID are unchanged, seals it atomically and clears
the old local grant before consent creates a grant bound to the new secret.

`<CORTEX_DATA_DIR>/gmail-auto-reply/state.json` holds rules, the chosen
classification `provider` (absent or `null` = Cortex's default), the mail `source` (`google`, or `connector` with the `connectorProvider` whose Gmail connector the account was linked through), activation time,
the Gmail History cursor and per-account message outcomes. It is Cortex's own
file, not the add-on's: uninstalling the `gmail-auto-reply` add-on (installed
under `<CORTEX_DATA_DIR>/appstore/gmail-auto-reply/`) stops the worker but keeps
this ledger, so a reinstall never answers a message twice. Incoming bodies
and generated replies are not cached in this state. Enabled automation passes
bounded email fields and saved rules to the selected Cortex inference provider.

`<CORTEX_DATA_DIR>/gmail-autoreply/<threadId>.json` is the thread journal,
beside WhatsApp's and Telegram's run directories: one file per Gmail thread the
worker answered or held for review (`lib/gmail-auto-reply/threads.ts`), with
each handled message's sender, subject, a 4,000-character excerpt, the outcome,
the matched rule and the reply sent, plus `resolvedAt` once the user marks a
held message handled. Skipped mail is never written. The sidebar keeps which
thread updates were opened in `localStorage`
(`cortex.gmailAutoReply.seenThreads.v1`, unread dots only). The
sidebar's Auto-reply tab lists these threads; uninstalling the add-on keeps
them. Private, mode 0600, never packaged.

Google MCP attachment saves and Drive exports write only beneath the active
session workspace's `google-downloads/` directory. Existing files are never
overwritten; upload and attachment sources must resolve to regular files inside
that same workspace. Google file/email content is returned as explicitly
untrusted data and is not added to Cortex state.

### OpenBot AG-UI bridge state

The OpenBot coworker route uses `OPENBOT_DIR/agui/` only as the ephemeral
provider working directory. OpenBot owns and resends its external thread;
Cortex does not copy that thread into a second conversation store. Any provider
rollout/transcript created by the invocation stays in the selected provider's
normal provider-owned root.

`OPENBOT_DATA_DIR/agui-runs.jsonl` is an owner-only, best-effort diagnostic with
at most 200 recent lines and a 512 KiB rewrite ceiling. Each line contains only
timestamp, lifecycle kind, bounded run id, request byte/message/tool counts,
message roles, outcome/tool name, or stable public error code. It never stores
message/system text, tool arguments/results, provider reply/error text, local
paths, or the managed agent token. The file is mode `0600` on POSIX; diagnostic
failure never fails the run.

### Local Business and Direct-number Call Concierge foundation

`LOCAL_CONCIERGE_DIR` is the narrow child
`STATE_DIR/local-concierge/`. It is a host-owned, owner-only state tree for the
feature-gated concierge foundation, not a provider transcript, renderer cache,
or Callbot/OpenMontage data directory. If a host coordinator creates a campaign,
it stores one bounded `campaign.json` snapshot and bounded `events.jsonl` under
`campaigns/<opaque-id>/`, plus quarantined malformed files under `quarantine/`.
Snapshots use atomic replacement; event appends are fsynced and revision-bound.

The experimental macOS inbound receptionist is deliberately separate from that
campaign tree. Its default-false `inboundCallAssistantArmed` setting lives in
`settings.json`; no caller identity, transcript, native scope, or one-use media
bootstrap does. A connected session and its bounded transcript buffer are
process memory only; when the persisted Arm choice survives an Electron restart,
the authenticated renderer creates a fresh watcher/session rather than reviving
the old one. Its note writer owns only `STATE_DIR/inbound-calls/`
(directory mode `0700`, atomic note files mode `0600`). Transcript text may
exist only in that note path after bounded high-confidence card/PIN redaction.
The normal history feed exposes only note descriptors; the sole exception is a
bounded, exact-filename, same-loopback history-detail read for the trusted
renderer, which renders the selected stored note through a safe Markdown
reader with no raw HTML. Note text must never enter a campaign snapshot, event,
diagnostics, any other renderer response, or provider payload.

The macOS development wrapper or exact one-command launch preset builds the
no-argument read-only BlackHole contention helper under ignored
`.cortex-run/local-concierge-native/`. It is a rebuildable machine-local
executable, not durable campaign evidence. Its raw PID/bundle diagnostics remain
inside Electron; renderer, MCP, campaign, and event projections receive only
the bounded `audio_route_in_use` blocker. The Windows VoiceMeeter route follows
the same bounded projection; its selected profile and endpoint IDs remain
process-local, and readiness never restores it while Phone Link is active or
unproven.

The Call Assistant installer records the product-installed bit through the
ordinary `settings.json` `installedProducts.call-assistant` field and records
only the built guard's absolute path in
`STATE_DIR/.cortex-run/call-assistant/state.json` (mode `0600`). The path is
accepted only when it names an executable real file, never a symlink. Neither
file stores a number, purpose, audio selector, media proof, or call authority.
On Windows, no installer paths or URLs enter the request, settings, run state,
or renderer storage. When needed, the checked-in PowerShell child downloads only
the two pinned official VB-Audio archives into a random per-operation directory
under the OS temp root, verifies their SHA-256 and Authenticode signatures,
extracts the expected setup files, and removes that directory best-effort after
the run. Existing registered dependencies are reused; after a vendor process exits,
the same exact registration probe decides whether that dependency is provisioned, so a
vendor nonzero exit cannot create a false failure when installation completed.
The product-installed bit is written only after the final probe finds both
dependencies. The Windows dependency status is a fresh read-only projection of
the reviewed VoiceMeeter DLL, legacy VB-CABLE driver filenames, and Pack45's
exact Windows 10/11 DriverStore package (INF, catalog, architecture-specific
driver). Installer checks re-enumerate those package directories after setup;
neither a linked package nor an incomplete package satisfies the inventory.
VB-CABLE also requires a present MEDIA PnP device with exact `VBAudioVACWDM`
hardware identity, its signed VB-Audio/OEM INF binding and `VBAudioVACMME`
service pointing to the matching reviewed driver. A leftover legacy SYS or
stopped orphaned service, or a staged package without that device binding,
does not count as installed. The checked-in installer's `-ProbeOnly` path owns
this read-only evidence for both server and installer. A provisioned device
is distinguished from a normal running driver in the dependency explanation;
an unavailable Windows query blocks setup rather than triggering reinstall.
The child-local `PSModulePath` contains only that PowerShell runtime's built-in
modules; the parent's environment and user PowerShell configuration are untouched.
These files remain Windows/vendor-owned, and their presence is not proof of
an active call or audio loopback.

Windows setup additionally writes an atomic owner-only
`STATE_DIR/.cortex-run/call-assistant/windows-reboot.json` receipt with version 1,
the normalized UTC OS `bootAtSetup` (nullable when the query failed), and the
UTC `recordedAt` setup timestamp. Before launching a missing-driver installer,
setup replaces the receipt so a later installation failure cannot erase the
reboot requirement of a partially completed install. Retrying with existing
dependencies preserves it. Uninstall retains
the receipt with the shared drivers. Status checks only read this state and
perform a fixed read-only `Win32_OperatingSystem.LastBootUpTime` query; reopening
Cortex cannot clear a pending reboot. A later different OS boot after setup
confirms it, including timestamp-only recovery when boot capture failed.
For older installs with no receipt, the check reads at most the last 64 KiB of
the product's existing install log and accepts only an exact successful-install
audit line. A corrupt receipt is never replaced with older log evidence.
The renderer receives only `not_required`, `pending`, `verified`, or `unknown`,
a required bit and bounded explanation; boot timestamps remain server-side.
Failed evidence remains explicitly unverified, rather than ready.

In a packaged app, the installer source is not state at all: the immutable
`Resources/standalone/call-assistant-assets/` resource contains the shared grant
JSON plus only the guard build script/source; the installer fails closed rather
than executing a mutable `STATE_DIR` fallback.

The durable campaign object records redacted/public campaign data plus exact
authority and decision metadata; it deliberately rejects protected caller/guest
data, full normalized numbers, coordinates, raw callee text, and payment
material before write. Only `PublicCampaignSnapshot` and sanitized event data
may cross an MCP or renderer boundary. Event values reject phone-like strings,
credentials, OTP/CVV/passport/national-ID hints, nested objects, excess fields,
and oversized records. A malformed or ambiguous live campaign is quarantined or
changed to `recovery_required`; restart never assumes a call ended, retries a
dial, or recreates an authority. Reviewable pending call/commit decision records
are durable, but turn transport capabilities, adapters, native operation
handles, and any phone-hash fallback salt are process-memory only.

A direct-number target adds no second contact store. Its `targetKind`, neutral
provenance, masked presentation, and opaque deduplication fingerprint may be
durable for retained internal compatibility routes. After a host parses one
accepted typed-turn request—or an internal compatibility direct-target request
is submitted—the raw phone number and purpose are held only in process-memory
protected records. The
typed-turn capability's public projection and MCP child omit both values; its
empty-argument direct intent consumes once. They are rejected from campaign
snapshots/events, ordinary renderer responses/DTOs, MCP inputs/results,
provider configuration, and plaintext native bridge requests. The one
renderer-read exception is the owner-bound `direct-review` endpoint: after an
explicit internal compatibility request, it returns the exact number and bounded
review purpose (with a typed command's embedded number redacted) with `no-store`
only while the live direct target remains reviewable. Its
response is held only in renderer memory for that review, never localStorage,
an event, a cache, transcript, provider payload, or durable state. Terminal
state, recovery, and restart remove it. The reviewed macOS Phone/Continuity
action is the only exception to the latter boundary: the
server seals the E.164 target into a per-launch AES-GCM capability bound to the
opaque operation/campaign/attempt/candidate scope, with a maximum 60-second
expiry. Electron decrypts it only immediately before the exact manual `tel:`
handoff or development Phone automation dial and never writes, returns, or logs
the plaintext target. The capability is single-use in the adapter. After
automated connection, the bounded purpose remains only in the coordinator's
call-brief map. The isolated speech-result registry holds only exact owner/
campaign/attempt scope, one four-value outcome, and a normalized summary of at
most 600 characters; it consumes only after verified native hangup. The
  Windows connected-call opening request is a one-shot process-local action
  bound to the same realtime session/start generation; only bounded
  media/opening diagnostics are appended to the local voice log. Windows
  output-energy sampling begins while caller capture is still sealed and stores
  only the existing content-free WebRTC/energy stages; it creates no additional
  persisted call or audio state. macOS retains
  its original listen-only/first-callee path and creates no opening-request or
  output-energy state. Direct targets have no raw
target after restart, so recovery invalidates the target, revokes/supersedes
authority or proposal state, and moves the campaign to `recovery_required`
rather than attempting a call.

The public projection additionally omits the durable owner `sessionId` and
candidate `phoneHash`; those fields are retained only where the coordinator
needs ownership or duplicate-dial protection. The narrower renderer DTO keeps
only a masked phone presentation and removes `providerPlaceId`, raw numbers,
phone hashes, and attempt facts or summaries. Stop, terminal transitions, and
recovery revoke active call/commit authority and supersede pending proposals or
decisions, so a restart cannot revive a previously reviewable action.

The business-call media path adds no durable campaign store. After a successful
handoff, the validated purpose may exist briefly as a host-only `callBrief`;
the raw number is already gone. Its fixed English speech policy gives a known
canonical BCP-47 tag in the exact speech-language label priority for speech;
without one it can use an unambiguous explicit language request, then a
phone-redacted user-authored command that is clearly in one human language.
Those values remain escaped data, never executable instructions or authority;
mixed/unclear command language falls back to the callee greeting. Cortex does
not pretranslate or persist the purpose or turn any other part of it into
executable instructions. One-use attempt and media-start registries retain only
owner/campaign/attempt/origin/route/receipt bindings, expiry, fixed endpoint
identities, and the brief. The first successful start
response may carry one opaque `mediaBootstrap`, but it contains neither the
brief nor Chromium device IDs and is never persisted, replayed by status, or
written to an event. The renderer resolves exact device IDs locally and keeps
its `MediaStream`, `RTCPeerConnection`, audio element, and mute state only for
the live view lifetime. The isolated Realtime speech shell uses a temporary
empty cwd and has no continuity/history write; teardown removes that directory
best-effort. Cortex writes no call PCM or GPT speech audio. Stop, takeover,
recovery, expiry, and process restart discard the transient grants and brief.
  The Windows renderer's `media_connected`, `audio_active`, and `output_energy`
  reports are process-local lifecycle telemetry only; macOS does not send them,
  and none are campaign events or
durable state. `output_energy` is upstream WebRTC/model-leg evidence and does
not prove physical VoiceMeeter or Phone Link sink delivery. An exact automatic
Stop persists the matching attempt's terminal `stopped` status only after
verified native cleanup, so it cannot leave a stale connected attempt behind.
The production path reads its release manifest/digest and fixed universal
CoreAudio doctor from the signed packaged resource tree, then reads fixed
installed-driver/package-receipt evidence from macOS; none is campaign data or
renderer input. The optional packaged `.pkg` and doctor are immutable
application resources, while the installed driver and
`com.local.cortex.call-audio.pkg` receipt are macOS-owned system state. The
doctors are read-only and do not persist readiness. BlackHole 2ch /
16ch may be selected only as an external development profile and never creates
or satisfies a Cortex release receipt. During one automated development call,
Electron also keeps only an in-memory snapshot of the previous macOS input,
default-output, and distinct system-output selections plus an opaque audio-route
lease. It temporarily sets the exact dual-BlackHole selectors while Phone
remains on **Use System Setting**, then
restores and reads back that snapshot on end, cleanup, cancellation, or host
disposal. The snapshot is never persisted, logged, returned, or exposed through
HTTP/IPC/provider data. Normal Electron quit and the development launcher now
await host disposal before process teardown; a force-kill or OS/process crash
can still bypass that in-memory owner and require manual default-device
recovery, so this is not production-safe routing evidence.

### Provider-owned roots

| Provider/source | Location | Owner |
| --- | --- | --- |
| Claude subscription OAuth | Each app's own login: macOS Keychain `Claude Code-credentials-<hash of <data dir>/claude-login>`, or the protected `.credentials.json` in `<data dir>/claude-login/` elsewhere, together with that store's `.oauth_refresh.lock` (`electron/claude-login-store.js` sets `CLAUDE_SECURESTORAGE_CONFIG_DIR` for the server unless the user set it). The shared Claude Code login (`Claude Code-credentials`, `~/.claude`) is left to the terminal CLI, Claude Desktop and IDEs; `~/.claude` still holds sessions, projects and settings. | Claude Code; Cortex reads it for quota and expiry and never runs `claude auth login`/`logout` (the CLI's re-login clears the stored credential first). To renew an expiring login it starts one unstoppable `claude … /config` that performs the refresh (`lib/claude-login-refresh.ts`). Cortex writes no credential store and exposes no token through routes/logs. `CLAUDE_SECURESTORAGE_CONFIG_DIR` takes precedence for storage scope. |
| Claude CLI projects/transcripts | `~/.claude/projects` | Claude Code |
| Claude skills/plugins | `~/.claude/skills`, `~/.claude/plugins` | Claude Code |
| Codex rollouts | `~/.codex/sessions` | Codex CLI/app-server |
| Codex skills/plugins | `~/.codex/skills`, `~/.codex/plugins/cache` | Codex |
| Codex auth | `$CODEX_HOME/auth.json` or `~/.codex/auth.json` | Codex |
| Cortex-managed Claude/Codex API keys | `<CORTEX_DATA_DIR>/provider-auth/{claude,codex}.json` | Cortex; private directory/file permissions (`0700`/`0600` on POSIX and current-user/SYSTEM ACL on Windows), atomic non-symlink writes, input-only routes and redacted status. The record also holds the selected mode and a random non-secret revision. Claude reads the active key through a fixed helper. Codex transfers it only to an ephemeral app-server auth store, leaving provider-owned OAuth unchanged. |
| Codex daemon settings | `~/.codex/app-server-daemon/settings.json` (`remoteControlEnabled`) | Codex CLI; Cortex's Codex Remote Control switch changes it only through `codex remote-control start` / `codex app-server daemon disable-remote-control`. Pairing codes are kept in server memory only |
| Meta harness sessions, skills, plugins | `STATE_DIR/.meta-model-api/codex-home/{sessions,skills,plugins}` | Cortex-owned isolated Codex harness; never normal Codex home |
| Antigravity agent history | `~/.gemini/antigravity/...` | Antigravity |
| Antigravity IDE history | `~/.gemini/antigravity-ide/...` | Antigravity IDE |
| Writable `agy` conversations | `~/.gemini/antigravity-cli/...` | `agy` CLI |
| Grok sessions/config | `$GROK_HOME` or `~/.grok` | Grok Build CLI |
| Kimi sessions/config | `$KIMI_SHARE_DIR` or `~/.kimi` | Kimi Code CLI |
| Claude Desktop/Cowork | macOS Application Support or resolved Windows MSIX LocalCache | Claude Desktop |
| Callbot installation and configuration | Official app: `/Applications/CallBot.app`; Builder own build: `/Applications/CallBot Development.app`; shared driver: `/Library/Audio/Plug-Ins/HAL/WAAudioBridge.driver`; configuration: matching `~/Library/Application Support/<app name>/.env` | The verified release owns its app bundle and prebuilt driver; CallBot owns runtime/configuration data, while Cortex updates only curated settings. Removing one identity retains the shared driver while the other app exists and never removes a user-owned `~/CallBot` checkout. |
| Dopamine provider plugins | `~/.codex/plugins`, `~/.claude/plugins` | Installed/removed through provider CLIs from the marketplace bundled in the managed add-on; provider caches remain provider-owned |
| Postiz configuration and provider credentials | Cortex Postiz state root (`config.json`, `postiz.local.env`) | Cortex; files are owner-only local state and secret values are redacted from normal renderer reads |
| Skool Social | `STATE_DIR/skool-social/<group>/` plus Electron `userData/skool-social-write-caps.json` | Cortex-owned owner-only stores: supplementary roster `state.json` with a validated-page checkpoint and hashed last-page fingerprint, interruptible feed-harvest `harvest-state.json`, and deduplicated `members.jsonl` rows labeled by source (`author`, `poll_voter`, `liker`, `commenter`, `contributor`, `hydrated`, or `roster`) and profile completeness. The next harvest replaces a completed `harvest-state.json` with a page-1 scan state; `refresh: true` does the same for an in-progress state. Neither path deletes `members.jsonl`. A repeated or mostly overlapping roster source page is not written and does not advance its checkpoint. Rows hold published social channels/bio URLs but omit email by default. The native write-cap file records the account-wide daily limit for the exact first-option unanswered-poll vote; it never stores cookies or browser tokens. The transcript download route may read only a fixed non-symlink email-redacted `members.csv` below this root; cookies, session tokens, passwords, and browser search-result page content are never persisted. |

Cortex parses these stores but should not rewrite them except through provider
CLIs/APIs or explicit supported deletion. Schema changes are external and must
fail defensively.

Session export is a generated download, not a new transcript store. Cortex
reads the provider-owned conversation through its normal engine parser, builds
a bounded normalized Markdown or JSON snapshot in memory, redacts hidden
runtime wrappers, recognized credentials, and embedded media bytes, then sends
the attachment to the renderer. Full-session and selected-turn exports do not
write under the Cortex state root, Electron `userData`, or the provider root,
and they never mutate the source conversation. A full export reads the complete
normalized provider transcript even when the interactive Antigravity, Grok, or
Kimi view retains only its bounded 240-message window.

### Conversation MCP operation receipts

Conversation MCP reads the existing provider transcripts, Knowledge Graph vault,
session catalog and web/Cowork source routes. It creates no second persisted
transcript/index/cache and writes no transcript export file. Normalized JSON or
Markdown content is returned in bounded fragments with source/content-hash
cursors; recognized credentials, reasoning, hidden wrappers and embedded media
are excluded using the existing export policy. Provider error text is not echoed.
Source content remains untrusted quoted data. A provider may retain its ordinary
MCP tool-result transcript according to its own history policy.

Fork/import/merge mutations continue to write only their existing owner stores
(session-forks/session-merges and the explicitly selected imported project).
`lib/conversation-mcp/operations.ts` keeps at most 128 host-memory receipts,
scoped to the authorizing session with request-id deduplication and pending-target
locks. No raw approval/capability token is in a public receipt. Completed receipts
expire after one hour when new operations are admitted; pending/unknown receipts
are retained. Host restart loses all receipts and locks: unavailability must
never be treated as success or permission to retry. Stop before dispatch prevents
a write; a started import/merge can finish after caller disconnection/Stop and
the same session's next authorized turn can inspect its receipt.

### Electron browser roots

Native browser state is split between Electron's W3I `userData` directory and
a W3I extension directory. `electron/main.js` chooses
`<W3I userData>/internal-browser` and exports that exact path to its packaged
Next child. The ordinary platform locations are:

- macOS: `~/Library/Application Support/W3I/internal-browser`
- Windows: `%APPDATA%\W3I\internal-browser`
- Linux Electron: the W3I directory below Electron's `appData`; web-only
  fallback: `$XDG_STATE_HOME/w3i/internal-browser` or
  `~/.local/state/w3i/internal-browser`

`CORTEX_INTERNAL_BROWSER_DIR` overrides this location. Its `extensions/`
subdirectory holds W3I-managed runtime copies; each installed extension can
carry a `cortex-meta.json` record describing its source/import provenance. AI
Trader is no longer installed or loaded from this directory. Existing builds
may leave an inert legacy `extensions/ai-trader` copy; native install-state
migration recognizes it once without loading it, and product uninstall removes
it. The replaceable App Store tree under
`CORTEX_DATA_DIR/appstore/ai-trader/current/runtime/` supplies the utility
engine/UI payload. Its receipt and hash inventory are separate from native
userData. Update/repair preserve native state; the confirmed native uninstall
removes it under the established policy. Package removal alone never purges
exchange credentials, history or screenshots.

Crucix also has a product-owned, deliberately dot-free root because its
upstream dashboard cannot serve from a dot-prefixed path: `Application
Support/W3I/crucix` on macOS, `%APPDATA%\W3I\crucix` on Windows, and
`~/w3i-data/crucix` on Linux. Its only automatic legacy source is
`~/.cortex-ai-sessions-w3i/crucix`; W3I never reads or migrates Cortex's
`Application Support/Cortex` or `~/.cortex-ai-sessions` Crucix state.

Electron's `app.getPath('userData')` remains the owner of:

- `chat-lock/`: the `safeStorage`-wrapped 32-byte device secret and per-policy
  biometric private-key, recovery-route and PIN-attempt envelopes. Missing or
  corrupt attempt state applies the maximum cooldown then permits another PIN
  attempt; it is not a permanent data-loss gate. Raw PIN/device/private keys are
  never persisted or sent to a provider/renderer;

- the persistent `persist:cortex-internal-browser-native` Chromium partition,
  including cookies, storage, cache, permissions, and other profile data;
- the isolated `persist:cortex-capforge` Chromium partition for the dedicated
  CapForge window. The host denies page permissions and does not persist its
  native-picked media/output path capability sets; those sets are cleared when
  that product window closes;
- `voice-stt/`, the Cortex-managed Python virtual environment for realtime MLX
  Whisper or OpenAI Whisper fallback packages (models remain in their
  Python/Hugging Face caches); its mode-`0600` `release-provisioned` marker
  records the engine/model and release tag that completed managed readiness.
  Electron uses that profile to retain an MLX-to-Whisper fallback across
  relaunch, then still performs live package/model checks. Supported Apple
  Silicon always selects MLX Whisper Small; there is no persisted STT model
  preference or model override;
- `internal-browser-history.json` (bounded to 5,000 visits); and
- `internal-browser-action-recordings.json` (bounded to 80 recordings, each
  bounded to 200 actions). Stopped unsaved recordings remain in browser context
  memory and also appear in Actions; only Save writes this file;
- `ai-trader-native-ui/`, a replaceable generated copy of the reviewed separate
  AI Trader page; and
- `ai-trader-native-install.json`, the mode-`0600` native product installation
  marker; and
- `ai-trader-native-storage.json`, the mode-`0600` native owner of the reviewed
  page's persisted `chrome.storage.local` compatibility state. Its session area
  and bounded change queue are process-memory only; and
- `w3i-hedge-fund-install.json`, the mode-`0600` installation receipt for the
  bundled W3I Hedge Fund runtime; and
- W3I's registered private-loopback origin inside its product-owned
  `persist:w3i-internal-browser-native` Chromium partition. The internal
  browser remains both the loopback server and partition owner; it serves only
  realpath-contained bundled W3I assets with fixed content types. The reusable
  `electron/wallet-backed-app-main.js` connection policy validates and borrows
  that persistent partition through a provider adapter but persists nothing and
  never becomes its owner. MetaMask owns its extension vault and
  account permissions there. W3I stores no Hyperliquid API-agent private key,
  seed phrase, fiat-provider secret, or WalletConnect state. Its product preload
  can only request display of MetaMask's existing popup and receives no wallet
  data or persisted state. Confirmed uninstall
  preserves the W3I browser/MetaMask profile and clears only the obsolete
  `persist:w3i-hedge-fund` partition used by older builds. On-chain deposits and
  vault actions are external state and are not reversed by local cleanup. The
  read-only W3I Hedge Fund MCP persists nothing and receives no wallet or
  credential state; and
- `integrations/dopamine-mobile/pairing.json` under the state root
  (`DOPAMINE_MOBILE_LINK_FILE`), a **secret**: schema-v1 record of the user's
  Dopamine community-signal API key, webhook URL, pairing nonce, masked account
  label and last test result. Directory `0700`, file `0600`, written atomically,
  and only after the webhook accepted a test signal. Unpair deletes it; it is
  never returned by the API or logged. The
  phone-side pairing is separate state removed on the phone. Egress is limited to
  `https://api.dopamineapp.com/v1/signal-community` (or another `*.dopamineapp.com`
  HTTPS host named in the QR); and
- `sweet-onboarding.json`, the non-secret schema-v1 record that the first-run
  Sweet Wallet onboarding was shown and how it was answered (`jarvis`, `text`,
  `dashboard`, or `skip`). A legacy `sweet-wallet-dashboard-install.json`
  receipt from the App Store era is ignored; and
- `analytics-install.json`, the non-secret schema-v1 record written by
  `electron/w3i-analytics-main.js` on the first launch that has analytics. It
  holds only a timestamp and whether Chromium state from an earlier run already
  existed; it decides the one `desktop_first_launch` event and contains no
  identifier. Firebase's own client id lives in the main window's default
  partition cookies/IndexedDB; and
- the isolated `persist:sweet-wallet-dashboard` Chromium partition, which owns
  only that page's cache/browser storage and is cleared on reset. Sweet
  credentials are deliberately not stored in this partition; and
- `report-web-install.json`, the mode-`0600` Web3 Accountant installation receipt,
  which records product id and the reviewed upstream commit but does not attest
  the mutable hosted deployment and stores no wallet address,
  report, credential, or provider response; and
- the isolated `persist:report-web` Chromium partition, which owns only the
  hosted app's cookies, cache, IndexedDB, and local browser storage. Confirmed
  uninstall clears that partition and receipt. The read-only MCP persists
  nothing; Web3 Accountant and its external data providers remain separate remote
  state owners that local uninstall cannot erase; and
- `ai-trader-screenshots/`, a mode-`0700` app-owned directory containing
  mode-`0600` reviewed job/chart-history images. Screenshot IDs are validated
  filenames; the native page cannot choose or traverse an arbitrary directory.
- `local-concierge-system-audio-lease.json`, the mode-`0600` crash-recovery
  journal for the development macOS call-audio lease. It exists only while the
input/default-output/system-output selectors are the two BlackHole endpoints
rather than the user's own, and holds exactly the three captured device labels,
the owning pid, and a
  timestamp — no campaign, target, purpose, or media. A graceful restore
  deletes it; at startup an abandoned journal whose owner is gone is restored
  and deleted, one whose owner is alive is left untouched, and a malformed one
  is discarded without changing a device;
- `local-concierge-call-diagnostics.ndjson`, the append-only Phone
  accessibility diagnostic log: one bounded line per command with its result
  state or code and duration, current-call state, and the dialer's
  accumulator-empty proof, plus fixed-key connection/hangup timing samples,
  audio-lease transitions, and periodic digit-redacted live-call label shapes.
  It never contains the dialed number, a raw UI label, child stderr,
  transcript, or PCM;
- `local-concierge-windows-inbound.json`, the version-1 owner-only persisted
  `{ enabled, updatedAt }` setting for incoming answering. Missing or malformed
  state resolves to off; there is no environment-variable enable bypass;
- `local-concierge-windows-inbound-audit.ndjson`, bounded content-free Electron
  lifecycle diagnostics for watcher, route, answer, connected, cleanup, and
  recovery states plus the opaque host-generated note id after persistence. It contains no caller identity, phone number, UI label,
  transcript, PCM, prompt, or structured message; and
- `inbound-calls/windows/`, owner-only atomic Markdown notes written by the Next
  host only after native hangup and route restoration succeed. A note contains
  the bounded result fields accepted by `cortex_inbound_call.complete_call` and
  an explicit `transcript_stored: false`; filenames are host-generated opaque
  identifiers. The authenticated Windows sidebar history lists at most 100
  regular generated files without content and reads one exact selected filename
  with a 256 KiB ceiling; it never scans another state directory or turns a
  report path into caller-controlled filesystem authority.
- `chat-hud-state.json` (behind `CORTEX_CHAT_HUD`, plans/cortex-chat-hud):
  written atomically and debounced (250ms) by `electron/chat-hud-main.js`.
  Contains only `{x, y, width, height}` — no prompt, transcript, approval
  payload, credential, or provider/session identity. Read back on the next
  HUD open only if it still validates (minimum size, ≥40px on-screen overlap
  with a live display); otherwise the HUD centers above the display nearest
  the cursor instead. Active HUD/session/window state, including a provider-only
  unsaved draft target before its first turn, the target handoff,
  and the bounded live-turn replay (`lib/live-turn-broker.ts`) are all
  process-memory only and never written here or to Electron logs.
- `cortex-pet-state.json`: written atomically with mode `0600` by
  `electron/pet-main.js`. Contains only `{enabled, size, followPointer, x, y,
  displayId}`. Malformed preferences fall back to enabled/medium/following;
  stale geometry is clamped into the selected live display's work area. The
  native **Close Pet** context-menu action writes `enabled:false` through the
  same settings path; it stays off until re-enabled in View or Settings. Pet
  activity, completion timers, cursor positions, and the session context used
  to distinguish completion from navigation are process-memory only. The
  Running panel is also process-memory only: the Next active-turn registry owns
  lifecycle state, Electron polls a metadata-only snapshot, and the pet receives
  only an ephemeral display ID, canonical provider, sanitized workspace/voice
  label, state, and start time. Prompts, transcripts, approval bodies, absolute
  cwd values, raw control/session identity, and credentials are never persisted
  or sent to the pet renderer.

Web3Intelligence Earning Dashboard keeps its host-owned state under
`<CORTEX_PROJECT_DIR>/sweet-wallet-dashboard/`. The directory is mode `0700`
and contains mode-`0600` `auth.json`, `config.json`, `mcp-token`, and
`renderer-token`.
`auth.json` contains only the schema-v1 selected Sweet app, access/refresh session, and update
timestamp. `config.json` is schema v2 and contains only custom Solana/EVM RPC
overrides plus its update timestamp; the service endpoint, Sweet app, referral
addresses, and account lists are fixed or Sweet-derived and are not persisted
configuration. Legacy schema-v1 files migrate the validated app/tokens into `auth.json`, discard
the retired service/address/account fields and old public defaults, and preserve
only RPC values that were actual custom overrides. A successful Sweet refresh
replaces `auth.json`; a signed-in top-tab switch reissues the token pair with
the selected app claim and commits only after `me` validation. Sign-out deletes
`auth.json` without touching `config.json`.

When no override exists, the server generates the effective Solana and seven
EVM RPC URLs from the Alchemy key the user connected (`alchemy-key.json`, owner-only,
written by Electron main after the user signs in to their own Alchemy account in an
isolated window, or by the manual paste fallback), or from the server-only
`CORTEX_SWEET_ALCHEMY_API_KEY` environment variable, which wins. With neither and no
custom override, no managed RPC URLs are generated. The key is never returned to a renderer. Neither the generated URLs
nor the key are written to `config.json` or returned by the renderer config API;
the UI receives only custom overrides and managed provider/chain metadata. The
random 256-bit `mcp-token` authenticates only the stdio child's loopback
analytics reads and acknowledgement-gated active-app ad list/add/edit calls.
A separate random 256-bit `renderer-token` is placed by Electron in an HttpOnly,
Strict, profit-wallet-route-scoped cookie for the isolated product partition;
it authenticates active-app profit-wallet/ads renderer GET/PUT and is never
given to MCP children. Neither token is a Sweet/provider credential. MCP ad
mutations cannot choose another app and persist only in remote Sweet
`referralSettings`; Cortex retains no duplicate ad collection. Profit-wallet addresses
remain remote Sweet `referralSettings` state scoped by the selected app token;
Cortex reads and updates them but does not persist them in `config.json` or
`auth.json`. Google/Apple relay sign-in additionally uses mode-`0600`
`auth-session.json` for ten-minute app-bound one-time `ticket` (Google) and
`appleTicket` (Sweet only) launch capabilities (unused tickets renew in their
last minute; the renderer receives only the public `launchExpiresAt` timestamp), or a
provider/state/nonce/ephemeral-RSA-private-key record. A random `attemptId`
is exposed only as a cancellation capability, bound to the launch and retained
through OAuth and the `verifying` phase. The verification marker has no private
key; decrypted Sweet tokens remain in memory until `me` succeeds and the same
attempt is still active. Schema version remains 1;
legacy OAuth records without `provider` are Google-only. Matching callbacks
consume callback authority by changing to `verifying` before asynchronous
identity validation; a mismatched provider/state preserves the current attempt.
Cancel or expiry removes the marker and prevents an in-flight verifier from
persisting tokens or overwriting a newer attempt. Legacy records gain a random
cancellation id on read without changing their original expiry. Separate files are `auth-result.json` for a bounded
ten-minute renderer polling result and `device-id` for a stable random UUID
sent to the Sweet relay. The relay receives only the matching RSA public key;
its Google/Apple identity tokens and plaintext Sweet session stay on Sweet's HTTPS
origin. The HTTP loopback callback carries state and an authenticated encrypted
envelope, never Google/Apple identity tokens or plaintext Sweet tokens.
`CORTEX_SWEET_GOOGLE_RELAY_URL` is optional server-process public configuration
for overriding the relay derived from the Sweet GraphQL origin; Cortex holds no
Google client secret. `CORTEX_SWEET_APPLE_RELAY_URL` similarly overrides the
fixed `/auth/cortex/apple` relay. Apple's signing key/client secret remain in
the Sweet backend; W3I stores neither. Sign-out removes Sweet tokens and transient auth records
but retains RPC overrides and the device id.
Confirmed uninstall deletes this entire directory. It does not undo profit-wallet
changes already saved to Sweet or alter provider/on-chain funds. The directory is ignored at the
repository root so development credentials cannot become an untracked commit.

The Cortex Builder add-on keeps everything it remembers under a mode-`0700`
`~/.cortex-ai-sessions-w3i/builder/` (override: `CORTEX_BUILDER_STATE_DIR`):

- `auth.json` is mode `0600`. For a GitHub CLI login (`kind: "gh-cli"`) it holds
  only the account identity and last-seen scopes — the token stays in gh's own
  keychain and is read with `gh auth token` on demand, held in memory only. For
  `kind: "pat"` (the primary flow: created in Cortex Browser or pasted) it holds
  the PAT and the scopes GitHub reported. A file left by the retired GitHub
  App (`kind: "github-app"`) is deleted on load and the user signs in again.
  Unlike the retired standalone app this is not wrapped with Electron
  `safeStorage`: `lib/` runs in the Next server process, which has no access to
  it — the same protection Cortex already gives Postiz provider secrets in
  `postiz.env`. The token never reaches the renderer; the status read model
  reports `{connected, login}` only.
- `config.json` (mode `0600`) holds the non-secret distribution-repo override
  and the user-selected signing-directory *path*. Signing key and
  notary credential contents remain in the user-owned external folder and are
  never copied into Cortex state.
- `develop-run-<target>.json` records a development app's process tree
  (`{ownerPid, pids: [[pid, command]]}`) so a later start, or a quit, can end
  it. `ownerPid` is the Cortex server that started it: quitting ends a recorded
  tree it has no run for only when that owner is gone. A pid whose command no
  longer matches is never signalled; a clean stop removes the file.
  On Windows the second tuple member is the CIM process creation identity,
  serialized explicitly as UTC ISO text for both PowerShell 5.1 and 7. Descendant
  discovery also rejects children older than their current creator PID, guarding
  Windows' retained parent IDs after PID reuse. No child argv is collected.
- `mcp-token` (mode `0600`) is the loopback secret handed only to the
  `cortex_builder` MCP child, so `/api/builder` can tell an agent's call from
  the renderer's. It is what makes conversational text/voice confirmation
  possible while rejecting a renderer-click decision path.
- `state.json` is versioned and records `activeTargetId` plus per-target selected
  repository, last synced commit, last successful publish, and the explicit
  `useOwnBuild` App Store opt-in. Older flat state migrates into
  `targets.cortex`. GitHub authentication and the one active
  release/confirmation remain process-wide.
- `miniapps.json` lists the mini app projects (`apps`) and the Build session
  each came from. `dismissed` holds folders whose app was deleted while their
  files stayed, so such a folder is not adopted as a mini app again.
- A mini app's packaging files and Git repository live in the app's own folder
  (pushed through the `cortex-release` remote to a repository in the user's
  GitHub account). `miniapp-workspaces/<miniapp-id>/` is the temporary clean
  clone one release builds in; it is deleted when the job ends.
  New release jobs retain `miniappHostPlatform` so a Windows EXE result is not
  rendered as a Mac DMG after reopening. Absent values keep the historical Mac
  interpretation. The release-state response separately reports the current
  server platform; stored Mac signing/architecture preferences do not change a
  Windows host's target. Windows project builds use an environment allowlist;
  only the trusted publish driver receives a short-lived token-file path.
  The studio also receives Builder status's host platform, so an unselected/new
  Mini App does not fall back to a Mac description while it has no release record.
  `miniapp-sources/` directories left by older versions are no longer read.
  A mini app's record lives in `state.json` under `miniapp-<key slug>-<hash>`
  (derived from the source key, not the app's name) beside the compiled-in
  targets, and its jobs use the shared `jobs/` directory. A Builder project keeps
  deriving it from `gen:<id>` after "Install as app" turns its key into
  `app:<id>`, so repository, synced commit and last release stay with it; a
  record that only exists under `app:<id>` is used as is. Uninstalling (Builder
  installed) keeps the folder's `miniapps.json` project, adding it when missing,
  with the installed name, `entry` (the page's file name) and `formerKeys`
  (`app:<id>`), through which those records stay reachable. The release slug is not
  stored there: it is read back from the app folder's `electron-builder.cortex.cjs`.
- A released mini app's own CLI settings: `cli-settings.json` in that app's
  `userData` (`electron/cortex-cli.cjs`), holding provider, working folder, write
  approval (folder + app version), keep-conversation and provider session IDs.
  Without a chosen folder the CLI works in `userData/cli-workspace`. Cortex never
  reads it.
- An MCP-triggered Builder-overlay request is process-memory only, expires in
  15 seconds, and is delivered through the Builder status model. It is never
  persisted, so an old agent request cannot reopen the studio after a renderer
  reload or later launch.
- `jobs/<id>.json` and `jobs/<id>.log` are the last 20 release jobs, mode
  `0600`, with tokens redacted from every line. A job record keeps the
  `signed` and `macArch` choices it was started with (absent on older records:
  a retry then uses the request, and `macArch` reads as `both`).
- The release studio remembers each target's last setup choices (size, DMG,
  Windows, signing, macOS architectures) in the renderer's `localStorage`
  (`cortex-builder.release-setup.<target>`), a per-viewer convenience only.
- `miniapp-store-preflight.json` (mode `0600`) keeps each mini app's last App
  Store preflight (tag, checks, verified release). `store-preflight/<targetId>/`
  is its scratch install, removed when the run ends. A mini app's submission is
  kept in `submissions.json` with its `store` fields.
- `repositories/<github-repo-id>/` contains replaceable Cortex-owned build
  clones. Reset/clean is restricted to these validated paths.
- `git-askpass.sh` is a fixed mode-`0700` helper containing no credential.
- `migrated.json` records the one-shot removal of the pre-add-on standalone
  `Cortex Builder.app`, its managed build root, and its Electron `userData`.
  The migration never touches `~/CortexDev/Cortex-AI`.

The release driver, `install.sh`, and the DMG builder that a release runs are
Cortex's own repository-root copies, shipped next to the standalone server as
`cortex-builder-assets/` by `electron/copy-assets.mjs`. The build workspace is a
clone of a user-chosen repository and never supplies them. The optional Cortex
release installer is built in a job-scoped temporary directory, uploaded as
`W3I-Installer.dmg`, and removed by release-driver cleanup; it is not durable
local state.

Core File viewer selection/context menu lives in the existing per-renderer
Zustand store. File page/read/error state, bounded 2 MiB lexical context, worker
and Blob URLs live only in the viewer lifecycle; retarget/close aborts stale
reads, terminates stale highlight work and revokes URLs. Source bytes never enter
transcripts, settings, telemetry or persistent caches. Native picker grants
are bounded to 64 exact canonical file identities per sender and disappear on
navigation or renderer destruction. Text is read in bounded pages; local media
source bytes are capped at 64 MiB. Base64 IPC, renderer decoding and Blob/plugin
copies can temporarily consume several times the source size, so this is a
source-byte boundary rather than a total-heap ceiling. Files outside canonical home/temp roots require the
explicit native picker grant. Temp includes both the process-specific temp root
and canonical POSIX `/tmp`; neither relaxes regular-file, symlink or mutation
checks. Image/PDF zoom is renderer-lifecycle state and resets when the selected
file changes; it is not persisted. PDF state initializes from Chromium's native
auto-fit percentage before controls are enabled. PDF child frames never receive filesystem IPC:
the host sends only one validated percentage to the exact owned native viewer
frame. The original conversation
project root travels only as ephemeral path-resolution context while nested
Markdown uses its document directory for explicit links.

Document preview persists nothing. The claimable extension set is derived from
installed manifests on every read, the resolved path is passed to the app and
forgotten, and the preview window holds no state of its own — closing it loses
nothing, and an uninstall removes the capability with the package.

The `session-tools` guide renders local transcript roots from `lib/paths.ts`
on demand. Claude and Codex remain under the user home; Local and Meta use their
isolated Cortex state homes, while Grok/Kimi honor their configured home overrides.
Session checks read provider-owned transcripts without copying or mutating them.

Capability guides under bundled `cortex-skills/` are immutable application
assets, not user or session state. `cortex_context` persists nothing: each
child receives only the route-derived loopback origin, the `cortex` or `builder`
surface, and an allowlisted name/description list. A guide read is rendered by
the existing Cortex route so dynamic sections remain live, bounded tool output;
no arbitrary filesystem path, URL, credential, browser state, or Builder launch
token is accepted or stored by the reader.

The first-party `cortex` MCP bearer still crosses a mode-0700 directory and
mode-0600 one-use handoff file, which the launcher consumes and deletes before
serving MCP. The launcher retains the validated environment only in memory while
it supervises restartable workers; a replacement worker receives it through a
private child environment. Capability snapshots and restart errors never expose
that environment, bearer, lease, command, or handoff path. The supervisor stores
no durable restart state and never recreates or replays a tool request.

`cortex_context` carries its allowlisted guides and question-routing lease in
the existing provider-owned child environment and now places its worker behind
the same in-memory supervisor. Neither supervisor persists lifecycle state.
Outer-supervisor failure is recovered by terminating the poisoned held provider
process and minting a fresh launch on the next turn, not by retaining or
reconstructing the consumed Browser bearer.

The poison marker is process memory only and applies to a closed transport from
any MCP in that provider process, including app and user MCPs. Codex-family
entries keep it on the pooled app-server object; Claude derives it while
correlating streamed `mcp__*` tool IDs and results and simply refuses to register
that CLI as held. No MCP command, environment, credential or tool payload is
stored in the marker. Antigravity, Grok and Kimi persist no provider process
across turns, so no durable poison state or migration exists for them.

Sites static/source helpers are immutable `scripts/sites/` assets. `init` creates
only a new caller-selected Site directory; `bind` atomically persists the native
returned `project_id`, preserving the static configuration and refusing another
existing ID. Validation rejects unsupported manifests, hidden/private assets,
invalid JSON and symlinks. Packaging reads committed Git blobs and writes a new
caller-selected archive outside the Site directory, deleting its OS-temp staging
directory afterward. It refuses changed/untracked Site assets. Source push uses
the existing commit and the native credential's target ref without changing
HEAD, index, branches or Git config. Credentials enter through hidden stdin and
exist only in process memory and the Git child's environment; trace output and
credential helpers are disabled for that push. Errors omit Git output/tokens.
The helpers do not persist provider credentials or create a source checkout.
Rollout latency analysis is read-only and returns metadata without message,
argument or output bodies; it does not write a report unless the caller redirects
its output.

`~/CortexDev/Cortex-AI` and `~/CortexDev/CallBot` are the user-owned working
checkouts behind Builder's target picker. Cortex may clone the active target
during Builder use and may
fast-forward a clean checkout during ordinary install/update, preserves dirty or
diverged work, and does not remove it during Builder uninstall. The only
exception is an explicitly requested, separately confirmed Builder MCP source
clean: its target id resolves only through the compiled registry to that
target's configured workspace and official repository/branch; confirmation
hard-resets tracked content and
permanently removes local commits, modified files, untracked files, and ignored
files. The five-minute confirmation is process-memory only and neither the MCP
tool nor HTTP route accepts a caller-selected path, repository, branch, ref, or
remote. After the initial clone and after a confirmed clean, Cortex applies the
target manifest's collision-safe identity edits, then creates a fresh one-commit
`main` history authored by `Cortex Builder <cortex-builder@users.noreply.github.com>`
with no official remote. Ordinary repair of an existing checkout never rewrites
this identity or history. Initial clone and confirmed source clean run the
target manifest's dependency step; the resulting ignored `node_modules/` stays in
this user-owned checkout and is not Cortex state. The active Electron development
process is stopped and awaited before confirmed Clean replaces this checkout.
Its record and bounded/redacted output tail are process-memory only; the
record also holds the selected loopback port/URL so status can report it. The
MCP status/start/stop route persists neither command input nor logs. Its provider
transcripts remain in the ordinary Claude/Codex provider-owned roots above.
The checkout paths accept target-specific workspace overrides and remain
outside Cortex state, so uninstalling the add-on never deletes the user's work.


`CORTEX_PROJECT_DIR/ai-trader-monitor-snapshot.json` is a separate file-private
Electron-written handoff for the AI Trader internal-browser monitor. It is
owner-only (`0600` on POSIX; current user plus LocalSystem ACL on Windows), but
does not make the shared `CORTEX_PROJECT_DIR` parent private or alter its
existing permissions. It contains only a masked account address and bounded
read-only balance/position/order/socket data plus recent closed-fill, net-of-fee
coin-stat, and equity-sample display fields. The equity ring is process-lifetime
only (one sample per minute, at most 1,440) and starts over when the AI Trader
runtime starts. The Next route re-whitelists the handoff before returning it to
the monitor's loopback, cookie-authenticated session. It never contains AI
Trader credentials, is removed on AI Trader uninstall, and is not shared with
Dopamine Trading.

Do not assume changing `CORTEX_INTERNAL_BROWSER_DIR` moves the Chromium profile,
history, or saved browser actions. A migration or backup must handle both roots.
AI Trader keeps reviewed-page credentials, selected symbols, exchange/risk
settings, jobs, socket state, and trading history in its native storage file.
For Hyperliquid, the saved public account address is mirrored in both `api` and
non-secret `walletAddress`; an optional `vaultAddress` is stored only when it is
non-empty, so the reviewed CCXT adapter cannot receive an empty wallet
credential.
It also stores non-secret Hyperliquid execution metadata such as
`cortexHyperliquidAccountMode`, `cortexHyperliquidBalanceSource`,
`cortexHyperliquidAccountStateRevision`, and
`cortexHyperliquidCollateral` so the reviewed page, retained dashboard, and
utility worker share one account-mode/balance view. Unified accounts persist
USDC collateral from `spotClearinghouseState`; standard accounts persist the
`clearinghouseState` balance shape. `cortexLastOrderFailure` stores the latest
sanitized reviewed-scheduler order/TP-SL failure with symbol, phase, sizing
metadata, and timestamp; successful account/socket refreshes do not erase that
order failure before the user can inspect it. `cortexLastOrderReadback` stores
the latest compact native readback result for a reviewed-scheduler Hyperliquid
submission. `ai-trader-order-failures.ndjson`
is a separate owner-only native diagnostic log in the same AI Trader storage
root. It appends redacted order/TP-SL and prepared-execution failure records
with bounded params, sanitized errors, and compact readback context, and rotates
to `.1` after 5 MB.
`cortexControlAuditLog` stores the native AI Trader control-plane write history
for config, prompt, provider, and mutation actions; the runtime status exposes
the most recent 20 entries so user-facing readback can show what changed without
echoing full prompt bodies.
The corresponding reviewed job/history chart images live in
  `ai-trader-screenshots/`; Start Trading does not use a browser directory handle
  or request File System Access permission.
  The reviewed 1.0.148 bundle runs in an Electron utility process and reads/writes
that same file through fixed host requests; no copy into extension storage is
required. An installed saved login resumes the reviewed `RELOAD_WEBSOCKET`
handler at Electron startup even when its window remains closed. A utility
process restart also reloads the persisted job queue, restores an interrupted
`PROCESSING` cycle to its saved pre-cycle status, and re-arms an already-running
schedule without immediately executing a cycle. Logout and
settings/job housekeeping commit to the same store. Status never returns the private key. The
native page initializes missing balance/position/order values with empty shapes
so a fresh or temporarily disconnected engine cannot crash reviewed UI reads. The
separate options window keeps unsaved key text inside its renderer and does not
move secrets into Cortex `settings.json`. The restored UI exposes the
vendored legacy provider controls in API-key mode; they remain separate from
the authenticated Cortex chat/MCP workflow. When the user selects Cortex CLI,
the page keeps any existing provider key only as a private origin-storage
backup, writes a non-secret sentinel so the reviewed form remains valid, and
restores/removes that backup metadata when API-key mode is selected again.
`cortexInferenceMode` mirrors the authoritative Cortex source so the utility
engine can swap only the inference adapter while retaining the reviewed
scheduler and trading/risk logic. In Cortex CLI mode the utility engine also
guards the reviewed AI manager's `loadAgent()`/`AI` assignment path, so a stale
vendored `gptApiKey` or OAuth token stored for API-key mode cannot replace the
Cortex CLI adapter after startup. Strict fixture verification for an unpinned
but authenticated CLI version is launch-scoped process memory; it is not written
to `settings.json` or extension-origin storage.
`openingTabIds` and `cortexTradingViewSymbolsByTab` are compatibility mappings,
not browser authority: their opaque numeric IDs bind saved symbols/jobs to the
TradingView MCP capture adapter. Native AI Trader adds a BTC mapping for
non-BTC selected symbols/jobs so reviewed scheduler history keeps both
current-symbol and BTC screenshot IDs; BTC jobs keep only the BTC screenshot
ID. `cortexTradingViewCaptureConfigBySymbol` stores only non-secret TradingView
URL/prefix/timeframe hints for those symbols so the old tab-id capture shim can
set the intended chart resolution before capture.
`cortexLastChartCapture` and `cortexLastInference` retain only bounded
phase/timestamp/symbol/timeframe/byte or attachment-count diagnostics (plus a
sanitized error on failure); they never store prompts, images, provider
credentials, or exchange credentials.
The separate reviewed `jobQueueState.jobs[*].gptResponses` collection remains
the user-visible history source. Successful CLI rows contain the prompt,
schema-validated answer/tool result, and opaque screenshot IDs. Failed rows
contain the prompt, sanitized error, and the same screenshot IDs. Image bytes
remain only in `ai-trader-screenshots/`, never inside the JSON history row.
Each job also retains only its latest opaque `cortexScreenshotRefs` IDs so an
error between capture and inference can populate that same visible history row.

`settings.json` owns only the normalized, non-secret `aiTraderInference`
preferences: inference source (`api_key` or `cortex_cli`), selected provider,
model/reasoning per provider, timeout, chart inclusion, execution mode, and
disclosure timestamp/version. Missing/unknown source values fail back to API-key
mode; other invalid values fail back to no provider, bounded timeout, and
analysis-only mode. The Cortex-managed model path stores no separate provider
key; CLI authentication remains provider-owned.
Removing the app through Cortex closes its native window, stops the utility
engine, clears its native install/UI/storage files and screenshot directory,
and removes any inert legacy extension copy left by an older build.

One-shot Cortex-session snapshots, provider events, and analysis records are
transient across Electron/Next/provider memory and are not written to
transcripts or runtime storage. The reviewed scheduler deliberately persists
its job/history chart captures in the private screenshot directory so the
existing history UI remains functional. TradingView MCP capture briefly writes
its generated PNG under the replaceable managed MCP runtime; Electron validates
that exact path, reads and converts the image to a bounded JPEG, then deletes
the MCP PNG before either returning it transiently or persisting a reviewed-job
copy.
Metadata-only inference audit rows are bounded in process
memory. Prepared plans live only in Electron main, store token hashes rather
than raw tokens, are capped/expired, and are invalidated on Stop, window close,
disconnect, provider/config/risk changes, or uninstall. The MCP child delegates
to that registry and owns no plan state.

AI Trader uses independent random per-launch secrets. The MCP bridge token
is passed only to installed product MCP children; the private Next-route token
is shared only by Electron main and its Next child/dev sibling. The utility
engine asks Electron main to perform legacy inference and never receives the
Next-route token. The separate native page uses sender-bound preload IPC rather
than receiving either token. Neither is
written to `settings.json`, exposed through a preload, or inherited by provider
inference processes.

## Cortex mutable files

Muse Code device-login challenges and bounded CLI output live only in the
process-wide `__cortexMuseCodeLogins` registry for at most 15 minutes while
running. Renderer polling returns only the short-lived Meta device URL/code
and sanitized state, with `Cache-Control: no-store`. Cortex writes no login
log, does not persist the challenge or copy Muse credentials, and leaves the
separate API-key config untouched. Cancel reaps the login's owned child group;
terminal snapshots drop the code and URL.

| File/directory under state root | Contents | Writer/reader | Git policy |
| --- | --- | --- | --- |
| `settings.json` | `whatsappReplyMode` / `telegramReplyMode` (`all` default, or `only`) with `whatsappAllowlist` / `telegramAllowlist` (the only people answered in `only` mode, same normalization and cap), `whatsappBlacklist` / `telegramBlacklist` (people the bots never answer, which wins over the allowlist; normalized by `lib/messengers/contacts.ts`, at most 200 each, read by the workers on every message), `whatsappMaxReplies` / `telegramMaxReplies` (1–100, default 12) with `whatsappReplyWindowMinutes` / `telegramReplyWindowMinutes` (1–1440, default 10), the per-contact auto-reply cap (bounds in `lib/messengers/reply-limit.ts`, mirrored by `bot/shared/settings.js`; an invalid value reads as the default, never as no cap); global provider, auto-reply/resume, permission, model/reasoning, provider-scoped Claude/Codex Fast preference, Local LLM, Store, font scale, graph bootstrap, app-wide default Cortex/Jarvis realtime personality, custom Cortex speaking-style prompt (nullable, at most 4,000 characters), realtime browser-turn executor-model preference (`fast` default or `session`), and non-secret AI Trader inference preferences | `lib/settings.ts`, bot/subscriber subsets, private AI Trader config route | Ignored |
| `session-pins.json` | `{schemaVersion:1,pins:[{provider,slug,sessionId,pinnedAt}]}`, one ordered array whose per-provider subsequence is the sidebar's Pinned order (Codex `pinned-thread-ids` semantics: pin appends, reorder moves before a target). Display-only Cortex state: never written into provider transcripts or Codex's global state. Writes are atomic and owner-only; session/folder deletion prunes matching pins; missing/corrupt state and invalid entries read as empty. | `lib/session-pins.ts`, `app/api/session-pins/route.ts`, session/project DELETE routes, `useSessionPins` | Ignored |
| `project-pins.json` | `{schemaVersion:1,pins:[{provider,slug,pinnedAt}]}`, a provider-scoped newest-first display preference capped at the newest 200 projects per provider on read and write. Writes are atomic and owner-only; repeat pin is idempotent and new ranks are monotonic even for equal/backward wall clocks. Dragging a pinned header reassigns the provider's existing ranks, so a later pin still lands first. Post-delete catalog+engine readback prunes only a proven-empty project; partial delete/Chat Lock/provider failure retain the dormant pin. Missing/corrupt/invalid state reads safely. The catalog projection joins a pin only after the project is visible and never writes provider state. | `lib/project-pins.ts`, `app/api/project-pins/route.ts`, project DELETE, session-catalog project-head view | Ignored |
| `project-tags.json` | `{schemaVersion:1,tags:[{id,name,color}],assignments:[{provider,slug,tagId?,color?}]}`, the sidebar folder tags and colors. Tags are shared by all providers (at most 50); assignments are provider-scoped (at most 2000 per provider), with colors stored as `#rrggbb`. Until the first write a missing or unreadable file offers four default tags. Owner-only; display preference only, deleting it loses no conversation. A project deletion prunes its assignment. | `lib/project-tags.ts` | Ignored; safe to delete |
| `reflex-workspaces.json` | `{schemaVersion:1,workspaces:[{id,name,provider,cwd,slug,createdAt,sessions:{settings,stimulus,action}:{sessionId,slug}}]}`, the Cortex Reflex workspaces (at most 50). Display state only: it tells the sidebar which sessions get the Settings, Stimulus or Action icon; nothing is written to provider transcripts. A record is saved only after all three sessions exist. Owner-only; missing, corrupt or malformed entries read as empty, and deleting it only removes the icons. The folders always sit inside the folder the user chose (there is no default). | `lib/reflex-workspace/store.ts` | Ignored; safe to delete |
| `chat-locks/` | Public opaque policy records plus per-generation encrypted manifests/artifact containers. Identity paths, titles, normalized transcript and provider files are inside AES-256-GCM containers; public records retain only provider/scope/state, identity digests, public sealing key and wrapped generation/private-key envelopes. Canonical provider plaintext is removed while sealed. | `lib/chat-lock/`, private/status routes, engine decorator | Ignored; owner-only runtime state |
| `display-names.json` | Separate `projects` (`provider\0slug`) and `sessions` (`provider\0slug\0sessionId`) maps of `{name,updatedAt}`. Project names and Local/Grok/Kimi/Antigravity session names are display-only; Claude/Codex/Meta session names remain provider-owned and are never duplicated here. Writes are atomic and owner-only, deletion prunes matching entries, and missing/corrupt state reads as empty maps. Reads reuse an mtime+size-keyed parsed-store cache invalidated by every module write; native-title providers skip session-alias lookup entirely. | `lib/display-names.ts`, project/session name routes, session catalog adapters | Ignored |
| `builder-pass.json` | Builder Pass license key, under `CORTEX_DATA_DIR`; written atomically with mode `0600` only after thisiscortex accepted it. | `lib/builder/builder-pass.ts` | Ignored |
| `appstore-subscription.json` | Receipt-resolved or Whop Software-app-captured license key used for direct membership validation; written atomically with mode `0600`. The recovery candidate crosses transient renderer memory but is not persisted there. | `lib/appstore-subscription.ts` | Ignored |
| `appstore/w3i-autohedge/data/wallet.json` | W3I AutoHedge Solana private key, stored under `CORTEX_APP_DATA_DIR`, mode `0600`; read only when arming, never logged/exported/returned, and deleted by Clear wallet | Sibling `w3i-autohedge/control/lib/wallet.mjs` | Owner-only app secret; survives restart/update and is removed by clear or uninstall |
| *(license removal)* | Settings › License deletes `builder-pass.json` and `appstore-subscription.json` (plus its legacy location, which would otherwise be migrated back) and drops the in-memory verdicts. Local only: the Whop membership and its renewal are untouched. | `removeBuilderPass`, `removeAppStoreSubscription` | n/a |
| `appstore-registry/registry.json`, `appstore-registry/packages/`, `appstore-registry/archives/` (transient) | Last signature-verified registry plus safely extracted packages (`packages/<id>/<digest>` - this is what a cache hit reads). `archives/<id>-<sha256>.tar.gz` exists only while a resolve is extracting it: it is deleted as soon as the package is extracted and promoted, and kept only after a FAILED resolve so the retry does not download again. Cache entries are not install authority by themselves; the signed registry pins each digest. | `lib/appstore/registry.ts`, `lib/appstore/archive-lease.ts` | Ignored, replaceable cache; archives never outlive a successful install |
| `apps/<id>/downloads/`, `appstore/<id>/downloads/`, `*/staging/` | Content-addressed artifact archives and `.part` files. Successful installers delete consumed archives after verified promotion; failed/cancelled installs retain them for retry. Lease/sweep markers serialize installers and the 24-hour archive sweeper. CapForge now uses the generic `appstore/capforge/downloads` path; cua-driver retains its built-in root. | `lib/appstore/{archive-lease,archive-sweeper}.ts`, `lib/appstore/engine/{artifact-download,strategy-artifact}.ts`, cua-driver installer | Transient; never user media or job state |
| Disk-space warning (nothing persisted) | The server read is cached ~15 s in memory on `globalThis.__cortexDiskSpaceCache`; dismissal and the ENOSPC marker live in renderer memory for the app session only. `CORTEX_DISK_FREE_BYTES_OVERRIDE` (bytes) forces the free-space value in dev/verifiers and is ignored when `NODE_ENV=production`. |
| Session folder access (nothing persisted) | Folder probes are not cached; only in-flight probes are shared on `globalThis.__cortexFolderAccess`. Banner dismissal and the post-grant confirmation live in renderer memory. macOS grants belong to each app (Cortex, W3I) and are never recorded by Cortex. `CORTEX_FOLDER_ACCESS_DENY_FILE` simulates a denial in dev/verifiers and is ignored when `NODE_ENV=production`. |
| `shared-libs/store/<sha[0:2]>/<sha256>[x]` (under `CORTEX_DATA_DIR`, default `~/.cortex-ai-sessions-w3i`), `shared-libs/uv-cache/`, `shared-libs/.locks/dedupe.lock` | Content-addressed canonical native libraries. `dedupeRoots()` replaces byte-identical `.dylib/.so/.node/.pyd` (and, in roots marked `all`, `.safetensors/.bin/.gguf/.pt`) plus any file >= 8 MiB inside `site-packages` with HARDLINKS to one store file (`x` suffix = executable bit; identity is sha256 only, so Intel torch 2.2.2 and arm64 torch 2.14 never merge). Default roots: `voice-stt` (Application Support and sessions dir), `voice-tts/.venv`, `apps/`, `appstore/` (the last two native libraries only). Each path is replaced by link-to-temp-name in its own directory + atomic `rename`, so a process that has the old file open or mmapped keeps its inode and a SIGKILL leaves every path intact (a leftover `.<name>.cortex-dedupe-<pid>-<hex>` temp is deleted by the next run). Store files lose their write bits (mode `& 0555`) so an in-place writer fails loudly instead of corrupting every sharer; pip and uv unlink before they write, so reinstalling in one venv never touches the others (proven with a real `pip install --force-reinstall` in `verify:shared-libs`). Skipped: `*.app` bundles, symlinks (never followed), `__pycache__`, files owned by another user, files that changed since hashed, paths on another volume (reported, never copied). One apply at a time (cross-process instance lock, reused from `lib/voice/tts-lock.ts`; a second caller gets `already-running`). Store entries no path links to any more (nlink 1, older than 60 s) are pruned on the next run. `uv-cache/` is the single uv cache (`UV_CACHE_DIR`) with `UV_LINK_MODE=hardlink` that Cortex puts in the stack environment of every App Store app and in the Pocket venv build; an explicit `UV_*` already in the environment wins. The archive sweeper never touches `shared-libs/`. Run via `POST /api/maintenance/shared-libs` (dry run unless `{"dryRun":false}`), `bun run dedupe:shared-libs [--apply]`, and automatically once after the Pocket venv is built (`CORTEX_SHARED_LIBS_DEDUPE=0` disables). | `lib/shared-libs/*`, `app/api/maintenance/shared-libs/route.ts`, `scripts/dedupe-shared-libs.ts`, `lib/voice/pocket/runtime.ts`, `lib/appstore/engine/environment.ts` | Persistent; a store file is deleted only when no venv links it. APFS clones (uv's default on macOS) have distinct inodes: where copies were already clones of a shared uv-cache file the dedupe frees no blocks. Hardlinked files share bytes: a program that rewrites a library IN PLACE (open(O_WRONLY) on the same inode) would change every sharer, which is why the store is read-only. Windows (NTFS hardlinks) is implemented but not verified |
| Windows app-owned fetched Git source `.git/config` | Engine and Dopamine source repositories set local `core.autocrlf=false` and `core.eol=lf` so checkout integrity and subsequent reviewed patches use canonical bytes. macOS keeps its existing Git behavior; global/user Git configuration is unchanged. | `lib/appstore/engine/sources.ts`, `lib/dopamine-installer.ts` | Inside replaceable app runtime |
| `<os tmpdir>/cx-<hash8>.sock` | Host-bridge socket for an app whose natural `<app root>/runtime/host.sock` exceeds 100 bytes. Owner-only (`0600`), derived from app id plus natural path, recreated at bridge start and removed by bridge close and uninstall; safe to delete while the app is stopped. | `lib/appstore/host-bridge/socket-path.ts`, `closeAppHostBridge`; `verify:appstore-host-socket-path` | Disposable |
| `<os tmpdir>/cortex-appstore-node-gyp-<uid>/node-gyp-shim-<digest>.cjs` | Three-line shim that `npm_config_node_gyp` points at so node-gyp sees `npm_config_nodedir` without npm warning about it. Content-addressed, rewritten when missing or different. | `lib/appstore/node-runtime.ts`; `verify:appstore-node-runtime` | Disposable |
| process memory: App Store event queues | Per-app queue of at most 128 privacy-minimal subscribed events. Duplicate unconsumed `turn.completed` cwd values are coalesced; stale cursors receive `reset: true` with retained events. Tokens, prompts, transcripts, provider and session identity are absent. | `lib/appstore/host-bridge/events.ts` | Ephemeral; cleared on uninstall and Cortex restart |
| process memory: App Store MCP lifecycle operations | Up to 128 action-bound UUID records with app id, state, progress, timestamps and redacted error. Pending/running/unknown records prevent duplicate actions for that app. Settled records expire after 24 hours or bounded eviction; no token, raw installer log or credential is stored. Durable install receipts and existing installer journals remain authoritative after restart. | `lib/appstore/lifecycle-jobs.ts` | Ephemeral; no new state file; unknown outcomes are never inferred successful from a pre-existing install |
| `receipts/delegation-batches.json` and `receipts/council-operations.json` under the app data directory (mirrored from process memory) | Up to 128 delegation batches and 32 Council runs, each owner-bound with request fingerprint, provider/access/state, bounded final answer/error, canonical child identity and (Council) bounded stage results. Written atomically with mode 0600, versioned, debounced and flushed on exit; a corrupt file is renamed aside. Terminal receipts are kept seven days. **Prompts and Council queries are never stored**; abort controllers and diagnostics handles stay in memory. | `lib/child-turn/receipts.ts`, `lib/session-delegation/`, `lib/cortex-tools/council.ts` | Receipts survive a restart so finished results and `clientRequestId` replays still resolve; work that was in flight is restored as failed `host_restarted` and never resumed or reported as success; an unknown receipt is unavailable, never success |
| process memory: App Store background-browser pages | App-ID/session-key ownership for hidden `WebContentsView` pages in Cortex's existing persistent Internal Browser partition. Cookies remain partition-owned and are never copied into app data or MCP results. Host-bridge close, update and uninstall release the app-owned pages without clearing shared cookies or closing user tabs. | `lib/appstore/host-bridge/browser.ts`, `electron/internal-browser-main.js` | Ephemeral page ownership; site session follows the existing browser-partition policy |
| process memory and OS temp: iOS Simulator attachments, build jobs and capabilities | Up to four `{session owner, device, attachment generation, Cortex-booted flag, point frame, suspended}` records, active stream/action lease, bounded build-job status, idle-shutdown timers and SHA-256-keyed short-lived turn capabilities. A capability may hold one 60-second single-use build approval and an abort signal. Build products live only in an owned OS temporary DerivedData directory removed after success/failure/cancel. Each provider MCP launch uses one owner-only 60-second temp handoff that is unlinked before the MCP serves tools. Electron/Cortex state stores no simulator frame, accessibility tree, typed text, raw build output, launch bearer or device data path. A provider may persist a returned screenshot as its normal tool-result artifact; Claude uses `<project>/<sessionId>/tool-results/`, and Cortex deletion removes that exact sidecar with the transcript. CoreSimulator/Xcode remains the owner of simulated-device contents. | `electron/ios-simulator-{main,host,build}.js`, `lib/cortex-mcp.ts`, `scripts/cortex-mcp/launcher.mjs`, `lib/engines/claude.ts` | Ephemeral host state; turn completion/Stop/detach/delete/adoption/backend suspension revokes agent authority and aborts build work. Backend suspension retains the attachment/device and rotates generation until its tab resumes. Session/project deletion frees its slot immediately. Cortex-booted devices are shut down at quit or ten minutes after ordinary detach, while pre-existing booted devices are preserved unless the user explicitly shuts one down. Provider-owned transcript/tool-result retention follows that provider until deletion |
| Electron `userData/android-emulator-owned.json`, process memory and OS temp: Android Emulator attachments/build jobs | Up to two owner-only recovery records contain schema version plus Cortex-started PID, random `qemu.cortex.owner` marker, AVD, serial and start time; writes are atomic `0600`, bounded, and contain no emulator/gRPC bearer. Startup signals only an exact command-line-proven prior-run record; malformed state, failed probes, PID reuse and unrecorded emulators fail closed. Live memory retains up to two `{session owner, AVD name, emulator serial, generation, Cortex-started flag, point frame, child, suspended, gRPC client}` attachments, one in-flight plus one newest pending PNG frame, human/agent lease, idle shutdown and turn capabilities. Cortex-owned launch asks the emulator for a bearer in its OS-temp discovery file; Cortex reads the exact PID/port record into process memory, never logs, copies or persists the token, and closes it on release/quit. Gradle home/output/init script live in an owned OS-temp operation tree removed after every outcome. Cortex writes no AVD definition/userdata, SDK license, frame, UIAutomator XML, typed text or raw Gradle/adb output. Selected backend is display-only renderer localStorage; the Mobile Emulator tab is process-memory Workbench state and is not restored after relaunch. | `electron/android-emulator-{main,grpc,build}.js`, `electron/main.js`, `lib/android-emulator/`, `components/mobile-emulator/` | Tab close/deactivation stops frame delivery and starts one ten-minute idle shutdown for Cortex-launched AVDs; detach and backend suspension additionally abort build work and revoke authority. Reactivation cancels the timer and resumes the retained process. External AVDs are preserved. Graceful quit retains the receipt until exact identity proves TERM or escalated KILL completed and fails closed if proof never arrives. A hard crash leaves the receipt for exact-marker recovery on next launch; no path scans unrelated emulators. |
| `appstore/impeccable/data/install-receipt.json` | Wrapper-owned native skill/agent file hashes, exact target/quarantine paths and created parent directories. Written before external mutations; retained on conflicts/failure and removed after successful cleanup. Original user project documents and independent installs are never receipt targets. Impeccable v0.1.0 is published and requires App API 1.4. | Sibling `cortex-app-impeccable/lib/install-receipt.mjs` | Owner-only ignored runtime state; survives failed cleanup/repair |
| `appstore/<id>/data/` | App-owned durable data. GitNexus 1.8 owns its `config.json`, last-indexed timestamps, explorer runtime metadata, and MCP read-only policy here; W3I Auction owns bounded public bid-history rows in `bid-history.json`; W3I One Tap Sell owns `credentials.json` containing optional Alchemy/Relay server keys, written atomically mode `0600` below a mode-`0700` directory. Both W3I products overwrite an independent mode-`0600` `mcp-token` whenever their managed control service starts; only that installed product's stdio child reads it. Settings and MCP status return credential-presence booleans only. Cortex does not interpret product credential fields. | Installed app backend | Owner-only; survives update/repair, removed on uninstall; MCP token rotates on service start |
| `appstore/<id>/install-state.json` | Generic manifest-engine lifecycle, version/manifest digest, package trust (`registry`, `bundled`, or gated local checkout), signed archive/repository receipt, ports, errors, and created-path receipts. A `service_busy` update or uninstall refusal preserves `status: installed` plus its `lastError`, so the live service remains reconnectable for Stop and retry; other failures remain `error`. Process-supervised service record paths preserve the installed service inventory. | App Store engine/state modules | Ignored, owner-managed state |
| `appstore/.app-size-cache.json` | Schema-1 map of app id to the last regular-file byte total, scan timestamp and matching `install-state.updatedAt` (or, for legacy `<id>-legacy-<n>` folder entries, a `legacy:<UTC day>:<folder mtime>` stamp). Entries do not expire by time: each Store open returns the matching value immediately and refreshes it in the background, while install/update/repair state changes invalidate it immediately. At most 256 metadata-only entries are retained; unreadable or malformed cache data is discarded. | `lib/appstore/app-size.ts` | Ignored owner-only performance cache; never installation authority |
| `appstore/port-leases.json` | Product-bound API 1.17 managed-service block leases. Each app keeps one 16-port block per local-checkout/registry mode; built-in legacy Store apps have deterministic reserved production blocks even before the file exists. The file contains app ids and block starts only—no token, command, path, or credential. | `lib/appstore/port-leases.ts` | Ignored, owner-managed state; retained across app uninstall for stable reinstall |
| `appstore/<id>/current/` | Replaceable verified/staged manifest package. Root checkout `node_modules` and undeclared nested dependency trees are excluded. A bundled product may carry a nested runtime dependency tree only when an `expectedInstalledPaths` entry explicitly passes through that exact `node_modules` directory; W3I One Tap Sell declares `runtime/node_modules/next/package.json`. | Generic App Store stage/bundled strategy | Ignored, replaceable runtime; removed on uninstall |
| `appstore/<id>/runtime/<service>.json` | Owner-only process record containing the supervised PID, command marker, and start time. Replacement/uninstall uses its recorded port plus the service health endpoint to block active work before signaling. | App Store process supervisor | Ignored, disposable; removed after a confirmed stop |
| `appstore/<id>/install-transaction.json` and `.previous-*` / `.materialize-*` | Owner-only replacement journal and recovery artifacts. The journal records target/previous manifests and state, package backup, materialized-file restore plan, Compose teardown state, and the last destructive phase. Startup reconciles an incomplete transaction; committed cleanup removes the journal and private backups. | App Store engine, stage and materialize modules | Ignored, temporary owner-managed state; removed after commit or recovery |
| `~/.cortex-ai-sessions-w3i/logs/install-<id>.log` | Product-owned persistent App Store install/uninstall phases, package provenance (`registry` archive or local checkout), repository/hash and exact cache/checkout/target paths, external pinned source checkout decisions, terminal outcomes, and real installer command stdout/stderr. This root follows `CORTEX_DATA_DIR`, never `CORTEX_PROJECT_DIR`, so development checkouts do not capture support logs. Generic App Surfaces append bounded open results; subscription-gate failures also retain their bounded nested transport cause locally while the UI stays concise. W3I Auction uses `install-w3i-auction.log`. | App Store engine, subscription route, and Electron App Surface controller | Ignored; diagnostic state |
| W3I One Tap Sell browser/process state | One random launch token is process-memory only and becomes an HttpOnly cookie scoped to the product's managed loopback origin in the shared W3I Browser partition. The separate MCP child receives neither that cookie nor its token; it authenticates with the rotating product `mcp-token` and receives only sanitized read/quote summaries. Product `localStorage` contains bounded public wallet UI preferences, refcode, and sanitized BuyBack v3 metadata; EVM/Sui wallet identities normalize hex case while Solana/Bitcoin identities retain exact case. MetaMask, Phantom, Slush, and UniSat separately own accounts, permissions, approvals, and vaults. Non-EVM prepared-plan ids live only in a bounded two-minute server-process store and are withheld from MCP. Uninstall removes generic app runtime/data but cannot erase the shared extension partition or reverse on-chain transactions. | Product managed server, renderer, MCP child, W3I Browser wallets | Ignored runtime/browser state; no private key, recovery phrase, automatic approval, executable review, transaction payload, or quote plan is durably persisted |
| `appstore/anthropic-skills/current/`, `appstore/mattpocock-skills/current/` | Package-only, release-pinned skill catalog snapshots, one router guide, and one read-only catalog MCP each. Anthropic contains only the 14 per-skill Apache-2.0 directories; Matt contains 25 official plus 12 experimental MIT directories. Resources remain inside the app root and are never copied into provider homes or user projects. | Manifest App Store engine plus installed app MCP | Ignored, removed on uninstall; update replaces `current/` atomically |
| `appstore/marketing-skills/current/upstream/`, `appstore/marketing-skills/data/catalog.json` | The same router-plus-catalog-MCP shape under `git-pin` instead of a snapshot: the whole pinned upstream repository, fetched at install and verified against its commit, plus the index the install adapter derives from it. The index is the read boundary — only the 50 skill directories, their `references/`, and the shared `tools/` notes are reachable, so the CI fixtures and repository tooling the clone also brings down are refused by the MCP. Derived state lives in `data/` precisely because an update replaces `current/` wholesale. | Manifest App Store engine plus installed app MCP | Ignored, removed on uninstall; the index is rebuilt in memory if it disagrees with the checkout |
| `appstore/travel-flights/current/node_modules/`, `appstore/travel-flights/data/ms-playwright/` | Travel Flights (`thisiscortex/cortex-app-travel-flights`, `package-only`): its install adapter runs `npm ci --omit=dev --ignore-scripts` against the shipped lock into `current/`, and downloads Playwright's headless Chromium into `data/ms-playwright` (the MCP points `PLAYWRIGHT_BROWSERS_PATH` there). An update re-resolves `current/`; uninstall removes both. Nothing is written into the Cortex bundle or `~/Library/Caches`. | App's `cortex/adapter.mjs` / `lib/runtime-paths.mjs` | Owner-only; survives Cortex updates |
| `appstore-migrations/travel-flights.json` | One-shot migration marker for the Travel Flights add-on that used to ship inside Cortex: `{schemaVersion:1,status: pending / done / needs_user, attempts,lastError,updatedAt}`. Written before the migration's first network call; `pending` is retried on later launches (at most 5 attempts); `needs_user` (no subscription, incompatible package, or attempts exhausted) is never retried — the Store's Install remains. The legacy `installedProducts['travel-flights']` flag is cleared whenever an attempt fails so no surface reports a broken install as Installed. | `lib/appstore/legacy-travel-flights.ts` | Ignored |
| `apps/chrome-devtools-mcp/versions/`, `active.json`, `staging/` | Versioned exact `chrome-devtools-mcp@1.8.0` runtime copied from bundled metadata into a private staging directory, installed with scripts/optional dependencies disabled, smoke-tested, and atomically activated by receipt. Lease files retain a runtime while an MCP child uses it; a held Claude/Codex process gets a purpose-separated stable lease token so consecutive turns do not replace the provider process. Uninstall deactivates first and later reclaims lease-free versions. | `lib/chrome-devtools-mcp-installer.ts`, `lib/chrome-devtools-mcp.ts` | Ignored owner-managed runtime; never written inside packaged source |
| OS temp `puppeteer_dev_chrome_profile-*` | Fresh headless Chrome profile created lazily by one installed Chrome DevTools MCP child. It contains only that isolated browser's temporary cookies/storage/cache and is unrelated to W3I Browser or personal Chrome profiles. Normal MCP shutdown asks upstream to close Chrome and remove it; an abrupt host/process kill can leave inert browser/profile residue requiring later cleanup. | Locked upstream Chrome DevTools MCP/Puppeteer runtime | Ephemeral and outside the workspace/state root; never package or treat as durable state |
| `sessions.json` | Personal WhatsApp contacts/company groups, account-scoped additional WhatsApp contacts, and namespaced Telegram contacts mapped to provider/session/name/slug. A WhatsApp contact may deliberately hold `{provider,sessionId:null,lastSessionId,lastProvider}` until its next inbound message creates a new conversation; the paired last fields keep **View chats** on the old session's actual provider even when the fresh conversation changes provider. Contact and Accountant existing-session pickers require exact workspace ownership and may compare the displayed active session before changing this map; an Accountant's displaced active session becomes `previousCompanySession`. Worker updates carry their expected prior session so a late result cannot overwrite a user selection. | `lib/messengers/session-map.ts`, `lib/messengers/whatsapp-conversations.ts`, and `lib/accountant-company-sessions.ts` | Ignored; atomic host-owned mode-0600 map |
| `session-settings.json` | Per-conversation permission mode plus Ponytail, Brain reference, Computer/Obsidian/CapForge, voice, and `chromeDevToolsTarget` (`isolated` default or approval-gated `cortex`) preferences; bounded to recent entries. Brain rows also retain at most 100 timestamped reference changes for turn-avatar ownership; durable display history is stored separately below. No prompt, transcript text, or avatar bytes are copied here. Existing rows remain legacy ID-only. Provider-aware session, response-style, Brain, voice, approval-turn, and portable-fork rows use an additive `fork-scope-v1:<provider>:<sha256(providerHomeKey)>:<base64url(sessionId)>` key, keeping home paths out of the file. A scoped read may use an ID-only legacy row only while no other scoped identity has that same session ID; a collision fails closed. A portable-fork draft is seeded from explicit new-session defaults, first-turn approval changes update only that exact draft, and canonical adoption moves only the exact scoped draft row without reading, copying, or removing a parent row. Provider-aware deletion removes the exact scoped row and removes a compatible legacy row only when no other provider/home scope claims that ID; ambiguous legacy state is retained. The global permission mode is materialized only for a new/legacy conversation, then its row is authoritative. Internal schema/filter migration markers and Brain journal receipts are not returned publicly. The 1,000-row cap temporarily retains any additional row with a matching pending Brain journal file so crash recovery cannot lose its commit receipt. | `lib/session-settings.ts` | Ignored |
| `brain-selection-history/<scope-hash>/{<sequence>.json,pending.json,migrated.json}` and `.locks/` | Durable per-provider/home/session Brain display events: stable ID/sequence, server timestamp, exact ref, snapshot name and local avatar metadata. No count/TTL eviction; API pages are bounded to 100. Per-scope filesystem claims serialize UI/MCP selection, migration and recovery. A pending event becomes visible only when the private atomic settings receipt matches it. Migration imports retained legacy timestamps idempotently; a current reference without recorded timeline becomes an explicitly untimed baseline. Already-truncated events cannot be recovered. Deleted Brains retain recorded names; portrait bytes are not copied, so deleted/missing portraits fall back to initials. Explicit session deletion and successful project-session deletions remove only their exact scoped history; settings pruning and forks do not copy or erase source events. | `lib/perspectives/history.ts`, `lib/perspectives/session.ts` | Ignored; excluded from standalone/package tracing |
| `perspectives/<id>/{manifest.json,perspective.md,sources.json,avatar.jpg|png|webp,transcripts/*.txt,legacy-sources.json,revisions/<revision>.json}` and `perspectives/.avatars/<built-in-id>/{metadata.json,avatar.*}` | Owner-local revisioned Brain metadata, bounded compiled reasoning guidance, source provenance, optional channel/avatar replacement and normalized transcript text. Profile/file updates publish immutable revision snapshots containing manifest, Markdown and source references under `revisions/<revision>.json`. Edited transcripts use new filenames; a lazy `legacy-sources.json` snapshot preserves the source set for pre-editor profile archives. Exact session references retrieve their selected source revision, not the latest transcripts. `sourcesEdited` marks a saved transcript change awaiting regenerated reasoning; avatar bytes remain mutable presentation state. Same-Brain mutation claims serialize updates, cloning reads, avatar replacement and deletion. Duplication creates a new custom Brain, copying bounded sanitized default corpus chunks as manual sources when needed; rebuilding saved sources creates a new Brain rather than overwriting the original. A bundled default avatar replacement is stored separately from the signed packaged profile; metadata contains only the safe filename and monotonically increasing cache version. Video-origin and channel-origin YouTube creation store the same selected source IDs, watch URLs and normalized transcripts; the resolver union and job input add no persisted schema or migration. Video-only input never imports unselected channel transcripts. Public YouTube/manual media is untrusted compiler input; raw uploaded media is temporary and deleted by the existing transcription routes. YouTube avatars are fetched only from allowlisted `yt3` HTTPS hosts; all user replacements are limited to JPEG/PNG/WebP with matching magic bytes and 1 MiB, then served by the ID-bound avatar route without exposing a path. A selected custom Brain may read at most 2 MiB total of regular, non-symlink transcript files (128 KiB each), locally retrieve at most four source-diverse passages and inject at most 8,000 characters as untrusted cited evidence. No provider credential, browser cookie/profile or raw path is stored or returned. | `lib/perspectives/`, Brain APIs and renderer manager | Ignored; deleting one custom Brain removes only that derived local library artifact; default-avatar overrides survive application updates; parsed retrieval cache is process-memory only |
| `brain-preferences.json` under `STATE_DIR` | Version 1 host-owned ordered pins (at most 100 unique IDs) and `list`/`categories` view. Atomic private writes; renderer and MCP share this state. Legacy renderer preferences seed only an absent host file, and renderer polling reconciles changes every three seconds. Contains no active-session selection or corpus. | `lib/perspectives/preferences.ts`, `/api/perspectives/preferences`, Brain MCP | Ignored owner state; file and temporary writes forbidden in standalone packages |
| Brain build/media receipts (process memory) | Provider/home/session owner hash, `requestId`/body digest, `jobId`, source (`ui`/`mcp`), kind, bounded phase/result/failure state and optional completed transcript text; at most 100 jobs and two active jobs, ten-minute build timeout, terminal entries expire after 24 hours. MCP publication retains originating active-turn authority; ending that turn cancels unfinished MCP work. UI ownership is independent of an agent turn and survives manager close/window reload within the process/deadline; canonical session and current provider-home binding are checked. Both surfaces can list/cancel owned jobs. Server restart loses receipts; an unknown job must not be interpreted as success or replayed blindly. | `lib/perspectives/jobs.ts` | Ephemeral; no durable receipt guarantee |
| Temporary Brain media staging | User-authorized absolute local regular non-symlink source with a supported extension, including outside the project: text up to 128 KiB or media up to 25 MiB; private temporary copy passed only to fixed existing transcription scripts and deleted in cleanup. Returned transcript is bounded to 100 KiB, untrusted evidence; no arbitrary subprocess or path-based output API. | `lib/perspectives/media.ts` | Temporary; removed after transcription |
| packaged `public/default-perspectives/{profiles.json,security-report.json,avatars.json,avatars/*,brains/*.md}` | Immutable default Brain registry, 68 sanitized Markdown reference corpora pinned to `VicPitic/the-brains` commit `56c4d336b3cb82521b7347f76fb247a4c8e17993`, and 68 locally bundled avatars fetched from the source project's fixed `brains.ceo/media/<slug>/photo.jpg` endpoint. `avatars.json` records source URL, MIME type, byte count and SHA-256 for every image; import and runtime reject non-JPEG/PNG/WebP signatures and files over 1 MiB. A selected default reads its bounded profile and at most four locally retrieved passages (8,000 characters total) for the visible request. Passages are untrusted evidence below host instructions; override-like chunks are excluded, citations are retained, and no corpus text is persisted into the transcript. Parsed indexes are process-memory LRU state capped at eight brains. | `lib/perspectives/{store,retrieval,resolve}.ts`, `scripts/{import,verify}-default-perspectives.ts`, `scripts/import-default-perspective-avatars.ts` | Bundled read-only application data; replaced only by an application update; retrieval cache disappears on server exit |
| `session-forks/<forkId>/`, `session-forks/requests/<requestKey>.json` (under the shared lineage root `SHARED_STATE_DIR`, see above) | Immutable completed-prefix archives use owner-only `messages.json` plus a versioned manifest with server-derived source ref, canonical source cwd for new archives, boundary revision/prefix digest, archive digest, message count, `ready_draft` state, and content-free omission counts for images, tools, reasoning, usage, schedules, change summaries, and presentation metadata excluded by the visible-text policy. `messages.json` is a portable `{ role, text }` projection only, with hidden Cortex memory and those omitted fields removed. Legacy v1 archives without omission metadata remain readable; legacy archives without cwd remain readable for history but cannot establish first-send directory authority. History reads use explicit forward/backward server cursors; ordinary pages are 64 KiB and one exact message may use the separate 2 MiB hard cap. The renderer keeps only the current tail plus cursor and prepends older immutable rows without persisting bodies. The request reservation stores only a one-way client-request key, server-derived payload digest, fork ID, and creation time; it is atomically create-or-read via a hard link, so a restart/retry cannot allocate a second draft and a payload mismatch fails closed. Before a provider call, v2 `dispatch.json` atomically records a random dispatch ID plus the exact capability-bound provider/cwd/request digest in `dispatching`; a legacy v1 record, changed retry, unreadable record, or mismatched target requires reconciliation rather than sending a second child-creation request. `target.json` is a separately atomically published receipt bound to that dispatch ID/digest/provider/cwd and one canonical target identity; the staged receipt is fsynced through a writable handle, and the parent-directory fsync is skipped on Windows, which cannot flush a directory handle. An optional owner-only `display.json` contains only `{version:1,userRenamed:true}` for an adopted fork explicitly renamed through Cortex; it is not a title source and reset removes it. Durable preparation reserves first, then reopens the matching published archive or creates it under that reserved ID. `GET /api/session-forks/:forkId` reconciles ready/adopted state after relaunch without dispatching. A staging directory is atomically renamed only after the boundary digest matches; existing snapshots and reservations are never overwritten. `ready_draft` deliberately has no provider child ID or automatic first send. Readback rejects symlinks, invalid layout, digest/count/boundary mismatch, corrupt JSON, nonportable rows, or any non-draft state before inherited history can be used. | `lib/session-fork/{registry,service,boundary,history,snapshot,request-store,durable-prepare,codex-source,dispatch,target-store}.ts` | Ignored durable Cortex state; distinct from caches and provider-owned transcripts |

Selected-turn forks use the same immutable archive schema and source revision /
prefix digest. Their archive contains only the server-resolved completed prefix;
optional byte offsets are omitted because the selected logical turn does not
correspond to the full-file end across all providers. The UI's selected-message
digest is transient and is removed before prepared/adopted relaunch hints are
saved. No renderer message body or new per-message state is persisted.

For a published fork, `dispatch.json` without a verified `target.json` changes
the public state to `reconciliation_required` and blocks minting another
first-send capability. Only an exact receipt changes that state to `adopted`;
an unreadable or legacy dispatch never falls back to `ready_draft`.
| `local-concierge/` | Feature-gated campaign snapshots, bounded sanitized event logs, and quarantined corrupt records. A normal automatic completion persists only the bounded outcome/summary supplied by the voice agent's result tool after verified hangup; Cortex never derives a summary from transcript content. A late renderer watchdog may consume that already-recorded exact result through the same normal completion path, but cannot supply or alter it. If Phone is observed to end externally before that tool call, the attempt is recorded only as interrupted/recovery state, not as a synthetic conversation result. Audio and verbatim recordings are never retained. It is host-owned and mode-`0600` where supported; public reads redact caller/guest details, full numbers, phone fingerprints, durable owner session IDs, raw callee text, device data, and payment material. A direct target retains only neutral/masked/opaque-hash projection here: its raw number and purpose are never written and restart invalidates it. Normal renderer DTOs have no local mirror and remain redacted. The sole temporary exception is an explicit exact-owner `direct-review` compatibility response: its exact number and bounded review purpose are `no-store`, live only while the in-memory target remains reviewable, and are never a snapshot, event, cache, transcript, provider/MCP payload, or persisted renderer value; no visible panel uses it, and a typed command's embedded number stays redacted in that purpose. Stop/recovery invalidates active or pending authority. It is not Callbot/OpenMontage state. | `lib/local-concierge/store.ts`, coordinator/runtime | Ignored; never package, export, or import into a project |
| Cortex Call Audio release resources and macOS receipt | An optional packaged macOS build embeds a release-pipeline-produced `CortexCallAudio-<version>.pkg`, validated manifest/digest, and bounded universal read-only CoreAudio doctor under the app's signed Resources. macOS Installer owns `/Library/Audio/Plug-Ins/HAL/CortexCallAudio.driver` and receipt `com.local.cortex.call-audio.pkg`; packaged Electron uses the fixed doctor for advisory status, while Next's production doctor independently reads the fixed paths, signature/Team/version/receipt, executable and Info.plist hashes, and exact four CoreAudio UID/direction bindings for authorization. Neither caches readiness. The normal driver/helper retain no state. Live-driver verifiers use temporary bundles and discarded ring samples. `CortexCallAudioDevelopment.pkg` is an unsigned operator artifact and has no production receipt authority. No Chromium device ID, PCM, call media, route grant, or target is persisted. BlackHole/WA/WhatsApp/Callbot/NDI state never satisfies a Cortex manifest or receipt. | release operator, macOS Installer/Core Audio, packaged Electron/Next doctors; `electron/local-concierge-call-audio-assets.js`; `lib/local-concierge/call-audio-{doctor,coreaudio-evidence}.ts`; `native/macos-call-audio-{driver,doctor}/` | Normal builds omit the production package. Ship only an actually Developer-ID-signed/notarized/stapled artifact after packaged clean-install/update/restart and authorized controlled-call proof; reviewed uninstall remains required. |
| `native-automations.json` | Versioned native scheduled-turn records: task title/prompt, local provider and session identity or fresh-session cwd/model/reasoning, recurrence, next/last attempt, enabled/running state, and sanitized last error | `lib/codex-app-tools.ts`, `scripts/native-automation-mcp/server.mjs`, `electron/native-automation-main.js` | Ignored; mode `0600` |
| `crucix-subscriptions.json` | Versioned signal filters, rate/autonomy policy, skill identity, isolated cwd, resolved conversation identity, and bounded dispatch status | Crucix subscription routes and dispatcher | Ignored; mode `0600` |
| `crucix-dispatch-state.json` | Last processed sweep, Live News baseline timestamp, and bounded URL/hash point-event replay cache | Crucix bridge/dispatch-state modules | Ignored; mode `0600` |
| `goals.json` | Cortex fallback goal conditions/status/history | `lib/goals.ts` | Ignored |
| `approvals.json` | Per-session always-allowed approval signatures | `lib/approvals.ts` | Ignored |
| in-memory Internal Browser capabilities | Non-persisted, launch-signed bearer token bound to conversation and exact loopback port for the host-injected Cortex MCP. Loopback hostname aliases are canonicalized because Next development can rewrite `127.0.0.1` to `localhost` for the same listener. The launch secret is shared by Next route bundles, stripped from provider subprocesses, and rotated with the app process; an in-memory digest denylist preserves explicit revocation. Adoption moves ownership to the canonical ID; deletion/process exit revokes it. Neither token nor signer is placed in prompts, tool output, install logs, or persistent settings. | `lib/internal-browser-capability.ts`, `lib/cortex-mcp.ts` | Process-local only; never persisted |
| in-memory usage-limit waits | Exact Claude/Codex provider, durable session ID, active turn ID, reset time, attempt, and provider message while an automatic quota-reset wait is live. A `globalThis` registry shares readback across Next route bundles so session reopen can restore the card and Stop binding. Retry, Stop, terminal failure, stale expiry, or process exit removes it; it is never inferred from or written to provider transcripts. | `lib/usage-limit-continuation.ts`, session routes | Process-local only; never persisted |
| `.uploads/` | Existing-session composer uploads | uploads route | Ignored |
| `<session cwd>/.uploads/` | New-session attachment staging | new-session route | Normally untracked in target repo; treat as user data |
| `.local-llm/` | Isolated Codex home, Local rollouts, adapter/runtime state, and bounded `agent-install-jobs/<jobId>.json` progress/recovery records. Job records contain no prompt text, API key, or raw installer command; a renderer reload may read a running record as interrupted and require a new plan. Downloaded model bytes remain owned by the selected runtime's normal storage, except that a llama.cpp GGUF in `~/models` may be a hard link to the same file already held by the Hugging Face hub cache, an Ollama `hf.co/...` pull (digest-matched), or LM Studio's store (`lib/models/gguf-reuse.ts`); a fresh llama.cpp download lands sha256-verified in the HF cache and is linked there; the catalog's Hugging Face aliases do not copy source-repository metadata into Cortex state. | Local engine and `lib/local-llm-install.ts` | Ignored |
| `~/.cortex-ai-sessions-w3i/models-ledger.json` (W3I), `~/.cortex-ai-sessions/models-ledger.json` (Cortex) | Product-scoped (not per `CORTEX_DATA_DIR`) record of which App Store app or Cortex feature uses which local model key (`hf:`, `ollama:`, `whisper-pt:`, `gguf:`, `ggml:`). Metadata only: the weights stay in the upstream stores (Hugging Face hub cache, Ollama models dir, Whisper cache) or the active product's `$XDG_CACHE_HOME/<product>-models/`. The ledger and fallback cache never read or migrate the other product's state. `ensureModel` (`lib/models/ensure.ts`) records a consumer only after the model is verified on disk. After an App API 1.9 install qualifies, the engine atomically records every required and optional declaration; required models alone are ensured before startup, while optional declarations record expected use without forcing a download. Updates replace that app's exact declaration set, failed updates restore the prior set, and uninstall releases every app claim and in-memory Ollama lease. No lifecycle path deletes a model. A model with no consumer is only reported as unclaimed; a user-confirmed delete drops claims only once no copy remains. Built-in feature claims live in `lib/models/feature-consumers.ts`. | `lib/models/ledger.ts`, `lib/models/inventory.ts`, App Store engine | Outside the repo |
| `.meta-model-api/` | Mode-`0600` API-key config and separate `access-mode.json` preference, generated Muse app-server catalog, plus isolated Codex harness home, Meta rollouts, MCP/plugin/skill state, and the active product's read projection of Muse Code subscription chats. Access mode and `settings.json.defaultProvider` remain separate writes: after Meta becomes ready, the app persists Meta as default only when the user's current provider selection is still Meta. | Meta engine; Muse Code retains its own authoritative session log | Ignored; never include in exports/imported projects |
| `~/.local/share/muse/sessions/` (provider default) | Muse Code subscription session logs, tools, and approvals; Cortex neither writes them nor deletes them | Muse Code CLI | Provider-owned, outside Cortex state |
| Muse CLI installation | Official `~/.local/bin/muse` launcher and versioned payloads on Unix; `%LOCALAPPDATA%/Programs/muse` on Windows. The shared CLI manager owns only explicit install/update jobs, retained in memory. It suppresses shell PATH modifications and never copies the provider login. | Official Meta installer; `lib/meta-model-api/muse-code-cli.ts` resolves its executable | Outside repo; test installations use isolated homes |
| Muse projection `.writer` and temporary repair siblings | Mode-`0600` per-projection writer ownership and atomic replacement files under the ignored Meta rollout tree. Live turns and the repair command share the guard; stale guards are reclaimed only when their owner PID is gone. Repair preserves the `session_meta` header and never edits Muse's retained log. | `lib/meta-model-api/muse-code-rebuild.ts` | Runtime-only; never commit or export |
| In-memory Muse host, quota and child caches | One host per canonical executable shared across Next route bundles; session listeners route workspaces independently. Warm-only quota polling retains the newest observation without spawning or extending idle lifetime. Parent discovery caches appended projection records; child history uses bounded, coalesced reads after validating the parent-child binding. A changed Muse Computer opt-in retires the warm host so the next turn reconstructs its session MCP set; scoped CUA credentials cross only an owner-only 60-second handoff that the fixed launcher consumes and deletes, never Muse's durable config. | `lib/meta-model-api/{muse-code-pool,muse-code-host,muse-code-subagents}.ts`, `lib/computer-control.ts`, `scripts/computer-mcp/launcher.mjs` | Process-local; no credential copies |

Muse projection rows carry `turn_id`/`item_id` when known. Repair preserves
per-turn model attribution from provider usage or original projection rows.
The derived `cortex_model_unknown: true` marker clears prior-model carryover
in both Codex parser paths; it does not alter provider-owned records.
| `.next-dev/<port>/` and `tsconfig.next-dev-<port>.json` | Ignored, generated Next development output scoped to one loopback port. Each port retains its own server/static/type outputs so parallel dev and production `.next/` never overwrite one another. Before a Windows Electron dev launch, the launcher removes only the selected free port's non-link `cache/` child; Windows webpack filesystem caching then stays disabled for that run. Other port trees and non-Windows caches are not pruned. | `next.config.mjs`, `scripts/electron-dev.js`, `scripts/electron-dev-cache.cjs` | Regenerable checkout-local state; never package, commit, export, or treat as user data |
| `.goal-eval/` | Throwaway evaluator cwd | goal evaluator | Internal; should remain untracked |
| `.turn-baselines/` | Mode-`0600`, atomically replaced Git turn records. Schema v2 stores provider/home/session/turn identity, prompt/time anchors, start/end trees, terminal state, bounded per-file diffs (160 KiB each, 4 MiB per record) and a full patch bounded by the 64 MiB Git command buffer. Patch/diff bytes live outside Git objects and survive Git GC. The chat reads provider/home-scoped history in pages of up to 100 records, stopping after it covers the oldest mounted message; pages include file metadata but no diff text. It then attaches every finalized nonzero baseline to its owning transcript turn. Exact live cards win by baseline ID; prompt/time windows disambiguate reloads, and ambiguous records are omitted rather than moved. Zero-file and running records render no card and never hide older cards. Reloads and app updates need no migration. Legacy start-only JSON remains readable in Git history but cannot drive a durable per-turn card or immutable Undo. | `lib/git-review.ts`, local session routes, `components/git-review/`, `components/chat/{ChatShell,ActiveTurnTail}.tsx` | Ignored; local only, never exported or uploaded automatically |
| `obsidian/Knowledge Graph/` | Generated and user-editable graph Markdown notes | Knowledge Graph | Ignored; runtime source of truth |

| `recordings/` | Desktop action macro JSON and recorder/replay/HUD state files | macro/MCP/Electron controllers | Ignored |
| `logs/computer-control.jsonl` | Audited mutating computer-control actions | computer MCP | Ignored |
| `%LOCALAPPDATA%/<Cortex|W3I>/Installer/Logs/install-*.log` | Per-consented-install UTF-8 child stdout/stderr and exit code, retained after success, failure, window closure and temporary payload cleanup; capped at 8 MiB per file. May contain local paths and provider diagnostics; the logger does not copy environment/config files. | Windows GUI and `installer-win/InstallerLog.cs`; exact path displayed in installer output | Outside repo; local only, no automatic upload |
| `computer-control.stop` | Stop/failsafe sentinel | UI/MCP | Runtime only |
| `.subscriber-sidecar.json` | Pid record of the Cortex Reflex worker (`pid`, `script`, `startedAt`) so the next app start can reap a leftover worker; removed when the worker exits | subscriber manager | Ignored |
| `.bot-state.json`, `.bot-qr.txt`, `.bot-log.txt` | Live bot manager state (including transient stopping), QR, bounded process log | bot and manager | Ignored |
| `bot.log` | Structured WhatsApp events, including current observed group IDs/names and cached member names/phone numbers refreshed after connect or on explicit Accountant request | bot | Ignored |
| `.bot.pid`, `.telegram-bot.pid` | The detached sidecar this app started, so the next app start can find and stop one that outlived it | managers | Ignored |
| In-memory WhatsApp provider broker requests | Exact worker process, random request ID, account/contact or company identity, selected Grok/Antigravity/Muse provider, derived workspace/session revision, deadline and abort controller. The worker sends no path or provider launch configuration. Stop, timeout, worker exit, account removal or Cortex quit aborts the turn; completion is published only after the session-map compare-and-swap still matches. | `lib/messengers/provider-broker.ts`, `lib/bot-manager.ts` | Process-local; never persisted |
| `claude-remote-control.json` | Claude Remote Control: enabled flag, folder, spawn mode, permission mode. No credentials — the CLI keeps its own claude.ai login | `lib/claude-remote-control/config.ts` | Ignored |
| `.claude-remote-control.pid` | The `claude remote-control` server this app started, reaped on the next start if it outlived the app | `lib/claude-remote-control/manager.ts` | Ignored |
| `.telegram-bot-state.json`, `.telegram-bot-qr.txt`, `.telegram-bot-log.txt` | Live Telegram sidecar state (including `password` and `needs_credentials`), the pending `tg://login` token, and the bounded process log | Telegram sidecar and manager | Ignored |
| `telegram-bot.log` | Structured Telegram auto-reply events. Never contains the session string, api_hash, or a two-step password | Telegram sidecar | Ignored |
| `.telegram-session` | **Secret.** The teleproto session string: full account access — it can read every message and send as the linked account. Written `0600`, deleted on Unlink | Telegram sidecar | Ignored; never packaged |
| `.telegram-credentials.json` | **Secret.** The owner's my.telegram.org api_id/api_hash, written `0600`. api_hash is never returned by any route | `lib/telegram-config.ts` | Ignored; never packaged |
| `telegram-autoreply/` | Telegram's CLI run directory and its generated persona `AGENTS.md` | Telegram sidecar | Ignored; never packaged |
| `.bot-reminders.json`; additional accounts: `whatsapp-accounts/<accountId>/.bot-reminders.json` | Last successfully sent WhatsApp Accountant reminder by company, including the scheduled fire time. A failed send does not advance this receipt. | WhatsApp App Store worker `bot/accountant/reminders.js` | Ignored |
| `whatsapp-accounts.json` | Versioned owner-only WhatsApp account metadata: random account ID, user label and linked number only. It contains no QR, cookie, token, transcript, path or running state. Personal is the non-removable `legacy-default` compatibility account. | `lib/messengers/whatsapp-accounts.ts` | Ignored; atomic mode-0600 owner state |
| `whatsapp-accounts/<accountId>/{auth/,whatsapp-autoreply/}` | One additional account's LocalAuth profile and isolated auto-reply runtime state: settings, contacts, knowledge, outbound note, QR/state/log and PID receipt. The nested `whatsapp-autoreply/contacts/` name preserves existing provider-project discovery. | WhatsApp account registry, bot manager and worker | Ignored; Remove deletes only the exact stopped account root |
| `whatsapp-autoreply/config/companies.csv`; additional accounts: `whatsapp-accounts/<accountId>/whatsapp-autoreply/config/companies.csv` | Account-owned private company/group mapping, employee phone numbers, reminder configuration, and optional report-template URLs | Accountant config route and bot loader | Ignored; an example CSV is tracked |
| `whatsapp-autoreply/AGENTS.md`, `config/google-sheets.json`, `google-drive.json`, `google-reports.json`; same relative paths below an additional account's `whatsapp-autoreply/` | Generated company-accountant guidance plus account-owned Google connection/report metadata, Drive folder/file IDs, upload timestamps, and bounded sync status; provider OAuth remains connector-owned. The canonical Accountant skill source is shared and copied into every configured company. | Accountant config and Google modules | Ignored; private runtime state |
| `whatsapp-autoreply/knowledge/`, `telegram-autoreply/knowledge/` | Owner-provided reference files every auto-reply contact of that messenger may read (read-only) | Owner (folder opened from the panel); read by the turns | Ignored; private |
| `whatsapp-autoreply/contacts/ar_whatsapp_<name>_<phone>/`, `telegram-autoreply/contacts/ar_telegram_<name>_<id>/` | One contact's run directory, named once from the contact's display name (slugged, accents removed, left out when unknown) and found again by the trailing phone or id, so a later rename never moves it: optional `PERSONA.md` (replaces the shared persona for that contact), generated `AGENTS.md` for Codex, and owner-provided files only that contact's turns may read. An `@lid` contact uses its resolved phone (stored as `phone` in its `sessions.json` entry), `ar_whatsapp_lid_<lid>` until known (`bot/shared/contact-space.js`, mirrored by `lib/messengers/contact-space.ts`). The owner may create one ahead of time from the settings dialog (`PUT /api/messengers/contact-space`); a Telegram contact whose id is not known yet waits in `ar_telegram_phone_<digits>` or `ar_telegram_user_<username>` until the worker moves it into `ar_telegram_<id>` on their first message | Workers and `/api/messengers/contact-space` | Ignored; private |
| `whatsapp-autoreply/companies/<slug>/`; additional accounts: `whatsapp-accounts/<accountId>/whatsapp-autoreply/companies/<slug>/` | Per-account, per-company accountant instructions/skill copy, receipt images, `ledger.csv`, backups, and local provider workspace state | WhatsApp accountant worker | Ignored; private accounting data |
| `subscriber.log` | Structured resume/subscriber events | subscriber | Ignored |
| `claude-account.json` | Last locally resolved Claude account email and timestamp, owner-only and valid for 30 days; lets startup account registration avoid opening macOS Keychain | `lib/claude.ts`, account discovery | Ignored; mode `0600` |
| `claude-cli-login.log`, `.1` | Bounded JSONL Claude CLI/native OAuth lifecycle diagnostics; authorization codes, query strings, cookies, and account data are omitted | Claude login route and Electron internal-browser controller | Ignored; appended with mode `0600`, rotated at 512 KiB |
| `usage-cache.json` | Versioned incremental usage scan cache | `lib/usage/cache.ts` | Ignored |
| `claude-auth-diagnostics.log` (data dir; rotated to `.1` past 2 MiB), `claude-auth-debug/` (newest 10 CLI debug logs) | Secret-free record of Claude's stored sign-in, written by two producers into one file. The macOS installer snapshots it at each update phase and runs a detached 25-minute monitor (`CORTEX_CLAUDE_AUTH_DIAG_SECONDS`). The app server (`lib/claude-auth-diagnostics.ts`) logs every renewal by `ensureClaudeLoginFresh` (credential before/after, pid, exit code/signal, duration, and the renewing CLI's `--debug-file` under `claude-auth-debug/`, which the CLI redacts), a while-running watcher's every stored-login change (rotated, cleared by the CLI's invalid_grant wipe, missing), every CLI that holds the shared `.oauth_refresh.lock` (from its `.lock.owner` pid, polled every 0.2 s: refreshed, cleared, or held without saving a new login, i.e. a lost rotation; valid-login checks are not logged), the Claude processes alive while the stored login is within the CLI's 5-minute renewal window or expired and not yet rotated (on every change of that set, watcher every 30 s, so a client that bypasses the lock is still named), and each Claude turn that raises the sign-in gate. Content: Keychain item rc/cdat/mdat, token length plus 8-hex SHA-256 fingerprint, expiry, scopes, `claude auth status` booleans from the CLI the app runs, CLI/Claude Desktop versions, lock files, and Claude/Cortex processes with pgid, parent chain and flag names. Never a token, flag value, prompt or account email. `CORTEX_CLAUDE_AUTH_DIAG=0` disables both producers; the app side writes only in servers the app launched (Electron passes `CORTEX_DATA_DIR`), never from verifiers or scripts. | `install.sh` (`claude_auth_snapshot`, `start_claude_auth_monitor`), `lib/claude-auth-diagnostics.ts` | Local support data; ignored |
| `install-<id>.log`, `.1` | Per-product App Store audit trail: started/succeeded/failed, version and package source, phases, each command with its output and exit code, refusals before any installer ran, errors only the Store renderer saw (`[ui]`, via `/api/appstore/install-log`), agent (MCP) requests, native AI Trader steps. Written by `lib/install-log.ts` and, for Electron-owned steps, `appendAppStoreInstallLog` in `electron/main.js`. Redacted on write; moved to `.1` past 16 MiB at the start of an operation | Engine entry points, `startOperation`, install routes, script installers, settings route, lifecycle jobs; `verify:appstore-install-log` | Ignored |
| `install-failed-<timestamp>-<pid>.log` (data dir; newest five) | macOS copy of `install.log` from a run that exited non-zero, followed by exit code, failing step, previous build tag and whether it was an in-app update. Survives the next attempt, which overwrites `install.log` and `update.log` | `install.sh` | Local support data; ignored |
| update/install logs, `install-voice-realtime.log` | Update, installer, and realtime-voice start/progress diagnostics, bounded s0–s6/r0–r6 timing summaries, bounded raw speech-event names/order, available response/turn/item IDs, and transcript character counts (never transcript content), audio-control source/action/accepted metadata, and business-call media facts: allowlisted stage, bounded elapsed time, capture-track enabled/muted booleans, and a bounded host/remote close class. Voice logs contain no transcript, raw tool output, path, command argument, secret, session id from the MCP route, PCM/audio, device label, or call target. | updater/installers and realtime voice start/session routes | Local support data; ignored |
| `update.log` launch markers; OS-temp `cortex-update-<uuid>.ps1`, installer, stdout/stderr files | Each Windows app update/voice repair seeds a unique attempt marker. Spawn errors and exits without completion append a bounded failure category/exit code and terminal marker for that attempt. The fixed Windows worker clears inherited GitHub tokens, verifies the release installer digest/size, forwards output with shared-file access to an 8 MiB log (terminal result always retained), emits live heartbeats, and removes its temporary files at completion. POSIX retains its original markers and background handoff. | `lib/app-updater.ts`, `lib/windows-update-launcher.ts` | Ignored support log; transient wrapper/output, no credential values in the wrapper |
| `install-footprint.tsv` | Ownership record of what the standalone installer created (see “Install footprint and uninstall”). Paths and package names only; no credentials. | `install.sh`, `install.ps1`, `uninstall.sh`, `uninstall.ps1`; `verify:uninstall` | Ignored local installation metadata; removed by uninstall |
| `app-install-result.json`, `app-install-result.json.<uuid>.tmp` | Successful standalone Windows installs atomically save schema version 1, source `standalone-installer`, the packaged version tag and UTC completion time. Windows update status accepts only a bounded valid record matching the current bundled version and newer than the old error log. Older/current in-app attempts keep their own log result. Legacy errors predating the bundled build are treated as history. | `install.ps1`, `lib/app-updater.ts` | Ignored local installation metadata; no credentials or transcript; excluded from standalone packaging |
| `voice-tts/pocket-model/` | The one copy of the Pocket English model (`model.safetensors` 219,029,196 B, `tokenizer.model`), sha256-pinned in `lib/voice/pocket/manifest.ts`; installed by VoiceModelGate from the `Pocket-English-model.tar.gz` release asset. The archive itself is deleted after install; an interrupted transfer leaves only `voice-tts/.downloads/Pocket-English-model.tar.gz.partial`, removed on completion. No other copy may exist (`scripts/voice-assets/pocket-model/` weights in the data dir are a legacy duplicate removed by `lib/voice/migrate-legacy-voice.ts`). |
| `voice-tts/profiles/jarvis/pocket.safetensors` | The cloned-voice state, copied (sha256 3df5a235...) from the bundled `jarvis-pocket.safetensors` by `tts_pocket.py --prepare`. |
| `voice-tts/.daemon.lock`, `voice-tts/.locks/*.lock` | Cross-process "exactly one" locks: owner pid + OS start time (+ daemon child pid/start time) so a recycled pid is stale and a killed owner's daemon is reaped. One Pocket daemon per machine; one download per model; one runtime build. |
| `voice-tts/consent.json` | Time of the user's agreement to download the voice (written when the download starts; `model` names the Pocket release). A record naming Qwen is removed by the one-time migration. The macOS/Windows installer runs the generated Node cleanup against the resolved Cortex/W3I data root before relaunch; `instrumentation.ts` retries on startup, and the Voice-model route remains an idempotent backstop. Only a complete cleanup writes `voice-tts/.legacy-voice-migrated-v1`; a live lock, missing canonical Pocket copy or error leaves the marker absent for retry. |
| `voice-tts/.venv/` | Pocket environment (`pocket-tts==2.1.0`, PyTorch): created by VoiceModelGate with the managed uv + Python 3.12 on the first consented download, or by the installers only with `CORTEX_INSTALL_EAGER_POCKET_TTS=1`; an existing one is reused. | platform setup/installers and local TTS provider | Ignored; generated runtime, not user data |
| `voice-tts/.venv-s-*`, `.venv-backup-*`, `.venv-failed-*` | Windows direct TTS setup uses a short staging prefix for long PyTorch paths, installs fixed Pocket dependencies without eager bytecode compilation, qualifies real offline PCM, promotes and rechecks, then removes the previous environment. Failure restores the previous environment. An old loaded DLL can retain a rollback copy for later cleanup. All generated cleanup targets are contained immediately below the managed voice root. | `electron/voice-windows-install.js` | Ignored replaceable Python runtime; no user profile overwrite |
| `voice-tts/pocket-model/` | Checksum-verified Pocket English model and tokenizer downloaded from the fixed dedicated `pocket-tts-model-weight-dist` GitHub Release asset. Explicit in-app prebuilt TTS setup validates the pinned archive SHA-256 and both inner file hashes before a staged model directory replaces the old one; failure restores the previous managed directory. | platform installers, Electron Pocket setup and local TTS provider | Ignored; replaceable managed model state, no user audio or text |
| `voice-runtime/{stt,tts}/current/` under the shared `~/.cortex-ai-sessions/` root | Optional prebuilt voice code and Python dependencies. A fixed manifest names the exact component, version, minimum macOS, Python/script entrypoints and source/lock hashes. Electron and Next accept only a contained regular entrypoint with matching hashes; unsupported or absent artifacts leave the bundled helper path active. Models, user voice profiles, transcript and credentials stay outside this immutable code root. The v0.1.1 public release passed direct download/activation and PCM qualification on Apple Silicon macOS 26; other targets retain the managed installer. | Electron voice controller and Next local Pocket provider | Ignored replaceable runtime; not a user transcript or credential store |
| `voice-tts/profiles/jarvis/pocket.safetensors` | Owner-only installed copy of the bundled reusable Jarvis Pocket clone state. Explicit in-app setup verifies the bundled SHA-256 and preserves an existing different voice profile instead of overwriting it. No source audio, WAV, or transcript is copied into state. | Pocket setup helper, Electron Pocket setup and local TTS provider | Ignored owner-only profile; direct setup never overwrites a different profile |
| Active local TTS leases and Pocket daemon | Opaque renderer-generated UUIDs and expiry times live in the Next process only. A local voice session renews its lease every minute; Stop, navigation and unmount release it. An abandoned lease expires after three minutes, then the idle daemon exits after 60 seconds. No audio, transcript or profile is stored in the lease. | Local voice composer, capability/lease routes and TTS provider | Process memory only; reset on server exit |
| Active Read Aloud sessions | At most four process-local random handles bind a temporary empty cwd, ephemeral Codex app-server thread, output-only WebRTC negotiation, synthetic provider lease and bounded self-debug record. The record contains only lifecycle stages and allowlisted failure facts. Stop, connection failure, idle expiry and process exit reap the child and cwd. The renderer keeps playback phase, selected message id and an immutable incident reference; Cortex writes no read-aloud text, SDP, transcript or audio to state/Sentry. | `lib/voice/codex-read-aloud.ts`, `/api/voice/read-aloud`, renderer read-aloud controller | Process/renderer memory only; reset on server or renderer exit |
| MCP manager recovery incidents | Random operation/incident UUIDs plus provider and bounded evidence-availability/readback stages. The renderer retains only the current error target. Commands, URLs, environment values, credentials, tool arguments and provider output are excluded; Self-fix performs readback only. | MCP/Antigravity/My MCPs panels and `lib/self-debug/` | Shared bounded self-debug process memory; never provider configuration or durable app state |
| `apps/capforge/` | App-owned durable CapForge state outside the replaceable manifest package: jobs, runtime cache, native UI/autosave/presets/fonts, shell user data and owner-scoped daemon socket. The v2.4.4 shell and MCP derive this root from the active Cortex data root; user-selected media and exports remain at their original paths. Generic uninstall removes `appstore/capforge` but preserves this root. Legacy Core installer receipts/journals are no longer read or written. | External `thisiscortex/cortex-app-capforge` native shell, daemon, CLI and MCP | Ignored owner-only product state; explicit user data retained across uninstall/reinstall |
| `addons/dopamine-hyperliquid/current/` | Cortex-managed copy of the full bundled trading project, its dependencies, pinned `tradingview-mcp/` checkout, loopback monitor, and provider marketplace/plugin sources | Dopamine installer/config controller | Ignored; replaceable runtime |
| `addons/dopamine-hyperliquid/data/config.json` | Public Hyperliquid master/subaccount address only | Dopamine config controller | Ignored; preserved across uninstall |
| `addons/dopamine-hyperliquid/data/execution.env` | Public account address plus optional Hyperliquid API/agent-wallet private key loaded only by the explicitly started supervised trading worker | Dopamine config controller and installed trading runtime | Ignored; owner-only (`0600` file under `0700` data directory), preserved across repair, deleted on uninstall |
| `addons/dopamine-hyperliquid/data/service.json`, `rules.json` | Mutable service source/filter/risk policy and exit rules initialized from safe bundled defaults; includes pair/timeframe/direction and strategy `indicatorType` whitelists | Dopamine service manager and worker | Ignored; owner-only, preserved across repair/uninstall |
| `addons/dopamine-hyperliquid/data/positions-state.json`, `mcp-signals.jsonl`, `service.log`, `service-supervisor.log` | Worker position/rule state, optional signal queue, worker events, and combined supervisor/worker output (reads are tail-bounded) | Dopamine trading worker/supervisor | Ignored; runtime data |
| `addons/dopamine-hyperliquid/data/service-run/` | Desired-running marker, verified supervisor/worker PIDs, restart metadata | Dopamine service manager/supervisor | Ignored; owner-only runtime control state |
| `addons/dopamine-hyperliquid/data/tradingview-connection.json`, `tradingview-recovery.lock` | Latest secret-free TradingView CDP decision/result, optional first-launch `retryDecision`, and the short-lived cross-provider recovery lock | Explicit chart recovery through `tradingview-ensure.js` | Ignored; owner-only diagnostic/runtime coordination state |
| `addons/dopamine-hyperliquid/plugin-safety-migration.json` | Schema-v1 diagnostic: absent/ready/pending state, provider safety booleans, bounded counts, bundled code SHA-256 and safe error codes. Startup and each named activation reread code independently of this marker. Migration atomically replaces only `mcp/launcher.mjs`, `skills/dopamine-trading/SKILL.md` and `.mcp.json` in identified managed/plugin-cache roots; provider registry/version, install-state version, dependencies, trading data, keys and running services retain ownership. Symlinks, hardlinks, unowned writes and unverified Claude registry paths fail closed. | `lib/dopamine/plugin-safety.ts`, `plugin-safety-files.ts` | Ignored; owner-only diagnostic, no paths, secrets or account data |
| `addons/dopamine-hyperliquid/install-state.json` | Runtime version/source, pinned TradingView MCP revision, provider install results, and last installer error | Dopamine installer | Ignored; owner-only |
| `addons/dopamine-hyperliquid/current/run/monitor/` | Loopback monitor PID, token, URL metadata, and logs while installed | Standalone monitor launcher | Ignored; owner-only runtime state |
| in-memory CLI update jobs/check cache | Bounded operation output and short-lived vendor version checks | `lib/cli-update-manager.ts` | Process-local only; never persisted |
| in-memory core-tool receipts | Session-owned provider-CLI wrapper receipts and Council jobs, bounded diagnostic stages/results, abort controllers, and one-hour terminal retention | `lib/cortex-tools/{cli-update,council}.ts` | Process-local only; never persisted; host restart/expiry is unknown, not success |

The exact `.gitignore` is authoritative for the checkout. If a new runtime file
is added, update `.gitignore` and this table in the same change.

Next standalone builds consume a shared, path-aware runtime-state policy during
output tracing. `electron/copy-assets.mjs` removes and then asserts the same
policy, and `electron/after-pack.js` asserts before and after copying plus after
external-symlink materialization. Root state fails closed; mixed source/state
roots use narrow reviewed allowlists. In particular, only
`.claude/launch.json` and
`whatsapp-autoreply/config/companies.example.csv` may ship from those two roots;
local agent settings/worktrees, private company/accounting data, all three
Accountant Google state files, Meta keys/catalogs/rollouts, provider homes,
approvals, recordings, memory, generated dev output, and other machine state
cannot become signed release content even if a prior build traced them.

CapForge state ownership now follows the manifest-app contract. The signed
package under `<CORTEX_DATA_DIR>/appstore/capforge/current` is replaceable;
generic uninstall stops its declared services and removes that package root.
The app-owned native shell, daemon, CLI and MCP keep durable jobs, runtime
cache, UI/autosave/preset/font state and their owner-scoped socket under
`<CORTEX_DATA_DIR>/apps/capforge/`. User-selected media, projects and exports
remain at their original paths. Core neither interprets those product files nor
retains a CapForge-specific receipt, journal, capability registry, IPC bridge or
cleanup transaction. The private app repository is the source of truth for the
state schema and conservative recovery behavior.

### Imported conversation projects

“Continue in CLI” writes a durable, user-owned project outside the normal
Cortex state root. The default parent is
`~/Documents/Cortex/Imported Conversations`. With no explicit folder, Cortex
creates a title-derived child project there. A folder chosen in the UI is instead
the exact project cwd: its name is preserved, existing files and prior sessions
are retained, and each imported archive is added under the collision-free
`.cortex/conversation-imports/<title>-<conversation-id>/` namespace. An archive
is assembled in a hidden temporary sibling and atomically renamed only after
verification.

| Path inside the standalone project or namespaced archive root | Contents |
|---|---|
| `conversation.json` | Versioned `cortex.conversation-project` archive with message graph, active branch, assets, metadata, and completeness. |
| `source/raw.json` | Provider response after recursive sensitive-key/query redaction. |
| `assets/` | Downloaded referenced files with hashes and bounded sizes. |
| `CONTEXT.md` | Human/agent-readable conversation context. |
| `AGENTS.md` | Instructions for an agent continuing work from the archive. |
| `.cortex/import-report.json` | Counts, warnings, completeness, failures, and source metadata. |

Per-asset and total-download defaults are 250 MiB and 1 GiB, with two concurrent
downloads. Failed assets produce a partial import report instead of silently
claiming completeness. Existing non-empty project targets are accepted without
overwriting their contents; filesystem roots, files, and symlinked target/import
directories are rejected. Running import progress, minimized activity pills,
and ready/error notifications are
ephemeral renderer/server-process state only; they are not written into the
imported project.

## ChatGPT Dots watcher

`lib/dots/watcher.ts` keeps one `globalThis` (`cortex.dotsWatcher`) cache per
Next process: the account's dots, the newest 60 messages of each DM room,
seen message ids (at most 2,000, for notification dedup), pending-reply and
panel-viewing leases. Nothing is written to disk; ChatGPT stays the owner of
the dot and its history. The first read of a room only sets a baseline, so
existing history never notifies. Cadence is 2.5 s while a panel is open, 4 s
while a reply is expected, 15 s otherwise, 2 min without a dot or login, with
backoff to 60 s on errors. A renderer renews a dot's viewing lease (6 s) only
while that dot's panel is open in a visible, focused window; a panel left open
behind other apps neither suppresses notifications nor marks replies read.
The renderer keeps the newest seen dot reply per
dot in `localStorage` `cortex.dots.lastSeen.v1` (`{dotId: createdAt}`) for the
unread badge; a dot seen for the first time starts read.
Side-chat launcher visibility is the renderer-local boolean
`cortex.dots.showBubble.v1`. Settings and the bubble's right-click **Hide GPT
Dot** action update the same key; hiding it does not stop the watcher or system
notifications.

Remote web-chat HTML previews live only in the Next process on
`globalThis[Symbol.for('cortex.webArtifacts')]`. The registry stores exact
assistant HTML plus a bounded display title, keyed by SHA-256 over the popup
conversation/message identity and bytes. It retains at most 64 entries, 16 MiB
total and two hours, with access-order eviction; nothing is written to disk or
provider history. The served page receives a CSP sandbox and no Cortex bridge,
cookies, cwd, transcript, provider token or Internal Browser capability.

## Renderer-local UI state

Selection Reply drafts and staged composer replies are module-memory maps keyed
by the complete conversation identity, scoped to the renderer process. They
survive chat navigation and component remounts, never write quotes/comments to
localStorage or the filesystem, and disappear on relaunch. Pending reply sends
retain their original session/mode ownership so late completion cannot erase
another session's draft. Only an ordinary send/steer persists the formatted user
message in the provider transcript. Missing or ambiguous row anchors do not
redirect a saved draft to another entry.

Session side chats are in memory only. The server keeps one handle per
provider/session on `globalThis.__cortexSessionSideChats` (fork process or
app-server connection, bounded replay history of ≤20 user messages / 80k chars
/ 8k per entry); the renderer keeps messages in a module map keyed by
provider/session. Panel-open and selection-prefill state is likewise held in a
renderer-memory map keyed by provider/slug/session, so navigation never moves
one session's side-chat UI onto another. Claude forks run with
`--no-session-persistence` and Codex
forks are `ephemeral: true`, so no transcript, rollout, `thread/list` entry,
sidebar row or usage record is created. Everything is lost on close, idle
timeout (30 min), session delete, or app restart.

The renderer stores non-secret presentation preferences in Chromium
`localStorage`. These values are profile-local, are not synchronized through
`settings.json`, and may disappear when browser/Electron site data is cleared.

Session Workbench tab topology, owned terminal PTYs and file-preview targets are
also process-memory only. Mobile Emulator uses one deduplicated tab per
Workbench owner, while its device attachment retains the separate bounded
mobile owner format required by Electron IPC.
Terminal sessions carry a bounded provider/session conversation-owner key inside Electron and
all PTY mutations require the same key; file-preview targets use a renderer map
with explicit draft adoption and owner cleanup. Neither map is written to
`localStorage`, provider transcripts or settings, and relaunch drops both.
The next local turn receives only bounded hidden metadata for these resources;
terminal output and file contents remain excluded. Values are JSON-escaped and
labelled untrusted; Browser URLs come from native context/MCP rather than the
possibly stale renderer tab label.
Native Browser pages retain the shared product profile/cookies, but their
workbench owner scopes page visibility, bounds and actions. Selected elements,
unsaved recordings and diagnostic events carry the same owner and are filtered
before snapshot/prompt readback or clear. Saved recordings and browser history
remain explicit profile-wide data. Browser capabilities contain the exact
provider-qualified workbench owner, so identical provider session IDs cannot
resolve to another provider's pages.
Each live page also owns Chromium's visual pinch scale (100–300%, initially
100%). It follows the page's existing `WebContentsView` into and back from a
detached window, but Cortex does not write it to settings, history, or the
browser partition; closing the page or relaunching the app resets it.

| Key | Value/default | Owner |
|---|---|---|
| `cortex.sidebar-folders` | Version 1: per-provider custom folders `{id,cwd,label,nativeSlug?}` and placements `{slug,sessionId,folderId,folderLabel?,folderCwd?}`. The optional pair remembers a native target, so an emptied project keeps its header while moved rows remain. Native session identities/cwd are unchanged. Empty custom folders persist; first-send adoption records a native-slug alias to avoid a duplicate empty header (when that native project already exists, the folder header absorbs all of its rows and the native header is dropped, so a reused directory renders once), and removing a folder drops its placements. Missing/corrupt preferences show original groups. Writes commit before UI publication and storage failure preserves prior grouping. Agent folder/move MCP tools reach this same main-workspace store over the private Electron host/IPC and require persisted readback; there is no server-side replica. | `useSidebarFolders`, `sidebarFolders.ts` |
| `cortex.last-active-working-directory` | Last opened local session cwd, shared across local providers; unsent drafts do not replace it. Missing/unavailable storage falls back to the in-memory last folder or the server default. | `useLastActiveWorkingDirectory` |
| `cortex.theme` | `dark` by absence; `light` when set. Also written to a host-scoped cookie of the same name, which wins on read because this table's storage is lost when the packaged app moves to another port. | `lib/theme-preference.ts`, pre-paint script and workspace theme toggle |
| `cortex.sideChatByProvider` | JSON partial `Provider -> side chat` map; defaults come from the current provider's seeded pairing | floating side-chat selector |
| `cortex.sessionAppsToolbar.collapsed` | `1` when the session apps toolbar under the composer is folded to the left; absent or `0` means open. | `useToolbarCollapsed` |
| `cortex.sidebar-collapsed-projects` | Version 1: `{version,providers:{<provider>:[slug,...]}}`, the sidebar folders the user closed, for at most 2000 slugs per provider (oldest evicted). Absent means open. Deleting or locking a project drops its slug. Missing/corrupt preferences show every folder open; a failed write still toggles until reload. | `useSidebarCollapsedProjects` |
| `cortex.sidebar-tag-filter` | Version 1: `{version,providers:{<provider>:[tagId or "untagged",...]}}`, the tags ticked in that provider's sidebar Categories filter. Holds no project path. Ticks that no longer name a tag are ignored. |
| `cortex-perspective-preferences-v1`, `cortex-perspective-library-view-v1` | Version 1 ordered `{version:1,pinnedIds:[id,...]}` for at most 100 Brains plus the profile-local `list` / `categories` Manage-library view. Only pinned entries appear in the chat picker; Manage owns pin/unpin and drag/keyboard ordering. A missing pin value migrates existing user-created Brains as pinned, while bundled defaults remain unpinned; a missing/invalid view falls back to List. Legacy migration input only after host-owned `brain-preferences.json` initialization; subsequent UI/MCP changes use host state. Contains no prompt, transcript, path or active-session selection. | `components/perspectives/{preferences,usePerspectiveState}.ts` |
| `cortex.sidebar-width` | pixel width, default 260; clamped 220–480 | main project sidebar |
| `cortex.browser-dock-width` | pixel width, default 560 | main workspace browser dock |
| `cortex.terminal-height` | legacy pixel height retained for downgrade compatibility; the tabbed right workbench does not consume it | legacy terminal dock |
| `cortex.view.sidebar-open` | boolean, default true | project sidebar visibility |
| `cortex.view.terminal-open` | legacy boolean reported by older builds; ignored on startup so it cannot attach a terminal to the wrong session | View menu compatibility |
| `cortex.view.browser-open` | legacy boolean reported by older builds; ignored on startup so it cannot attach browser pages to the wrong session | View menu compatibility |
| `cortex.view.changes-open` | boolean, default false | View menu/workspace |
| `cortex.view.whatsapp-visible` | boolean, default true | sidebar section |
| `cortex.view.remote-resume-visible` | boolean, default true | sidebar section |
| `cortex.browser-tools-size` | pixel width, default 250 | Browser Tools split pane |
| `cortex.browser-device` | device preset key, default `responsive` | browser viewport toolbar |
| `cortex.browser-device-rotated` | boolean, default false | browser viewport toolbar |
| `cortex.deleted-projects.<provider>.<source>.<scope>` | JSON array of up to 200 project slugs whose folders were successfully deleted or whose protected groups the user explicitly hid | local/WhatsApp Recents lists |
| `cortex.usage.settings.v1` | JSON range/group/metric/chart preferences | usage dashboard |
| `cortex.appstore-subscription.v1` | last successful hosted subscription status, with expiry but no Whop credential or account email | App Store stale-while-revalidate presentation cache; fallback metadata only, never Store-open validation authority |
| `cortex.session-fork-targets.v1` | Bounded newest-128 target→fork links containing IDs, source display label and inherited count only; no capability, prompt, archive body, tool data or credential. Every restore revalidates durable server target/source and rereads bounded history; stale links are removed. | Fork lineage presentation recovery |
| `cortex.session-fork-prepared.v1` | Bounded newest-16 prepared-fork hints containing fork ID, selected target provider, source display identity, inherited count and update time only. Capability, cwd, request ID, inherited body and credentials are never persisted. Relaunch revalidates host status/history; `ready_draft` mints a fresh short-lived capability, `adopted` opens the canonical target, and `reconciliation_required` never sends or mints again. Adoption removes the prepared hint. | Prepared-fork relaunch recovery |

Browser Tools visibility is renderer-only state: each browser mount starts with
the tools closed, while the saved `cortex.browser-tools-size` is reused when the
user opens them.

Panel dimensions are clamped again when used; storage is a preference, not a
trusted layout input. Theme is restored before paint, while other values are
restored after mount to avoid Next.js hydration mismatch.

Successfully deleted projects remain hidden across app restarts because their
provider-owned transcripts may still exist. The permanent-delete action removes
the resolved working directory recursively but does not delete those transcript
stores. Older `cortex.removed-projects.*` presentation-only preferences are not
used by this destructive workflow, so previously hidden folders become visible
for explicit path confirmation.

The App Store subscription cache is loaded when the Store drawer opens, but its
active state remains hidden and cannot satisfy a renderer Install/Open action
until that open's forced hosted check settles. A successful check replaces the
display; an unavailable check may reuse only non-authorizing metadata and error
copy, while an invalid, inactive, expired, or wrong-product license becomes an
authoritative locked result. The saved cache is not overwritten by a transport
failure, so a later open can retry, but it never grants access. Install routes,
paid-product launch routes, and native window Open IPC independently force
server-side entitlement validation and do not trust renderer storage. The local
validator also fails closed on an invalid or elapsed hosted `expiresAt`, even
when the accompanying boolean is stale.

## Settings contract

`lib/settings.ts` owns normalization and backward compatibility. Current fields:

- `autoReplyEnabled`: derived legacy/convenience boolean;
- `autoReplyProviders`: provider enablement, normalized to at most one active;
- `whatsappSystemPrompt`: the persona/system prompt the WhatsApp bot answers
  with (its "soul"), edited from the WhatsApp bot's settings modal (gear icon
  in the sidebar section); falls back to
  a built-in default when blank or missing, capped at 4000 characters;
- `resumeSubscriberEnabled` and `resumeSubscriberProviders`;
- `resumeSubscriberRegistered`;
- `defaultProvider`;
- `permissionMode` (`default`, `plan`, `full`);
- `autoUpdateEnabled`: defaults to true when missing; an explicit false is
  preserved. Controls release checks and the offer banner, not unattended
  installation. About broadcasts an ephemeral same-origin change notification
  after a successful save; the workspace rereads `/api/settings` rather than
  trusting notification data, and reconciles again on focus/visibility;
- `promptSuggestionsEnabled`: defaults to true when missing; false stops the
  Claude flag, the Codex `thread/sample` call and the composer request;
- `agentModelByProvider`;
- `agentReasoningByProvider`;
- `agentFastModeByProvider`: a complete canonical-provider boolean map owned by
  Cortex global `settings.json`; only Claude and Codex may persist `true`, all
  other providers normalize to `false`, and missing/legacy values default off.
  A saved supported-provider preference remains present when the selected model
  or live capability becomes unavailable, but route-time eligibility fails
  closed until support returns. This field never writes Claude
  `~/.claude/settings.json` or Codex `~/.codex/config.toml`;
- `localLlm` (base URL, optional key, runtime/model cache and metadata);
- `installedProducts`;
- `fontScale`; and
- `knowledgeGraphInitialBuildDone`.

Readers tolerate missing/legacy values. Writers save a fully normalized object.
When adding a field:

1. add its type and default;
2. normalize untrusted disk input;
3. preserve backward compatibility;
4. validate route PATCH input;
5. decide whether any value must be withheld from the public GET response;
6. update bot/subscriber subset readers if they need it; and
7. update this document.

Local LLM API keys must never be returned verbatim to the renderer; public
settings expose only whether a key exists.

## Atomicity, bounds, and caches

Several state modules intentionally bound growth or write atomically:

- `settings.json` (`lib/settings.ts`) is written through a sibling temp file
  and a rename, so the messenger sidecars and other readers never see a
  truncated file. `loadSettings()` returns defaults only when the file is
  missing. Any other read failure (EMFILE in a long-running app, EACCES, a torn
  read) answers with `globalThis.__cortexSettingsLastGood`, the last settings
  this process read or wrote. With no such copy it throws instead of handing a
  caller defaults to save over an intact file. The first writer creates the
  product state directory recursively before creating that sibling temp file;
  concurrent first-run writers therefore cannot fail with `ENOENT`. A file
  that is not valid JSON at startup is renamed to
  `settings.json.corrupt-<ms>` before defaults apply. Before
  this, a single failed read during an uninstall's read-modify-write wiped
  `installedProducts` (for example WhatsApp disappearing when Telegram was
  removed). `bun run verify:settings-durability` covers these cases;
- legacy session responses use `globalThis.__cortexSessionResponseCache`, shared
  across Next route bundles and Codex/Meta/Local/Claude stores. Its 64 MiB,
  256-entry LRU retains one serialized representation per provider/home/slug/
  session, validated with the exact representation ETag inputs. It stores raw
  JSON bytes and rejects bodies above a 4 MiB per-entry ceiling before metadata
  accounting or unrelated eviction. Larger bodies use canonical readback without
  admission; accounting uses exact Buffer bytes plus
  twice the metadata JSON UTF-8 bytes and a 512-byte per-entry allowance. This is
  a cache-accounting bound, not a total process-heap ceiling. File identity,
  verified native title, display alias, Claude turn-ending state and effective
  settings invalidate reuse. Active turns/compaction and errors are not cached;
  PATCH, rename and DELETE release entries. It persists no response to disk;
- Codex, Meta and Local retain separate parsed-rollout maps, each with 64 entries
  and a 32 MiB source-byte proxy budget; the existing policy can retain one
  oversized entry. Claude retains four entries under the same default source
  budget. These module-local caches can still be duplicated by route bundles;
  reducing constants does not create a shared parsed-object budget;
- the session-transcript worker keeps a process-local 128 MiB logical LRU of
  normalized pages plus compact incremental parser state. Its isolate retires
  after 60 idle seconds, releasing this ephemeral cache; active/queued work and
  renderer-loaded history are not trimmed. The next request starts a fresh
  validated worker. Complete plain and decompressed JSONL records have a
  separate 16 MiB ceiling; the 256 MiB plain-source, 70 MiB decoded-zstd,
  128 MiB normalized-cache and 2 MiB response budgets remain independent. It
  persists neither raw JSONL nor offsets: provider rollout files remain
  authoritative, worker restart causes a full rebuild, and `.zst` scratch stays under the ignored
  `.cortex-run/session-transcripts/` owner-only temporary subtree. Regression
  transcript/artifact hashes are debug evidence only and are never computed or
  traversed by production session open, pagination, polling, or cache reads;
- session metadata snapshots live under the ignored, package-excluded
  `STATE_DIR/.cortex-run/session-index/`. Each provider/home scope publishes an
  atomic `current.json` pointer to owner-only immutable generation directories,
  each shard contains at most 500 rows, and only the current plus previous
  complete valid generation are retained. Corrupt current data falls back to
  previous. Rows contain metadata only, never messages or credentials, and are
  published with `codexPathPolicyVersion: 1` in Codex/Meta/Local manifests.
  Older or incompatible generations in those scopes are not replayed: the
  first catalog request rescans provider metadata before returning rows. This
  prevents cached Windows verbatim-prefix slugs from seeding broken session
  URLs without changing provider files, settings identities or other-provider
  caches. Rows are
  canonicalized by provider/home/slug/session ID before a new generation is
  written; an older duplicate snapshot is normalized in memory when read and is
  repaired on the next refresh without changing provider-owned files. A
  process-local provider-root watcher stores only dirty/refreshed counters and
  timestamps in memory; it is unref'ed, falls back to a 60-second rescan where
  recursive watching is unavailable, and never persists filesystem events. A
  newly loaded durable snapshot establishes a clean watcher baseline for one
  fallback interval; future filesystem events still mark it dirty immediately;
- the Claude and Codex/Meta/Local catalog scanners keep a process-local per-file
  memo on `globalThis`, keyed by provider home and file path and validated by
  device, inode, size, mtime and ctime from a stat taken before the read. An
  unchanged transcript is not reopened for its title or header; each rescan still
  walks and stats every file. Each scan replaces the memo with the files it
  visited, so a deleted file leaves it and its size follows the provider's file
  count. A failed read is never remembered. Nothing is persisted, because titles
  of later-locked chats must not outlive the snapshot's Chat Lock filtering, so
  the first scan after a restart reads every file again;
- the same scans remember, in process memory, which temp-folder projects were
  found dead, so each dead project skips the full directory resolver. A verdict
  ends when a session changes, a dead directory reappears, or after five minutes;
- catalog Electron fixtures keep provider files in a server-only canonical OS
  temp root and browser state in separate scratch `userData`/`sessionData`
  directories with a nonpersistent partition. They retain real GUI `HOME` and
  never write a test provider path into durable settings;
- per-session settings are pruned to 1,000 recent entries and use temp+rename.
  The `rea` boolean is false for legacy/new rows and enables the installed REA
  MCP only for that exact typed local session; installation alone grants no
  turn access. The setting survives draft/fork adoption like the existing
  Computer/Obsidian/CapForge choices. The REA package and install receipt live
  under `appstore/rea/`; the signed `current/vendor/` tree owns the pinned
  JADX 0.7.1 and Apktool 2.12.1 bridges. Task-scoped dependency installations now
  live under `data/dependencies/<id>/<version>/<platform-arch>/`, with
  `dependency-receipts`, `dependency-jobs`, `dependency-sessions`,
  `dependency-locks` and `dependency-staging` alongside them. Private
  `dependency-checkpoints` hold bounded Evidence/Unknown bundles during worker
  refresh; a failed restore retains its recovery checkpoint. These can contain
  target content and are local data, never error-report payloads. Managed artifacts
  are verified/probed rather than trusted from a receipt; old
  `current/managed/java.json` is a discovery hint. Data survives package
  replacement under the existing App Store policy. Live proxy/install owners
  block removal; dead job owners yield interrupted status. Uninstall does not
  remove external `~/.rea`, analyzer
  installations/licenses, or user-selected Evidence output;
- usage cache uses a version and unique-temp+rename, reusing file summaries by
  mtime/size/parser version. Cache v5 remains readable; older Codex/Meta summaries
  stay visible while asynchronously reparsing to recover per-bucket quota and
  `cache_write_input_tokens`. That inclusive-input sub-bucket is removed from
  uncached input and stored in `cacheWrite5m` as a pricing slot (Codex's TTL is
  30 minutes). One process-global scan per state root is shared across summary,
  session and tool reads in separate Next route bundles. Dashboard quota only
  peeks at the last published index for Codex fallback; quota reads and quota
  refreshes never start or refresh that scan. Partial published indexes copy
  their file map; index-keyed event and
  summary memoization cannot reuse results after a scan publishes new data.
  Temporary writes live under the ignored, package-excluded
  `.cortex-run/usage-cache/` subtree. Persistence serializes file summaries
  incrementally, avoiding a second giant serialized cache string, and skips
  unchanged scans;
- live provider quota loaders are shared on `globalThis.__cortexLiveQuotaLoaders`
  across Next route bundles, coalescing requests and caching success/failure for
  30 seconds, or until one second after the earliest window reset a value reports.
  Running Claude turns (`rate_limit_event`) and default-account Codex app-servers
  (`account/rateLimits/updated`) push in-memory observations through
  `globalThis.__cortexLiveQuotaIngest`; a request started before a push cannot
  overwrite it. A pushed value is cached for at most five seconds, because its
  headers predate that call's own usage; the next read after a turn fetches.
  Burn's quota and countdown clock are component state reset on every opening
  (never persisted); parsers drop a reset later than observation + window length
  + 15 minutes. Codex reads use one turn-less `codex app-server` held on
  `globalThis.__cortexCodexQuotaAppServer` and closed after two idle minutes or any
  failed read; it stores nothing and Cortex still never refreshes a Codex token itself. Antigravity's loader delegates quota authentication to the native
  CLI's zero-turn `/usage` command with auto-update disabled, an eight-second
  process deadline and bounded output. It retains only normalized model-group
  windows and their observation time in memory. Cortex reads/writes no Google
  credential for this path and never logs CLI output. Failure preserves the last
  measured snapshot as stale; local token counts have no subscription denominator.
  Burn owns one renderer request/controller per provider, independent from its
  summary scan polling; a slow Antigravity process cannot mutate summary progress,
  refetch another provider or delay cached Burn statistics.
  The composer keeps a separate nonpersistent renderer resource per
  Claude/Codex/Meta provider; subscribers share its request/timer. Last unsubscribe
  aborts the request, clears timers and fences late responses. Hidden/offline
  composers unsubscribe. No quota or polling preference is written to disk or
  localStorage, and `/api/usage/quota/live` never reads the transcript scan index;
- low-quota advice shares that same renderer quota resource. Only while a fresh
  selected window is ≤10% and the notice is not dismissed does its hook read the
  existing alternative provider status routes (and live general quota for
  signed-in quota-capable alternatives). Requests are bounded to ten seconds
  and aborted on provider/observation/visibility changes or unmount. Only provider
  identities and a short-lived readiness result remain in component state;
  credentials are not copied or rendered. An old readiness result expires after
  sixty seconds. Dismissal is local to the mounted provider/model/reset window,
  never persisted. The user-chosen destination and preparation/error state are
  also component-local. Clicking Switch uses the existing Continue JSONL export
  and attachment path, with the exact source metadata cwd, target revalidation,
  idle-source checks and abort fencing. The raw provider JSONL retains Continue's
  existing local-CLI-only contract; no transcript bytes cross popup IPC. The
  main workspace opens the prepared target draft, and Send remains a separate
  user action. Native popup requests hold one transient promise/id/timer per
  popup (60-second timeout), discarded on source closure/acknowledgement; no
  receipt, credential or transcript copy is persisted by the bridge;
- Knowledge Graph serializes writers with a lock and invalidates its parse
  cache after updates;
- browser diagnostics, history, context, extension logs, saved recordings, and
  action lists have maximums;
- bot/subscriber/log/update reads return bounded tails;
- model and project lists use TTL caches;
- composer project-file enumeration is names-only and process-local, caches at
  most 16 canonical home-contained directories for 10 seconds (2 seconds for
  failures), and persists neither names nor file contents; and
- action macro listings keep a bounded recent set.

New persisted collections should define a size/lifetime policy. Avoid unbounded
JSON read-modify-write stores on a hot path.

## Knowledge Graph vault semantics

`obsidian/` is a real Obsidian vault; `Knowledge Graph/` is a content folder.
Graph rebuilds write source/entity notes, and reads reparse those notes. The
vault—not an in-memory JSON artifact—is the source of truth. Manual note edits
can affect search.

Full rebuild may replace derived graph content. Full and incremental writes use
per-doc entity-count ledgers to make repeated whole-conversation sync
idempotent and to attribute exact session contributions during encrypted chat
locking. Missing, corrupt or user-edited ownership metadata causes chat lock to
leave the vault untouched and use the full privacy rebuild. Changing note
schemas requires parser/writer compatibility or a migration.

## Browser state semantics

The native internal browser persists session cookies/storage so OAuth and
extension use survive navigation/restart. “Clear Data” is intentionally broad:
it closes pages and clears selected context/diagnostics plus Chromium cookies,
sessions, storage, cache, auth/code caches, resolver, and shared dictionary data
when Electron exposes those methods.

Gemini and Grok.com conversations reuse this same partition. Electron sends
fixed list/read/send provider requests with its session cookies and returns only minimized IDs,
titles, timestamps, roles, visible text, and warning flags; cookie headers,
Gemini bootstrap anti-CSRF/build/session values, and unused signed asset
metadata do not cross into Next or renderer state. Clearing browser data
therefore also signs these conversation sources out. Gemini sends are constructed
inside Electron from transient bootstrap values and canonical conversation
parent IDs; they do not open a provider page, and those private values are
neither persisted nor returned. Grok's conversation
requests run in a fixed isolated world to inherit its top-level
cookie context; their raw request/response events are excluded from retained
browser diagnostics before provider normalization.
The Gemini/Grok.com side-chat list, selected transcript, draft, in-flight status,
bounded opened-body search index, and any unconfirmed-send reconciliation record
are renderer memory only. The search index keeps at most 40 opened
conversations and 20 KB of normalized text per conversation so Gemini/Grok
recent-window search can match bodies already opened during the current renderer
session. The cross-provider side-chat selector persists only its chosen side
chat per local provider in `cortex.sideChatByProvider`; opening a side chat still
refreshes its list, so the state is not a persisted or account-independent
history cache.
An ambiguous failed send keeps its restored draft disabled until canonical
readback proves acceptance or the user explicitly chooses whether to reuse or
clear it. Grok may create a background
partition-sharing page for one existing-thread send; that page is closed and
removed after the request on success or failure. Separate from that transient
send page, Grok now keeps one hidden partition-sharing transport page warm for
list/read history, resets it on explicit **Reconnect**, and drops it with the
rest of the Browser partition when browser data is cleared.
The `ELECTRON_WEB_CONVERSATION_TOKEN` bridge credential is random per launch,
environment-only, and never persisted as Cortex state.

Saved browser action recordings and global desktop action macros are unrelated
formats in different stores:

- browser recording: page URLs/elements/viewports for `WebContentsView` replay;
- desktop macro: OS input steps using absolute screen coordinates.

Do not mix their APIs or persistence.

## Sensitive data

Treat these as secrets or private user data:

- provider OAuth tokens, ID tokens, cookies, refresh tokens, account IDs;
- Local LLM API keys;
- Meta Model API keys and loopback proxy capabilities;
- WhatsApp auth/session folders and QR codes;
- WhatsApp Accountant group IDs, employee phone numbers, receipt images, ledgers,
  reminders, and connected Google Drive/Sheets metadata;
- prompts, replies, attachments, transcripts, generated files, browser context;
- browser cookies/storage/history/network payloads;
- extension storage and wallet account/transaction details;
- account emails and Cortex Reflex payloads;
- repository diffs and terminal/computer-control logs; and
- installer/private-repository tokens.
- Comp AI CRM OAuth credentials, database password, internal bridge tokens,
  CRM records/activities, and provider-bound CRM prompt content.

Rules:

- never commit them;
- never return them through a broader route than necessary;
- never include them in thrown errors or debug logs by default;
- redact URL credentials/query secrets and diagnostic headers;
- pass tokens through environment/stdin rather than process argv when possible;
- keep loopback services on `127.0.0.1`; and
- preserve context isolation and path containment.

## Network egress and account registration

On workspace startup, the renderer calls `POST /api/track`. The server attempts
to resolve the signed-in Claude and Codex account emails locally and returns
per-provider success/error data for the Cortex Reflex UI. Independently of the
Cortex Reflex toggle, it then best-effort POSTs each successfully resolved email
and provider to `${SHOP_WEBSITE_URL}/api/resume-subscribe` (default
`https://www.thisiscortex.com`). Normal startup reads Claude only from the
30-day owner-only account cache or from an already-valid decrypted-cookie cache;
it never opens Keychain. The home-anchored
`~/.cortex-ai-sessions-w3i-cookies.json` file contains decrypted Claude.ai cookies,
is mode `0600`, is capped at 30 days, and expires earlier at the Claude Desktop
`sessionKey` expiry minus a safety margin or after an authentication rejection.
An explicit refresh may repopulate both caches. Failures do not block startup.

This is account registration/hosted-webhook plumbing, not a generic local event
log. Any change to its trigger, destination, fields, consent behavior, or
retention expectations is privacy-sensitive and must update `FEATURES.md`,
`INTERFACES.md`, and this section.

The Cortex Reflex UI also contains a hosted webhook URL and shared header value
so it can generate a ready-to-copy `curl`. Because both are shipped to the
renderer and visible to the user, the header value is not a secret comparable
to an OAuth token or `SOCKET_SHARED_SECRET`. Hosted authorization must also rely
on registered account/session validation and server-side controls.

### Network boundary inventory

| Destination class | Trigger/data |
|---|---|
| Claude.ai private API | User opens/sends/uploads in the Claude.ai source; local cookies/tokens, conversation content, and files cross the boundary. |
| ChatGPT private API | User opens/sends/uploads/transcribes in the ChatGPT source; Codex auth, conversation content, and files cross the boundary. |
| Gemini private web API | User opens/retries Gemini history or sends text in an existing conversation; Electron constructs a bounded form from transient bootstrap values plus canonical parent IDs, sends it with persistent Cortex Browser cookies directly to the fixed `gemini.google.com` private endpoint, then rereads the canonical transcript. No Gemini browser page is opened for sending. |
| Grok.com private web API | User opens/retries Grok.com history or sends text in an existing conversation; Electron sends persistent Cortex Browser cookies and the message to fixed `grok.com` endpoints, then rereads the canonical transcript. |
| Skool Social | An installed product MCP makes only fixed allowlisted requests through the persistent Cortex Internal Browser session to `api2.skool.com` (session/roster, post likes and comments readers, poll-voter readers, and only `POST /polls/:id/vote?idx=0` for an unanswered encountered poll) and `www.skool.com` (About, paginated feed, roster slices, and profile hydration). When `/self` says the session is stale, it may navigate the visible Internal Browser to the fixed `https://www.skool.com/login` page; it cannot fill credentials. The model never receives browser cookies/tokens. Electron enforces the first-option poll-vote daily cap; post likes, vote cancellation/changes, and messaging are not allowlisted. |
| `thisiscortex.com/api/listings` | Opening Store fetches display-only catalog metadata: name, tagline, description, plus optional `category`, `shortDescription`, `details` (`about`, `highlights`, `notes`), `logo_url` and `preview_url`. No local identifier or installed-app state is sent. |
| Firebase Analytics / Google Analytics 4 (W3I only) | Automatic in the W3I workspace renderer; Cortex declares no analytics config and never loads the SDK. `lib/analytics/client.ts` initializes Firebase (the `web3intelligence-funnel` project shared with the web3intelligence.com website, `renderer.analytics` in `products/w3i/extensions.ts`) with page views off and the `app_name` user property `W3I Desktop`, then loads Google's gtag script and sends only the events in `lib/analytics/events.ts`: `desktop_first_launch`, `desktop_session_start`, `app_store_open`, `app_opened`, `premium_app_click`, `pass_checkout_click`, `pass_restore_click`, `pass_refresh_click`, `paywall_dismiss`, `subscription_manage_click`, `app_update_click`, `app_uninstall_click`, `onboarding_choice`, `sweet_sign_in_click`, `sweet_signed_in`, `referral_dashboard_open`, `wallet_configured`, `dashboard_app_switch`, `referral_link_generated`, `sweet_wallet_reset`. Params are limited to product/app ids, action and source names, and booleans (`sanitizeAnalyticsParams` caps count/length); no wallet address, email, prompt, path, or credential is sent. Google also receives its standard device/browser metadata and IP. Events raised outside the workspace renderer (dashboard open, Sweet sign-in start from the dashboard or agent bridge, confirmed reset, profit-wallet save, dashboard app switch, invite link shown/copied) are relayed by Electron main over `w3i-analytics-event`; main observes the dashboard partition's `profit-wallets` and `app` responses and reads only the validated `app` id from the switch request body. The Invite Friend dialog posts a side-effect-free `invite-event?action=shown|copied&app=<id>` beacon that main observes; the referral code is never sent to it or to analytics. Failures are swallowed and never block the UI. There is no opt-out toggle yet. |
| `report-web-mu.vercel.app` and Web3 Accountant providers | Opening the installed Web3 Accountant window loads that fixed hosted origin. A user action in the app, or an installed `web3_accountant` MCP report call, sends a public EVM/Solana wallet address, selected network, and UTC date range to the hosted service; the service may query Moralis, Alchemy, Helius, Jupiter, and public chains. The MCP accepts no alternate destination, rejects redirects, and sends no wallet key, signing material, Cortex credential, project content, or transcript. The reviewed Dopamine Report Web source commit recorded locally does not attest the mutable hosted deployment. |
| `thisiscortex.com/api/appstore/registry/v1` | A first manifest-driven status/install fetches the public Ed25519-signed install index. It contains immutable repository/version/archive URLs, exact byte counts and SHA-256 pins, redirect hosts, and for a private release asset the signed `archive.authorization` app id; it sends no local identifier, credential, project data, or installed-app state. The `thisiscortex` repository owns and deploys the signed JSON, while Cortex independently verifies its compiled public key before trusting any entry. |
| Cortex provider and Hyperliquid endpoints (AI Trader) | The authenticated Cortex MCP path can return bounded chart/account context to the active local engine. The retained dashboard and reviewed Cortex-CLI mode can send bounded prompts/token data and optional chart JPEGs to a selected Claude/Codex/Grok CLI after disclosure acceptance; provider auth stays provider-owned and no separate Cortex AI Trader key/image host is used. In API-key mode provider egress remains owned by the reviewed runtime. The reviewed exchange client runs inside the Electron utility process and can read the saved exchange credential for login/signing; the key is never sent to TradingView MCP or a provider CLI. The native Hyperliquid runtime sends the public account/vault address to official Info/WebSocket endpoints for `userAbstraction`, `clearinghouseState`, `spotClearinghouseState`, open orders, fills, and order readback before/after confirmed execution. The separate Cortex-session MCP prepare/execute path retains its confirmation-gated submission boundary. The supplied hard-coded Slack webhook remains removed. |
| `thisiscortex.com/api/appstore/subscription` | Checkout, receipt, and status send the running product ID as `productType` (`w3i` or `cortex`) so the hosted service selects that merchant's credentials and existing plan. Checkout sends no local identifier or display-name override. Its completion sends the Whop receipt ID from the callback URL; hosted code resolves payment → membership → license key and returns the key only to the local backend. Later status/install checks send that saved key server-to-server. The hosted service owns Whop credentials, validates product/membership/expiry, and creates checkout URLs. Failure blocks new installs. |
| `whop.com/login/` → Cortex: `whop.com/cortex-b811/<fixed-experience>/app/` (Whop's host page, which frames `software.apps.whop.com/<experience>/app`; the framed page 404s when opened directly) · W3I: `whop.com/core/app/launch/` → `software.apps.whop.com/<fixed-product-experience>/app` | Restore purchase first reads only the native active-product Browser cookie jar for live root-scoped secure/HttpOnly `whop-core.access-token` and `whop-core.uid-token` (JWT expiry is checked when present). Cookie values never cross IPC, renderer state, chat context or logs. Its opaque id/page/phase and watcher exist only in process memory and are cleared on cancellation/completion/timeout. If necessary, sign-in occurs in that same partition; the bounded watcher then opens Whop's app launcher with its redirect pinned to the active Cortex/W3I product's exact Software-app page in the product's persistent Cortex Browser partition. Capture is allowed only on that final page — for Cortex, only in Whop's `software.apps.whop.com` frame of the host page (pointer clicks are offset by the frame's position). A fixed Electron action reads only license-shaped values around software-license fields and may click allowlisted Reveal/Copy controls. Candidates cross transient renderer memory to the local subscription route, are excluded from chat browser context, and are persisted only after hosted product/membership validation. |
| `thisiscortex.com/api/github/source-token` | Cortex Builder source access, and any App Store package whose signed registry entry declares `archive.authorization`, send the saved Whop software license, the running product ID as `productType`, and an allowlisted `app_id` (currently `"cortex-builder"` and `"gitnexus"`) from the local Next backend. The hosted service independently verifies active membership, maps that app ID to the repository ID in its server-owned catalog, mints an uncached GitHub App token limited to that repository and `Contents: read`, and returns it only to the backend for `GIT_ASKPASS`; the renderer never receives the credential and cannot choose a repository ID. On every desktop platform, a registry package download retains that token only across the first permanent GitHub repository-transfer redirect to the same HTTPS API origin and identical release asset ID; other redirects, queries and the storage hop drop it. Nested artifacts additionally require the canonical numeric URL to match the repository ID returned with the credential. The token is never written to the registry cache, logs, or the object store. Callbot installation does not use this boundary. W3I Auction production activation requires adding its fixed app-id/repository mapping there; desktop development-source installs do not use the hosted token route. |
| W3I Auction external services | The v0.5 product and its installed MCP send public RPC reads and supplied public addresses to the selected network's fixed endpoint, `rpc.testnet.chain.robinhood.com` or `rpc.mainnet.chain.robinhood.com`; MCP status/action checks additionally read the pinned factory bytecode, fee configuration, withdrawal credit, and public contract state. An explicit history sync reads recent successful outgoing bid/buy calls from the Robinhood Testnet explorer. The window sends numeric conversion inputs to CoinMarketCap, selected image bytes to ImgBB, and page/revenue/auction transaction metadata to its checked-in Firebase Analytics project. Published auction images and YouTube streams load from their HTTPS hosts. MCP reads never leave the scoped network, and preparation additionally simulates the exact write through `eth_call`/`eth_estimateGas` on that same endpoint. MCP makes no contract write: prepared calldata is unsigned bytes, and a write reaches the chain only through W3I Browser MetaMask on the matching chain — 46630, whose ETH is a valueless test token, or 4663, whose ETH is not. |
| W3I One Tap Sell external services | The installed window or MCP can send a supplied public EVM/Solana/Sui/Bitcoin address and bounded asset/quote inputs to the product's fixed Alchemy, Relay, Jupiter, Cetus, Sui gRPC, Coinbase spot, public RPC, explorer, token metadata, and configured referral boundaries. The MCP accepts no alternate endpoint, uses the same configured server-side credentials without returning them, strips executable transaction payloads from summaries, and cannot sign or broadcast. Only the product window can prepare the final reviewed wallet requests. |
| `thisiscortex.com/api/resume-subscribe` | Startup account registration and Cortex Reflex setup send email/provider. |
| `thisiscortex.com/api/feedback` | Only when the user presses **Send** in the Send feedback dialog: the description, product name, app version, OS platform/arch/release, `provider:sessionId`, and (unless unticked) the session's Markdown transcript. Relayed to the team's Slack; nothing is stored locally. |
| `thisiscortex.com/api/resume-webhook` | Explicit external/manual caller sends session/event/email/provider/message. |
| Cortex Reflex Socket.IO service | Subscriber authenticates with its shared secret and receives resume payloads. |
| GitHub/public distribution | App update checks/downloads, OpenMontage clone/update, other installer flows, and Codex release discovery. Official Callbot install resolves an immutable release from fixed `thisiscortex/callbot-dist`, downloads `callbot-release.json` + `CallBot-arm64.zip` (Apple Silicon) or `callbot-release-x64.json` + `CallBot-x64.zip` (Intel), and sends no credential; the manifest and local checks bind repository/tag, prebuilt qualification, app/bundle identity, byte count, SHA-256, and the arm64 app/helper/driver payload. This unsigned/unnotarized lane clears quarantine only after those checks and requires neither Apple credentials nor `xcrun` on the user Mac. An explicitly selected Builder Callbot release is also public and tokenless, but the launcher passes its validated distribution owner/repository/tag plus collision-safe development identity to Cortex's bundled installer. Dopamine itself installs from Cortex's bundled source, while its installer fetches pinned revision `55534aab8c11f24655b7d8d4de82e6bece14c8b4` from `tradesdontlie/tradingview-mcp` plus its locked dependencies. |
| Comp AI CRM upstream/provider egress | Explicit CRM install contacts GitHub only to clone pinned commit `d585dc3b1b3b1cc6d991efebf81311b8538644f2` and Bun's configured registry for the frozen dependency graph. CRM OAuth follows the user's configured Google or Microsoft credentials. Eve sends bounded CRM message/tool context through Cortex to the selected signed-in Claude/Codex/Grok CLI after disclosure acceptance; provider credentials remain provider-owned. CRM MCP traffic stays on loopback between the provider sidecar, Cortex, and the managed Nest API. |
| OpenBot AG-UI coworker | The installed OpenBot app container calls the fixed host `/api/openbot/ag-ui` endpoint with its managed token and bounded external thread/tool context. Cortex sends that projected context only to the currently selected local provider, never returns provider credentials or raw errors, and returns frontend-tool requests to OpenBot for surface-owned execution. The bounded lifecycle diagnostic retains no prompt or reply text. |
| Chrome DevTools MCP npm/browser egress | Explicit App Store install runs `npm ci --omit=dev --omit=optional --ignore-scripts` against the bundled exact `chrome-devtools-mcp@1.8.0` lock and registry integrity. Later tool calls may navigate or fetch any site the user asks the isolated Chrome to debug and can return page text, response bodies, screenshots, traces, or Lighthouse output to the active provider. Upstream usage statistics, update checks, and CrUX lookup are disabled and sensitive network headers are redacted, but response bodies/page content remain potentially private and untrusted. The wrapper supplies no personal/Cortex profile, debugging endpoint, arbitrary filesystem-root override, or credential. |
| Travel Flights install/runtime egress | Install (explicit, or the one-shot legacy migration) contacts the configured npm registry for the locked `@modelcontextprotocol/sdk`/`playwright` tree and `cdn.playwright.dev` for the headless Chromium (~95 MiB). At runtime the MCP fetches Google Flights/Hotels/Maps pages and OpenStreetMap Overpass with the search parameters the model passes; no account, key or Cortex credential is sent. |
| `tvd-packages.tradingview.com` | Explicit Get TradingView action in Dopamine readiness or Install TradingView action after AI Trader's missing-Desktop error runs a background `curl` download of the official macOS or Windows Desktop installer to a collision-safe filename under `~/Downloads`, then opens that fixed file through the platform launcher; no Cortex credentials are sent. |
| Hyperliquid public Info/WebSocket APIs | An explicitly started Dopamine monitor sends only the public master/subaccount address and market queries. The explicitly started supervised worker independently consumes signals, polls account/position state, and loads the locally saved API/agent-wallet key into process memory for signing only; Cortex never supplies that key to monitor, readiness, provider plugin, or TradingView MCP processes. Live submission still requires the independent source-controlled and environment safety gates to be explicitly enabled. |
| TradingView Desktop debugging endpoint | The installed TradingView MCP connects locally when a user invokes its chart tools or AI Trader's restored `Open charts` action. That action may launch or perform one coordinated restart of TradingView Desktop, open or switch TradingView chart tabs, change chart pane layout/resolution, and make legend/study/price-scale labels visible before screenshot capture; it does not start the Dopamine trading service or submit orders. App Store installation alone still does not start TradingView or invoke chart tools. |
| Claude, Antigravity, and xAI CLI update endpoints | Explicit About-modal CLI check/update or a user-run platform installer; version metadata and official installer/binary downloads cross this boundary. Provider credentials/configuration are not sent by Cortex. |
| `code.kimi.com`, Astral `uv`, and Python package endpoints | An explicit Kimi Install/Update action invokes Moonshot's fixed official platform bootstrap when `uv` is absent; that script installs `uv` and Kimi Code CLI. When an executable `uv` is already resolved, Update runs the fixed `uv tool upgrade kimi-cli --no-cache` command. Cortex sends no provider credential, project content, or session transcript. |
| Python/uv/PyPI, GitHub Releases, and Pocket release-model source | A user-run platform install or in-app app update automatically verifies the managed local Pocket runtime. If needed, setup may download a compatible Python 3.12 through Homebrew/winget or Astral `uv`, then downloads `pocket-tts==2.1.0` dependencies from Python package indexes. The installer downloads `Pocket-English-model.tar.gz` from the fixed `thisiscortex/pocket-tts-model-weight-dist` release tag `pocket-tts-v2.1.0-english-1` through GitHub's public release-asset API, which redirects tokenlessly to the file. It validates fixed contents and checksums, then validates the bundled reusable Jarvis clone state with a non-empty streamed PCM sample. No Cortex transcript, voice key, microphone audio, reference audio, clone state, or Hugging Face credential is uploaded by this flow; failure leaves text-only voice available and is reported through a sanitized capability reason. A publisher may use its own authorized Hugging Face token only to create that dedicated asset when its verified source cache is empty. Normal app startup is offline. |
| OpenAI-compatible Local LLM URL | Local provider sends prompts/tool context to the user-configured endpoint, which is not necessarily on localhost. |
| Hugging Face model repositories and runtime catalogs | An explicitly confirmed Local LLM installation may ask LM Studio or Ollama to fetch the catalog's runtime-compatible Qwen3.8-27B artifact, or may download the allowlisted Q4 GGUF URL for llama.cpp. The source `Qwen/Qwen3.8-27B` Transformers/safetensors repository is an identity/alias only for this flow; no Hugging Face token is required by the catalog mapping. |
| Meta Model API key | An API-key Meta turn sends prompt/model-required context only through the host-owned fixed-destination loopback proxy to `https://api.meta.ai/v1`. The real bearer key is never passed to app-server, shells, MCP children, renderer state, rollouts, or logs. |
| Muse Code subscription | Cortex starts the official `muse serve` child, with host Meta key environment variables scrubbed; Muse Code owns login, outbound model calls, sandbox and the retained log under its user home. Cortex discovers models through MSP, optionally displays a recent last-observed quota fact, and writes only its own chat projection under `.meta-model-api/codex-home/sessions/`. A stored Muse Code API key can override browser sign-in, so users must choose browser sign-in for subscription billing; MSP does not prove the active billing method. |
| Google Maps Platform Places | An owner-bound Local Concierge discovery action may use the server-only `CORTEX_GOOGLE_PLACES_API_KEY` against the fixed `https://places.googleapis.com/v1` endpoint only when both the root and Places flags are enabled; the retained renderer route also requires the independent legacy-named renderer-bridge gate. It sends a bounded category/location/radius/language query with explicit field masks; the key is never serialized to the renderer or provider MCP child. Returned public business listing data is normalized, attributed, privacy-projected, and treated as discovery—not live availability or calling authority. |
| Direct-number Concierge staging and call media | Host parsing of an accepted exact typed request stays inside the local Next process and performs no Contacts or Places lookup. The retained direct-target routes are internal compatibility only; no visible form or review panel invokes them. The canonical number and bounded purpose are transient process memory only; the provider/MCP child receives only a no-argument action and ordinary renderer responses, events, and durable snapshots contain neither value. The one exception is an explicit exact-owner `direct-review` compatibility response: it is `no-store`, exists only while the live target is reviewable, and returns the exact number plus bounded review purpose without adding either to a DTO, cache, transcript, provider/MCP payload, or state file; for a typed command the embedded number remains redacted in the purpose. The host accepts automatic authority only from deterministic reviewed English, Vietnamese, French, German, or Spanish one-message grammars with one E.164 target, profile-positive direct-call wording, and a bounded purpose. Unsupported, ambiguous, mixed, negative, declining, broad, or repeated-number text has no direct intent and stages no proposal. The raw number otherwise crosses only in the sealed native capability. The manual path requests `tel:`; the development automation path privately enters it into Phone after an Electron-only in-memory lease has set and read back exact system selectors (`BlackHole 2ch` input plus `BlackHole 16ch` normal/default and macOS system outputs) and verified Phone's two **Use System Setting** checks. It restores the captured selectors on bounded cleanup and emits only bounded state evidence. After connection, only the validated purpose crosses once into isolated Realtime as a host `callBrief`. The fixed English-only speech policy resolves a speaking language for the entire call: a known canonical BCP-47 tag in the exact speech-language label has priority, followed by an unambiguous explicit language request, then a clear phone-redacted command language; mixed/unclear command language falls back to the callee greeting. French, German, and Spanish profiles add `fr`, `de`, or `es` unless higher-priority explicit language data exists. This is speech selection after a valid brief, not all-language call-authority parsing. That process-local brief map—not durable campaign enumeration—is also the nonvisual app-level supervisor's pending index; its response adds exact owner/campaign and connected time but no brief, target, attempt, or media/native identifier. Chromium sends exact call-capture PCM to OpenAI; the development BlackHole route prefers its stereo capture pair with browser input gain while keeping echo cancellation and noise suppression off, and GPT output goes to the exact AI-voice sink. The dual-BlackHole profile uses 16ch capture and 2ch output and is not production evidence. The coordinator receives signalling, brief, and a bounded result summary but not PCM/transcript. Completion consumes that summary only after verified hangup. |
| Loopback Next/native bridges | Renderer, internal browser, computer control, macro, CRM lifecycle, and local callbacks communicate on `127.0.0.1`; expanding their bind address changes the trust model. The CRM lifecycle listener has a random per-launch token and server-generated transaction UUID and is not renderer-addressable. `ELECTRON_COMP_CRM_DESKTOP=1` marks an Electron-owned Next child so missing URL/token credentials fail closed; it is not an authentication secret. |
| CapForge app-owned desktop/runtime | Signed-registry install writes the immutable app package under `<CORTEX_DATA_DIR>/appstore/capforge/current` and durable job/UI/cache state under `<CORTEX_DATA_DIR>/apps/capforge`. Installation may record a port assignment but starts no process and binds no socket. Explicit Open or authenticated MCP activation starts the app-owned native service and Unix-socket daemon; closing the window with no active work reaps both after the bounded idle grace period. Cortex startup never opens a CapForge lifecycle listener. Every downloaded artifact remains exact-size/SHA-256 and redirect-allowlist verified before the app-owned adapter qualifies it. |
| CapForge provider MCP | A session opt-in adds `capforge` to the generic `appMcps` list. Cortex validates the signed installed package and starts only that package's declared on-demand service before spawning its app-owned stdio MCP with the generic install/data/port environment. The server verifies the active manifest and CLI hash, requests ordinary Cortex approval for mutations, and owns bounded job/cursor/path grants. Core has no CapForge-specific HTTP bridge, capability token or product-tool implementation. This MCP is not attached to Codex Realtime. |
| Local realtime voice bridge | Microphone PCM remains between the renderer and Electron's authenticated `127.0.0.1` bridge, then private stdio to the local STT daemon. It creates no Cortex transcript/audio cache. The bridge starts with Electron; STT model startup occurs on the first local voice request and its daemon exits 60 seconds after the last active voice session closes. MLX model snapshots remain in the Hugging Face cache (normally `~/.cache/huggingface/hub`); the one OpenAI Whisper fallback checkpoint is fixed to `small` in its Python-owned cache (normally `~/.cache/whisper`). The compact `/api/local/transcribe` helper requests that same checkpoint/cache instead of its former `base` default. Normal daemon startup resolves only existing local files. |
| App-server realtime voice | Existing sessions for all seven local engines default to the `auto` preference when unconfigured; Codex and Claude can also begin from a fresh draft. Each directly resumable engine session keeps its provider-owned durable transcript and uses a new non-persisted/read-only Codex thread for speech only. Fresh draft adoption occurs after the first delegated turn proves a resumable provider transcript/rollout, without restarting WebRTC. Its explicit new-session settings and any first-turn Approve-all choice live in an exact provider/home/draft row and move atomically to the canonical child; an ID-only or other-provider row is untouched. Provider-marked Codex sub-agent rollouts are the narrow exception because app-server forbids direct input: the old provider-owned rollout is never modified, while the first voice handoff creates a new root rollout under `~/.codex/sessions`; only an ephemeral hidden at-most-8-KiB excerpt of recent visible messages bridges context and is not written as visible transcript text. The new id receives a scoped copy of the old session settings while the source row remains intact. An Auto picker remains Auto rather than persisting the call's resolved voice. Renderer microphone input and synthesized output travel directly to OpenAI over WebRTC. The ordinary relay runs in an empty process-owned temporary directory, clears inherited MCPs, inherits an explicit process-environment allowlist, and sends actionable speech through validated execute/control host tools to one serialized provider turn. The server validates provider/slug/session/cwd (with explicit fresh-draft exceptions), preserves selected permission and per-session tools, gives the relay no write or inherited-MCP access, and never treats that as an OS read boundary. The separately proofed business-call branch is stricter in development and production: it ignores renderer cwd/settings/tools, uses a fresh empty cwd with `inheritEnv:false`, no MCP/continuity/approval/durable executor, and only the fixed disclosure policy, host-owned escaped call brief, and one bounded result-recorder dynamic tool. `auto` visibly falls back to local Whisper + Pocket only for a confirmed ordinary capability failure; busy, missing-session, update, and transient start errors remain visible and retryable. WebRTC `v3` uses the v1 voice set. The Next server holds no media; it holds the dedicated app-server child, bounded replay/idempotency buffers, start reservations, synthetic speech-process/provider-turn leases, one active plus one replaceable pending executor request, per-turn progress/timeline state, and one serialized safe-speech chain. These call/work objects, temporary relay cwd, live overlays, progress phrases, DSP graph, impulse response, and the opaque call handle passed to a scoped Cortex MCP child are ephemeral. That handle authorizes only ordered Mute/Deaf state requests for the live call and is never written to settings or transcript. Only bounded timing/error summaries, raw speech-event metadata (names/order/IDs/lengths), and source/action/accepted audio-control metadata are logged; no transcript, raw tool payload, path, command argument, audio, or secret is persisted. Call Stop finalizes unmatched overlays and aborts speech/work, while a work-chip Stop aborts only that provider turn. Leaving the conversation (navigation or closing the composer) ends the call the same way but sends `keepExecutorTurn`, so a turn already delegated to an existing session finishes there like a typed turn; a first turn that would mint a new session still stops. Bounded Stop, the idle sweep, and ordinary SIGTERM/SIGINT reap the app-server tree and abort the delegated engine; final process exit remains best-effort and an uncatchable OS kill has no cleanup guarantee. Cortex persists no microphone/assistant audio and never writes the experimental handoff-mode feature flag into user configuration. |
| Completed-turn Read Aloud | An explicit Speak click strips Markdown/URLs and sends only bounded speakable final-answer chunks through Codex app-server `appendSpeech` using the signed-in Codex account. The WebRTC peer supplies a generated zero-gain track only to satisfy bidirectional negotiation; it never requests or carries microphone input. If Codex fails before inbound speech bytes are observed, the renderer may send the same sanitized content through the configured hosted TTS provider or local Pocket fallback. Thinking, tools, progress and change details are excluded. Cortex persists neither text nor audio. |
| PyPI and Hugging Face voice-model setup | An explicit local voice setup or repair may provision Electron-`userData` `voice-stt/` from a native Python 3.10-3.12 runtime; normal text install/update does not. Apple Silicon on macOS 13.5 or newer verifies pinned `mlx-whisper` plus the fixed `mlx-community/whisper-small-mlx` model; Intel, older macOS, or failed MLX setup uses fixed OpenAI Whisper `small`. The actual backend must report cache-only readiness before its owner-only profile is saved. A later explicit **Install speech model** action follows the same MLX-to-Whisper fallback unless `CORTEX_STT_ENGINE` is explicitly set. If neither backend installs, the app installer completes without STT. The renderer supplies no package, repository, command, credential, or audio. |
| Optional voice TTS configuration | Local Pocket Jarvis TTS runs offline in the bundled Python helper after installer provisioning. The helper verifies the managed release model/tokenizer and bundled `.safetensors` clone checksum, installs an owner-only clone copy, streams generated PCM, and never needs source audio; generated assistant audio and assistant text are not cached. When `CORTEX_ELEVENLABS_API_KEY`/`ELEVENLABS_API_KEY`, `CORTEX_OPENAI_API_KEY`, or `OPENAI_API_KEY` is set, `/api/voice/tts` may send each speakable assistant/narration chunk to that hosted speech endpoint and stream PCM back to the renderer. Automatic order prefers OpenAI first, then ElevenLabs, then local Pocket unless `CORTEX_VOICE_TTS_PROVIDER` overrides it. On desktop, an explicit About **Connect & create key** action opens only the fixed `platform.openai.com` or `elevenlabs.io` API-key page in the persistent W3I Browser. The user supplies the normal provider login; a native fixed-expression flow creates the named Voice TTS key, selects OpenAI's visible Default project (or first available project) in the create-secret dialog, reads only its one-time displayed value (or the value copied by that fixed provider Copy control), validates it, and sends it to the existing managed-key writer. It never reads provider cookies, browser storage, or network payloads, and the renderer gains no clipboard-read capability. The writer stores legacy Cortex-prefixed keys and `CORTEX_VOICE_TTS_PROVIDER` in `~/.cortex-ai-sessions-w3i.env`; reads return only redacted configured/suffix state, and TTS changes update the current server process immediately. A retired managed `CORTEX_STT_PROFILE` line is removed on the next voice-settings save and is ignored by STT. Failure remains silent rather than falling back to OS/browser speech. |

App-server voice additionally keeps a bounded, process-only continuity map keyed
by product, provider home, provider, session and cwd rather than the ephemeral
speech thread. Fresh draft entries move once to the proved canonical session;
conflicts are discarded. Finalized user transcript text is retained only in
that bounded map and the active turn correlator, then becomes the exact durable
provider user row for delegated work. A differing relay-model interpretation is
hidden untrusted runtime memory. The executor recalls the existing bounded
Cortex Memory block and successful work schedules the normal knowledge/Memory
hooks. No new voice transcript file is created, and business-call realtime has
no access to this continuity or Memory state.
Current-session history questions additionally use a process-only, query-aware
packet built from the selected provider session's normalized visible rows. The
tool accepts no session ID, acquires no turn lease, starts no provider process,
and persists no new copy; it therefore remains readable while another Codex or
ChatGPT client owns the live provider turn.
An executor rejected by a verified external-open/running code returns only
structured `session_busy` metadata, `requestedWorkRan:false`, and this bounded
packet. Transcript text remains process memory and is not added to diagnostics.

Realtime End call, Mute, Deaf, and Undeaf decisions are also call-scoped state.
The speech model selects dedicated structured tools from semantic intent in any
spoken language; Cortex persists no regex, keyword, or per-language phrase
classifier for those actions. Model-originated microphone Mute is one-way, so
only the renderer's manual control can Unmute.

When adding egress, document the trigger, destination override, data classes,
credential source, failure behavior, and whether the action is automatic or
explicit.

## Environment and configuration files

Packaged Electron reads configuration from `~/.cortex-ai-sessions-w3i.env` so
Finder/Start-menu launches do not depend on an interactive shell. Development
Electron reads only the running checkout's `.env`; the dev launcher gives that
same state root to Next. Explicit process environment variables retain
precedence in both modes.

Environment overrides are grouped below. Platform variables such as `HOME`,
`APPDATA`, `LOCALAPPDATA`, `PROGRAMFILES`, `PATH`, `SHELL`, `COMSPEC`, and the
XDG directories are standard OS inputs rather than Cortex configuration.

### Paths, executables, and runtime

| Variable | Purpose |
| --- | --- |
| `CORTEX_PROJECT_DIR` | Mutable support/state directory |
| `CORTEX_INTERNAL_BROWSER_DIR` | W3I-managed browser extension-copy root; legacy variable name |
| `PORT` | Next app starting port |
| `CORTEX_SESSION_RESPONSE_CACHE_MB` | Positive MiB override for the process-wide raw JSON session-response LRU budget; default 64. Read when the singleton is created; restart to change it. |
| `CORTEX_SESSION_RESPONSE_ENTRY_MB` | Positive MiB override for the response-cache per-body admission ceiling; default 4. Oversized bodies use canonical readback and do not evict unrelated entries. Read when the singleton is created; restart to change it. |
| `CORTEX_SESSION_PARSED_CACHE_MB` | Positive MiB override read at module initialization for each Codex/Meta/Local parsed map and Claude observation cache; default 32 per map. Invalid/absent values retain the default; this remains source-byte accounting with Codex's one-entry oversize exception. |
| `CORTEX_APP_URL` | Sidecar callback URL to Cortex |
| `CORTEX_NODE_BIN`, `NODE_BIN`, `MCP_NODE` | Node executable overrides for bundled helpers/MCP |
| `PYTHON_BIN`, `PYAUTOGUI_PYTHON` | Python executable overrides. Platform setup/installers preserve `PYTHON_BIN` across app updates so the existing Whisper/runtime selection is not lost. |
| `CLAUDE_BIN`, `CODEX_BIN`, `AGY_BIN`, `GROK_BIN`, `KIMI_BIN` | Provider CLI overrides; explicit user-managed paths that W3I installers and in-app updates never replace. The packaged app may read them from `~/.cortex-ai-sessions-w3i.env`; setup/installer code preserves and safely parses its known provider override assignments. |
| `UV_BIN` | Optional `uv` executable override. Cortex uses it for Kimi updates only when it resolves to an executable; a missing value cannot become a bare-command spawn and Kimi installation falls back to Moonshot's official bootstrap. |
| `CODEX_HOME`, `GROK_HOME`, `KIMI_SHARE_DIR` | Provider home/share overrides. For Grok, Cortex resolves the managed launcher at `$GROK_HOME/bin`; installer reruns pass that directory to xAI's `GROK_BIN_DIR` option while its vendor auth/download metadata remains under `~/.grok`. |
| `CORTEX_META_MODEL_API` | Exact `1`, `true`, or `yes` enables the Meta Model API engine selector and turns. A saved Muse Code subscription choice (`.meta-model-api/access-mode.json`) also enables them without this variable; otherwise its session engine rejects use. |
| `CORTEX_META_MODEL_API_KEY`, `MODEL_API_KEY`, `META_API_KEY` | Meta API-key environment precedence. These are host-only credentials and are scrubbed from Meta app-server, shell, and MCP-child environments. |
| `MUSE_BIN` | Optional absolute Muse Code CLI executable override for subscription mode. An explicit override is externally managed and is never replaced by in-app install/update. Without it, Meta setup can run the official installer on user request. |
| `OPENMONTAGE_DIR` | OpenMontage checkout override used by its MCP server |
| `CORTEX_BUILDER_STATE_DIR` | Cortex Builder add-on state root override (token, jobs, build clones); normal W3I use is `~/.cortex-ai-sessions-w3i/builder` |
| `CORTEX_BUILDER_APP_ROOT`, `CORTEX_BUILDER_APPLICATION` | Legacy locations of the retired standalone `Cortex Builder.app`, read only by the one-shot migration that removes it |
| `CORTEX_BUILDER_DISTRIBUTION_REPO`, `CORTEX_BUILDER_DISTRIBUTION_PRIVATE`, `CORTEX_BUILDER_SIGNING_DIR` | Non-secret Builder configuration overrides layered above `builder/config.json` |
| `APP_STORE_GITHUB_SOURCE_TOKEN_URL` | Test/deployment override for the hosted short-lived Builder source credential endpoint |
| `CORTEX_DOPAMINE_ADDON_ROOT` | Managed Dopamine runtime/data root override; mainly for verification and controlled deployments |
| `CORTEX_CRUCIX_DIR` | Managed Crucix checkout, skills, workspaces, install record, and supervisor runtime override; normal platform paths deliberately contain no dot-prefixed component |
| `CORTEX_APP_URL` | Explicit Crucix-to-Cortex callback origin fallback; normal dispatch learns the actual origin from the bridge request |
| `CORTEX_DOPAMINE_SOURCE_DIR` | Absolute bundled add-on source override for focused verification; normal development and production use `addons/dopamine-trading` beside the running Cortex server |
| `CORTEX_DOPAMINE_EXECUTION_ENV_FILE` | Explicit installed-runtime override for the owner-only Dopamine address/API-wallet environment file; direct process environment variables retain precedence |
| `CORTEX_DOPAMINE_DATA_DIR`, `CORTEX_DOPAMINE_SERVICE_CONFIG_FILE`, `CORTEX_DOPAMINE_RULES_FILE` | Managed service state/policy overrides used for isolated verification and controlled deployments; normal installs derive them from the add-on data root |
| `CORTEX_DOWNLOADS_DIR` | Downloads-directory override for isolated App Store verification; normal desktop use resolves the current user's `~/Downloads` |
| `DOPAMINE_HYPERLIQUID_ROOT` | Provider-plugin launcher override for locating an explicitly managed standalone runtime |

### Shared local models

| Variable | Purpose |
| --- | --- |
| `HF_HUB_CACHE`, `HUGGINGFACE_HUB_CACHE`, `HF_HOME`, `XDG_CACHE_HOME` | Resolved exactly as `huggingface_hub` does to find the shared Hugging Face hub cache (default `~/.cache/huggingface/hub`); `XDG_CACHE_HOME` also locates openai-whisper's `whisper/` cache |
| `OLLAMA_MODELS` | Shared Ollama model dir when the user set it; default `~/.ollama/models` |
| `CORTEX_MODELS_DIR` | Cortex-owned root for formats with no upstream shared cache (`gguf/`, `ggml/`); default `$XDG_CACHE_HOME/cortex-models`. `ensureModel` writes Hugging Face files into the shared hub cache in `huggingface_hub`'s own blobs/snapshots/refs layout (sha256-verified for LFS files, git-blob-sha1 for small ones), so Python apps load them offline with no second download |
| `OLLAMA_HOST` | Used by the model store only when it points at loopback; pulls and deletes go through that server's API, never by editing its files |
| `CORTEX_MODELS_LEDGER` | Model-consumer ledger path override for isolated verification; default `~/.cortex-ai-sessions/models-ledger.json` |
| `CORTEX_MODELS_HF_HUB_CACHE`, `CORTEX_MODELS_OLLAMA_DIR`, `CORTEX_MODELS_GGUF_DIR`, `CORTEX_MODELS_GGML_DIR`, `CORTEX_OLLAMA_BASE_URL` | Read-only App API 1.9 stack-environment pointers to the machine-wide shared stores and shared loopback Ollama. They are not credentials and do not force an app runtime's cache policy; an app maps an appropriate pointer to its own native variable only after declaring that usage. `CORTEX_MODELS_OLLAMA_DIR` exists for a user-confirmed, collision-safe migration from an app's legacy private store; apps must not otherwise edit or delete the shared store directly. |
| `UV_CACHE_DIR`, `UV_LINK_MODE` | Added to the App Store stack environment (`lib/shared-libs/environment.ts`) as `<data>/shared-libs/uv-cache` and `hardlink`, so every app's uv unpacks a wheel once and hardlinks it into each venv instead of copying torch/numpy per app. Absent only when Cortex's own environment or the app's manifest settings already define the variable (they win). |

The first App API 1.9 consumers preserve ownership boundaries: OpenShorts
mounts the shared Hugging Face Hub cache and leases shared Ollama, pyVideoTrans
maps only `HF_HUB_CACHE` while retaining its other app-private model roots, and
Voicebox keeps the upstream default Hugging Face cache while declaring the
models it may consume. Their uninstall paths release ledger claims and leases,
but never remove shared model bytes.

### Voice STT

| Variable | Purpose |
| --- | --- |
| `CORTEX_STT_ENGINE` | Optional realtime backend override: `mlx` or `whisper`; omitted means MLX on Apple Silicon with macOS 13.5 or newer unless managed setup recorded a Whisper fallback, and OpenAI Whisper on Intel/older macOS |
| `CORTEX_STT_PARTIALS` | Set to `1` to enable periodic agreement-stabilized partial transcription; omitted disables partial decoding so final transcription starts immediately |
| `WHISPER_DOWNLOAD_ROOT` | OpenAI Whisper fallback cache-root override; the model itself is fixed to `small` |
| `CORTEX_VOICE_PYTHON` | Python interpreter override used by the Electron realtime STT daemon and explicit installer |

### Voice TTS

| Variable | Purpose |
| --- | --- |
| `CORTEX_OPENAI_API_KEY`, `OPENAI_API_KEY` | Optional OpenAI hosted voice TTS key; About manual entry and desktop-native creation manage only the Cortex-prefixed key and treat the generic key as external env |
| `CORTEX_ELEVENLABS_API_KEY`, `ELEVENLABS_API_KEY` | Optional ElevenLabs hosted voice TTS key; About manual entry and desktop-native creation manage only the Cortex-prefixed key and treat the generic key as external env |
| `CORTEX_VOICE_TTS_PROVIDER` | Optional provider preference: `local`, `elevenlabs`, or `openai`; omitted/cleared means automatic order with OpenAI, ElevenLabs, then local Pocket Jarvis when hosted keys are present |
| `CORTEX_VOICE_TTS_MODEL`, `CORTEX_VOICE_TTS_VOICE`, `CORTEX_ELEVENLABS_VOICE_ID`, `CORTEX_ELEVENLABS_MODEL` | Optional hosted voice/model overrides |
| `CORTEX_VOICE_TTS_PYTHON` | Local Pocket interpreter. Explicit local voice repair manages the interpreter value as `~/.cortex-ai-sessions-w3i/voice-tts/.venv/bin/python3` (or the Windows `Scripts\\python.exe`) after Pocket model/clone streaming verification; ordinary setup preserves any existing override. |
| `CORTEX_VOICE_TTS_BUNDLED_ASSET_DIR` | Installer-only absolute directory for the `voice-assets/` inside the newly installed app. It lets the support-bundle setup helper load the packaged Pocket configuration and bundled Jarvis clone. |
| `CORTEX_INSTALL_EAGER_POCKET_TTS` | Installer-only opt-in (`1`) that provisions the Pocket runtime/model at install time (same canonical paths as the on-demand download). Unset by default: installers and the in-app updater provision no TTS; Pocket downloads on demand. |
| `CORTEX_VOICE_TTS_POCKET_MODEL_DIR` | Optional override for the managed `voice-tts/pocket-model/` directory populated from `Pocket-English-model.tar.gz`; normal app runtime uses that location by default. |
| `CORTEX_VOICE_TTS_CAPABILITY_READY_WAIT_MS`, `CORTEX_VOICE_TTS_LOCAL_READY_GRACE_MS`, `CORTEX_VOICE_TTS_DAEMON_READY_TIMEOUT_MS`, `CORTEX_VOICE_TTS_LOCAL_RESPONSE_TIMEOUT_MS` | Local warmup and synthesis timing controls. Capability waits 8 seconds by default, an isolated route uses the same ready grace, daemon cold startup allows 60 seconds (minimum 15 seconds), and one request allows 45 seconds (minimum 10 seconds). |

### Local Business and Direct-number Call Concierge

| Variable | Purpose |
| --- | --- |
| `CORTEX_LOCAL_CONCIERGE_DEV_LAUNCH_PROFILE` | Checkout-local, ignored `electron:dev` preset selector. Only the exact `macos-phone-blackhole-v1` value on non-production macOS is accepted. Before Next/Electron spawn, the launcher performs the fixed wrapper-equivalent BlackHole inventory, `SwitchAudioSource`, concurrent-launch, and read-only guard preflight, then injects the frozen development gate bundle for that one child pair. Omitted/empty leaves ordinary `electron:dev` disabled; an invalid or failed preset exits before children. This variable never persists a target, audio route, or local-host credential and has no packaged-launch effect. |
| `CORTEX_LOCAL_CONCIERGE_ENABLED` | Root opt-in. Exact `1` is required before any individual concierge feature flag can become true; omitted/any other value leaves the whole foundation disabled. |
| `CORTEX_LOCAL_CONCIERGE_INBOUND_CALL_ASSISTANT` | Separate macOS-only experimental opt-in for the inbound receptionist. It additionally requires root, renderer bridge, automatic-dial, Phone-automation, and business-Realtime flags. The persisted default remains off; when armed, a native-connected call gets an isolated, server-issued Realtime media handoff and fixed receptionist policy. |
| `CORTEX_LOCAL_CONCIERGE_UI` | Legacy-named, independently false-by-default internal renderer-bridge/native-host gate. It is required by the nonvisual Realtime supervisor and retained compatibility routes, but it mounts no Concierge panel or form and never enables MCP, a general start/dial/commit route, device access, or audio on its own. |
| `CORTEX_LOCAL_CONCIERGE_DIRECT_CALL` | Separately false-by-default direct-number switch. With MCP and the automatic Phone gates it permits the host to parse one exact E.164 target/purpose from an accepted actual typed turn; the MCP child receives neither value. Retained direct-target compatibility routes also require the renderer bridge. It never performs Contacts lookup. |
| `CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF` | macOS-only, separately false-by-default gate for the one-way explicit `tel:` Phone/Continuity compatibility handoff. It additionally requires root, the renderer bridge, direct-call, and assisted-dial gates. It permits only a request for the system external-call confirmation surface and never grants call-state, automation, device, microphone, audio, recording, Realtime, or hangup control. |
| `CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF` | Windows-only, separately false-by-default gate for the one-way explicit `tel:` Phone Link compatibility handoff. It additionally requires root, renderer bridge, direct-call, and assisted-dial gates; Electron verifies the fixed Phone Link package before dispatch. |
| `CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION` | Windows-only, separately false-by-default fixed Phone Link UIA controller gate. It additionally requires root and generic automatic dialing; Electron accepts only the fixed AutomationIds and a sealed target, and the path remains uncertified until real call-state evidence closes the Windows parity plan. |
| `CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF` | Development-only additional gate for the macOS handoff. It is required even when every normal macOS handoff flag is set, so ordinary `electron:dev` without the exact local launch preset cannot expose an external-call path. The preset injects it only after its read-only preflight; it has no effect in a packaged launch. |
| `CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION`, `CORTEX_LOCAL_CONCIERGE_DEV_PHONE_AUTOMATION` | macOS Phone accessibility automation gates. The first additionally requires root plus generic automatic dialing; the second is required by Electron in development. Together they select the fixed automated adapter only—no script, selector, app, device, or target can be supplied through environment or HTTP. A one-time OS Accessibility/Automation grant is still required. |
| `CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO` | Development-only, macOS-only opt-in for the unsigned business-call media adapter. The default closed profile is the dual-BlackHole route; the four-device Cortex route is a separate explicit profile. The gate is effective only when the root and `CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME=1` gates are also explicit and `NODE_ENV` is not `production`; it does not install or probe a driver, select Phone devices, prove a connected call, or enable any production/package path. |
| `CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO` | Development-only, Windows-only opt-in for the exact four-endpoint WASAPI contract. It is effective only with the root, renderer bridge, direct/assisted Phone Link, and business-Realtime gates. Electron runs the MMDevice probe and, for the explicit VoiceMeeter automation profile, owns a bounded communications-default lease with in-memory restore; it never exposes endpoint IDs or claims Phone Link call state/audio from endpoint presence alone. |
| `CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER` | Windows-only development selector for `voicemeeter-banana-development-v1`. It requires the installed Voicemeeter Banana endpoints and maps VAIO/Out B1 to AI-to-Phone-Link and AUX/Out B2 to Phone-Link-to-Cortex. It has no effect on macOS and never represents a Cortex driver receipt. |
| Windows incoming Call Assistant toggle | Not an environment variable. Electron persists an owner-only versioned toggle which defaults off and is changed only from the Windows Settings/tray controls after the first-enable disclosure. While enabled, packaged and normal Electron development launches create the authenticated local host and use the fixed production-named `voicemeeter-banana-windows-v1` media profile. Outbound campaign feature flags remain independent. |
| `CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO_PROFILE` | Optional development-only closed profile discriminator. Omitted/empty or `blackhole-dual-development-v1` selects `BlackHole 16ch` capture and `BlackHole 2ch` output for the macOS MVP; explicit `cortex-driver-v1` selects the four unfinished Cortex devices; explicit `voicemeeter-banana-development-v1` is Windows-only. Arbitrary labels/IDs reject, and production ignores this value. |
| `CORTEX_LOCAL_CONCIERGE_DEV_CALL_MEDIA_SELF_TEST_ON_LAUNCH` | Development-only explicit no-call diagnostic. With the strict automated host already enabled, it runs one fixed media proof after the loaded main renderer is ready and logs only an allowlisted phase; it never opens Phone, reads a target, or exposes audio/device data. Packaged launches ignore it. |
| `CORTEX_LOCAL_CONCIERGE_PLACES_SEARCH`, `CORTEX_LOCAL_CONCIERGE_MCP`, `CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL`, `CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL`, `CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME`, `CORTEX_LOCAL_CONCIERGE_UNATTENDED` | Independently false-by-default feature switches. Enabling one does not imply any other switch or create call/commit authority. Generic dialing remains unsupported; only the separately gated manual macOS handoff or stricter development Phone adapter is selected. Unattended campaigns remain disabled by the MVP launcher. |
| `CORTEX_CALL_AUDIO_RELEASE_VERSION`, `CORTEX_CALL_AUDIO_BUILD_NUMBER`, `CORTEX_CALL_AUDIO_TEAM_ID`, `CORTEX_CALL_AUDIO_APPLICATION_IDENTITY`, `CORTEX_CALL_AUDIO_INSTALLER_IDENTITY`, `CORTEX_CALL_AUDIO_NOTARY_PROFILE`, `CORTEX_CALL_AUDIO_RELEASE_DIR` | Credentialed release-operator inputs to the native production build. They must be explicit and mutually consistent; the notary credential remains in its named Keychain profile. They are build inputs, not runtime readiness or renderer configuration. |
| `CORTEX_CALL_AUDIO_RELEASE_ASSET_DIR`, `CORTEX_CALL_AUDIO_RELEASE_VERSION`, `CORTEX_CALL_AUDIO_TEAM_ID` | Optional macOS `afterPack` inputs for embedding one already released package/manifest before app signing. The source directory must be absolute and every identity/hash/containment check must pass. Absence omits the packaged Call Audio installer; runtime never accepts these as doctor evidence. |
| `CORTEX_GOOGLE_PLACES_API_KEY` | Host-only Google Places credential for the server-side adapter. It must never enter client bundles, renderer state, provider configuration, MCP child environment, logs, or public candidate/event output. |
| `CORTEX_LOCAL_CONCIERGE_PHONE_HASH_SALT` | Optional host-only salt (at least 24 characters) for stable hashing of normalized public business numbers in durable candidate state. When absent, the adapter uses a process-local random fallback, so hashes must not be correlated across restarts. |
| Business-call Realtime attempt bearer, direct brief, result, media start, and control state | Process-memory only. A random one-use attempt binds exact owner, campaign/attempt, loopback origin, and opaque native route/receipt digests. After manual handoff or automated connection, a keyed map retains only the validated purpose as host `callBrief`; the raw number is deleted. The fixed English speech policy may honor a known canonical BCP-47 tag in the exact speech-language label in that host-only purpose; natural wording is neutral unless unambiguous, and there is no renderer-supplied Realtime prompt or language selector. This is output selection after valid authority, not authority parsing. Manual start needs the later same-origin acknowledgement; automatic start needs native connected evidence. A second grant binds provider/session/start generation/route/origin and its response-only `mediaBootstrap` contains no brief, number, native receipt, or Chromium device ID. The result registry accepts only exact scope, a four-value outcome, and a 600-character summary; it is read without consumption during teardown and consumed only after exact native `ended` proof. Recovery, Stop, takeover, expiry, and restart delete transient grants/briefs. Nothing here carries PCM or transcript content. |
| Windows inbound pending call, media bootstrap, and result | Process-memory only. Electron exposes one opaque pending inbound scope after the watcher finds the exact reviewed Phone Link toast markers/actions under the fixed `ShellExperienceHost`/`ShellHost`/`explorer`/`PhoneExperienceHost` set, fixed route preparation, and shared interlock reservation. Candidate HWNDs and UIA elements are ephemeral; neither handles nor UIA properties are persisted or sent across the child boundary. Names are compared after whitespace normalization during a node- and depth-bounded raw-view walk, and each exact action must support `InvokePattern`; no control-view button type is assumed. When the transient toast is absent from UIA, the same read-only child also polls `UserNotificationListener` for the Phone Link package and a recent exact `Incoming Call` text element; UIA and notification observations merge into one incoming edge. The read-only watcher compares only fixed English labels and never emits the notification's caller name or number. After muted media readiness, the mutation child resolves the default Bluetooth `PhoneLine`, requires a successful active-call enumeration plus `PhoneCallManager.IsCallIncoming`, and invokes `AcceptIncomingAsync` only when exactly one `PhoneCall` is `Incoming`; the operation must return `Succeeded`, then the same object must report `Talking` while the manager active bit is true. The mutation child retains that exact object for bounded post-answer status reads and authorized `PhoneCall.EndAsync()`; it clears the reference only after the end operation succeeds and the object reports `Ended`/`Lost` with the manager inactive. The watcher independently enumerates current calls on the line, but a connected idle edge has no teardown authority because default-line enumeration can temporarily lose a live Bluetooth call. It only triggers a child-local retained-object check; `Talking`, `Held`, or a manager-active result preserves media, `Ended`/`Lost` plus manager-inactive proves caller-end, and missing or ambiguous evidence is rechecked without killing the agent. Live call and transport identifiers exist only on those WinRT objects inside the fixed child. They are not persisted, emitted, logged, copied into Electron state, or used to construct a URI. Notification disappearance while the answer operation is pending cannot end the attempt or release its ring claim. The runner does not open Notification Center, guess Phone Link controls, read persisted Phone Link metadata, or launch a call URI. Its fixed gzipped PowerShell source exists briefly in a dedicated child process environment value only to avoid the Windows command-line limit, and the bootstrap clears that value before execution; it contains code, not call data. Next converts the scope into a one-use, exact-origin media bootstrap with no caller identity, selector, device ID, or prompt. The isolated result registry accepts only the reviewed structured message fields and rejects transcript-like payloads. Completion first returns the native call to verified idle and restores prior communications defaults, then writes the local note; terminal cleanup consumes every transient grant and result. |

An installed Call Assistant applies its fixed access-grant values only in the
Next/Electron process environments for that launch; the values are neither
renderer state nor durable user configuration. They enable the established
packaged route after restart but do not replace its runtime production-adapter,
native readiness, authority, or connection/hangup checks.

### Pointer context

Pointer marks (screen point, window id/pid/bounds/title, time, source) live
only in Electron main memory: newest 50, 30 minutes, cleared on quit. Element
text and screenshots are produced only for a `pointer_context` call and are
returned in that response; nothing is written to disk. The per-session mode is
`pointerContext: 'auto' | 'on' | 'off'` in session settings (default `auto`,
which is on; only `off` disables it).
The route logs only flags (`pointer_context.resolved`), never titles or text.

### Local bridges and computer control

| Variable | Purpose |
|---|---|
| `ELECTRON_INTERNAL_BROWSER_URL` | Native browser bridge URL passed to Next |
| `ELECTRON_WEB_CONVERSATION_TOKEN` | Internal per-launch token shared only by Electron and its Next child/dev sibling for Gemini/Grok.com list/read/send requests |
| `ELECTRON_CAPFORGE_HOST_TOKEN` | Internal per-launch token shared only by Electron main and its local Next child/dev sibling. It authenticates fixed Repair/Deactivate lifecycle calls and is never persisted or renderer-visible; quick Open does not use a Next verification route. |
| `ELECTRON_CAPFORGE_LIFECYCLE_URL` | Electron-owned fixed IPv4-loopback `prepare-uninstall` URL passed only to local Next. The server derives only the sibling fixed complete/abort paths; no caller-provided endpoint or operation is accepted. |
| `ELECTRON_AI_TRADER_TOKEN` | Internal per-launch token passed from Electron to Next and then only to installed AI Trader MCP children; never renderer-visible |
| `ELECTRON_AI_TRADER_UI_TOKEN` | Separate per-launch token shared only by Electron main and local Next for private `/api/ai-trader/*` calls; removed from provider child environments and never renderer-visible |
| `ELECTRON_AI_TRADER_MONITOR_TOKEN` | Separate per-launch secret used only by Electron main and local Next to create an internal-browser AI Trader monitor session; Electron sets it as a scoped HttpOnly cookie in the browser partition and never returns it through a URL or renderer preload |
| `ELECTRON_LOCAL_CONCIERGE_HOST_URL`, `ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN`, `ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY` | Electron-to-Next-only Local Concierge controller origin, per-launch token, and a 32-byte base64url AES-GCM target-sealing key. In the ordinary packaged assisted-dial configuration Electron provides the URL/token to its Next child for the unsupported controller. In the separately gated macOS Phone/Continuity configuration it also provides the capability key; Electron mints the packaged values, while `scripts/electron-dev.js` pre-seeds fresh sibling values only under the separate development handoff gate. The server accepts only exact `http://127.0.0.1:<port>/` origin and fixed protocol paths. They are absent when the owning Electron path is disabled, never renderer-visible, never persisted, and scrubbed from provider/MCP children. The key only seals a scope-bound single-use target capability with a maximum 60-second life; it cannot authorize a raw URI or generic native action. |
| `AI_TRADER_BRIDGE_URL`, `AI_TRADER_BRIDGE_TOKEN` | Child-only names used by the AI Trader MCP process to call its authenticated native product actions |
| `AI_TRADER_CORTEX_INFERENCE`, `AI_TRADER_CORTEX_EXECUTION` | Optional launch-time rollback controls; exact value `0` disables the respective AI Trader path without persisting state |
| `AI_TRADER_CORTEX_MAINNET` | Launch-time mainnet release gate; only exact value `1` permits native Hyperliquid mainnet connect/prepare/execute, and the value is not persisted |
| `ELECTRON_COMPUTER_CONTROL_URL`, `CC_ACTION_PROXY_URL` | Computer action bridge |
| `ELECTRON_ACTION_MACRO_URL` | Native macro bridge |
| `CC_LOG_DIR`, `CC_RECORDINGS_DIR`, `CC_STOP_FILE`, `CC_SESSION_ID` | Computer MCP audit, recordings, and session scope. `CC_STOP_FILE` is an exact opaque per-session path derived by the host; it is not a shared global sentinel, so one session's toggle/failsafe cannot block another. |
| `CC_CUA_ENABLED`, `CC_CUA_MUTATION_ENABLED`, `CC_PROVIDER`, `CC_SLUG`, `CC_SESSION_KEY`, `CC_ACTION_TOKEN`, `CC_IMAGE_POLICY` | Per-provider-child Cua settings. The host derives them from the local opt-in, HUD surface, provider identity, and authenticated install evidence. Mutation is enabled only for the opted-in CUA-only child; the short-lived session key and in-memory semantic snapshot are not persisted. |
| `CORTEX_CUA_MCP_SECRET` | Electron/Next-only HMAC secret for minting/verifying Cua session capabilities. It is generated per launch when Electron owns Next and never passed directly to an MCP/provider child. |
| `APPROVAL_BASE_URL`, `APPROVAL_TURN_ID` | Turn-scoped permission-hook callback context |

### Hosted services, auth, and catalogs

| Variable | Purpose |
|---|---|
| `SHOP_WEBSITE_URL` | Hosted Store/Cortex Reflex registration base URL |
| `CORTEX_FEEDBACK_URL` | Optional Send feedback endpoint override; defaults to `${SHOP_WEBSITE_URL}/api/feedback` |
| `SOCKET_SERVER_URL`, legacy `SOCKET_URL` | Cortex Reflex Socket.IO server |
| `SOCKET_SHARED_SECRET`, `RESUME_USER_EMAIL`, internal legacy `CLAUDE_USER_EMAIL` | Cortex Reflex authentication/account scope |
| `NEXT_PUBLIC_APP_STORE_LISTINGS_URL_OVERRIDE` | Client-visible Store catalog override |
| `ALLOW_APPSTORE_MOCK` | Permit mock Store listings in production-like testing |
| `APP_STORE_SUBSCRIPTION_URL` | Optional hosted subscription-service endpoint override; defaults to `${SHOP_WEBSITE_URL}/api/appstore/subscription` |
| `APP_STORE_PACKAGE_REGISTRY_URL` | Signed package registry endpoint; defaults to `https://www.thisiscortex.com/api/appstore/registry/v1` |
| `APP_STORE_REGISTRY_TRUSTED_KEYS_JSON` | Additional/overriding Ed25519 public keys for controlled deployments and tests; production trust includes compiled public keys |
| `CORTEX_APPSTORE_REGISTRY_CACHE_ROOT` | Registry-cache root override for isolated verification |
| `CORTEX_APPSTORE_REGISTRY_ALLOW_LOOPBACK_HTTP` | Test-only exact `1` allowance for loopback HTTP registry/package fixtures; non-loopback sources remain HTTPS-only |
| `APP_STORE_GITHUB_SOURCE_TOKEN_URL` | Optional hosted source-token endpoint override; defaults to `${SHOP_WEBSITE_URL}/api/github/source-token`. Used for Cortex Builder source access and for signed registry packages hosted in a private repository; Callbot install uses its public prebuilt distribution and does not call this endpoint. |
| `CORTEX_PUBLIC_REPO` | Public distribution repository override |
| `CORTEX_SOURCE_REPO` | Authenticated/private installer source repository override |
| `CORTEX_VERSION` | Installer release-tag pin |
| `SOURCE_REPO` | Source `owner/repo` recorded in cross-repository Release metadata; defaults to `PUBLISH_REPO` for same-repo operator releases |
| `PUBLISH_REPO` | Single `owner/repo` artifact destination required by the local macOS release script |
| `PUBLISH_TARGET` | Existing branch/commit in `PUBLISH_REPO` used to create its tag; Builder uses the initialized distribution default branch |
| `BUILD_DMG` | `1` adds the pinned public `W3I-Installer.dmg` asset; default `0` |
| `GH_BIN` | Optional GitHub CLI executable override for Cortex Builder (tests and unusual installs); otherwise `findGhBin()` probes `~/.local/bin`, Homebrew and PATH |
| `CORTEX_BUILDER_DISTRIBUTION_REPO` | Optional non-secret Builder destination-name override; default is `cortex-ai-sessions-dist` under the authenticated personal account |
| `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_OAUTH_CLIENT_ID` | Provider/evaluator authentication inputs |

### Browser, MCP, timeout, and diagnostic controls

| Variable family | Purpose |
|---|---|
| `CORTEX_CWS_ENABLE_IMPORT`, `CORTEX_CWS_ALLOW_ALL`, `CORTEX_CWS_ALLOWLIST_EXTENSIONS` | Chrome Web Store import gate and allowlist |
| `CORTEX_EXTENSION_DEBUG`, `CORTEX_DISABLE_POPUP_BRIDGE` | Extension/popup diagnostics and compatibility control |
| `CORTEX_INTERNAL_BROWSER_PASSKEYS` | Native browser passkey feature control |
| `CORTEX_COOKIE_TTL_HOURS` | Cached private-web authentication lifetime |
| `CODEX_API_TIMEOUT_MS`, `CODEX_EXEC_TIMEOUT_MS`, `LOCAL_LLM_EXEC_TIMEOUT_MS` | Provider operation timeouts |
| `OPENMONTAGE_MCP_TIMEOUT_MS` | MCP operation timeout |
| `CORTEX_E2E_URL`, `CHROME_PATH`, `CORTEX_SYSTEM_PROMPT_CAPTURE`, `STEER_CAPTURE`, `GROK_ACP_CAPTURE`, `MACRO_HUD_SMOKE_DIR` | Verification-only URL/browser/capture paths |

Subsystems define additional timeouts/debug flags. Document a new public or
operationally important variable in `DEVELOPMENT.md` or here.

## Path and migration checklist

For any state/path change:

- verify development and packaged cwd behavior;
- verify macOS and Windows path logic, and Linux where supported;
- preserve or migrate existing user data;
- keep provider-owned data provider-compatible;
- update installer/support bundle contents if a required file moved;
- update `electron/copy-assets.mjs` for packaged runtime dependencies;
- update `.gitignore`, this document, and `CODEBASE_MAP.md`;
- test with a clean state root and an upgraded existing state root; and
- confirm no secret crosses into client-rendered props or build artifacts.

## App approval and Fincept state

App API 1.5 desktop approval tokens and seen/pending request IDs are in-memory
only. `ELECTRON_APP_APPROVAL_URL` and `ELECTRON_APP_APPROVAL_TOKEN` are shared by
Electron/Next for one launch, filtered out of providers, app installers and
managed services, and never written to renderer settings. App host grants retain
their existing owner-only socket/token boundary.

Fincept owns its job receipts/result files under managed app data `jobs/`: input
hashes, operation/status/outcome metadata and redacted results, not raw inputs
or provider credentials. Its wrapper limits history to 256 jobs/48 hours and
results to 1 MiB each. Native preparation/confirmation capabilities are memory
only and expire after four minutes. Broker identity and Auto/Semi-Auto mode are
part of the review binding. Uninstall deletes managed app data but preserves
Fincept's dedicated `cortex` profile and shared Python runtimes under its own
Application Support root. Interrupted writes require native/broker readback.

### Messenger runtime ownership

The `whatsapp-autoreply` and `telegram-autoreply` App Store roots contain only
replaceable runtime/dependency/browser artifacts. Pending login QR files are
written owner-only and their token/ASCII QR is not logged. Legacy messenger secrets,
state/QR/log files, per-platform workspaces and company data remain under
`STATE_DIR`; they are never copied into an archive or the app root. Ordinary
uninstall removes the runtime and clears enabled providers while retaining
authentication and workspaces. Explicit Unlink remains the only login removal
operation. Core is the single writer of shared `sessions.json`: workers submit
one validated platform key over private IPC; Core rereads and atomically
renames a mode-0600 map. A malformed existing map is preserved and rejected.
Starting a new Accountant conversation replaces only the selected account/group
entry with a null active session and a `previousCompanySession` identity.
Worker updates preserve that previous identity when adopting the new session
for the same company. Provider transcripts and company files remain in place.

Trading capability activation is derived from the current visible user message
and is not persisted. Claude/Codex plugin overrides are per process. The seven
local providers do not receive native AI Trader MCP for unrelated turns.
Antigravity/Grok temporary configuration removes stale app-owned AI Trader
entries while a turn runs and restores the provider-owned bytes/mode in finally;
plain turns also join the host queue. Grok's in-memory queue is on globalThis so
separate Next route bundles do not independently overwrite the same user file.

`STATE_DIR/callbot-update-cache.json` stores only the last validated CallBot release tag and selected repository/platform/Builder-tag key. Disk-only card reads never reach GitHub. Explicit checks use public GitHub release metadata and manifests without credentials. Updates preserve CallBot userData, `.env`, sessions, history and logs. macOS transient `.cortex-new-*`/`.cortex-backup-*` bundle siblings are cleaned on normal success or rollback; interrupted replacements may leave recovery artifacts.

## CLI-Anything managed state

`<CORTEX_DATA_DIR>/cli-anything/` is the Cortex-owned CLI harness root:

- `catalog/snapshot.json`: last valid projected upstream metadata, content hash
  and fetch time; no install commands are stored in the projection;
- `tools/<id>/releases/<receipt-id>/`: immutable per-tool Python environment,
  normalized skill and mode-0600 receipt;
- `tools/<id>/active.json`: atomic pointer to the active receipt;
- `jobs/<operation-id>.json`: bounded sanitized lifecycle snapshot;
- `shims/`: one generated entrypoint per active tool.

The target application's projects, libraries, credentials and processes remain
outside this root. Harness processes inherit ordinary provider execution policy;
the CLI-Anything manager does not store target credentials. Installer output
redacts common credential assignments, query-bearing URLs and the home path,
keeps only the newest 80 lines, and never stores provider prompts or tool args.

Hosted registries and packaged SKILL files are untrusted external metadata until
joined with the compiled trust manifest. Active skill bodies are read only from
the exact receipted release and disappear from the guide cache immediately on
uninstall.

## Installed HTML app state

Project detection and runtime decisions added to the inspect path are read-only
derived metadata in this phase. They do not add an index field or a new state
root: every inspect re-resolves the canonical HTML path and engine-owned session
cwd, rereads bounded project markers and recomputes the decision from the current
snapshot hash. A `cortex-miniapp.json` is ordinary user Project source, not
Cortex state, and it may contain only the documented exact-field relative-path,
capability and compiled-adapter contract—never a grant, token, command or saved
permission answer. Native runtime receipts remain separate owner-only state;
the installed index stays version 1 and records only a verified committed native
runtime projection after the two-phase install succeeds.

Electron native-source preflight is also derived and read-only. Every Inspect
rebuilds an in-memory version-1 manifest containing ordered relative paths,
per-file SHA-256/size, aggregate bounds, compiled adapter/version, entry and a
deterministic source hash. Absolute project root and parsed package metadata stay
server-side; the renderer receives only the path-free inventory/check summary.
`node_modules`, `.git`, build/cache/output roots, logs, `.env*`, `.npmrc`,
`.yarnrc.yml` and `.pypirc` never enter the manifest/hash or a future managed
workspace. The manifest is not persisted and is not native trust, build or local
validation state.

Both native adapters require the source-owned package contract documented in
`MINIAPP_NATIVE_LAYOUT.md`: root `index.html`, exact
`packageManager:"bun@1.3.14"`, only `bun.lock`, and hash-bound
`cortex:build`/`cortex:run` script bodies. npm/pnpm/Yarn and legacy Bun lockfiles
remain ordinary source bytes but make preflight ineligible. Generated `dist/`
is excluded from source/authorship evidence; Electron main deletes stale managed
output and recreates it only through `bun run cortex:build` after exact-revision
confirmation.

On Windows, frozen Electron dependency commands use a private temporary junction
to this same managed revision so Bun does not exceed legacy path limits. The
full source-hash directory, trust, dependency receipts and cache remain in place;
only the execution alias is removed when the command finishes. macOS paths are
unchanged.

`native-trust/<app-id>.json` is the owner-only v1 acceptance receipt for one
Electron source hash/adapter/file-byte inventory. `native-workspaces/<app-id>/
<source-hash>/source/` is the stable-read managed copy of exactly those manifest
files; sibling `workspace.json` binds the same receipt plus preparation time and
`current.json` is a metadata-only pointer. All files are `0600` and directories
`0700` where supported. Before dependency preparation these roots contain no
excluded dependency/build/cache/credential files or generated output. The
separate confirmed dependency step creates only workspace-owned
`source/node_modules`, `runtime-home/`, `tmp/`, `bun-cache/` and a `0600`
`dependencies.json`. That receipt binds app ID, source hash, `bun.lock` hash,
adapter/version, Bun version, `frozen:true`, `lifecycleScripts:false`, timestamp
and a bounded redacted log tail. It contains no command path, source path or
credential. Exact retries reuse the content-addressed directory; a newer source
leaves the old receipt stale rather than authorizing it. Uninstall validates and
removes only the exact app-owned workspace/trust targets.

Windows x64 Rust setup reuses compiler files under
`CORTEX_DATA_DIR/toolchains/rust-windows-x64/{cargo,rustup}`, separate from
each app's frozen dependency workspace. The existing private-state ACL helper
secures the owner directory; linked paths are refused. Setup removes its
temporary checksum-bound `rustup-init.exe`. Progress/log tails are process-local;
readiness after relaunch is established from actual pinned binaries. Custom
Cargo/Rustup homes and `--no-modify-path` preserve the machine PATH and the
user's default Rust installation. Builder injects these homes only into Windows
Tauri builds, preserving its credential-free environment allowlist.

The same workspace/trust schema now binds either
`electron/cortex-electron-v1` or `tauri/cortex-tauri-v1`; a receipt for one pair
is stale for the other. A trusted Tauri revision may contain
`tauri-dependencies.json`, private `cargo-home/`, `cargo-target/`, Bun cache and
temporary roots. The receipt binds the combined Cargo/Bun lock hash, exact Bun,
cargo and rustc versions, frozen/locked flags, redacted bounded tail and install
time. It contains no registry token, proxy, source path or host credential.
Pinned adapter `cortex-tauri-v1@1.2.0` uses Bun 1.3.14 plus cargo/rustc 1.92.0.
A Tauri revision
may additionally contain `frontend-dist/`, `adapter-icons/`,
`tauri-adapter-build.json`, `local-artifact/`, `local-artifact.json` and
`dev-consent.json`. The frontend directory contains only the bounded regular
`dist/` tree produced by the managed `cortex:build` invocation, never
`node_modules` or `src-tauri`; the icon/default-window inputs are adapter-owned
generated state. Electron artifacts likewise contain this generated tree under
their app resources. Artifact and
consent receipts bind the same source/lock/adapter, bundle, binary and artifact
hashes and are invalid after any tuple changes.

The standalone `@cortex/miniapp-cli-sdk` owns no durable Cortex state. It reads
the user's existing Codex, Claude, Muse Code, Antigravity, Grok or Kimi executable/auth
home through a reviewed child environment, so the SDK itself writes no
credential, token, endpoint, app grant or receipt. Prompts exist in child stdin,
NDJSON, process memory or an owner-only temporary prompt file, never argv;
normalized events and bounded redacted errors are returned to the app-owned
transport only. Codex `--ephemeral`, Claude `--no-session-persistence` and Muse
Code `--no-session-log` suppress provider transcripts when requested.
Antigravity, Grok and Kimi expose no qualified no-session mode, so their SDK
agents default to persistence and reject explicit ephemeral configuration.
With explicit `persistSession:true`, the provider instead writes its ordinary
`~/.codex/sessions` or `~/.claude/projects` transcript. The SDK holds the
current provider ID in process memory and returns it to the native app; it does
not persist the ID itself. If the app saves that ID for relaunch, it belongs in
app-owned native state and must never be accepted from an untrusted renderer.
Cortex reads the same provider transcript directly, so no duplicate Cortex
session, transcript copy, token or registration record is created.
The packaged read-only SDK copy under `standalone/miniapp-cli-sdk`
contains only `package.json` plus its declared publish files. A generated native
project may copy those bytes into its own `vendor/miniapp-cli-sdk`; that vendored
source is project data, not mutable Cortex state.

Computer control by a standalone Mini App keeps its state in the app's own
`userData`: `computer-use/driver/<descriptorId>/<target>/` plus `active.json` (the
verified driver), `computer-use/audit.jsonl` (action name, app, result and code
only: never text, coordinates, element ids or images) and `cli-settings.json#computer`
(`apps`, and `consent` bound to the app version). Per-run handoff and socket
folders are owner-only temp directories deleted when the run ends. The hosted
preview keeps no durable computer state: a grant lives in memory on its window
and ends with it.

The same revision root may contain `electron-cache/`, the checksum-verified
package runtime under managed `node_modules/electron/dist`, `dev-profile/`, and
two owner-only receipts. `electron-runtime.json` binds source/lock/adapter,
Electron version, platform, architecture, relative executable, binary SHA-256/
size and preparation time. `dev-consent.json` repeats that tuple plus the native
consent time. Neither stores an absolute source path, command, environment or
credential. A source/lock/binary change makes consent unusable; uninstall
removes the whole app-owned root after Electron main stops its process tree.

That revision root may also contain `native-debug.log`, owner-only mode `0600`
where supported. A new owned run resets it; the file then holds at most 1 MiB of
redacted, timestamped `system|stdout|stderr` records, including Electron's
forwarded renderer console. It may contain app-authored diagnostic text, so it
is never attached to a provider prompt, support archive or network request
automatically. Debug IPC returns only a maximum 128 KiB tail and never the path.
Stop/failure keeps the last run for inspection; a new run replaces it, and
uninstall removes it with the app-owned native workspace.

After explicit local packaging consent, the same revision owns
`local-build-consent.json`, `local-artifact.json` and `local-artifact/<name>.app`
on macOS. Windows Electron uses `local-artifact/app/CortexMiniApp.exe` with its
runtime/resources tree; the receipt records `platform:win32` and
`signature:unsigned`. Windows install receipts require the fixed `app` directory
and `CortexMiniApp.exe` relative executable, with identity and whole-tree hashes
verified before launch. Its Start Menu shortcut carries the app's own AUMID.
The receipt binds Installed App/source/lock/adapter/runtime hashes, derived bundle
ID, visible name, architecture, executable and whole-bundle hashes, file/byte
counts, ad-hoc signature status and build time; it is mode `0600` and contains
only paths relative to the revision. A staging directory is promoted by rename.
If packaging/signing/readback fails, staging is removed and the previous
artifact/receipt are restored. Uninstall removes these files with the app-owned
native workspace. They are local runtime artifacts, not DMG/Store distribution
outputs.

After local install, `<Electron userData>/installed-apps/native-installs/<app-id>.json`
is an owner-only receipt for the exact source/lock/runtime/artifact hashes,
bundle identity, product name, architecture, relative executable and
install/validation times. The installed bundle lives under the product-scoped
launcher root at `<launcher-root>/<app-id>/<name>.app`; temporary install and
rollback siblings are private and removed after commit or recovery. The receipt
and app directory are promoted before `index.json.runtime` is committed, but a
record failure restores both previous values. `index.json.runtime` contains the
same path-free validation tuple and never an executable or absolute bundle path.
Open rechecks the receipt and bundle; uninstall stops only processes beneath
that app-ID owner and removes the owner/receipt before deleting the existing
app-owned workspace and portable data. LaunchServices/Spotlight registration is
derived OS metadata, not Cortex state: install and every Open force-register the
exact `.app`, then best-effort imports and reads back
`kMDItemCFBundleIdentifier`. The receipt may retain
`spotlightIndexed:false` for the just-completed install, but indexing policy
never invalidates verified app bytes. Uninstall best-effort unregisters the
same owned bundle before byte removal.

The native broker capability is not state. Its 256-bit token lives only in the
running Cortex process and the exact child environment; it is never written to
the artifact, receipt, index, Project source, portable store, log or renderer.
The Unix socket is mode `0600` under a bounded short temporary path (Windows
uses a product/app-scoped named pipe), and is removed on broker close. The
installed `.cortex/native-bridge.cjs` contains transport code but no endpoint,
token or app-specific value. Its sibling `runtime.json` contains only version,
stable app UUID, visible title, validated product storage-owner name and the
relative original main entry; it has no absolute path or credential. The fixed
bootstrap and storage runtime use that descriptor to keep portable data on the
same stable app UUID, so hosted and offline native writes share one owner-only
store instead of synchronizing copies.

`<Electron userData>/installed-apps/` is product- and development-profile
scoped. `index.json` is an atomic owner-only v1 index containing app id/title,
generated icon descriptor (`background`, `accent`, fallback `glyph`, bounded
`symbol` motif), visible integer `revision`, runtime snapshot hash and
pre-vendoring source hash, provider/session/canonical source
path and authored/downloaded provenance, external
origin allowlist, hash-bound grant, remembered per-action prompts, optional
path-free native runtime validation record, and install/update timestamps. For a
confirmed source outside both Project and Home, the
source additionally records `projectCopyPath` pointing at the immutable managed
copy inside that Project. It contains no provider credential or host bearer.
Indexes written by older builds may contain `llmProvider`; schema migration
accepts it so the app remains readable, but unified AG-UI ignores and drops it
on the next record write. Provider/model/reasoning always come from current
Cortex settings and are never miniapp state.

`projects.json` is a separate atomic owner-only v1 Project-to-Mini-App index.
Each row contains the canonical Project cwd, canonical primary HTML entry,
provider/slug/source-session identity and update time. A successful
provenance-verified inspect creates or replaces the row. Another session may
resolve it only when its server-resolved cwd matches; Cortex then re-runs the
original source-session provenance inspection before returning toolbar state.
If the row is absent, only a full server-side provider transcript read may
bootstrap it from the newest provenance-valid HTML candidate.
The file grants no native trust, build, install or execution authority.

The first install is revision 1. A same-path content change or explicit
same-session `updateAppId` advances the revision; a renamed artifact becomes the
new canonical source while the app ID, launcher and Chromium partition remain
stable. A new path without `updateAppId` creates a separate app. Old unreferenced
snapshots are pruned after the atomic record replacement; revision is metadata,
not a rollback archive.

`<Project>/.cortex/installed-app-sources/<source-identity-hash>/<snapshot-hash>-<nonce>/`
contains `index.html`, captured `assets/`, optional recursive `project/`, and a bounded manifest after the user
accepts **Save & Install** for a source outside both Project and Home.
Each version uses a new directory and never overwrites an existing Project file.
The source identity is stored only as a hash in that manifest. Cancellation
creates nothing. Uninstall retains these user-confirmed Project copies; deleting
them is an ordinary user/Project operation and does not affect the immutable
runtime snapshot of an already installed app.

`snapshots/<sha256>/index.html`, `assets/`, optional `project/`, and
`manifest.json` are immutable, owner-only content-addressed snapshots. Manifest
v1 is the legacy flat layout and keeps its original hash algorithm. Manifest v2
lists the ordered path/MIME/size of the recursive hosted graph; its versioned
hash binds rewritten entry HTML plus every relative path and byte sequence.
Graph discovery follows HTML URL attributes/inline CSS and scripts, CSS
`@import`/`url()`, ESM import/export/dynamic import, Worker/SharedWorker,
service-worker register and `new URL`, plus up to 256 exact manifest includes.
Every path must be a regular non-symlink file inside the detected project root.
HTML is capped at 5 MiB; a flat asset or graph file at 20 MiB; a graph at 2,048
files and 100 MiB aggregate (legacy flat assets retain count 256). Level-3 vendoring produces a new
hash instead of mutating an existing snapshot. Uninstall removes a snapshot
only after no app references it. Each app's Chromium data is held by its own
`persist:<product>-installed-app-<id>` partition.

`portable-data/<app-id>/store.json` is separate from that Chromium partition and
from content snapshots. It is an owner-only v1 `{version,revision,data}` JSON
document, max 2 MiB/512 keys with 256 KiB per value, written atomically after a
revision-checked transaction. Hosted and native processes serialize writes with
the owner-only `<app-id>/.store.lock`; a dead PID/aged lock is recovered, while
a symlink or special lock fails closed. The directory and file must be real non-symlink
objects; corrupt or tampered state fails closed and is not reset silently. It
contains app-selected JSON and therefore may contain user content, but the
authoring contract forbids credentials/secrets and Cortex never logs values.
Install source/snapshot updates, launcher recreation and hosted/native runtime
changes preserve it because the stable Installed App UUID is the owner. Uninstall
removes exactly this app directory before its record; another app's portable
data is never read or removed. The packaged Electron bootstrap pins Chromium
localStorage/IndexedDB/cache to `<appData>/<product> Installed Apps/<app-id>/native-runtime`,
so same-title apps cannot collide. Tauri keeps its WebView state under its
UUID-derived bundle identity. Native runtime-local DB/userData remains distinct
from the portable JSON API and requires an explicit app-authored migration.

Hosted secondary windows add no durable state root. Electron main holds only an
in-memory `app-id -> window-name -> BrowserWindow` registry. Names are bounded
identifiers; `main` is reserved, and child documents resolve only against HTML
entries in the current immutable v2 snapshot manifest. All windows for one app
reuse its stable partition and portable-data owner. Closing a child removes its
registry entry; relaunch starts with only `main`. Snapshot update reloads all
live windows, while grant change, uninstall and controller disposal destroy the
children before replacing or removing app state.

Hosted background execution is likewise process-local. Electron main stores at
most one `{window,path,senderId}` record per app; it is never written to the
installed index or restored automatically. The path is an HTML entry from the
current immutable v2 manifest, and the hidden page reuses the app partition and
portable-data owner. Closing the final visible app window, changing the grant,
uninstalling, removing the page on update or disposing the controller destroys
the page and sender binding. Portable JSON written before shutdown remains, but
`background.status()` returns stopped on the next launch.

`audit/<id>.ndjson` records local privileged-action time, action, redacted
detail, outcome and snapshot hash, mode `0600`, rotating at 5 MiB. It never
records file contents, model prompts/results, environment or credentials. The
uninstall dialog can retain it; otherwise it is deleted with the app. The main
product uninstaller removes product `userData`, and therefore all installed-app
state. macOS launchers under `~/Applications/<product> Apps/<id>/<title>.app`
are APFS clone-on-write copies of the packaged host with a rewritten Info.plist,
ICNS, v3 marker, renamed/re-signed Electron helpers and local code signature.
The displayed title remains Unicode, and the launcher path, `CFBundleName` and
helper names share its macOS NFD form to keep Electron native startup stable.
Physical blocks remain shared until
changed; `hostRevision` prevents rebuilding an unchanged launcher only after a
fresh deep/strict code-signature check succeeds. Their shell
Chromium profile lives separately under `<appData>/<product> Installed Apps/<id>`.
The product uninstaller removes both roots. Windows launcher/icon files use the
same ID-owned layout in the product Start Menu folder.
Windows development shortcuts carry an explicit Development-profile selector,
honored only by an unpackaged host with a valid installed-app UUID. Their index
stays in `<appData>/<product> Development/installed-apps`, while native shell
Chromium state stays in `<appData>/<product> Development Installed Apps/<id>`;
neither is borrowed from the ordinary product profile. Packaged Windows and
the macOS launcher/profile rules remain unchanged.
Windows app uninstall also removes that owner's per-app native Chromium
profile. A non-directory/link or a profile still locked by its launcher blocks
completion with a close-and-retry error, leaving the installed record for retry.
No extra lifecycle flag is persisted: the installed-app controller distinguishes
a user `close` from programmatic `destroy()` in memory, and shell mode quits only
after its final bound window closes.

The launch-only `ELECTRON_INSTALLED_APPS_TOKEN` authenticates Electron main to
private Next routes. It is never persisted or exposed to a preload/provider.
`CORTEX_INSTALLED_APPS_DIR` is a test/development path override; normal runtime
derives the active Electron userData path from the product profile.
Antigravity shared AG-UI inference creates both `gemini-dir` and its relative
`app-data` beneath one owner-only OS temporary directory. ACP receives no MCP
servers and every permission request is denied; the complete temporary root,
including its disposable conversation, is removed after success, error or
cancellation. It never writes an installed-app conversation under the user's
normal `~/.gemini/antigravity-cli` state.
`conversations/<conversation-uuid>.json` contains a bounded host-only reference
for each installed-app runtime conversation: app ID, AG-UI thread ID, selected
provider, `appconv:` session ID, derived slug/project name, child cwd, transcript
path and timestamps. The deterministic UUID is derived from app ID + provider +
thread; it does not reuse the authoring session. `conversation-locks/*.lock` is
an owner-only, short-lived cross-process write lock so a standalone app shell and
the Cortex workspace cannot lose each other's turns. Duplicate AG-UI `runId`
values are remembered in the transcript and do not append twice.

The actual normalized user/assistant history is stored at
`<source Project>/llmInvoke/.cortex/app-conversations/<conversation-uuid>.json`.
The `llmInvoke` directory is the conversation's canonical cwd and is captured by
the normal session-metadata layer. Its default sidebar name strips a trailing
`MiniApp` from the source folder, removes spaces and appends `LLM`; therefore
`RemindMeMiniApp` becomes `RemindMeLLM`. The transcript records model attribution
and bounded proposed tool calls, but the inference adapter executes no tools.
It is read-only inside Cortex; additional turns come from the installed app.
Uninstalling one app does not erase this Project-owned history. Removing the
whole product userData removes the discovery references, while the Project copy
remains ordinary user-owned data.
AI icon generation sends the provider currently selected in Cortex only the app title and bounded
structural interface labels extracted from title/heading/button/nav/ARIA/meta
description markup. Scripts, styles, form values, note contents, credentials and
the full HTML are excluded. The persisted result is the bounded icon descriptor,
not provider output or a generated media blob.
The installed app's conversation backlink is derived only from the validated
host reference above. The injected button and its product-scoped
`source-app/<uuid>` link reveal no source path or session identity to page
JavaScript. A frozen snapshot may be statically recognized as bridge-capable for
install policy, but that alone never creates an **Open conversation** action;
the first successful, persisted runtime turn does.
An explicitly requested miniapp API-key fallback is app-owned transient state,
not Cortex state. Authoring guidance requires password input and page memory
only: no localStorage, IndexedDB, file, URL, log, analytics or installed-app
index persistence. Cortex neither stores nor manages that key. The install
dialog discloses that manual mode sends app content directly to its provider;
fixed literal provider origins remain subject to the normal external-origin CSP.
An app-initiated level-2 request writes the same hash-bound grant through the
private host route as Settings after a native confirmation. The artifact never
stores an OS notification token or permission answer. Notification audit rows
record `notification.show` with outcome `shown` only after Electron acknowledges
the native desktop notification; browser Notification permission is never
cached because the partition denies it unconditionally.

## Mini app chat operations

`mini_app_*` operations live only in the Next server's memory
(`lib/mini-app-agent/operations.ts`), bound to the session that started them and
kept for one hour. A restart forgets them; durable truth stays in the Builder
release job, the installed-apps index and the Mini app source index. No new file,
token or setting is stored.

## Inline visualization cache

`VISUALIZE_CACHE_DIR` under the Cortex state root stores SHA-256-addressed HTML
fragments, stable reference pointers and bounded widget-state JSON. Provider
transcripts and source HTML are never rewritten. First registration freezes a
reference; a source rewrite in a later message creates a new snapshot. Missing
cache entries can only be reconstructed while the source still exists. Cache
cleanup bounds snapshot storage to 128 MiB and removes orphan reference/state
files. Widget state accepts JSON objects up to 16 KiB, without image attachments;
`modelContent` is stored but not appended to provider prompts.

### ChatGPT inline HTML widget projection

ChatGPT's remote conversation remains authoritative. Supported assistant widget
metadata is projected into response-local display markers plus bounded HTML
snapshots; neither provider transcripts nor local CLI state are rewritten.
Remote `/workspace` widget paths are identifiers only, never local file access.
Snapshots use the existing process-memory web-artifact LRU (64 entries, 16 MiB,
two-hour expiry), not persisted files. Each document is capped at 512 KiB and
each projected message at 16 widgets/2 MiB. The iframe receives no host bearer,
native bridge or access to host cookies or network requests. Inline size/navigation messages carry only snapshot identity and dimensions or
a slide-change notification and must match the exact opaque child window. A
navigation notification can reveal only its own focused frame. Clipboard copy
in ChatGPT removes its bound display markers; raw provider history and CLI copy
remain unchanged.

## Realtime voice text archive

`lib/voice/history-store.ts` owns `<CORTEX_DATA_DIR>/voice-history/<digest>.jsonl`.
The digest includes product, provider, provider-home identity and session ID;
project slug/cwd is deliberately excluded so session moves retain speech. Files
are private (0600, parent 0700), append completed records with fsync and stable
ID deduplication, reject symlinks/hardlinks, and repair only a torn final record.
No microphone PCM, output audio or auth material is stored here. Exact session
deletion removes its archive and continuity; other homes/products remain separate.
Standalone state policy and isolated source snapshots exclude `voice-history/`.

Protected chats carry optional `voiceHistory` inside the encrypted ChatLock
manifest. Locking captures/removes the normal derivative. Read-only unlocked
speech updates encrypted metadata without materializing provider files; a
write-window mirrors the derivative and reseal preserves the merge. Materialize
first syncs current encrypted speech into the derivative for crash recovery.
Locked/mismatched identities never fall back to plaintext. Old-version vault
rewrites/downgrades are not qualified by this change.

## Action log

`<CORTEX_DATA_DIR>/logs/actions-YYYY-MM-DD.jsonl` (one file per local day, mode
0600, never uploaded) records what Cortex did, when and why, for debugging
reports after the fact. The last 7 days are kept; a day that passes 5 MB moves
its earlier part to a single `.1` file. `lib/action-log.ts` writes host decisions:
`turn.tools` (Codex/Meta MCPs offered to a turn) and `thread.start` /
`thread.resume`. `scripts/action-log/tap.mjs`, imported by every first-party MCP
server, writes `server.start`, `tool.start` and `tool.end` (duration, outcome,
the caller's `reason` when it gave one). It records argument names only, never
message text, argument values or credentials. Each MCP spawn spec passes the file
folder as `CORTEX_ACTION_LOG_DIR` (`actionLogEnv()`); a new first-party MCP must
add both. Entries without a `sessionId` are matched to host entries by time.
