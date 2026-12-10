### Native Internal Browser passkeys

Electron 45 is the minimum runtime for Cortex's macOS native platform-passkey
integration. Before Electron ready, `electron/internal-browser-webauthn.js`
checks platform, packaged state, runtime version and API availability, then
configures `app.configureWebAuthn({ platformPasskeys: true })` at most once.
`electron/main.js` passes that controller into
`createInternalBrowserController`; each persistent Internal Browser session is
bound idempotently. When Electron asks which authenticator to use, Cortex
chooses `platformPasskeys` only when that exact system authenticator is offered;
it never silently substitutes Touch ID. Discoverable-account selection is
cancelled rather than projecting credential/account material into Cortex UI.
The operating-system credential-provider sheet remains the only owner of the
human choice.

The controller exposes only a bounded status copied into browser snapshots:
`{state:"configured", mode:"platform", qualification:"unverified"}` or an
unavailable reason (`unsupported_platform`, `unsupported_runtime`, `unpackaged`,
`api_unavailable`, `configuration_failed`). No challenge, credential ID,
assertion, authenticator data, client data, QR payload, user handle or account
name enters logs, diagnostics, IPC, HTTP, MCP or persisted state. Web-only Next
has no Cortex Browser engine and therefore exposes no passkey path.

Native configuration is deliberately fail-closed and does not prove signing
authority. Fixed relying parties need a registered App ID, embedded provisioning
profile, Associated Domains and matching AASA. Arbitrary relying-party QR needs
Apple's managed `com.apple.developer.web-browser.public-key-credential`
entitlement in the App ID/profile. These outer-app-only entitlements must not be
inherited by Electron helper bundles. The repository currently has neither the
managed approval nor provisioning/AASA evidence; therefore the runtime reports
qualification as unverified and physical signed packaged proof remains pending.

Executable resolution is platform-total: Windows prefers the Bun `.exe` shim
and uses an explicit trusted `cmd.exe /d /s /c` fallback only for a `.cmd`
shim, while the macOS/POSIX Electron launch retains the package-resolved native
executable and its positive-PID cleanup ownership. Child argv and exit status
remain owned by the coordinator; no provider or Electron process is launched
with `shell: true`.

The macOS-only iOS Simulator controller is another Electron-main boundary.
`electron/ios-simulator-main.js` validates the main-window sender, enumerates
devices through fixed `/usr/bin/xcrun simctl` argv, and keeps session/device
ownership only in process memory. It streams bounded JPEG frames from pinned
AXe when the helper is available and otherwise captures a one-frame-per-second
read-only `simctl` fallback. Renderer coordinates are scaled against AXe's
device-point frame and revalidated in main before fixed tap/swipe commands;
typed text crosses AXe stdin, never its process argv. A separate IPv4-loopback
host authenticates Next with a launch-only bearer and mints short-lived
attachment-generation/turn capabilities. Only that short token enters the
existing first-party Cortex MCP; provider processes never get the preload
bridge or launch bearer. Device lifecycle distinguishes Cortex-booted devices
from devices already booted by Xcode or another tool, so normal quit cleans up
only the former.

The Cortex MCP bearer is not serialized into provider argv or a durable provider
config. `cortexMcpSpawnSpec` writes one owner-only, 60-second handoff under the OS
temporary directory and configures every provider with only the launcher and
handoff path. `scripts/cortex-mcp/launcher.mjs` validates ownership/type/size and
expiry, reads the environment, unlinks the file and private directory before it
imports the real server, then keeps the capability only in MCP-child memory.
This avoids the Codex `-c ... env={...}` process-list disclosure while preserving
the same adapter contract for Claude, Codex/Local/Meta, Antigravity, Grok and
Kimi.

Meta Muse subscription uses the same pattern for its optional per-session
Computer server. `computerControlSessionMcpSpec` writes a separate owner-only,
60-second handoff; `scripts/computer-mcp/launcher.mjs` accepts only the two fixed
Computer workers, consumes and deletes the file, and keeps CUA credentials out
of Muse's durable construction config. Changing the session toggle retires the
warm Muse host so the next turn reloads the exact MCP set.

