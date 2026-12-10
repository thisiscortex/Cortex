# Codex local provider

## Shipped contract

Codex runs the installed `codex app-server` and reads provider-owned rollout
files. The app-server adapter owns thread start/resume, turn streaming,
approvals, steering, Stop, goals, compaction and held-process reuse.

Fresh threads receive `developerInstructions`. Resumed threads receive current
developer guidance through a developer-role `thread/inject_items` call before
`turn/start`; unsupported injection fails before model work. Hidden runtime and
surface blocks are injected separately as user-role context when possible, with
an exact inline fallback if the method is rejected.

`lib/codex-harness-capabilities.ts` is the shared attachment point for Codex and
Meta API. Fresh threads can receive host dynamic tools; resumed threads use MCP
equivalents where app-server cannot register new dynamic tools on resume.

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
