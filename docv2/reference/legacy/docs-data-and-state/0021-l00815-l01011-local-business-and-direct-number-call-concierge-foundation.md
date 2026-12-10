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

