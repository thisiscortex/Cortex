# Claude local provider

## Shipped contract

Claude sessions are provider-owned JSONL conversations discovered by cwd. A
turn runs Claude Code in print/stream-json mode; the prompt goes through stdin,
never argv. New and resumed turns support streaming text/thinking/tools,
approvals, Stop, goals, attachments and current Cortex guidance.

Stable guidance uses `--append-system-prompt`. Supported binaries also receive
`--system-prompt-snapshot off`, so a resumed turn sees current Brain/response
style/Ponytail guidance instead of a first-turn snapshot. User-overridden older
binaries keep the append path without that flag.

MCP configuration is built per turn. Computer, Obsidian, App MCPs and product
capabilities remain opt-in/predicate-bound. A held CLI process may serve the next
turn only while its transcript fingerprint, spawn key and MCP health remain
valid.

## Boundaries

- Claude CLI owns login and transcript persistence.
- Cortex never treats a CLI result as approval for a host mutation.
- Claude Desktop sessions are a separate external-session bridge.
- A provider process or desktop owner can block chat locking/single-writer work.

## Read before editing

- `lib/engines/claude.ts`
- `lib/engines/claude-held-sessions.ts`
- `lib/claude-cli-auth.ts`
- `lib/sessions.ts`
- `app/api/session/new/route.ts`
- `app/api/session/[slug]/[sessionId]/route.ts`

## Verify

Run typecheck, `bun run verify:system-prompts`, the relevant Claude auth/held
session verifier, and a disposable real new + resume turn. Reread the provider
JSONL and visible Cortex transcript.
