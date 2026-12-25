# Codex local provider

## Shipped contract

Codex runs the installed `codex app-server` and reads provider-owned rollout
files. The app-server adapter owns thread start/resume, turn streaming,
approvals, steering, Stop, goals, compaction and held-process reuse.

Fresh threads receive `developerInstructions`. Before a resumed turn, Cortex asks
`thread/read` for the thread's current rollout file and compares the newest
Cortex guidance in it (`lib/engines/codex-developer-guidance.ts`). Only guidance
that differs, was compacted or rewound away, or cannot be established is added
with a developer-role `thread/inject_items` call before `turn/start`: Codex keeps
developer messages, so injecting unconditionally adds a full copy per turn.
Unsupported injection fails before model work. Hidden runtime and
surface blocks are injected separately as user-role context when possible, with
an exact inline fallback if the method is rejected.

`lib/codex-harness-capabilities.ts` is the shared attachment point for Codex and
Meta API. Only `thread/start` registers dynamic tool schemas. A thread can keep
calling those tools across turns. Every turn binds a new handler with its own
working directory and current Concierge capability. Resumed sessions retain MCP
for tools that were never registered on the thread.

Interactive history is parsed in a descriptor-bound worker. Plain JSONL source
files may be up to 1 GiB so screenshot/tool-heavy threads remain openable; the
16 MiB record limit, 512 MiB normalized-state cache and 2 MiB page response
remain independent. A history-read failure locks Send through the unknown
lifecycle gate but is not presented as an externally owned turn.

## Boundaries

- Rollout files and app-server remain the resume authority.
- One writer owns a thread; Cortex leases typed turns, relay execution and
  compaction.
- ChatGPT Web model slugs are allowed only from explicit Cortex chat callers.
- A closed/unhealthy MCP transport invalidates the held process.

## Read before editing

- `lib/engines/codex.ts`
- `lib/engines/codex-app-server.ts`
- `lib/codex-harness-capabilities.ts`
- `lib/codex-session-leases.ts`
- `lib/session-transcripts/codex-parser.ts`

## Verify

Run typecheck, `bun run verify:system-prompts`, app-server lifecycle/lease and
transcript verifiers, then a disposable real new + resume turn with one MCP.
