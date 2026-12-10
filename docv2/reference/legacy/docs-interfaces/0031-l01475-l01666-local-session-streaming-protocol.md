## Local session streaming protocol

`POST /api/session/new` starts the first turn. `POST /api/session/[slug]/[sessionId]` continues a session. Both respond as newline-delimited JSON (`application/x-ndjson`) and use the same event family.

The renderer binds every open/draft projection to a transient
`ConversationViewOwner { key, epoch }`. New navigation replaces the key and
chat state in one transition; draft-to-canonical adoption preserves the epoch
only when the captured source owner still matches. Worker snapshots also carry
their navigation epoch back to the coordinator. This is a renderer ownership
contract only: `/api/session/new`, NDJSON events and provider transcript wire
formats are unchanged.

When either route resolves `provider=meta`—including through the saved default—it
requires the Cortex-only intent header and loopback request boundary before
model discovery or engine access. Other providers retain their existing route
contract.

Both POST payloads may include `{ voice: true, voiceSpoken, voiceLanguage,
voiceNarration, voiceInterruptedHeardPrefix }` for a
local voice turn. `voiceSpoken:false` means the renderer knows no usable PCM
provider is available and the response will remain text-only; a local `warming`
runtime retains spoken eligibility for one bounded request. Omitting it preserves
the spoken-output behavior used by older callers.
`voiceLanguage` is detected STT metadata committed for this turn. It is not a
user preference and is never persisted; microphone capture always auto-detects.
The server normalizes the locale, appends only its fixed speech-safe guidance,
uses the explicitly requested or configured session permission mode. Under the
default app-wide `voiceExecutorModel: "balanced"` policy, delegated voice work
uses the selected chat model and raises low reasoning to medium when supported.
Under `"session"`, voice turns keep the selected model and reasoning exactly. A
preferred model that is absent or disabled in the resolved catalog falls back
to an available model; ChatGPT Web models are never used for voice. The voice
flag itself never raises permission;
trusted callers such as the Builder assistant must request their mode explicitly.

