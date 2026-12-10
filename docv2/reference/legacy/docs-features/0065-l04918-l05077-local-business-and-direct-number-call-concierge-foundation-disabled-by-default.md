### Local Business and Direct-number Call Concierge foundation (disabled by default)

The repository contains a disabled-by-default, safety-first local-business and
direct-number call foundation. The default runtime still makes no physical
call. Its user entry point is an ordinary typed Cortex turn: the host derives a
private intent only from the actual message, pins one E.164 target and bounded
purpose, and gives the provider an empty-schema MCP action that cannot replace
either value. The app-level `LocalConciergeRealtimeSupervisor` is always
mounted and normally nonvisual; it observes only the process-local pending feed
and attaches isolated GPT Realtime before answer even when the originating chat
is not selected. On macOS it retains the `origin/main` listen-only/first-callee
gate and nonvisual startup-failure behavior. Only the Windows Phone
Link/VoiceMeeter flow shows the accessible microphone/call-audio recovery popup.
No visible Concierge
panel, direct-number form, review screen, or final-click Phone workflow is
mounted.

`CORTEX_LOCAL_CONCIERGE_UI` is a legacy-named, independently false-by-default
internal renderer-bridge/native-host gate. It remains required by the
supervisor and the existing native path; it does not enable a Concierge panel
or form. The Windows-only permission recovery popup is an error surface only.
The retained
owner-bound renderer endpoints, including direct-target,
`direct-review`, and `tel:` handoff endpoints, are internal compatibility
surfaces rather than a user workflow or a fallback for an unaccepted prompt.
Their exact loopback, owner, no-store, and redaction contracts still apply.
Every `CORTEX_LOCAL_CONCIERGE_*` switch is false by default; setting the root
flag alone does not enable the bridge, direct-call path, Places discovery, MCP,
assisted dialing, automatic dialing, business-call Realtime, or unattended
campaigns.

The typed prompt path is deliberately narrow. The host supports deterministic,
reviewed one-message grammars in English, Vietnamese, French, German, and
Spanish. A supported message must contain exactly one E.164 number, a
profile-positive direct-call verb, and a bounded purpose marker; negation,
decline, broad/repeated targets, mixed or ambiguous wording, and unsupported
grammars produce no private intent. They are rejected rather than staging a
target, proposal, or nonexistent review UI. The raw number and purpose remain
host process memory, never renderer DTO/event state, MCP, provider data, or
plaintext native input. The existing `tel:` handoff remains a compatibility
boundary only: `external_handoff_requested` / `handoff_dispatched` proves only
that Electron asked the OS for its external-call surface, not a physical call.

The Windows path is separately gated by the Phone Link handoff flags and
business Realtime. Without the explicit automatic-dial/UIA flag, Electron
dispatches only the reviewed Phone Link `tel:` surface and does not claim
dialing, connection, hangup, or recording. With the development automation
flags, the fixed UIA runner selects the fixed Calls tab and waits for the
reviewed dialer controls before entering the leading `+` through the `Button0`
long-press alternate, then keypad digits or observing call state. It first
proves the dialer accumulator is empty, clears any residual value with bounded
UIA readback, focuses the reviewed window, sends bounded pointer input for `+`
and keyboard input for the remaining digits because Phone Link's exposed
`InvokePattern` controls are no-ops on the tested build, preserves `+` during
accumulator readback, and verifies the exact E.164 echo before
keyboard-activating Call; the hidden PowerShell child uses PowerShell window
style rather than the Windows no-console process flag so Phone Link can be
brought to the foreground. Foreground activation temporarily attaches both the
current foreground and target Phone Link input queues, uses bounded
active/foreground activation with a targeted fallback, and verifies the exact
Phone Link handle before input. If Phone Link keeps the dialer and live-call
controls in separate top-level windows, hangup selects the live-call window
first. The VoiceMeeter engine is started, VAIO/AUX to B1/B2 is
read back, and a temporary communications-default lease is restored after the
operation. Foreground activation is retried within a bounded timeout, fixed
controls are re-resolved after view refreshes, and keyboard focus must read back
before any key is sent; window-activation and control-focus failures remain
separate bounded diagnostics. In development, the explicit
`CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1` profile accepts the two
isolated buses; Electron selects that profile explicitly and never defaults a
route to the development substitute. The engine waits for two consecutive
clean Remote API dirty-state polls before programming those buses. Readiness
restoration is allowed only
after Phone Link proves the call is idle, so active or unknown call state cannot
tear down a live route. The connection monitor is bounded to the fixed
`PhoneExperienceHost` process, includes separate top-level Phone Link call
surfaces, and requires both a visible reviewed End control and an elapsed-time
value before reporting `connected`; an End control alone is only `ringing`.
If that bounded observer times out after a call was already accepted, the
Windows adapter performs one fixed End cleanup attempt and reports `ended` only
after the exact route restore and idle observation succeed; otherwise it keeps
the state fail-closed as unknown for recovery. The exact native end watcher
also reconciles a native Phone Link end even when no callee speech has arrived.
If that explicit profile is missing, readiness reports
`windows_call_audio_profile_not_selected` and names the exact flag; VoiceMeeter
engine and route failures likewise retain bounded native reason codes instead
of being presented as microphone/output/capture permission failures. The
Windows Accessibility row is `not_applicable`, and only that row is treated as
satisfied without `pass`; every other automated proof must pass. None of
those local proofs is evidence of a connected call or bidirectional physical
audio; a consenting real-call and clean-machine
installer pass remain required.

