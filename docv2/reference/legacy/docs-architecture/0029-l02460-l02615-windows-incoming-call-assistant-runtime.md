### Windows incoming Call Assistant runtime

Windows desktop also owns a normal, integrated incoming-call path that is
independent of the outbound campaign feature flags. The persisted setting is
the only standing authority and defaults off. When it is on,
`electron/local-concierge-windows-inbound-watcher.js` continuously observes only
the fixed Windows notification-host set (`ShellExperienceHost`, `ShellHost`,
`explorer`, and `PhoneExperienceHost`) for the reviewed English Phone Link toast (`Calls`,
`Incoming Call`, `via Phone Link`, and the whitespace-normalized `Accept on
PC`/`Message`/`Decline` action set in one ancestor). Notification candidates
come from native top-level HWND enumeration plus `AutomationElement.FromHandle`.
Within each trusted window, a node- and depth-bounded raw-view walk requires all
three exact action elements to expose `InvokePattern`; it does not assume that
toast actions appear as control-view `Button` elements. The same child checks
only the fixed Phone Link process
for post-answer End/duration state. Because this Phone Link build can render
the toast as a transient XAML surface that is absent from the UIA tree, the
same read-only child also polls the Windows `UserNotificationListener` stream
for the `Microsoft.YourPhone` package and a recent exact `Incoming Call` text
element. UIA and notification observations are merged into one incoming edge,
never counted as separate calls. It carries no
mutation command, caller text, selector, or phone number across its boundary.

An incoming edge reserves the same process-wide call interlock used by outbound
automation. A temporarily busy interlock is retried on the watcher's bounded
incoming heartbeats while the same physical ring remains visible. Once the
interlock accepts that ring, Electron keeps it claimed until an idle observation
outside an in-flight answer, so failed media setup or the toast-removal transition
cannot create a duplicate answer attempt. Electron then
prepares the fixed VoiceMeeter Banana route and opens
the sandboxed hidden `/local-concierge/inbound/windows/media` renderer with both
media directions muted. Only after that renderer reports the exact media-ready
edge does the separate mutation runner use the Windows Calls contract to obtain
the default `Bluetooth` `PhoneLine`. It requires a non-empty transport-device ID,
a successful `GetAllActivePhoneCalls` result, `PhoneCallManager.IsCallIncoming`,
and exactly one call whose status is `Incoming`, then invokes that exact
`PhoneCall.AcceptIncomingAsync` operation once and requires `Succeeded`. The call
and transport identifiers remain inside the fixed child and are neither emitted
nor logged. The runner never opens Notification Center, guesses an in-app Phone
Link control, reads persisted Phone Link metadata, or constructs a call URI; a
missing, failed, or ambiguous Calls result fails closed. The persistent PowerShell child's fixed compressed program
is passed outside the Windows command line in one child-only environment value;
its bootstrap clears that value before evaluating the reviewed source.
The call is not considered connected until the same `PhoneCall` reports
`Talking` while `PhoneCallManager.IsCallActive` is true. The watcher separately
enumerates current calls from the default Bluetooth `PhoneLine`, treating
`Talking`, `Held`, and `Dialing` as busy and exactly one `Incoming` call as an
incoming edge. Because default-line enumeration can temporarily lose a live
Bluetooth call, the mutation child retains the exact answered `PhoneCall`
object. A watcher-idle edge only triggers a read of that retained object and
cannot tear down media; Cortex classifies caller-end only when the object is
`Ended` or `Lost` and `PhoneCallManager.IsCallActive` is false. Missing or
ambiguous retained-object evidence preserves the agent until a later exact
result, explicit completion, or the maximum-duration guard. Explicit completion
and the maximum-duration guard invoke `PhoneCall.EndAsync()` on that same retained
object, require a `Succeeded` result, and then wait for `Ended`/`Lost` plus
manager-inactive proof. The generic Phone Link UI End control remains available
only to non-retained outbound automation and cannot produce inbound idle proof.
Model output is released for the fixed AI disclosure; caller
capture remains muted until disclosure completion and non-zero output energy
have both been reported. The Windows WebRTC client samples output stats from
call-sink release, before and independently of capture diagnostics, so output
proof can release the input gate instead of waiting on it. Assistant opening
completion uses the normalized transcript edge and the documented raw Realtime
`response.done` assistant-message event as a fallback. The server-side speech shell is ephemeral and exposes
only `cortex_inbound_call.complete_call`. A failed or ambiguous answer remains
interlocked unless the cleanup mutation itself returns verified native idle;
that proof releases the operation before the runtime advertises ready again.

