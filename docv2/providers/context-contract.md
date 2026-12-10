# Provider context contract

This file owns the context layers for ordinary typed local sessions. Realtime
voice, messenger workers, Council/delegation and product-owned agent bridges are
separate callers and must declare which layers they reuse.

## Layer order

The two session routes assemble stable guidance in this order:

1. route/body `systemPrompt` supplied by the Cortex surface;
2. workspace-specific OpenMontage or OpenBot hints;
3. voice guidance for local voice turns;
4. Chrome DevTools target guidance when installed;
5. fork bootstrap marker;
6. Ponytail mode;
7. resolved workspace path and default-target rule;
8. installed-app authoring guidance when the user asks to build an app;
9. Builder or Local Concierge guidance when enabled;
10. compact Cortex capability core and guide index;
11. explicitly invoked guide body or Council hint;
12. current Brain/perspective and response style for eligible typed turns.

The result becomes `RunTurnInput.systemPrompt`. It belongs in a provider-native
system/developer/rules channel when one exists.

## Per-turn prompt context

The visible user message remains the authority for the request. The routes add
separate hidden blocks around it:

- host-authored surface context, currently Chat HUD;
- untrusted runtime memory: browser selection/page context, recalled long-term
  memory and bounded fork bootstrap content;
- staged attachment paths.

`lib/browser-memory.ts` and `lib/surface-context.ts` own markers and stripping.
Hidden context must not appear in titles, transcript rows or exports. It stays a
user-trust-tier item even when a transport can inject it separately.

## Capability guidance versus capability authority

The compact index says what guides exist; it does not create a tool. Detailed
guides are read through the allowlisted `list_capabilities` and
`read_capability` tools on `cortex_context`. Live action authority comes from
actual callable tools, especially the surface-scoped `cortex` MCP and its
`capability_snapshot`.

Do not describe the whole `cortex_context` server as read-only. Its guide tools
are read-only, but the same process also exposes `memory_search`,
`memory_write` and `memory_forget`. A route-scoped turn id or validated process
lease can additionally expose `ask_user_question`. Provider documentation must
state the actual tool set and predicates, not infer authority from the server
name.

The following are distinct and must not be conflated:

- guide advertised in stable guidance;
- guide body readable through `cortex_context`;
- MCP/tool present in the provider process;
- exact tools enabled on that MCP for this turn;
- host capability valid for this session/turn;
- user approval or durable product authority for a mutation.

If a backend lacks `cortex_context`, it must not be told to call
`read_capability`. If a tool is absent, prose must not claim it is available.

## Current shared capability inputs

The session routes may pass:

- Computer Control and a signed session identity;
- Obsidian opt-in;
- installed session App MCP ids;
- CRM and Local Concierge turn capabilities;
- Builder product scope;
- Cortex surface/origin/session/approval identity;
- iOS and Android emulator capabilities;
- permission mode, model, reasoning, Stop and steering callbacks.

Each engine decides how those become native MCP configuration. Ignored fields
are unsupported behavior, not successful context delivery.

## Sources

- `app/api/session/new/route.ts`
- `app/api/session/[slug]/[sessionId]/route.ts`
- `lib/engines/types.ts`
- `lib/browser-memory.ts`
- `lib/surface-context.ts`
- `lib/cortex-skills/registry.ts`
- `lib/cortex-context-mcp.ts`
- `lib/cortex-mcp.ts`
- `lib/workspace-system-prompt.ts`
