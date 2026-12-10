# Muse Code subscription backend

## Shipped contract

Muse subscription is the `meta` engine backed by the official `muse serve` CLI
and Muse Session Protocol. Muse owns login, model catalog, agent loop, sandbox,
approvals, retained session and quota. Cortex writes a separate Codex-shaped
read projection for its UI; Muse retained history remains resume authority.

Stable Cortex guidance and the prompt are currently concatenated into one MSP
text input on every turn. `displayText` contains only sanitized visible user
text, but the model-visible instruction does not have a native developer role.

Interactive sessions currently attach:

- a management-only Cortex MCP, once per session binding;
- optional Computer Control, bound to the intended session identity.

They do not attach the shared `cortex_context` server, full action MCP, App
MCPs, Obsidian or automation transport. The shared server would bring both
guide reads and memory tools, so it cannot be treated as a guide-only toggle.

## Known mismatch

The shared route still supplies the ordinary compact guide index, which tells
the model to use `cortex_context.read_capability`. That tool is absent here.
This is an open P0 item in [`context-plan.md`](context-plan.md); the bounded
options are a guide-only profile or backend-specific guidance that omits the
claim.

## Read before editing

- `lib/engines/meta.ts`
- `lib/meta-model-api/muse-code-turn.ts`
- `lib/meta-model-api/muse-code-pool.ts`
- `lib/meta-model-api/muse-code-projection.ts`
- `lib/meta-model-api/muse-code-host.ts`
- `lib/meta-model-api/access-mode.ts`

## Verify

Exercise new/resume, model change, Stop, projection repair, Computer opt-in and
MCP config reload. A fixture is not proof of subscription billing/login or a
real Muse capability read.
