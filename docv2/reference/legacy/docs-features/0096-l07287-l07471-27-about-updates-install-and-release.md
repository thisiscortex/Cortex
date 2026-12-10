## 27. About, updates, install, and release

The About modal shows package/build version, font scale, hosted voice TTS key
controls (manual entry plus desktop-native OpenAI/ElevenLabs key creation after
provider login), app-update controls, and manual local CLI-update controls.
The native menu exposes **About** and **Check for Updates…** in the app menu on
macOS and under **Help** on Windows/Linux (`electron/main.js`,
`checkForUpdatesFromMenu`).
The separate native About window's **See logs** button reveals the updater log
in Explorer/Finder, including when the main workspace is unavailable.
App-update checks query the public distribution repository. CLI checks are
user-triggered and report the current and latest channel versions before an
install/update is confirmed. Both kinds of update execution retain bounded
status/output and prevent conflicting work; CLI replacement is blocked for a
provider with an active turn (or a Local turn that uses Codex). Automatic app
checks default to enabled when no preference is saved, run once when the renderer
mounts, and then poll every minute while enabled. A saved Off choice remains off.
About changes immediately refresh the running workspace's preference through a
same-origin notification, with a settings reread when the workspace regains focus.
A detected compatible release and accepted-update progress appear in a
non-modal toast. The toast stays outside the live Internal Browser native-view
rectangle and is deferred while no readable safe region exists. It never hides
the browser or blocks browser interaction or provider sign-in;
downloading/installing still requires a click. An accepted app update carries
the managed CLI updates with it through the installer. No CLI check or update
runs on its own at app startup.

Windows installation and app updates select the newest public stable release
with a complete Windows archive, support bundle, and PowerShell installer.
Publishing a newer macOS-only release leaves Windows on its newest available
build without a failed download or a false update offer. The executable Windows
installer uses the same PowerShell selection; an explicit `CORTEX_VERSION` pin
continues to request only that tag.

Windows update and local-voice repair launch their installer in a separate
hidden PowerShell worker. Failed process starts and an installer wrapper that
exits without recording completion immediately show an error with a retry;
they do not leave the setup dialog at **Starting…** until the stale-log timeout.
The update popup's **Download & Install** button starts the selected release in
one click. Windows failures remain visible in the offer with a log link and
the same button for retry. Installer output and periodic live heartbeats keep
progress observable through the app restart.

The update popup positions itself in the body's font-scale-zoomed units
(`components/updater/updatePopupPlacement.ts`): viewport and native-view rects
are divided by `--font-scale` first, it falls back to the bottom-left corner
before hiding, and it is hidden only when both corners are covered by a native
view.

On Windows, local spoken-reply setup installs fixed Pocket 2.1.0 directly into
its managed Python environment without an app update. It shows engine/model
milestones and requires verified model files, the bundled Jarvis profile, and
nonempty offline PCM before success. It preserves a different existing voice
profile and rolls back a failed environment replacement. Python 3.10–3.12
must be available. The renderer waits for the installed runtime to warm before
reporting readiness. macOS retains its existing prebuilt-runtime and repair
paths.

Installers provision:

- the Electron application;
- a writable `~/.cortex-ai-sessions` support/state directory;
- Node/Bun/Python dependencies, provider CLIs, and a managed Pocket Jarvis
  voice runtime with a separately downloaded release model and reusable clone
  state;
- platform launchers and environment configuration; and
- optional Chrome detection/install behavior.

The macOS graphical installer follows the configured distribution repository's
latest release when built with a release-specific bootstrap URL. An older DMG
therefore installs the current release instead of pinning its original build
tag. Raw development bootstrap URLs retain their configured target.

The in-app macOS updater runs the public platform installer in a dedicated
self-update mode. The signed bundle declares why Cortex needs macOS App
Management access: it modifies only its own bundle after the user chooses an
update or enables automatic updates. macOS may require that one-time consent;
without it the update is blocked and Privacy & Security remains the recovery
path. It downloads and extracts both release assets while the old app remains usable, closes Cortex only for the app/support swap, and relaunches
the new build before dependency and voice-runtime setup continues in the
detached installer. The new renderer reconciles the same persisted update log,
so progress becomes visible again instead of leaving a long interval with no
app window. Update restart copy, accessibility labels, and the displayed log
path use the active product profile, so W3I never presents itself as Cortex.
An exit failsafe retries relaunch after any post-swap failure.
A self-update updates the recognized managed provider CLIs in the same
installer run, after the app has relaunched, exactly as a manually rerun
platform installer does. A failing CLI updater is warned and skipped so it can
never abort the rest of the update.

Because the app is live by then, the macOS installer guards each CLI in a fixed
order: it creates a lock file under `cli-update-locks/` in the data dir first, so
Cortex refuses to start a turn or a realtime voice session on that provider, and
only then checks whether the CLI is already running. A CLI that is in use is left
untouched for that run and stays available from About. The lock records the
installer's process id, so a crashed installer never blocks chat. The Windows
installer does not take part in this interlock yet; its CLI updates behave as
before.

