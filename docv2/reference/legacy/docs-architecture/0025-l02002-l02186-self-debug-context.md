### Self-debug context

Session/catalog GETs pass through `lib/api-client.ts` to the scoped
`lib/self-debug/client.ts` observer. It returns the same native Response and
never clones/consumes a body or changes request headers/redirects. Catalog and worker consumers annotate their own
body/JSON failures. The catalog and worker-page routes echo
the host-minted `x-cortex-diagnostic-id`; process-global AsyncLocalStorage in
`lib/self-debug/server.ts` connects route, catalog, rollout-identity and worker
decisions without changing resolver authority or transcript parsing.

`FixableErrorBlock` freezes a primitive-only incident when an error is shown.
Its independent diagnostic action calls the existing error-fix route with
`intent:diagnose`. The route sanitizes the packet, joins matching host records,
supplies running-app/state roots, emits the Stop handle before model selection
and starts a new local provider turn in Plan mode with approval denied. It does
not resume the failing session or perform a writable repair. A bounded
per-target lease lasts through provider cleanup; passive disconnection closes
the output while explicit Stop or the diagnostic deadline interrupts the turn.
The existing Full-permission local repair remains a separate action.

Version-2 feature incidents use the named App Install/Browser Use/session-operation,
CLI-update, Council-run, Computer Use preview, Read Aloud, and MCP-operation adapters in
`lib/self-debug/feature-adapters.ts`. The host owns their bounded process-global
records; the client supplies only the incident ID and validated app, page/epoch,
or provider/session-operation
target. `/api/error-fix/incident` clones that evidence to a new immutable ID.
It cannot substitute another app/tab or accept client-supplied stage evidence.
`FeatureErrorBlock` owns capture; `AppStoreErrorBlock` preserves log/Docker
recovery UI outside the App Store coordinator.

Read Aloud binds each output-only Codex WebRTC attempt to one host record. It
keeps only app-server/thread/SDP readiness, `appendSpeech` acceptance, bounded
renderer failure codes, fallback choice and cleanup; answer text, SDP and audio
are excluded. Its inline error surface exposes Diagnose, Self-fix and Retry.
MCP manager errors use a provider-scoped operation target; Self-fix refreshes
provider readback and never replays a mutation whose outcome is unknown.

App Install observes the existing engine operation and MCP lifecycle job plus
the central install route's script/native responses. Its observer never owns
installation, signature verification, approval, activation, rollback or data.
An API 1.19 app MCP may additionally report one of two content-free fatal codes
through its app-scoped host bridge. That event updates the same app-bound local
diagnostic record and the independently filtered App Store Sentry queue. A turn
failure can therefore offer diagnosis without retaining stderr, tool arguments
or conversation content; reporting consent/offline state never gates diagnosis.
Browser Use wraps the existing route action after validating caller capability
and exposure. Metadata reads reuse that authority and omit screenshots. The renderer error
state keeps the exact response incident in `useBrowserErrorState`; a concurrent
request cannot attach another tab's evidence. Failure
summaries are scoped to the original tab, current ref epoch and action interval;
changed/unknown epochs suppress logs. Existing embedded-page diagnostics remain
the source, projected to metadata only. MCP failures include that projection.
Read-summary actions bypass observation to prevent recursive capture. Optional
metadata reads have a 1.5-second budget; unavailable evidence remains unknown.
No standalone debug daemon, persistence or core-code overlay is added.

Each visual Computer Use result creates a bounded metadata-only record covering
provider source, native/flattened result shape, phase/code, image presence,
MIME/byte count and cache outcome. The presentation carries only its incident
and operation IDs. Preview failure can therefore open the existing Plan-only
diagnosis without screenshot bytes, AX/text content, window title or another
capture. Normal expiry is not an incident. Invalid image/cache exceptions report
to Sentry independently through the filtered Next boundary.

`session_open` travels through the existing capability-bound Cortex MCP and
`/api/conversation-mcp`, validates the provider-owned local identity, then calls
the bearer-authenticated loopback owner in `electron/session-open-main.js`.
Electron reuses task-notification workspace activation or the regular chat
popup controller; no native token reaches a provider or renderer. Development
pre-seeds one loopback address/token before Next starts, while packaged Electron
starts the host before its standalone Next child. Unexpected session-operation
failures enqueue the filtered Sentry projection and finish the in-memory local
incident independently; expected denial/busy/login outcomes remain local
operational evidence.

Blank draft requests are workspace-only, contain no provider transcript
identity, and atomically cross an Electron pending slot consumed by the trusted
main renderer; they never send a first message. Existing durable identities
remain the only regular chat-popup targets.

For a visible local-session load error,
`components/session-workspace/recoverSessionOpen.ts` owns the first bounded
repair recipe: force-refresh the derived provider catalog, read the exact
session again, then let the existing workspace/popup owner reopen it. The shared
error block presents that explicit user choice and reports completion only after
the fresh read succeeds. Other feature diagnosis remains read-only unless it
provides its own bounded recovery callback.