`electron/ios-simulator-build.js` is the separate build boundary. It performs a
bounded, non-symlink scan below the capability-bound real session cwd, accepts
only a discovered Xcode container/shared scheme, builds into a Cortex-owned
temporary DerivedData directory, and derives the `.app` and bundle identifier
from that output before fixed `simctl install`, `launch`, and
`get_app_container` readback. Xcode receives an isolated temporary HOME/TMP and
a narrow system environment; Electron launch bearers, Cortex capabilities and
unrelated provider credentials are not inherited by project build scripts. The
MCP starts an asynchronous job and polls its
bounded state so provider tool timeouts do not orphan `xcodebuild`. The Next
approval route uses the live turn registry and asks Electron to mint a
60-second single-use build grant for the same capability/turn; Electron, not the
MCP client, enforces and consumes the grant. Capability revoke, Stop, detach,
session deletion, device switch and quit abort the job and remove owned
DerivedData. Only verified launch readback emits the renderer auto-open event.

The cross-platform Mobile Emulator shell selects an independent Android backend
on macOS and Windows x64. `electron/android-emulator-main.js` resolves only
explicit/standard SDK roots, reconciles installed AVD names with live
`emulator-<port>` adb serials, owns at most two attachments, starts selected AVDs
headlessly and streams bounded PNGs through the same renderer dock. Cortex-owned
AVDs receive an ephemeral gRPC port plus emulator-generated bearer token;
`streamScreenshot` scales to 540×1200, renderer acknowledgement keeps only the
newest pending frame, and an off-main `createImageBitmap` canvas presents it.
The client targets `127.0.0.1` with HTTP proxying disabled so the bearer cannot
follow inherited proxy environment.
An externally started AVD, unavailable token discovery, or stream failure falls
back to the bounded ADB PNG loop. It never embeds or reparents the emulator Qt
window. Fixed adb argv covers readiness, fallback screenshot, touch, swipe, key
events and privacy-reduced UIAutomator output; printable ASCII uses an
interactive adb shell over stdin. Exact Unicode uses the authenticated emulator
clipboard followed by one fixed Ctrl+V key combination. Process ownership
preserves externally started AVDs and terminates only Cortex-launched children.
Electron startup opens only the Android loopback bridge. Explicit attach adds a
random `qemu.cortex.owner` marker and atomically records its PID/AVD/serial under
Electron `userData`; a later launch terminates a prior-run process only when the
live command line proves the exact marker, AVD, headless flags and console port.
Malformed state, probe failure and PID reuse fail closed without signalling.
The Mobile Emulator selector suspends rather than immediately releases its
previous backend: frame/build work and agent authority stop, the attachment
generation rotates, and a Cortex-owned Android AVD receives the same ten-minute
idle lease used by pane close/deactivation and explicit detach. Reactivation
cancels that lease and resumes the same process; expiry stops only a
Cortex-launched AVD. Externally started AVDs are never idle-killed.

Graceful quit cancels idle timers and awaits Android controller disposal. For
each Cortex-owned process, disposal sends TERM, waits for exact command-line
identity to disappear, escalates to KILL after the bounded grace period, and
fails closed while retaining the ownership receipt if exit remains unproved.
A hard crash therefore leaves an exact PID/marker/AVD/serial receipt which
startup revalidates and reaps before exposing the bridge; neither path scans or
signals an unrecorded emulator.

`electron/android-emulator-build.js` is the approved build boundary. It finds a
bounded Gradle wrapper project under the capability cwd, resolves Java and SDK
`aapt` from reviewed locations, invokes `GradleWrapperMain` without `cmd.exe` or
shell interpolation, and redirects Gradle home/build output to an owned temp
tree. One debug APK is inspected, installed, launched and checked with `pidof`.
The Android loopback host mirrors iOS owner/generation/replay/action-lease and
one-use build approval semantics but has a separate bearer and tool namespace.
Windows ARM64 constructs the IPC surface only to return an explicit unsupported
status and never probes or starts SDK tooling.

`mobilebuildmcp@2.7.1` is an exact development build input, not a packaged Node
runtime. `copy-assets.mjs` validates AXe 1.8.0, its universal binary SHA-256,
the complete four-framework tree digest and license notices, then copies only
those reviewed assets. `after-pack.js` thins AXe and every framework binary to
the target architecture, removes upstream signatures and development-only
headers/Swift modules, and reconstructs standard framework bundle symlinks
before Electron signs the app. Packaged resolution accepts only this signed
resource; a global helper cannot replace it.

