### Local Business and Direct-number Call Concierge safety foundation

`lib/local-concierge/` is a disabled-by-default domain boundary for a future
local-business or direct-number call product. It is intentionally separate from
the generic approval registry: ordinary provider approval, including **Approve
all** or **Full**, cannot become durable permission to call a business, direct
number, or commit a reservation. The domain owns versioned campaign templates,
a durable public `targetKind`, a total state machine, call/commit authority
records, user-intent evidence, redacted public snapshots, and append-only
campaign events. Its store writes under the narrow `STATE_DIR/local-concierge/`
root with atomic snapshots, bounded JSONL events, and recovery that turns an
ambiguous in-flight attempt into `recovery_required` rather than retrying or
redialing. Each newly constructed Next runtime invokes that recovery before
routes can expose a campaign.

The public projection is defensive: it omits the durable owner session
identifier and phone fingerprint as well as full telephone values. Those
ownership/deduplication details remain in the host-owned record only; a caller
cannot obtain them by serializing an in-memory candidate as a public snapshot.
The retained internal compatibility direct-target route holds its raw
international number and purpose only until submission; the route then keeps
them only in coordinator process memory. It is not mounted as a user-facing
form. Durable/public state may identify the source as `direct_number` and show a
masked target, but never writes or exposes the raw number or purpose through
normal campaign reads, events, provider data, or MCP. The narrow owner-bound
`direct-review` renderer read is likewise an internal compatibility exception,
not a visible panel: on an explicit live-owner request it returns the exact
number and bounded review purpose (with a typed command's embedded number
redacted) with `no-store`, solely while that direct target still exists in
process memory. A process restart, terminal transition, or recovery removes that
exception, marks the direct target for recovery, and revokes any reviewable
proposal instead of preserving a dialable target.

For a feature-flagged ordinary durable typed turn, the session route may mint a
process-memory `local_concierge` MCP capability bound to the engine, session,
turn, loopback origin, and digest of the actual user message. New-session
drafts use `draft:<turnId>` only until the engine reports its canonical session;
the grant is then rebound or revoked. The fixed stdio sidecar receives only a
loopback origin and opaque token—not a Places key, phone number, campaign
allowlist, path, native-control secret, or speech/audio capability. The
supported provider APIs carry that sidecar pair in provider-private MCP launch
metadata: Claude/Codex native command arguments, temporary Antigravity/Grok
configuration, or Kimi ACP session setup. Cortex never places the bearer in
prompt text, tool schemas/inputs/results, session events/transcripts, or its
own logs, and redacts it defensively from the session stream. Antigravity/Grok
temporary configuration is owner-only while active and restores its original
bytes/mode (or is removed if newly created); provider and provider-adjacent
children have all Concierge, Places, phone-salt, and Electron-host ambient
variables scrubbed. Claude/Codex launch metadata remains observable to same-UID
OS diagnostic tooling, and to the provider process itself, for the bounded live
turn lifetime; the capability is revoked at the turn boundary. Builder and all
live/realtime voice execution paths deliberately omit it.

The host derives a private automatic intent only when the actual user message
matches one deterministic, reviewed English, Vietnamese, French, German, or
Spanish grammar: exactly one E.164 target, a profile-positive direct-call verb,
and a bounded purpose marker. It rejects negation, decline, broad or repeated
targets, mixed/ambiguous wording, and unsupported grammars. An unmatched message
creates no target or proposal; it never falls through to a renderer review
workflow. The public capability and MCP child contain neither target nor
purpose.

The shared typed-turn exception exposes only
`call_direct_number_from_user_message` with no arguments. Consuming a supported
private intent once can create, one-message-authorize, and start only the target
pinned by the host from that same turn. It returns
`{ start: { state: "scheduled" } }`; unsupported text returns an intent-unavailable
error and never creates a pending proposal. The provider cannot select a lane,
submit or replace a number/purpose, mint authority, or act on a legacy
compatibility proposal.

The Google Places adapter is server-only and accepts an API key from a host
secret owner. It has bounded requests, explicit response field masks, a
provider-neutral normalized candidate shape, required attribution, and a salted
phone hash. It has no client-side credential path and discovery never proves
availability. Enabling an MCP or discovery flag is not authority to call.