mount and every 60 seconds while it remains open. The server caches the latest
public release tag for the same 60-second window, while update progress uses a
separate 1.5-second poll until the detached installer finishes or the app
relaunches.
On macOS, only a GitHub redirect matching the build channel's exact
`/<owner>/<repo>/releases/tag/<tag>` path is accepted as a latest release.
Repositories containing prereleases only redirect `/releases/latest` back to
`/releases`; Cortex treats that as no stable update, and malformed tags fail
closed instead of producing an update offer.

Windows resolves the public channel's paginated GitHub Releases API instead of
the overall latest-release redirect. It selects the first stable, non-draft
release with the native host's uploaded `Cortex-win-x64.zip` or
`Cortex-win-arm64.zip`, plus `support.tar.gz` and `install.ps1`.
Newer macOS-only or incomplete releases
therefore do not hide the last usable Windows build. The same selection applies
to the PowerShell bootstrap and its executable installer launcher. API/network
failures produce no update offer and block update start rather than guessing a
tag. The updater downloads the selected release's immutable `install.ps1`, pins
`CORTEX_VERSION` to that tag, and clears inherited GitHub tokens in the independent
Windows wrapper so a public update cannot switch to the private source repo.
Explicit installer version pins and local-artifact mode remain authoritative;
an explicit pin never silently falls back to another release.

The Windows launcher uses an attached, noninteractive PowerShell bootstrap and
`Start-Process -WindowStyle Hidden` to create the independent worker. Node's
Windows `detached:true` flag can make Windows PowerShell exit successfully
without executing its script. The bootstrap waits for the worker; the worker
survives its Node parent exiting and records completion after its isolated
installer child exits. Temporary wrapper/installer scripts are removed at the
end. `lib/windows-update-launcher.ts` verifies the immutable installer's GitHub
asset SHA-256 and size before execution. The worker captures installer stdout
and stderr into temporary files, forwards them to the persisted log, and emits
a heartbeat every 20 seconds during quiet live steps. Its child uses
process-scoped `RemoteSigned`; no saved execution policy changes. Spawn errors
and exits without completion persist a terminal failure
immediately. Each attempt has a unique log marker, so an old process cannot
finish a later retry or overwrite the installer's own result.
The launch observer runs only on Windows: the POSIX bootstrap deliberately
exits after its background handoff and keeps its previous semantics.

Successful standalone Windows installs atomically record their installed tag and
UTC completion time in `app-install-result.json` below the app's data root.
Windows update-status reads use a matching, newer completion record to supersede
an older failed/stale updater log without rewriting its diagnostics. A legacy
log predating the current binary's build is historical (`idle`), not a claimed
successful operation. Fresh operations and failures after that record remain
authoritative. macOS continues using its existing log completion rules.

The in-app macOS update path is:

```text
About -> /api/update -> lib/app-updater.ts -> latest-release install.sh asset
      -> download/extract app + support while old renderer remains open
      -> quit -> short app/support swap -> relaunch new renderer
      -> detached Pocket model + setup.command streaming verification
      -> update-log completion reconciliation
```

The detached installer survives the old app bundle being replaced. In-app mode
sets a relaunch requirement before quitting, retries launch immediately after
the bundle and prepared support files are installed, and repeats that attempt
from an exit trap if a later setup step fails. The new app reads the still-
running operation from `update.log` and resumes its progress overlay while the
detached setup pass owns local runtime provisioning. Installer phases include
timestamps for diagnosing slow machines or networks.
If progress stalls, both the automatic-update popup and the About update panel
render the persisted log path as a link that reveals `update.log` in the native
file manager through the context-isolated `showItemInFolder` preload bridge.
The separate native About window stays sandboxed and loads `about-preload.js`,
which exposes only that reveal operation. It remains usable without the main
workspace window; updater failures also offer the **See logs** button.
The updater downloads `install.sh` from the public distribution repository's
`releases/latest/download/install.sh?download=1` path, so GitHub resolves the
asset as a download and the installer, application archive, and support bundle
come from one published release. The raw `main/install.sh`
copy remains a legacy compatibility bootstrap and is independently kept in
sync, but clean-install documentation and installed apps no longer depend on
that mutable branch copy.
The renderer treats log-derived progress as authoritative but animates one
percentage point per second between milestones, capped at ten points of lead
and 97% overall. Jarvis emits separate checking and installing markers so an
already provisioned runtime is not mislabeled as a reinstall.

The detached installer downloads the fixed Pocket release asset into the
managed voice directory, then passes the newly installed app's small model
configuration to the support-bundle setup script. Its setup pass preserves the
known Whisper Python selection, CLI overrides, and voice credentials/settings.

Provider CLIs are not replaced as a side effect of an app self-update. Their
explicit About jobs retain active-turn locking and provenance checks; only a
manual full installer rerun performs the legacy managed-CLI refresh. Setup
rewrites the fixed launch env file while preserving the known Whisper Python
selection, CLI overrides, and voice credentials/settings. The rerunnable
Windows `install.ps1 -> setup.ps1` path applies the same Pocket model, bundled
Jarvis clone, and configuration policy.

