# Antigravity provider

## Shipped contract

Antigravity drives the authenticated `agy` CLI headlessly. Writable CLI
conversations are cwd-backed; imported IDE/app history remains read-only.

The CLI exposes no separate system-instruction flag. Cortex therefore wraps
stable guidance as hidden runtime memory before the user prompt on every turn.
This preserves current guidance but keeps it at user trust tier, unlike native
developer/rules channels.

Turn-scoped Cortex MCPs are merged into Antigravity's native config under a
process-wide queue, written owner-only while capabilities are present, then the
exact previous bytes/mode are restored. Computer, App MCPs, Builder, Concierge,
CRM, automation, `cortex_context` and the action `cortex` MCP are supported by
this temporary attachment path. Obsidian is not wired by the engine.

## Read before editing

- `lib/engines/antigravity.ts`
- `lib/antigravity-cli-runner.ts`
- `lib/antigravity-store.ts`
- `lib/antigravity-cli-auth.ts`

## Verify

Run Antigravity auth/session/MCP tests, add direct prompt-routing coverage, and
perform a disposable real new + resume turn. Verify native MCP config restoration
after success, failure and Stop.