`electron/local-concierge-protocol.js` and
`electron/local-concierge-main.js` are a pure protocol plus an adapter-only
controller. `electron/local-concierge-host.js` wraps that controller in a fixed,
token-authenticated `127.0.0.1` HTTP surface. The ordinary packaged host starts
only when both `CORTEX_LOCAL_CONCIERGE_ENABLED=1` and
`CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL=1` are set, and its default adapter still
reports unsupported. The reviewed macOS exception additionally requires the
root, legacy-named renderer-bridge (`CORTEX_LOCAL_CONCIERGE_UI`), direct-call,
assisted-dial, and
`CORTEX_LOCAL_CONCIERGE_MACOS_CONTINUITY_HANDOFF=1` gates; development also
requires `CORTEX_LOCAL_CONCIERGE_DEV_ASSISTED_HANDOFF=1` and a pre-seeded
Electron/Next loopback credential set. Normal `electron:dev` leaves those gates
off. Its exact local-only `macos-phone-blackhole-v1` launch preset first runs the
wrapper-equivalent read-only inventory/guard preflight, then injects the frozen
development gates and mints that per-launch URL/token/capability key before Next
starts. The values are passed solely to the local Next child, never to a preload,
renderer, provider, transcript, or local env file.

Windows uses a separate `CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_LINK_HANDOFF`
gate and `electron/local-concierge-windows.js` adapter for the one-way Phone
Link `tel:` handoff. An additional, independently false-by-default
`CORTEX_LOCAL_CONCIERGE_AUTOMATIC_DIAL` +
`CORTEX_LOCAL_CONCIERGE_WINDOWS_PHONE_AUTOMATION` path uses the fixed
`System.Windows.Automation` runner to enter keypad digits, observe the reviewed
call-state controls, and hang up. Its development Realtime route is separately
gated by `CORTEX_LOCAL_CONCIERGE_WINDOWS_CALL_AUDIO` and the explicit
`CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1` profile. Before automation, the
VoiceMeeter engine is started, its Remote API parameter state is synchronized
with a bounded pair of clean dirty-state polls, and its VAIO/AUX-to-B1/B2
assignments are read back; the fixed communications-device lease restores prior defaults on every
terminal path. The MMDevice proof and UIA selectors are bounded and never
expose IDs or trees to the renderer. Electron passes the selected development
audio profile explicitly, and a readiness poll can restore a stale route only
after Phone Link has proved the call idle; active or unknown call state never
triggers route mutation. The Windows observer has one fixed native End cleanup
fallback after its bounded timeout; it reports `ended` only after verified idle
and route restoration, otherwise preserving an unknown/recovery-required state.
When the explicit profile is absent, or the
VoiceMeeter engine/bus/default-route probe fails, readiness preserves a
bounded Windows audio blocker (including the exact
`CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1` remediation) instead of
relabeling the failure as generic microphone/output permissions. This remains
an unproven development
path: endpoint/bus/default-device evidence does not claim a connected call or
bidirectional physical audio, and the checked-in Windows driver directory is
still only a contract scaffold. Its automated readiness reports the
Accessibility row as `not_applicable`; the shared protocol, host, and web
bridge validators treat only that explicitly reviewed row as satisfied without
`pass`, so every audio, connectivity, automation, and call-state row still
must pass. The fixed UIA dial sequence selects the reviewed Calls tab and waits
for the dialer controls before focusing the Phone Link window. It uses bounded
pointer-hold input for the `Button0` plus alternate followed by virtual-key
digits because this Phone Link build exposes keypad `InvokePattern` controls
that do not actually mutate the dialer. It cleans the accumulator at the dial
boundary, preserves `+` in readback, waits for each bounded backspace to reduce
the observed value, and verifies the exact E.164 echo before keyboard-
activating Call. Readiness exposes
the bounded accumulator-empty state but does not bypass that dial-boundary
cleanup. The live monitor is constrained to top-level windows owned by the
fixed `PhoneExperienceHost` process, so a Phone Link call overlay is not missed
when it is separate from the main window. It accepts `connected` only when a
visible reviewed End control and a visible elapsed-time value are present in
the same Phone Link window; an End control by itself remains `ringing`. Its
append-only diagnostics record only bounded command result state/code,
current-call state, the accumulator-empty proof, connection-proof kind, and
duration; they never record accumulator text, UI labels, or the target number.
Window activation uses bounded restore/foreground retries that temporarily
attach both the current foreground and target Phone Link input queues, apply
bounded `SetActiveWindow`/`SetForegroundWindow` activation with a targeted
`SwitchToThisWindow` fallback, and verify the exact Phone Link handle is
foreground. Each fixed control is re-resolved and must confirm keyboard focus
before a virtual key is sent. When Phone Link keeps the dialer and live-call
controls in separate top-level windows, hangup prioritizes the live-call window
before selecting the main dialer. Window-activation and control-focus failures
remain separate bounded codes. Its PowerShell child uses PowerShell's
hidden-window startup mode instead of Windows' `CREATE_NO_WINDOW` flag; the
latter prevents a child process from activating the Phone Link UWP window even
when the UIA handle is valid.