The authenticated Electron host contains the fixed state/enable/disable,
pending-media, media-state, completion, and end operations. These contracts do
not expose raw UIA selectors, device IDs, prompts, audio, or caller content. Main
owns tray and close-to-tray behavior while the assistant is enabled, plus
suspend/lock recovery and idempotent quit cleanup. Outbound campaign automation
keeps its existing environment gates and cannot overlap an inbound reservation.
Enablement starts/synchronizes VoiceMeeter and performs a read-only endpoint
preflight plus a read-only default-Bluetooth-line/active-call enumeration before
the watcher can report ready; failures remain visible and are retried with
bounded backoff without changing the saved toggle.

The normal sidebar control selects the Windows state/enable/disable contract on
a Windows renderer and the existing macOS arm/disarm contract on macOS. Both
Windows renderer controls mutate the same Electron-owned persisted toggle and
repeat the same first-enable disclosure. Windows report history stays in Next:
the list and detail routes authenticate the exact renderer through the narrower
Windows boundary, reject all query selectors, and read only regular generated
Markdown below `STATE_DIR/inbound-calls/windows/`. The list returns bounded
descriptors without content; the detail route validates one exact filename and
returns at most 256 KiB to the existing safe text-node Markdown viewer. This UI
adds no native command, caller selector, transcript storage, or new call-session
authority.

The Call Assistant App Store lifecycle is platform-specific. macOS re-verifies
the BlackHole/SwitchAudioSource prerequisites, builds the guard from the signed
standalone asset root, records only the resulting local guard path, and marks
the product installed. Windows probes the reviewed VoiceMeeter DLL and the
vendor's legacy VB-CABLE driver filenames under `System32/drivers`, plus Pack45's
Windows 10/11 DriverStore layout. The latter accepts only
`vbmmecable64_win10.inf_{amd64,arm64}_<16-hex>` package directories containing
the exact INF, catalog, and matching `vbaudio_cable64_win10.sys` or
`vbaudio_cable64arm_win10.sys`; linked directories/files and incomplete packages
are rejected. Files alone never establish installation. The server inventory in
`lib/call-assistant/windows-dependencies.ts` invokes the checked-in installer
with `-ProbeOnly`, which returns bounded JSON without downloading or elevating.
That shared probe requires a present MEDIA PnP device with exact
`VBAudioVACWDM` hardware identity and `VBAudioVACMME` service, its matching signed
VB-Audio provider/OEM INF section binding read through live PnP properties,
and a valid vendor or Windows hardware-publisher signature on the service binary in the reviewed file
layout. It distinguishes registered/provisioned from a normally running driver;
duplicate devices never qualify as normally running. Neither state proves
endpoint or physical call readiness. The potentially delayed
`Win32_PnPSignedDriver` listing is not the installation gate. A failed OS query
blocks repair instead of reinstalling blindly. The PowerShell child uses only
its own built-in module directory, avoiding incompatible PowerShell 7 module
paths inherited by Windows PowerShell 5 without changing user configuration.
The desktop renderer sends only the product/action request and
Next invokes the checked-in PowerShell installer. For each missing dependency,
that installer fetches one pinned official VB-Audio archive, checks its SHA-256,
extracts the expected setup basename in a temporary directory, verifies its
Authenticode signer, and runs the vendor-supported install switches with UAC
elevation. Existing dependencies are skipped, temporary files are removed
best-effort, and shared drivers remain in place on uninstall. A vendor
nonzero exit is accepted only when the expected dependency is registered
afterward, using a fresh scan that can discover a DriverStore directory created
by setup; the final probe must find both dependencies before Cortex records
the product as installed. Windows security prompts and a restart remain
outside Cortex's control. `lib/call-assistant/windows-reboot.ts` records an
owner-only setup receipt and runs a fixed read-only CIM boot-time query. The
server compares setup evidence with the current OS boot, independently of
the ephemeral installer operation or Electron/Next process lifetime. A reused
setup retains its receipt; installing a missing driver replaces it and requires
another reboot. Earlier installs without a receipt can use the bounded exact
`[install] succeeded` audit timestamp. Unavailable or corrupt evidence never
confirms a reboot. The Store setup notice owns its status fetch and the existing
no-argument Cortex restart control in `CallAssistantSetupNotice.tsx`.

The App Store status carries an explicit restart-required flag and bounded
restart message after a successful install. This is returned to both the Store
renderer and agent-facing callers, so the user is told that the Electron host
must reload its startup grant before automatic calling can begin. Windows also
returns the independent persisted `windowsReboot` projection and
`machineRestartRequired`; a full Windows restart is the next action while that
projection is pending or unknown. Packaged
Windows instead reports its signed-route limitation and does not imply that a
restart will enable calling.

Electron applies the matching platform grant before it creates the host or
forks Next; development launcher application happens before its local preset and
child-environment snapshots. After restart, the established packaged macOS
automatic route remains available through its existing production adapter/doctor
and exact per-call Phone/audio readiness checks; a production flag alone never
overrides that evidence. Packaged Windows intentionally receives no physical
Call Assistant grant yet: the Phone Link/VoiceMeeter route is development-only
until its signed production audio artifact and clean-machine evidence are
complete.

