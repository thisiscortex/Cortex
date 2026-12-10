### Background terminals

A unified exec command that outlives its yield keeps running inside the Codex
app-server process until it exits, is terminated, or that process goes away. Cortex's turn path records which connection holds each thread
(`trackLiveCodexThread` in `lib/engines/codex-live-threads.ts`) and taps its
`item/commandExecution/outputDelta` notifications into a bounded per-item tail
(`AppServerClient.addNotificationTap`, independent of turn handlers). The
Background tasks control reads the rollout for history and asks that connection
for `thread/backgroundTerminals/list|terminate` (experimental API, enabled by
`experimentalApi: true`). A spawned app-server's terminals end with it.

A durable thread's app-server holds the rollout writer lock. Like the Codex
desktop app keeps a thread loaded, Cortex keeps it **held**
(`lib/engines/codex-held-threads.ts`) after a durable turn ends normally on a
spawned (not daemon) client: always while a bounded (2 s)
`thread/backgroundTerminals/list` returns terminals, and also warm with none
(*idle hold*) when the caller asks (`runAppServerTurn({ idleHold })`; only the
Codex engine does, because only its MCP spawn options are stable across turns,
see *Session leases* below). While held it is the thread's only Cortex writer:

- the next turn on the thread reuses it when the spawn options (`poolKey`) and
  thread policy match — `thread/resume` on an already-loaded thread succeeds
  but does not apply a new sandbox/approval policy, so any other turn releases
  the holder first and spawns as before (developer guidance stays current
  through the per-turn `thread/inject_items`); required App Store MCP and
  Local Concierge readiness are not awaited again on a reused process. A
  mismatch logs `[codex-app-server] held thread spawn options differ` with the
  differing field *names* (never values);
- goal, rename, compaction and revert borrow it (`dedicatedClientForThread`
  returns `{ client, held, release }`; a borrowed client is never closed);
- a realtime voice session on the thread releases it before resuming;
- a turn on an existing session always resumes that thread, including a
  direct-call Concierge request, which reaches its tool over MCP. Only a new
  chat registers dynamic tools on `thread/start`.

A holder ends (any terminals die, recorded with `exit_code: -1`) when it has no
terminals and has been inactive for the inactive TTL — 3 h, as in the Codex
desktop app, or 10 min while Codex Remote Control is on so the daemon can take
the thread for the ChatGPT app; a holder kept only for terminals ends as soon as
they finish (Stop of the last terminal re-checks at once). Opening the chat
(`GET /api/session/…?runtime=1`) counts as activity. Any holder also ends 3 h
after its last activity, when a fifth holder evicts the least recently active
one, when the process exits, and when Cortex quits (`/api/host/quit` releases
holders gracefully; `disposeAppServerPool` and the `exit` hook kill them).
Stop, failure, timeout or a failed list never hold. Every enter, reuse and
release is logged as `[codex-app-server] held thread …`. A held process tree
(app-server plus its MCP children) measured about 0.6–0.8 GB RSS, so the cap of
four bounds the warm set to roughly 3 GB. While a thread is held, the Codex CLI
or the Remote Control daemon resuming it gets Codex's writer conflict
(`CODEX_THREAD_WRITER_CONFLICT_CODE`); that is the accepted cost, bounded by the
limits above. Another Cortex instance on the same Codex home (a second Cortex,
W3I) is not left with it: each instance marks the threads it holds in a
per-user temp directory (`lib/engines/codex-held-thread-peers.ts`), and a turn
whose `thread/resume` hits the conflict while a live peer marks that thread
asks the peer for it, waits up to 8 s, and resumes once more. The peer yields
only a thread with no background terminals and no borrowed operation (logged
`released … peer_requested`); otherwise it keeps it and the conflict surfaces as
before. Markers of a dead instance are ignored and removed. A terminal killed with `exit_code: -1` shows **Ended** (no note or
partial output), not Failed. Holders are not persisted across a Cortex restart,
and a chat is not prewarmed before its first message: the spawn options can only
be built by the session route's turn preparation. Threads on the Remote Control
daemon or in the Codex CLI are not queried.

**Session leases** (`lib/codex-session-leases.ts`). A held process can only
serve another turn if no per-turn credential is baked into its MCP children's
env. The Codex engine mints one lease per process (shared by every process
spawned with it, released when the last exits) with one scoped token per MCP
family. The route still mints and revokes each turn's CRM, Local Concierge and
approval authority; `runCodexTurn` registers them for the provider turn
(`recordCodexProviderTurn`) when `turn/start` returns. Codex sends the calling
`threadId` and `x-codex-turn-metadata.turn_id` in every MCP `tools/call`
`_meta`; a leased child posts its scoped lease with them to
`/api/codex-lease/resolve` (via `scripts/codex-lease-client.mjs`) and gets the
running Cortex turn and its own scope's credentials, refused for another
thread, an earlier or finished provider turn, or a released lease:

- `cortex_context` questions (`CORTEX_QUESTION_LEASE`, resolved by
  `/api/questions/request`), the `cortex` MCP (`CORTEX_CODEX_LEASE`; its turn id
  lives in an `AsyncLocalStorage` per call), CRM (`CORTEX_CRM_MCP_LEASE`) and
  Local Concierge (`CORTEX_LOCAL_CONCIERGE_MCP_LEASE`);
- App Store app MCPs (third-party, no `_meta`) keep a stable
  `CORTEX_APP_APPROVAL_TURN_ID` of the form `codex-lease:<token>` that
  `/api/appstore/approvals` resolves to the turn running on that thread now
  (none running: `{decision: 'deny'}`, as for a finished turn), and a session
  binding minted with the lease's creation time as `iat`;
- the `cortex` spec's `poolKey` entry is a digest of the handed-off env, not
  the random one-use handoff path.

Still per turn, so they prevent reuse while present: an attached iOS/Android
device (its capability is in the `cortex` env), CapForge (its MCP ships in the
private app package), AI Trader (attached only to prompts that mention the
trading skill), a permission-mode change, and a brand-new chat's first turn
(its thread uses the dynamic Concierge transport and has no native automation
MCP), whose process is replaced on the second turn.

**Codex home.** Cortex uses one Codex home, `CODEX_HOME_DIR` in `lib/paths.ts`
(`~/.codex`): it reads sessions, user MCP config and the account email there
and pins the app-servers it spawns to it even when the parent process has no
`CODEX_HOME`. (The Remote Control manager still
follows `CODEX_HOME`, like the machine-level daemon it controls.) A `CODEX_HOME` inherited from the shell
that launched Cortex is ignored with a one-time warning, because Codex would
otherwise write chats where Cortex never reads them ("The requested session
page was not found"); an explicit `codexHome` option (Meta, Local) or a
caller-supplied generic environment cannot redirect that state. Codex login
checks and Cortex-managed MCP commands use the same canonical home; Remote
Control remains the documented machine-level exception.