| Event `type` | Important fields | Meaning |
|---|---|---|
| `turn` | `turnId`; on `/api/session/new` also `slug`, `cwd`, `titlePending` | Identifies the active turn for interrupt, approval, and steering calls. The first-turn `slug`/`cwd` let the renderer place the new session's sidebar row in its project immediately. That provisional slug already uses the provider's durable project identity; Codex child chats under `Documents/Codex` therefore publish the shared Chat-project slug rather than a transient child-directory slug. Stop is offered from the moment a message is submitted: pressed while the send is still preparing (browser context, uploads) it cancels delivery and returns the draft; pressed before `turn` arrives it keeps the stream open only until this id lands, then interrupts, because a closed stream alone does not end the backend turn. `titlePending` (boolean) says whether the route is generating the new session's title (Codex and Claude, non-fork); see the title skeleton below. |
| `handoff` | `id` (turn ID), `targetProvider`, `mode`, `prompt`, `autoStart` | Replaces an earlier queued handoff for this turn. The main window prepares the fork/continuation only after `done`; `stopped` cancels it. Other stream consumers may ignore it. |
| `session_identified` | `slug`, `sessionId` (`/api/session/new` only, never for a fork child) | The provider reported a resumable session mid-turn. The renderer turns the pending sidebar row into an openable session row using the same provider-canonical provisional slug published by `turn`; `done` remains authoritative. |
| `message` | no required payload | Starts a new assistant message boundary. |
| `delta` | `text` | Incremental assistant text. |
| `thinking` | `text`, optional `blockId` | Incremental reasoning/status text intended for the UI. Claude emits initial thinking text and each delta immediately with one ID per message/content-block. The main renderer appends chunks sharing an ID within the same uninterrupted block; events without an ID preserve the legacy separate-row behavior. Block stop and completed assistant snapshots do not replay already emitted text. Signatures are not display text. |
| `tool` | `name`, optional `input` | Announces a tool invocation. |
| `subagent` | `agent: SubagentRef` | Provider child started, completed, or failed. The renderer updates that child's single row inside the header's compact Sub-agents popover; it does not append another transcript card. |
| `subagent_activity` | `agentId`, optional `tool`, `text` | Child activity or parent wait; the parent turn remains active, while the compact header control/popover updates in place and the transcript stays free of lifecycle rows. |
| `approval` | `id`, `kind`, `title`, optional `command`, `cwd`, `reason`, `body`, or `questions` for `kind:"question"` | Pauses or gates a protected operation, including a structured user question. |
| `goal` | `status`, optional `condition`, `reason`, `turns`, `live` | Goal-loop lifecycle update. |
| `usage_limit` | `status` (`waiting\|retrying`), `provider` (`claude\|codex`), `resetsAt` (epoch seconds), `attempt`, `message` | Non-terminal subscription-limit wait/retry lifecycle. The active turn and Stop control remain live. |
| `steer_accepted` | `clientMessageId`, `disposition` | The server accepted steering as `native`, `interrupt-resume`, or `queued`. |
| `steer_applied` | `clientMessageId`, `disposition` | The active runner received the steering message. |
| `steer_error` | `clientMessageId`, `code`, `error` | Steering could not be applied. |
| `change_summary` | `changeSummary` with baseline identity, created time, repository/branch/HEAD, file totals and files | Additive event emitted after server-side Git capture finalizes and before request cleanup. It is absent when the cwd is not Git-backed or supplementary capture fails. Consumers may ignore it. |
| `done` | `reply`, `sessionId`, `slug`, optional `model` | Successful provider-invocation result. The renderer turns `reply` into its internal final message and attributes the completed local turn to `model`. |
| `stopped` | optional reason; on `/api/session/new`, optional `slug`, `sessionId` | The turn was interrupted cleanly. A first turn that the provider had already persisted as a resumable session carries that identity so the renderer adopts it (never for a fork child, which is adopted only through `session_adopted`). |
| `auth_required` | `provider`, provider-specific code/message | The provider needs a login or credential refresh. |
| `error` | `error`, optional `code`; on `/api/session/new`, optional `slug`, `sessionId` | Terminal or recoverable failure. The first-turn identity follows the same rule as `stopped`. |

**Title skeleton.** A new session's pending sidebar row and header show a title skeleton from the moment the user sends, and keep it when `turn` carries `titlePending: true`; `false` reveals the first-message title. After the stream ends the renderer polls `GET /api/session/title-pending?provider=<p>&id=<sessionId>` (≤32 ids → `{ pending: [sessionId…], titles: { [sessionId]: title } }`; 400 on invalid input; process memory, 90 s cap per running job, a settled job's title readable for 60 s) every 1.5 s. A settled session shows the returned title at once (or its catalog title when none came back), the catalog is refreshed, and the row's overlay yields once the catalog lists the session under that title, or 60 s after the turn settled. A user rename always wins: the job never overwrites a session that already has an explicit name (Codex thread name, Claude `custom-title`/`ai-title`), a Claude `custom-title` outranks the generated `ai-title`, and once the server stores a rename the renderer drops that session's skeleton and generated-title overlay.

Muse subscription turns emit `error` with `code: "muse_stop_unconfirmed"`
when an interrupt has not reached a real terminal event within the foreground
wait. They do not claim `stopped`; the session remains busy and retains its
writer/listener on the exact host until terminal or host exit permits cleanup.
Context responses also preserve a session's `canCompact: false` when the
provider-wide default supports manual compaction, including estimated usage.

