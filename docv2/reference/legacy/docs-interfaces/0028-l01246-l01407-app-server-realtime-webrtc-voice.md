### App-server realtime WebRTC voice

Local agent sessions may also use the experimental Codex app-server
`thread/realtime/*` speech surface. The renderer owns `getUserMedia`, the WebRTC peer
connection, and the `oai-events` data channel; microphone and synthesized audio
travel directly between the renderer and OpenAI over WebRTC and never enter the
Next server. The server owns one dedicated, non-pooled `codex app-server` child
per call for signalling, app-server notifications, approvals, and execution
events. Each speech child explicitly disables provider-owned Browser Use,
external-browser, full-CDP, in-app-browser, top-level Responses web search, and
standalone web-search features;
it also disables plugin loading so the bundled Browser skill cannot re-enter
through `node_repl`. This applies when `provider` is `codex`, and the durable
Codex executor uses the same restriction. Every provider, including Codex,
uses a new ephemeral/read-only/never-approve Codex speech thread in an empty temporary cwd;
inherited MCP configuration is cleared and its small host dynamic-tool surface
delegates actionable work to the selected `Engine` and controls call state.
Browser-language
classification may optimize internal navigation but never selects the executor
or browser authority. The child enables
`features.realtime_conversation=true` only with
the child process's `-c` argument; Cortex never writes that experimental flag to
user-owned Codex configuration.

The client calls these Node-only, no-store routes:

Realtime start also accepts `voicePersona` (`jarvis`, `neutral`, `warm`, or
`concise`). Spoken browser requests run a bounded server-side preflight and
reuse the typed-turn internal-browser runtime context through a canonical
`127.0.0.1` loopback origin. Every actionable handoff crosses the host relay
before its separately keyed durable executor starts. After successful host
navigation, the durable user prompt stays identical to the spoken request and
a hidden developer instruction prevents the provider from reconnecting or
verifying through CDP. A structured
provider browser/search tool event emits `forbidden_speech_browser_tool` and
closes the realtime session. The realtime Claude executor denies `WebSearch`,
`WebFetch`, and Claude-in-Chrome tools through its per-turn CLI arguments.
Persona updates use the existing text append route with a developer role.