While a conversation's CLI is being replaced, its composer is disabled and says
so in place of the placeholder, instead of letting a message be written and then
rejected on send. The state is cached in the shared store and refreshed when a
conversation appears and when the window regains focus, so open conversations
cost one cached read rather than one poll each; only an update that is actually
in progress schedules follow-up reads, and they stop when it clears. The About CLI updates section is unchanged
and remains the explicit per-provider check/install/update surface, including
for CLIs the installer does not manage.

The setup pass verifies or installs the managed Pocket runtime, dedicated
release model, and bundled Jarvis clone. It preserves existing hosted voice
keys, provider preference, hosted voice overrides, and the existing Whisper
Python selection in `~/.cortex-ai-sessions.env`. The Windows platform installer
applies the same dependency and preservation policy when rerun.
On Windows, setup qualifies candidate interpreters by actually running a
bounded version/architecture probe. It prefers 64-bit Python 3.12, rejects
Store aliases, blocked commands, timeouts, and unsupported versions, and uses
the one qualified literal path consistently for packages, voice setup, and
verification.
Update progress distinguishes checking an existing Jarvis runtime from actually
installing it. Between persisted installer milestones the displayed percentage
advances by one point per second, remains at most ten points ahead of real
progress, and cannot reach 100% until the detached installer reports success.
Starting a later update first replaces the previous operation snapshot with a
fresh zero-percent running state, so a completed 100% bar cannot leak into the
next release.
The progress note is phase-aware: before the bundle swap it warns about the
brief restart; after the new renderer reconnects at the provisioning milestone,
it confirms that restart already happened and describes only background setup.

The `cortex-v*` tag workflow builds/publishes macOS artifacts. The Windows app
release is gated by a separate Windows verification workflow using pinned Node
22, Python 3.12, and Bun 1.3.14. It runs host-portable verifier and browser
matrices, a production standalone build, unpacked Electron packaging, native
asset inspection, deterministic local-model inference, terminal/native bridge
checks, and orphan-process shutdown proof before publishing. The separate WPF
front end remains manually dispatched; it downloads and runs the PowerShell
installer rather than bundling the application. Shared-source regression runs
on macOS without changing its signing/notarization workflow.

Windows support covers the core renderer/Next server, local provider paths,
internal-browser bridge, classic computer-control bridge, terminal, updater
selection, and unpacked packaging. It does not expand product availability:
CapForge remains Apple-Silicon-only until its owner-scoped Windows named-pipe
transport exists, the current CuaDriver descriptor has no Windows runtime
target, and Comp AI CRM remains macOS-only. Their Windows status/install/open
paths are verified to fail closed rather than being hidden or advertised as
available.

**Cortex Builder** is an App Store add-on that turns Cortex into a multi-app
development and release studio. Its compiled target registry currently contains
Cortex and CallBot. The picker changes the active Develop checkout, repository,
sync/candidate/job history, release tag namespace, and build contract without
accepting an arbitrary repository URL or command. Preparing a missing checkout
uses the hosted short-lived credential and the selected target's dependency
step. A source or package failure rolls the installed flag back.
Builder itself has no second application to download or update. Cortex releases
can build on Apple Silicon or Intel macOS; CallBot releases require Apple
Silicon. Windows keeps its CI-based release path.
Builder sessions and Mini App sessions share one project bar below the composer
(`ProjectRunBar` in the `ProjectSessionBar` shell, first in the footer row) with
one button set in one order: the kind and project name with the run state as a
coloured dot (named on hover), then **Run** (it becomes **Reload** once
something runs), **Stop**, **Code**, **Debug**, and the ship action. For Cortex
the run is the Builder-owned development app, Code opens the session's Changes
review, Debug opens the running dev app's UI (its loopback URL) in one Cortex
window with DevTools attached (`electron/builder-dev-debug-main.js`, loopback
http origins only, no navigation away), and **Release** opens Builder. For a
hosted Mini App the run is its preview window: Run opens it, Reload reloads it,
Stop closes it, the dot stays green while it is open (closing it by hand turns
it grey), and Debug opens it with DevTools. Once a Mini App is installed as a
native Electron app with its runtime ready, the run is its local process
(Start, Restart, Stop; an amber dot when it runs an older build) and Debug
opens its process diagnostics. Code opens the entry file, and **Release** opens
Builder on that mini app (as the sidebar's Builder badge does); without Builder
there is no Release. Installing as an app stays on the HTML file links in the
chat. In a narrow composer every action
collapses to its icon. Both kinds carry a status line under the session name
(`ProjectStatusLine`, SessionHeader's `headerSubline`). A Builder session's
(`BuilderStatusBadge`) shows the release status (needs sync, ready to release,
up to date, …), or, while one runs, the release phase with its elapsed time or
the development app's steps; clicking it opens Builder. A Mini App session's
(`MiniAppStatusLine`) shows its run state (Not running, Running, Older build),
the launch steps and a filling bar while it starts, or the error when it fails;
clicking it opens Builder on that mini app. It replaces the card that used to sit pinned above the chat.