`GET /api/session/[slug]/[sessionId]/background-tasks?provider=claude|codex` returns
`{ tasks: BackgroundTask[] }` (`lib/background-tasks/types.ts`), most recent
activity first (running by `startedAt`, finished by `endedAt`):
`id`, `kind` (`shell|agent|other`), `description`, optional `command`, `status`
(`running|completed|failed|stopped|ended`), `startedAt`/`endedAt` (ms),
`summary`, `stoppedByUser`, `canStop`, `hasOutput`. The output file path never
leaves the server. `GET …/background-tasks/[taskId]/output?provider=claude`
returns `{ text, truncated }` — the last 16 KB of that task's output file, or
`410` once it is gone. `POST …/background-tasks/[taskId]/stop?provider=claude`
returns `{ stopped }` (`false` when it had already finished); `409` for a
non-shell task or a missing output file, `501` off macOS/Linux. The server only
uses an output path taken from the transcript that matches
`<temp>/claude-*/…/tasks/<taskId>.output` after realpath, and only signals a
process group whose leader holds that file and is a child of the Claude CLI.
For `provider=codex` task ids are Codex unified exec process ids (suffixed
`-<n>` when the thread reused one), every task is `kind: "shell"`, history is
read from the thread's head rollout (`404` when it does not belong to `slug`),
and running state, output and Stop use the Cortex-owned app-server connection
holding the thread (`thread/backgroundTerminals/list|terminate`, each bounded to
3 s). Output is the finished command's `aggregated_output` tail or the output
streamed to that connection, `410` when neither exists. Stop returns
`{ stopped: false }` when nothing holds the terminal any more and `503` when
Codex rejects the terminate request; it is not platform-limited.
Unsupported providers are `400`; a locked encrypted chat returns its chat-lock
error. All responses are `no-store`.

`GET /api/session/[slug]/[sessionId]/subagents?provider=codex|claude|meta`
returns `{ subagents: SubagentRef[] }` for an existing local parent session.
`GET /api/session/[slug]/[sessionId]/subagents/[agentId]/page?provider=codex|claude|meta`
returns a read-only child `Conversation` (`title`, `messages`, `activeTurn`,
`revision`) plus `page: { totalMessages, nextBefore }`. It returns the newest
200 matching messages; `before=<nextBefore>` loads the preceding page, and
`q=<text>` filters the full child transcript before paging. For Codex,
`inherited=1` includes copied parent context; by
default messages before `NEW_TASK` are omitted. Both endpoints are `no-store`.
The drawer uses `activeTurn` for display-only Markdown repair on its unfiltered
current tail, falling back to registry status only when the field is absent.
Search results render statically; this never grants send/Stop authority.
Unsupported providers return 400. A malformed child ID or a Codex child whose
`parent_thread_id` differs from the requested parent returns 404. The Claude
path is built server-side from a restricted agent ID; clients cannot pass a
filesystem path. For Muse subscription parents, discovery reads Cortex's local
projection incrementally without contacting Muse. A child read requires a valid
agent UUID and a mapped child session UUID in that exact parent's projection;
an unlisted child returns 404 before host startup. The optional
`SubagentRef.childSessionId` is metadata, never a client-selected read target.
Inherited context is ignored for Meta; the drawer does not offer nested Muse
navigation. Meta API-key sessions return an empty Muse registry.
Successful registry responses expose `Server-Timing: registry`; successful
child pages expose content-free `read` and `page` timings. Both remain
`Cache-Control: no-store`. The renderer keeps bounded process-local SWR entries,
coalesces identical in-flight reads, aborts obsolete navigation/search work,
waits 250 ms before a search request, and starts nested-registry discovery only
after the transcript paints. These optimizations do not change response schemas
or parent-child authorization. Chat Lock seal/reseal and session/project delete
purge server and renderer sub-agent caches before the protected/removed row can
be reused. Both sub-agent endpoints enforce the parent's Chat Lock lease before
any provider-file or derived-cache read; sealed and recovery-required parents
return the same locked status as the root transcript route.

Rules:

- Treat unknown event types and additive fields as forward-compatible.
- Do not rename an event in only one engine; `controlled-turn-runner` and the renderer rely on a provider-neutral stream.
- `done` is terminal for an ordinary single invocation, but a `/goal` request
  may continue on the same stream and emit more goal/activity events plus later
  `done` results. Clients retain the latest IDs and read until stream closure.
