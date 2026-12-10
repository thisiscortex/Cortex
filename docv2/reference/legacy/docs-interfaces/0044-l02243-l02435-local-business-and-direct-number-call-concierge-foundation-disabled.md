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

