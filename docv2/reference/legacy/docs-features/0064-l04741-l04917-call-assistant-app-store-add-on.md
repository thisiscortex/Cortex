### Call Assistant App Store add-on

The `call-assistant` Store product provisions reviewed call dependencies on
macOS and Windows and applies the platform-specific Concierge
renderer-bridge/host access grant. It is a `script` installer, so the card runs
a server-side operation and streams its log. On Windows, the desktop card sends
only the product/action request. The checked-in PowerShell installer checks for
VoiceMeeter Banana and VB-CABLE, downloads only the pinned official VB-Audio
archives for missing dependencies, verifies each archive with SHA-256 and each
setup executable with Authenticode, extracts them in a private temporary
directory, and runs the vendor-supported install switches with administrator
elevation. It never launches an already-installed setup program, follows an
arbitrary URL, or persists an installer path; uninstall leaves these shared
drivers installed.

VB-CABLE detection requires its exact registered Windows device and matching
signed driver binding, corroborated by either legacy `System32/drivers` files or
the Windows 10/11 DriverStore layout shipped in the pinned Pack45 archive. A
leftover SYS file/stopped orphaned service or merely staged package does not
skip installation. The server and installer use the same read-only Windows
probe; unavailable evidence blocks setup. The dependency explanation separates
registered/provisioned from a running driver; actual audio readiness remains a
per-call check. Setup refreshes that evidence after installation. This prevents a completed modern
driver install from being reported as "VB-CABLE missing" solely because its
driver is no longer copied to the legacy directory.

After Windows audio setup, the Store card prominently asks the user to choose
**Start > Power > Restart** before using Call Assistant. The setup records the
Windows boot time and checks it against the current `Win32_OperatingSystem`
`LastBootUpTime`; the warning survives reopening Cortex, sleep, and a Fast Startup
shutdown with the same kernel boot. The card has **Check reboot status** and
shows **Windows reboot confirmed** only after a later full boot. Failed boot
queries or missing/corrupt setup evidence show an explicit unverified warning.
Earlier successful installs can use their exact local install-log timestamp.
Windows reboot instructions take precedence over the separate **Restart Cortex**
button; the button is hidden while the Windows reboot is required or unverified.

After restart, macOS enables the established packaged Phone/AI path; that path
still requires its ordinary Realtime adapter, exact per-call Phone/audio
readiness, disclosure, authority, and hangup checks. Windows setup is currently
development-only: the grant appliers deliberately do not arm the physical
Phone Link/VoiceMeeter route in a packaged Windows launch. A development
launcher restart can use the existing bounded Windows path after its own
endpoint, bus-readback, Phone Link, and call-state checks; driver presence alone
never proves a call or bidirectional audio.

The experimental macOS **inbound receptionist** is visible only after the Call
Assistant product is installed, then remains behind the separate inbound flag
and a default-off persistent Arm control. It recognizes only the reviewed
Accept/Decline incoming-banner pair (without requiring a
presentation-specific banner title), keeps watching
read-only, and makes one exact Accept attempt when it observes a ring; native
readiness is advisory rather than a block. A persisted Arm choice establishes a
fresh in-memory watcher when its authenticated renderer returns after an
Electron restart. After the reviewed native Accept control action, Cortex mints a one-use
local media handoff, starts an isolated Realtime receptionist with both call
directions enabled, speaks an AI/transcription disclosure immediately, writes a
private redacted transcript note, and ends the exact native operation only
after its bounded result tool succeeds. A missing or redrawn Phone/Notification
Center control is never evidence that a live caller hung up and cannot restore
the audio route. If the caller ends independently, the visible sidebar control
below WhatsApp offers an explicit confirmation that restores only Cortex's
retained audio lease and re-arms the assistant; it never presses End Call. That
same sidebar control has an Arm switch and a **Call history** disclosure that
lists private Markdown notes, opens one selected note in a read-only Markdown
viewer, or reveals it in Finder. It exposes no campaign, browser, or
ordinary-agent capability; its only file surface is that selected private-note
detail/reveal. This remains
experimental: real Continuity AX labels, jurisdictional
recording/retention policy, deletion controls, and the physical-call quality
matrix are still required before broad production rollout.

**Install checks, then repairs, the host.** A read-only probe
(`system_profiler SPAudioDataType`, plus `command -v` for `brew` and
`SwitchAudioSource`) is turned into a closed plan by
`planCallAssistantDependencies`. The plan applies the same exact-one endpoint
rule as `scripts/run-local-concierge-macos-dev.sh`: one `BlackHole 2ch` and one
`BlackHole 16ch`. A device count of zero is repairable; a count above one is
reported for the user instead of being guessed at, because installing again
cannot satisfy an exact-one rule. A missing Homebrew always blocks — Cortex uses
Homebrew as a supply chain and never installs a package manager behind the user.