| Route | Contract |
| --- | --- |
| `POST /api/session-forks` | Accepts source provider/slug/session ID, target provider, client request ID, and optional `cutoff: {version:1,messageDigest:<64 lowercase hex>}`. Without cutoff it preserves latest-completed-history behavior. With cutoff it uniquely matches an assistant record's role/normalized timestamp/text SHA-256 identity in the full server transcript and resolves the end of that completed turn; renderer ordinals/messages never define the prefix. Invalid cutoff is `400 fork_invalid_request`; missing/changed/ambiguous matches are `409 fork_conflict`. The server resolves the exact provider-owned regular transcript/cwd/home, rejects a parent owned or quarantined by the process turn gate or marked active in provider history, reads the engine's full source (not its UI-capped view), verifies the descriptor revision, creates the immutable completed-prefix archive, and atomically reserves request ID/body before publication. Writable Antigravity parents resolve to their CLI brain JSONL; exact imported agent/IDE files are read-only parent sources and never resumable targets. The response includes content-free `omissions` counts for nonportable image/tool/reasoning/usage/schedule/change/presentation fields. Same ID/body returns the same fork; changed body returns `409 fork_idempotency_conflict`. It never accepts a cwd, archive path, prefix digest or renderer message array. |
| `GET /api/session-forks/:forkId` | Returns no-store durable state `{ready_draft|reconciliation_required|adopted}`, server-derived source/boundary/cwd/message count, optional omission summary (absent on compatible legacy v1 archives), and the canonical target receipt when adopted. An unresolved valid dispatch exposes only provider/created time—never dispatch ID/digest—and corrupt/legacy uncertainty fails closed. It permits relaunch reconciliation without another provider dispatch. |
| `GET /api/session-forks/:forkId/history?direction=&cursor=&limit=` | Read-only no-store inherited-history range for a published `ready_draft` archive. Archive rows and `messages` are exact portable `{ role:"user"|"assistant", text }` projections: no thinking, tool data, attachments, usage, timestamps, renderer metadata, or Cortex hidden-memory blocks cross this route. `direction` is `forward` (default; `cursor` is the inclusive start) or `backward` (`cursor` is the exclusive end; omitted means archive end); `limit` is 1–100. The response is `{ forkId, direction, start, end, messages, nextCursor }`. Ordinary pages shrink to 64 KiB; if one exact message alone exceeds that soft bound it is returned up to a 2 MiB hard cap, so large valid prompts remain readable without unbounded responses. `nextCursor` is authoritative in either direction. Invalid range/direction is `400`/`fork_history_invalid`, missing archive is `404`/`fork_not_found`, and corrupt/hard-oversized/unavailable archive is `422`/`fork_history_unavailable`. It exposes no filesystem path or write authority and neither creates a provider session nor performs first-send bootstrap. |
| `POST /api/session-forks/:forkId/first-send-capability` | Accepts `{ provider }` and returns a five-minute no-store signed first-send capability only for a readable, never-dispatched draft with canonical cwd. Any existing/unreadable dispatch is `409`/`fork_reconciliation_required`; invalid provider is `400`/`fork_target_invalid`, a legacy draft without cwd is `409`/`fork_cwd_unavailable`, missing draft is `404`/`fork_not_found`, and corrupt draft is `422`/`fork_unavailable`. It does not dispatch a provider turn. |
| `POST /api/session/:slug/:sessionId/rewind` | Called by the renderer when a previewed rewind is sent (or when a single-message rewind is clicked). Accepts `{ provider, selection: {version:1,messageDigest} }` where the digest is a user message's role/normalized timestamp/text SHA-256 identity. Only providers in `SESSION_REWIND_IN_PLACE` (Claude, Codex, Meta) are accepted (`400 unsupported`). The server holds a `rewind:` turn-gate lease for the whole operation and rejects a session already owned/quarantined by the gate or active in provider history (`409 busy`), uniquely matches the user message in the full transcript (`409 conflict` when missing/changed/ambiguous) and refuses the first message of a longer session (`400 first_message`). When the selected message is the session's only user message it changes nothing and returns `{ mode: "restart" }`; the renderer opens a same-folder draft with the message prefilled and deletes the original through `DELETE /api/session/:slug/:sessionId` only after that draft's first turn is persisted. Claude: cuts the provider transcript before it with an atomic, revision-checked rename and keeps removed records under `<state root>/session-rewinds/` (0600). Codex/Meta: resumes the thread on the app-server client path used for it (Remote Control daemon or dedicated), lists turns (`thread/turns/list`, `itemsView: full`), maps the message to the turn it opened by visible text plus occurrence ordinal (`409 conflict` on count mismatch or a mid-turn steering message) and calls `thread/revert {threadId, beforeTurnId}`; app-server failures surface as 5xx. Then it invalidates the session response cache and schedules a catalog refresh. Otherwise returns `{ mode: "rewound", removedMessageCount }`. Project files are never touched. |
| `POST /api/session/:slug/:sessionId/side-chat` | Accepts `{ provider, model?, effort? }` and returns `{ sideChatId }`. Only providers in `SESSION_SIDE_CHAT` (Claude, Codex, Meta) are accepted (`400 unsupported`); `import:` ids are refused; a session without a transcript returns `409 no_history` ("Send a message in the main chat first…"); a missing working folder `400 invalid`; a provider that needs sign-in or setup (Claude login, Meta key) `400 setup_required`; any other fork failure `502 failed`. Meta requires the `x-cortex-meta-model-api: 1` trusted-origin header (`403 meta_request_forbidden`). Starting again replaces the session's previous side chat. The server derives the working folder itself (`locateMetadataSessionCwd`) and never takes the parent's turn lease. |
| `PATCH /api/session/:slug/:sessionId/side-chat` | `{ provider, sideChatId, model?, effort? }`. Claude forks respawn with a history replay before the next message; Codex/Meta forks keep the parent thread's settings. `409 not_running` for a stale id. |
| `DELETE /api/session/:slug/:sessionId/side-chat` | `{ provider, sideChatId }` stops and disposes the side chat; a stale or already ended id is a no-op `200`. Deleting the parent session (`DELETE /api/session/:slug/:sessionId`) also stops it. |
| `POST /api/session/:slug/:sessionId/side-chat/message` | `{ provider, sideChatId, text }` (≤20,000 chars, `413 too_long`). Refused before streaming with `409 not_running` (stale/ended) or `409 busy`. Otherwise streams NDJSON `SessionSideChatEvent` (`lib/session-side-chat/types.ts`): `delta {text}`, `tool_use {tool, detail}` (basename or pattern, ≤40 chars), `assistant {text}` (full turn text), `turn_end {interrupted?, error?}`, `error {message, code}`, `closed {reason}` (`guard_breach` when a non-whitelisted tool result appears). A client disconnect only stops delivery; the turn finishes and its reply stays in the side chat's history. |
| `POST /api/session/:slug/:sessionId/feedback` | `{ provider, description, includeTranscript? }` (default `true`). Requires the `x-cortex-feedback: 1` header (`403`) and `application/json`. `400` unsupported provider or blank description; `413` description over 5,000 chars. Reads the session transcript (`500 transcript_unavailable` on failure, nothing is sent) and forwards to the hosted `/api/feedback`. Returns `{ ok: true, transcriptAttached }`; hosted failures return `{ error, code }` with `429` for `rate_limited` and `502` otherwise (`feedback_unreachable` when the service cannot be reached). |
| `POST /api/session/:slug/:sessionId/side-chat/interrupt` | `{ provider, sideChatId }`. Claude: stream-json `control_request {subtype: interrupt}` (the fork is killed and later respawned with replay if no result arrives within 5 s); Codex/Meta: `turn/interrupt`. The side chat stays open. |
| `GET /api/session-side-chat` | `?clientId=<window id>&after=<seq>` → `{ seq, known, events }`: one short poll of this window's queued agent-driven side chat actions (`SideChatFeedEvent`, `lib/session-side-chat/feed.ts`): `open {sideChatId?, prefill?}`, `started {sideChatId}`, `user {turnId, text}`, `event {turnId, event}` (a `SessionSideChatEvent` of that turn), `stopped`. The first poll (no `after`) returns no events, so a reload never replays; `known: false` asks the window to report its session again. Each window polls every 1 s while focused, 3 s while visible but unfocused and 15 s while hidden (inside the feed's 60 s shown-in-a-window horizon), and polls at once on focus or when it becomes visible, instead of holding a stream open, because a Cortex window's session streams already sit near Chromium's six-connections-per-host limit and a held-open feed starved session sends. Panel-sent turns are not repeated here. |
| `PUT /api/session-side-chat` | `{ clientId, target: { provider, slug, sessionId, model?, effort? } \| null, focused }` reports the session a window shows; sent on change, on window focus and when a poll returns `known: false`. Tracked per window: a window without a session never erases another's, agents default to the most recently focused window that shows one, and a window silent for 10 minutes is dropped. Only side-chat providers are accepted (`400 invalid`). In memory only. |
| `POST /api/session-side-chat/mcp` | Cortex MCP only: the `side_chat_*` tools (see “Session side chat MCP tools”). `403 side_chat_capability_invalid` without an active authorized turn. |
| `POST /api/session-delegation/mcp` | Typed Cortex MCP only. An active resumable parent may start 1–3 approved `{id,provider,prompt,access}` child tasks with a stable request ID. Read tasks run concurrently; write tasks run sequentially in the host-derived parent cwd. Wait long-polls up to 25 seconds, read returns bounded answers/child identities, and cancel stops one task or the batch. Requests are capped at 64 KiB, responses at 128 KiB; session-owned process-memory receipts disappear on restart/expiry and are never inferred successful. |
| `POST /api/session/handoff` | Cortex MCP only: requires a launch-scoped `X-Cortex-Capability` bound to the active approval turn in `X-Cortex-Turn-Id`, and a typed Cortex window stream. Accepts `{targetProvider,mode?:"fork"|"continue",prompt?:string,autoStart?:boolean}` with a 4000-character prompt cap. Checks provider support and installed target CLI, asks mandatory one-shot approval, then emits a `handoff` event; wrong authority/window or denial returns `403`. It never snapshots the active parent. |
| `GET /api/session/usage-self?scope=session\|last-message\|both` | Read-only Cortex MCP action. Requires the same launch capability and active approval turn, resolves the provider, exact slug and session ID from turn control, and accepts no caller session path or ID. Reads one regular transcript with the dashboard scanner/pricing rules; returns supported-provider totals, per-model rows, latest completed assistant usage record, optional context, timestamp and caveats, or an explicit unsupported reason for Local/Grok/Kimi. A first turn without a persisted session is `409`; wrong authority is `403`. |
| `POST /api/voice/realtime/start` | Accepts ordinary `{ sessionId, startAttemptId?, provider?, slug?, cwd, sdp, voice?, permissionMode?, ponytailMode?, voiceMode?, voiceFilter?, voicePersona?, computerControl?, obsidian? }`; the browser generation token lets Stop cancel a still-arming request and prevents a late old Stop killing its replacement. `ponytailMode` is accepted only for a fresh draft; existing sessions use the server-owned per-session value, and the business-call branch forces it off. A business-call claim is accepted only when the request simultaneously carries exact `mode:"business-call"`, `businessCallRouteId`, a `bcrsa1_…` start generation, the one-use `x-cortex-business-call-media-start: bcrs1_…` header, and an exact loopback `Origin` matching the route. Omission/malformed proof or a raw mode claim returns `403` / `business_call_attempt_required`; the server consumes the grant against provider/session/start/route/origin before using the host-only brief. That branch ignores renderer cwd/tool/permission/persona settings, selects the server voice, returns no thread/adoption ID, and starts an isolated ephemeral/read-only/never-approve, no-environment/no-MCP speech thread with only the fixed `cortex_business_call.complete_call` dynamic result tool. That tool is the voice agent's sole normal-completion request; no caller text, transcript, turn count, or quiet-call timer is an alternate completion input. `provider` defaults to `codex` for older ordinary clients, and `voiceMode`/`voicePersona` are used only when migrating a fresh draft's settings. A Meta executor additionally requires the Cortex-only intent and loopback request boundary before discovery or session startup. `voiceFilter` accepts `off`, `cinematic`, or `voice-conversion`; the renderer resolves it with personality before start and during live changes, so Cortex sends `off` while Jarvis sends `cinematic` unless experimental voice conversion was explicitly requested. Existing sessions use their server-owned `cortex`/`jarvis` choice, while the app-wide Cortex custom prompt is always read server-side. The ordinary start request sends a fixed operational plus personality `prompt`, the full operational/personality policy in `initialItems`, and an explicit resumed-session silence clause to realtime v3. It validates the provider, existing directory, SDP, v1 voice, and—except for supported fresh Codex, Claude, Antigravity, Meta/Muse, and Grok drafts plus the proofed isolated business branch—the provider-owned `slug + sessionId + cwd` before creating/replacing the dedicated session. Voice and provider-model discovery run concurrently; the server-owned `voiceExecutorModel` setting chooses Balanced or exact chat-model reasoning for executor turns; legacy Fast values normalize to Balanced, re-read before each executor turn (see Settings). Starts for one durable id are serialized; pending generations are reservable/cancellable before child registration, and provider CLI updates block discovery/start. Supported fresh providers start with a client-only id; their first relay handoff creates the durable provider session and atomically moves the turn gate, approval memory, Ponytail mode, and voice settings onto its canonical id. Antigravity, Meta/Muse, and Grok receive a fresh-draft speech marker that forces the first ordinary utterance through `execute_task`, including conversational small talk; End call and voice-audio controls remain call-local. A provider-owned Codex `session_meta.thread_source === "subagent"` also uses that mint/adopt lifecycle because app-server forbids direct v2 sub-agent input: only its first voice handoff receives an untrusted, hidden, at-most-8-KiB excerpt of up to four recent user and four recent assistant/final rows. Ordinary forks do not qualify. Fresh Local and Kimi require an existing session. Existing sessions ignore body tool flags and use persisted server settings. Returns `{ handle, answerSdp, realtimeSessionId, threadId?, pendingThreadId?, slug? }`; the business branch omits thread/adoption fields and `pendingThreadId` is retained for ordinary protocol compatibility. Missing executor sessions return `400` with `code:executor_session_missing`; cwd mismatches return `400` with `code:executor_cwd_mismatch`; busy sessions return `409` with `code:session_busy`; CLI update conflicts return `409` with `code:cli_update_in_progress`. Under `auto`, busy retries are bounded to 15 attempts at two-second intervals before the error remains visible. It sends WebRTC version `v3`; v2 voices are unsupported. Invalid input is `400`, upstream access denial is `403`/`codex-realtime-access-denied`, other backend failures are `502`, and no-SDP timeout is `503`. |
| `GET /api/voice/realtime/events?sessionId=…&from=…` | Reconnectable `application/x-ndjson` replay stream. Lines carry an increasing `seq` plus transcript, source-method-tagged item/delta/turn events, delegated executor queued/start/stopping/event/delta/completion and turn-control events, bounded start/handoff timelines, `browser_opened` after a successful host-owned internal-browser navigation, `executor_session_started` canonical adoption, approval, error, or closed events. Executor start metadata includes its scoped `voiceTurnId`, provider session/slug, and start time for the shared elapsed-time/Stop work chip. The renderer uses `browser_opened` to reveal the Cortex Browser dock; it does not identify or authorize a provider-owned browser. Relay mode removes every provider's ephemeral Codex shell turn/reasoning/answer noise, while forwarding `handoff_request`, a hidden `execute_task.request` reconciliation alias, and the real executor events. `executor_session_started` carries `{ provider, sessionId, slug, cwd, continuationOf? }` once a fresh transcript/rollout or standalone Codex continuation is resumable and precedes completion. `continuationOf` is emitted only for the sub-agent exception; both client and host require it to equal the currently open source id before adopting, while fresh-draft adoption keeps its existing guard. Individual replay payloads are capped at 32 KiB; the call buffer is capped at 1,000 events and approximately 2 MiB. A `from` cursor older than the retained window yields a terminal `cortex/realtime/replay-gap` error that requires restarting the call instead of silently skipping chronology. An open reader keeps a quiet healthy call out of idle cleanup; disconnecting this HTTP stream is not itself a Stop. |
| `POST /api/voice/realtime/audio-control` | Internal active-call action shared by the scoped Cortex MCP and the speech relay's direct `cortex_relay.voice_audio` tool. Accepts `{ sessionId, action }`, where action is only `mute_microphone`, `deafen_output`, or `undeafen_output`; publishes an ordered `audio_control` event for the renderer and appends only source/action/accepted diagnostic metadata. Invalid input is `400`, an ended/unknown call is `404`, and microphone unmute is intentionally unsupported. |
| `POST /api/voice/realtime/response-diagnostic` | The ordinary voice renderer sends `{ sessionId, diagnostic }`, where diagnostic contains only `stage` (raw event name), `seq` (client order), `role`, bounded `responseId`/`turnId`/`itemId`, and `textChars`. It records v3 turn/transcript/context boundaries and the first occurrence of other event names, capped at 1,024 records per voice session and 64 distinct names. The log's `latestCall` and user-turn number are host state at receipt, not proof that the event belongs to that result. Unknown response IDs remain empty; context/turn edges are not counted as model responses. Invalid payloads return `400`; no active ordinary voice session returns `404`. Isolated business calls do not send these diagnostics. |
| `POST /api/voice/realtime/playback-ready` | Exact `{sessionId, token}` with the opaque live-call handle and advertised nonce. Opens no work authority. A valid pending nonce returns 200; wrong-scope, expired or consumed nonce returns 409; malformed/extra fields return 400. |
| `POST /api/voice/realtime/recover` | Exact `{sessionId, reason}` with the opaque live-call handle and `input_endpoint_stalled`, `input_transport_stalled`, `speech_response_stalled` or `relay_routing_stalled`. Ordinary relay only. Atomically rejects running/queued/pumping work or user ASR newer than 15 seconds with 409 `{status:"busy"}`; unavailable/native/business calls return 404. Otherwise emits `recovery_requested` before stopping the old speech transport with executor preservation, returning 200 `{status:"recovering"}`. No partial instruction is replayed. |
| `POST /api/voice/realtime/append` | Accepts either bounded role-bearing silent context `{ sessionId, mode:"text", text, role? }` or the semantic host notice `{ sessionId, mode:"notice", notice:"approval"|"recovery", locale:"vi"|"en" }`. The server constructs the fixed generic approval or one-shot recovery sentence (recovery requires the exact live handle and is skipped after new user input) and sends every host utterance through one serialized, generation-guarded speech boundary; arbitrary renderer text cannot be spoken. |
| `POST /api/voice/realtime/prewarm` | Accepts validated `{ provider, cwd }`, opens no microphone, and starts voice plus provider/Codex model discovery in the background. Meta additionally requires the Cortex-only intent and loopback request boundary before discovery. It holds provider lifecycle leases until discovery settles, contains rejection, and rate-limits a bounded 32-key LRU to one request per provider/cwd every four minutes. Returns immediately with `{ ok:true, cached }`; invalid input is `400`, update or lease conflicts are `409`. |
| `POST /api/voice/realtime/stop` | Accepts `{ sessionId, startAttemptId? }` and is idempotent. The optional generation cancels the matching pending start but cannot close a newer call. It resolves that call's generation-specific approvals as denied, bounds the app-server Stop RPC to 2.5 seconds, and always aborts the executor/closes the dedicated child. The speech relay's structured no-argument `cortex_relay.end_call` tool schedules this same call-level path after its acknowledgement is written; it is distinct from `cortex_relay.control_task` action `stop`, which stops only current executor work. Realtime sessions do not request a post-close transcript-tail executor turn; after the stop/teardown promise settles, the renderer refreshes the provider transcript to clear any stale active-turn state. |
| `GET /api/voice/realtime/voices` | Returns the cached app-server `{ v1, v2, defaultV1, defaultV2 }` discovery result or `503`. Cortex uses the discovered v1 set because WebRTC v3 preserves the v1 Codex voice-name surface; v2 remains a different protocol and is not a WebRTC option. |