Windows incoming answering is a separate integrated desktop path and does not
depend on the outbound campaign flags above. Its sole standing authority is the
persisted **Answer incoming calls on Windows** setting, which defaults off and
requires an explicit confirmation. When enabled, Electron owns one read-only
Phone Link watcher child, one mutation runner, the shared native-call interlock,
the VoiceMeeter communications-default lease, and a sandboxed hidden media
window. A fresh exact notification under `ShellExperienceHost`, `ShellHost`,
`explorer`, or `PhoneExperienceHost` containing `Calls`, `Incoming Call`, `via Phone Link`, and
one whitespace-normalized `Accept on PC`/`Message`/`Decline` action set in the
same ancestor can start preparation only after the watcher has first observed
idle. If the shared call interlock is temporarily busy, incoming heartbeats
retry admission for that physical ring; after admission, the ring remains
claimed until an idle observation outside an in-flight answer prevents duplicate
answer attempts. The route and muted WebRTC leg are prepared before mutation.
The mutation runner then resolves the default Bluetooth `PhoneLine` through the
Windows Calls API, requires successful active-call enumeration plus
`PhoneCallManager.IsCallIncoming`, and accepts exactly one `PhoneCall` whose
status is `Incoming`. It invokes `AcceptIncomingAsync` once and requires a
`Succeeded` result. The fixed child retains the call and transport identifiers;
none crosses into Electron state or diagnostics. It does not open Notification
Center, use a call URI, guess Phone Link controls, or read persisted device
metadata, and a missing, failed, or ambiguous Calls result fails closed. An idle
notification transition while this one answer operation is pending cannot end
the attempt or release its physical-ring claim. Connection requires that same
`PhoneCall` to report `Talking` while `PhoneCallManager.IsCallActive` is true.
The watcher independently enumerates current calls on the default Bluetooth
line, classifying `Talking`, `Held`, and `Dialing` as busy and exactly one
`Incoming` call as ringing even when Phone Link hides its call card. Because
that enumeration can temporarily lose an active Bluetooth call, the exact
answered `PhoneCall` stays retained inside the mutation child. Watcher idle
cannot kill the agent: it only requests a retained-object check, and Cortex
classifies caller-end only when that object reports `Ended` or `Lost` while
`PhoneCallManager.IsCallActive` is false. Unknown or still-active evidence is
rechecked while media remains alive. Agent completion and the maximum-duration
guard end the exact retained inbound object through `PhoneCall.EndAsync()` and
require a `Succeeded` operation followed by `Ended`/`Lost` plus manager-inactive
proof. Phone Link UI disappearance or an idle-looking call card is never
accepted as successful inbound hangup.
Model output opens for the fixed AI-receptionist disclosure;
caller input remains muted until both disclosure completion and non-zero model
output energy have been observed. The Windows renderer begins that output-only
WebRTC stats sampling as soon as the sealed call sink opens, independently of
the caller-capture diagnostics that begin after input unmute; the proof gate
therefore cannot wait on the capture state it is responsible for releasing.
Opening completion follows the normalized assistant transcript edge with the
documented Realtime `response.done` assistant-message event as its raw fallback.
The isolated shell exposes only
`cortex_inbound_call.complete_call`, cannot use provider/executor/MCP/browser or
Computer tools, and writes a bounded note under `inbound-calls/windows/` with
`transcript_stored: false`. After verified cleanup and atomic note persistence,
Electron shows only the PII-free notification **Incoming call message saved.**
The ordinary Windows sidebar mirrors the same persisted default-off toggle used
by Settings and the tray. Its first-enable action repeats the answering/privacy
disclosure, and its explicit **Call history** disclosure lists at most 100
generated Windows reports. Selecting **Read** opens one bounded note through a
safe text-node Markdown renderer; **Show** uses the fixed desktop reveal bridge.
The list endpoint never returns note content, and the detail endpoint accepts
only one generated Windows filename with no query selector.
Closing the workspace while enabled leaves the tray
runtime alive; Settings and the tray provide direct off controls. Sleep, lock,
renderer loss, route loss, or ambiguous UIA state stops new answers and enters
visible recovery. A failed answer returns to ready only after its cleanup action
proves native idle and restores the audio route, preventing a stale interlock
from hiding later rings. Deterministic coverage does not establish Phone Link build
compatibility or two-way acoustic delivery on a particular machine; those
remain controlled real-device checks.

