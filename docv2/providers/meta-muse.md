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
- a guide-only `cortex_context` profile (`list_capabilities` and
  `read_capability` only — no memory mutation, no question routing), once per
  session binding;
- optional Computer Control, bound to the intended session identity.

They do not attach the full `cortex_context` server, full action MCP, App
MCPs, Obsidian or automation transport.

## Backend-specific guidance

The session routes render a Muse-specific capability core and guide index
(`CortexContextBackend='muse-subscription'`). It states the real inventory
(MCP management, guide reader, optional Computer Control), discloses
`capability_snapshot` as absent instead of claiming it, and omits the other
unavailable claims: no action-MCP tool instructions, no `memory` guide, no
installed-app guide line, no council hint, no Concierge prompt and no Chrome
DevTools target prompt. The advertised guide list on the MCP and the written
index use the same exclusion set, so every named guide is readable.
The guide-only server omits notification settings and memory instructions.
On resume, both Muse subscription turns and app-authored App Store events
exclude Concierge tools, even when the event text contains the word “call”.

This closed the former P0 in [`context-plan.md`](context-plan.md). Guide
bodies themselves may still describe action tools the backend lacks; the core
tells the model its callable inventory is authoritative and to say so instead
of calling a tool it does not have.

## Read before editing

- `lib/engines/meta.ts` (`metaTurnUsesMuseCode` mirrors turn routing for the routes)
- `lib/cortex-skills/registry.ts` (`CortexContextBackend`, `MUSE_SUBSCRIPTION_EXCLUDED_GUIDES`)
- `lib/cortex-context-mcp.ts` (`cortexContextGuideOnlyMcpSpawnSpec`)
- `scripts/cortex-context-mcp/server.mjs` (`CORTEX_CONTEXT_GUIDE_ONLY`)
- `lib/meta-model-api/muse-code-turn.ts`
- `lib/meta-model-api/muse-code-pool.ts`
- `lib/meta-model-api/muse-code-projection.ts`
- `lib/meta-model-api/muse-code-host.ts`
- `lib/meta-model-api/access-mode.ts`

## Verify

Exercise new/resume, model change, Stop, projection repair, Computer opt-in and
MCP config reload. A fixture is not proof of subscription billing/login or a
real Muse capability read.