The same proofed `mode:"business-call"` start contract also carries the
server-minted Windows inbound `callKind`. That variant uses the fixed incoming
receptionist prompt and exposes only `cortex_inbound_call.complete_call` with
bounded outcome/contact/purpose/details/follow-up/urgency/summary fields. The
renderer cannot select the call kind, prompt, tool, media devices, or native
scope. Agent completion schedules the Electron-owned hangup/route restoration;
only after that succeeds does the server write the structured local note and
stop the exact Realtime session.

The relay dynamic-tool contract is exact: `cortex_relay.execute_task` carries
bounded work text; `cortex_relay.read_session` accepts only a bounded `question`
and reads the current server-bound provider transcript without a session selector,
turn lease, resume, or mutation; `cortex_relay.control_task` accepts only `stop`, `steer`, or
`status` for durable executor work; `cortex_relay.end_call` accepts no arguments;
and `cortex_relay.voice_audio` accepts only `mute_microphone`, `deafen_output`,
or `undeafen_output`. The realtime model selects these structured tools from
semantic intent in any language. Host code does not inspect transcript text with
regexes, keywords, or language phrase tables, and it exposes no model-originated
microphone-unmute action.

For an existing relay-provider session, `POST /api/voice/realtime/start` reads
the already-validated provider transcript without a turn lease and appends one
`[CURRENT_SESSION_CONTEXT]` developer marker plus bounded role-bearing visible history items to Realtime `initialItems`.
The complete historical seed is capped at 8,000 JavaScript string units, grants no action authority, and is omitted
for fresh drafts, native Codex voice, and isolated business calls. Diagnostics
record only provider/session/item/character counts, never excerpt text.

