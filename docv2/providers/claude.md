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

Claude's prompt cache is a prefix match, so any byte that changes in the appended
system prompt re-bills the whole conversation history. Guidance derived from the
current message (Mini App authoring, inline capability guides, the council hint)
is passed as `turnGuidance`, and query-dependent Brain evidence as
`turnReference`; `lib/engines/claude-turn-guidance.ts` puts both in the hidden
blocks of the user message. A prompt that starts with `/` is the exception: the
CLI only parses a slash command at the start, so its guidance stays in the system
prompt. Do not add message-dependent text to Claude's `systemPrompt`.

MCP configuration is built per turn. Computer, Obsidian, App MCPs and product
capabilities remain opt-in/predicate-bound. A held CLI process may serve the next
turn only while its transcript fingerprint, spawn key and MCP health remain
valid.

## Boundaries

- Claude CLI owns login and transcript persistence.
- `app/api/claude-cli/login/route.ts` reads the URL printed by `claude auth login`
  for both browser modes. It waits for a delimiter across output chunks and
  takes only the target of an OSC 8 terminal hyperlink. The repeated display
  text and control characters must never become part of the browser URL.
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

For login changes, run `bun run verify:claude-cli-login:ui` and confirm that
Sign in opens Claude's login or consent page in a real Cortex window.

Run typecheck, `bun run verify:system-prompts`, the relevant Claude auth/held
session verifier, and a disposable real new + resume turn. Reread the provider
JSONL and visible Cortex transcript.
