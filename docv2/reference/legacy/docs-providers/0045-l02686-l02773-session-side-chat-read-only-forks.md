## Session side chat (read-only forks)

`SESSION_SIDE_CHAT` (`lib/session-side-chat/capabilities.ts`) is the total
per-provider record; Claude, Codex and Meta are on, the rest have no entry
point.

- **Claude** (`claude-runner.ts`): one long-lived process per side chat,
  `claude -p --resume <parent> --fork-session --no-session-persistence
  --input-format stream-json --output-format stream-json --verbose
  --include-partial-messages --tools Read,Grep,Glob --permission-mode default
  --strict-mcp-config --mcp-config '{"mcpServers":{}}' --settings <guard>`, with
  the composer's model/effort. Never `--dangerously-skip-permissions`, never
  Cortex MCP servers. The PreToolUse guard is an HTTP hook (`/api/session-side-chat/guard`, policy in `scripts/side-chat-guard/`), not a spawned script, so tool calls do not flash a Dock tile. It allows
  only Read/Grep/Glob with known input keys and paths that realpath inside
  the session folder (carried in the hook URL Cortex writes, not taken from
  hook input). A resumed fork cannot change its system prompt, so the side chat
  rules go in a `<system-reminder>` prefixed to every user message (not to a
  leading `/` command). Interrupt is a stream-json `control_request`. A crash,
  a poisoned history (empty text block API error) or a model change respawns
  the fork with a `<side_chat_history>` replay. A result for a non-whitelisted
  tool stops the side chat (`guard_breach`).
- **Codex / Meta** (`codex-runner.ts`, `openAppServerSideChatThread`):
  `thread/fork { ephemeral: true, excludeTurns: true, sandbox: "read-only",
  approvalPolicy: "never", developerInstructions }` on a spawned app-server kept
  open for the side chat, never the Remote Control daemon: a fork only reads the
  parent rollout, so it works while the daemon holds the thread, and an
  ephemeral fork on the daemon can be neither unloaded nor deleted
  (`thread/unsubscribe` keeps it loaded, `thread/delete` refuses unpersisted
  threads). Meta uses its isolated `CODEX_HOME` and proxy
  (`metaSideChatAppServerOptions`); Muse Code projections are refused. Turns are
  `turn/start` on the fork, interrupt is `turn/interrupt`, closing the client
  ends the ephemeral thread. The fork keeps the parent thread's model and
  effort. The read-only sandbox blocks writes and network but not reads outside
  the folder; the developer instructions keep the model to the session folder,
  which is weaker than Claude's guard.

Agents reach the same forks through the Cortex MCP `side_chat_*` tools
(`lib/session-side-chat/agent.ts`), so a typed turn or Jarvis voice (through
its delegated executor turn) can ask the side chat without a separate provider
path. The agent reuses a running fork, starts one with the composer's
model/effort when none runs, and is mirrored into the panel; the realtime relay
instructions name the side chat as a host capability so it delegates such
requests to `execute_task`.

Sessions Claude Desktop is observing are allowed: the fork only reads the same
transcript a CLI turn would and never writes to it.


The global mode is one of:

- **Default**: request approval for protected commands/files/tools.
- **Plan**: constrain the agent to planning/research until a plan is approved.
- **Full**: skip Cortex approval prompts and allow provider full-access mode.

Approval events flow from a provider runner to `lib/approval-registry.ts`, then
to the session NDJSON stream and `ChatView`. Decisions return through the
session approval route. `allow_always` persists an approval signature by
session in `approvals.json`.

`cortex_context.ask_user_question` reuses that same pending approval stream
with `kind: 'question'`, but it is not a capability grant: remembered approvals,
Approve all, and Full never answer it. The registered turn returns validated
option selections or `null` when dismissed or stopped; the MCP child receives
only a route-scoped loopback turn identity and does not accept one from model
arguments. Cortex requests a 600-second Codex MCP timeout to leave margin above
a five-minute user wait. The blocking loopback bridge uses native Node HTTP
rather than global fetch, so undici's default headers timeout cannot terminate
an otherwise healthy waiting question.

Codex can also ask through its built-in `request_user_input_async`, which
returns `{accepted:true}` at once and expects the answer as a later user
message. App-server reports it as an `agentMessage` item with
`delivery: 'async'` and structured `questions` (no deltas); the rollout records
the function call. `codexAsyncQuestionPresentation` and
`codexAsyncQuestionFromArguments` in `lib/session-transcripts/codex-parser.ts`
normalize both into an `AskUserQuestion` tool use marked `delivery: 'async'`, so
the live turn and a reread transcript show the same modal. Unlike a blocking
question, it opens while the turn runs, later work stays visible, and the answer
or the Dismiss button's skip is steered into the turn; a backdrop click or Escape
only hides the card (`components/chat/pendingQuestion.ts`; a
running turn's messages are read from the live tail store by
`useLiveTurnPendingQuestion`, not from the shell's `messages` prop). After
the turn ends the answer is the next ordinary message. A question without
choices stays plain text, and an async item never becomes the turn's reply.

Steering or Stop resolves stale pending approvals as denied. An approval must
never survive the turn it belongs to.