For a fresh Antigravity, Meta/Muse, or Grok draft, the marker is guidance rather
than the authority boundary: on the first finalized ordinary user transcript,
the host itself submits one `execute_task` job. `executor_started` carries the
spoken `userTurnSeq` so playback is sealed until that provider result is ready.
If the speech model also calls `execute_task` for the same sequence, it takes
over the host promise instead of starting another provider turn. A structured
`end_call` or `voice_audio` action marks that sequence call-local and suppresses
fresh-session creation.

`GET /api/voice/capability` returns HTTP 400 with
`code:executor_session_missing` when an existing ordinary session cannot be
resolved, rather than advertising local fallback. Valid existing sessions use
exact-session cwd and proved sidebar aliases even if their project group spans
multiple directories. Start independently normalizes the executor slug before
validating cwd or scheduling work; arbitrary wrong-project pairs remain invalid.

Recovery diagnostics optionally carry boolean `inputTrackLive` and numeric
`outboundPacketsDelta`, `captureAudioLevel`, `captureEnergyDelta`; no device ID,
audio, or transcript is included. `recovery_requested` carries only its bounded
reason. SSE drains buffered final events even when the producer closes while a
consumer is suspended, and rechecks its cursor before sleeping.

For relay calls, the events stream additionally emits `result_ready`,
`result_sent`, `result_context_appended`, `result_speech_started`, and
`result_speech_done`. They are correlated by `callId`/`turnId` and contain only
status, timestamps/latency, and summary length—not the executor's result text.
The same metadata-only stages plus accepted/rejected audio-control actions are
written to `logs/install-voice-realtime.log` for post-close diagnosis. Spoken call termination additionally emits
`call_stop_requested` before the ordinary closed event.
The dynamic-tool payload itself carries the same IDs and retains the latest
result for recall-only follow-ups, without a duplicate append. Host-only
dispatch uses `[BACKEND] RESULT`. An older task completing after newer non-work
conversation can use one idle-time `[BACKEND] TASK_COMPLETED` notice with a
JSON-quoted untrusted summary, four-second native-narration grace and five-minute
expiry; Stop/close and newer executor work cancel it. Tagged dynamic-tool results also include host-owned `speechInstructions`
with the shared voice response policy; the summary remains the executor's real
result. Startup, personality updates and local voice developer guidance carry
the same one/two-sentence, 40-word default, with explicit-detail and necessary
warning/approval exceptions. Local playback consumes only canonical `done.reply`,
never streamed commentary deltas.

Approvals retain the ordinary `approval-registry` decision IDs and reach the
events stream in order with app-server notifications, so the renderer uses the
same approval endpoint and UI controls as a typed turn for the selected provider.
Relay tool requests must match the speech thread/namespace/tool, are bounded,
and are de-duplicated by native relay turn plus spoken-utterance sequence before
the shared controlled-turn runner.
All actionable handoffs use that validated executor path before durable
provider work begins.
One call retains settled idempotency keys for ten minutes in a bounded
256-entry map; only settled entries can be evicted, so delayed retries cannot
repeat earlier durable work and in-flight calls are never forgotten.
Typed turns, relay execution, and context
compaction share one atomic provider/session ownership gate within the Cortex
server process. Typed/context overlap is rejected; realtime speech keeps one
active plus one replaceable pending request in a serialized pump. The relay
releases both canonical and provisional leases before the pump starts the next
job, leaving typed turns available between delegations.
Existing Codex starts
perform a best-effort persisted-active-turn check, but provider-owned files do
not offer Cortex a general cross-process CAS primitive.
Provider-wide gate visibility plus a separate synthetic speech-process lease
also prevents an in-app CLI update
from replacing an executable used by voice discovery, the Codex speech child,
or a delegated executor.