- `stopped`, `auth_required`, and terminal `error` end provider work. A
  synthetic `/goal` status/pause/clear `done` can omit `model` because no
  provider invocation produced it.
- `usage_limit` is not terminal. Cortex emits `waiting`, sleeps until the
  authenticated reset plus a settling margin, then emits `retrying` before the
  next provider invocation on the same stream. It is limited to Claude/Codex
  plan exhaustion with a trustworthy future reset and at most three waits. The
  renderer's enabled-by-default auto-continue checkbox uses the same interrupt
  request as Stop when cleared, aborting the sleep and preventing the retry.
  On the existing-session route the wait is *parked*: right after `waiting`
  the owner stream receives `{ type: 'done', reply: '', slug, sessionId,
  usageLimit }` and closes, so the renderer ends the turn (Send, not Stop/steer)
  and follows the wait through runtime polling; the route keeps waiting and
  continues in the background. While parked, runtime readback reports
  `activeTurn: false` / `activeTurnId: null`, `/api/session/activity` omits the
  session, and a new POST for that session interrupts the wait and takes over
  its session lease.
- `GET /api/session/[slug]/[sessionId]?provider=...&runtime=1` returns only
  `{ activeTurn, activeTurnId, usageLimit, pendingApproval }` with `Cache-Control: no-store`.
  A strong ETag covers that exact JSON; explicit `If-None-Match` returns a
  bodyless 304 when unchanged. Renderer consumers share one in-flight read and
  poll owner per canonical session URL. The fastest observer sets the cadence:
  approvals 1 s, reattach 2 s, usage-only waits 5 s. A 304 retains the validated
  snapshot object. Approval, reattach and usage observers also reconcile local
  state after unchanged validations, repairing a same-session reopen. Equality
  guards retain unchanged approval/goal state; idle reattach has no transition.
  A newly joined observer receives the validated snapshot.
  Opening readback shares an in-flight/recent actively observed snapshot.
  Each observer captures its stream race guard before the shared read, and the
  last owner removes the timer and cancels the request.
  `pendingApproval` is the oldest still-pending approval/question event from
  that controllable turn's live registry, or `null`; it contains no resolver or
  grant. Workspace and popup read it to restore/clear inline cards. Failed reads
  retain the current card; a newer direct-stream event wins over stale readback.
  First-turn drafts bind this same observer as soon as the provider-owned
  `session_identified` identity arrives, before `sendUrl` exists. This adds no
  separate polling loop and does not borrow identity from voice or assistant text.
  `usageLimit` is the exact process-owned live wait snapshot, including its
  `turnId`, or `null`; the renderer uses it to restore the card and Stop binding
  after navigation. `activeTurnId` is the turn-control registry id of a running
  Cortex turn for this session that has not been asked to stop, or `null`.
  `useRunningTurnReattach` observes it for the open local session so a
  conversation reopened mid-turn (its stream was abandoned by the switch)
  re-arms Stop and steering against that id and reconciles the transcript when
  the turn ends. It also publishes a renderer-local identity containing the
  exact conversation key, provider, turn id and navigation epoch. For qualified
  Codex/Meta sessions that identity permits the existing worker-page bridge to
  poll persisted progress while `responding=true`; it is not transcript
  authority and changes no runtime response shape. Ordinary attached NDJSON
  sends, send preparation, stale keys/providers/epochs and hidden sessions keep
  that bridge off. A stopping turn is excluded so Stop is never re-armed; after
  Stop the ordinary idle worker policy can observe terminal wind-down.
- Leaving a draft mid-first-turn detaches its `/api/session/new` stream the same
  way an existing-session stream is abandoned (a disconnect is not a Stop), so
  the renderer's single send lease is released for the conversation the user
  moved to.
- Interrupt, approval, and steer requests must refer to the same turn registry used by the streaming route.

