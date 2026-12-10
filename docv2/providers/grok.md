# Grok local provider

## Shipped contract

Interactive Grok sessions use its ACP transport for session persistence,
streaming and native steering. Non-interactive callers use the prompt-file CLI
path. Stable guidance uses ACP `_meta.rules` or CLI `--rules`; volatile context
stays in the prompt.

Turn-scoped MCP tables are merged into Grok's config under a shared queue and
the exact prior file is restored. Ordinary typed sessions can receive Computer,
App MCPs, Builder, CRM, Concierge, automation, `cortex_context` and action
`cortex`. Messenger mode deliberately strips those and applies its own sandbox
and tool policy. Obsidian is not wired.

## Boundaries

- Grok.com web is a separate conversation source.
- Imported/native session state remains provider-owned.
- Messenger execution must retain its strict-sandbox receipt.
- CLI and ACP paths both need context tests; one does not prove the other.

## Read before editing

- `lib/engines/grok.ts`
- `lib/grok-cli-runner.ts`
- `lib/grok-acp-runner.ts`
- `lib/grok-store.ts`
- `lib/grok-cli-auth.ts`

## Verify

Run Grok ACP/CLI, auth and config restoration tests plus a real new + resume
turn. `verify:system-prompts` currently proves only the CLI `--rules` path.