**Three separate trust boundaries.** Homebrew downloads and checksum-verifies the
driver packages (`brew fetch --cask`, then `brew --cache --cask` for the verified
path); macOS collects the administrator approval through its own dialog via a
single `do shell script … with administrator privileges`; Cortex only
orchestrates and then re-verifies the CoreAudio inventory. Cortex never reads,
stores, or forwards the password, and never fetches a package itself. The only
code that runs as root is a fixed helper script written before the elevation
that reads one package list and reloads `coreaudiod`.

**Windows setup uses a pinned supply-chain boundary.** The App Store sends no
installer path and opens no file picker. The checked-in
`scripts/install-local-concierge-windows-call-audio.ps1` allows only the two
official `download.vb-audio.com` HTTPS URLs and their recorded SHA-256 hashes.
It extracts only the expected setup basename, requires a valid Authenticode
signature from the reviewed VB-Audio signer, and invokes the vendor-supported
install switches through `Start-Process -Verb RunAs`. Missing dependencies are
downloaded automatically; already-installed dependencies are skipped. The
temporary archive/extraction directory is removed best-effort after the run.
Windows UAC or driver-security prompts remain controlled by Windows and cannot
be bypassed by Cortex; a restart may also be required before the drivers are
active. This is host provisioning, not proof of an active Phone Link call.

**What install grants.** The shared list in
`lib/call-assistant/granted-flags.json` contains the gated renderer-bridge,
host, Phone, and development-call values needed to enable the internal runtime
path. They do not
replace the normal adapter, Phone, or audio readiness checks.
`CORTEX_LOCAL_CONCIERGE_UNATTENDED` and
`_PLACES_SEARCH` are in `neverGranted` and are never set: every call still
needs the user's authority, and an operator-provided value always wins so a
launcher run is never overridden.

**Two appliers, because two processes read the gates.**
`lib/call-assistant/grant.ts` runs inside the Next server, so the MCP and review
surface can observe the installed state without a restart.
`electron/call-assistant-grant.js` runs at Electron main startup — before the
concierge host, BlackHole guard, and audio adapters are constructed, and before
`startServer()` spreads its environment into the Next child. A restart therefore
applies the macOS grant to that launch so the established packaged call path can
use its normal adapter and native readiness checks. The Windows grant is
selected only for a non-production development launch; packaged Windows may
complete host setup but remains unarmed until a signed production route exists.
Both appliers read the same JSON so they cannot drift, and the verifier asserts
the ordering inside `main.js` and `electron:dev`.

**The restart is offered, not demanded.** A successful install shows a Restart
Cortex button on the App Store card, backed by `call-assistant:restart` in
Electron main. It takes no arguments, answers only the live Cortex top frame, and
uses `app.relaunch()` + `app.quit()` so the before-quit interlock still drains
the native host and restores any process-global audio lease — never `app.exit()`.
In a development run it refuses with `dev_launcher`, because
`scripts/electron-dev.js` mints the loopback pair before either child exists, so
relaunching Electron alone would inherit the same gate-less environment; the card
then says to restart the launcher. Removing the restart entirely would mean
re-arming the host live and pushing a freshly minted token to the running Next
child, which trades the per-launch pairing for per-arm pairing.
On packaged Windows it refuses with `windows_packaged` after provisioning, so
the card explains that the signed Phone Link audio route is not certified rather
than relaunching into a state that still cannot call.

**A failed CoreAudio verification aborts the install.** The script runs without
`set -e`, so each `verify_endpoint` call is guarded with `|| exit 1`. Without
that guard an install once granted the call gates on a Mac whose CoreAudio had
lost `BlackHole 2ch` — a driver bundle can be removed while CoreAudio keeps
advertising its device until `coreaudiod` reloads, so the plan can believe an
endpoint is present and only this post-reload check sees the truth. The verifier
runs the generated script against a stub inventory to prove the abort happens
before the guard build.

**The contention guard and packaged assets.** Development builds the guard from
the checkout source. A packaged installer resolves only the minimal guard source
copied into `Resources/standalone/call-assistant-assets/` before app signing;
it never falls back to mutable `CORTEX_PROJECT_DIR` state. That resource set
contains only the shared grant JSON, guard `build.sh`, and `main.c`; copy and
after-pack checks reject missing, symlinked, byte-drifted, or non-executable
files. The resulting local executable path is recorded in
`.cortex-run/call-assistant/state.json` and is itself accepted only as a real
executable, never a symlink. Without a recorded guard the development dial
preflight fails closed.

**Packaged call behavior.** The package path has been exercised end to end and
must not be disabled solely because `productionCallAudio` is set. A packaged
automatic call still fails closed when its existing production adapter/doctor,
exact per-call Phone/audio preflight, authority, or connection/hangup evidence
is unavailable. The retained manual `tel:` compatibility handoff remains
separate and is not a visible product workflow.

On Windows, packaged App Store setup intentionally stops before this physical
call claim: it installs shared VoiceMeeter/VB-CABLE prerequisites but does not
apply the development-only Windows grant or promise packaged Phone Link audio.

Uninstall revokes the grant and leaves the shared audio drivers installed.

Verified by `bun run verify:call-assistant`.

