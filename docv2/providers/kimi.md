# Kimi local provider

## Shipped contract

Kimi uses its ACP transport for new/resumed sessions, streaming, approvals,
native steering and `/compact`. Its MCP list can include Computer, App MCPs,
Builder, CRM, Concierge, `cortex_context` and action `cortex`. Obsidian and the
native automation MCP are not wired.

Stable guidance is currently prefixed as a `<system-reminder>` only when no
resume id exists. Resumed turns send the user prompt without the current
route-assembled guidance. Provider-retained prior context may still contain old
guidance, but that is not equivalent to current Brain/response style/Ponytail
or capability guidance.

## Known gap

Current guidance must be reapplied on resume without corrupting visible user
text or starting a replacement session. See
[`context-plan.md`](context-plan.md).

## Read before editing

- `lib/engines/kimi.ts`
- `lib/kimi-cli-runner.ts`
- `lib/kimi-acp-runner.ts`
- `lib/kimi-store.ts`
- `lib/kimi-cli-auth.ts`

## Verify

Add direct system-prompt new/resume fixtures, then run Kimi auth/ACP/session
tests and a disposable real resume after changing response style or Ponytail.
