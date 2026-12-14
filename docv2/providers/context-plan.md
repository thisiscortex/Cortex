# Provider context completion plan

Status: **Plan**. This file does not claim the gaps are fixed.

## Goal

Every backend must receive the context it is told exists, at the correct trust
tier, on both new and resumed turns. Unsupported capabilities must be omitted
from guidance rather than implied.

## P0 — executable context receipts

Extend `scripts/verify-system-prompt-routing.ts` or split it into bounded backend
fixtures that assert, for every backend:

- new and resumed stable-guidance delivery;
- current guidance replaces/augments prior guidance as intended;
- visible user text is unchanged;
- hidden runtime blocks stay user trust tier and are stripped from readback;
- expected MCP names are attached and unexpected names are absent;
- Builder, Chat HUD, voice and messenger exclusions are preserved.

Cover Meta API and Muse subscription separately. Cover Grok CLI and Grok ACP
separately. A green generic `Engine` test is not enough.

## P0 — Kimi resumed guidance

Change the Kimi ACP path so every turn receives current stable Cortex guidance,
not only `session/new`.

Preferred smallest path:

1. keep `displayText`/provider transcript equal to the visible user message;
2. use a native ACP system/rules field if the installed Kimi protocol exposes
   one on `session/prompt`;
3. otherwise prefix the host-authored `<system-reminder>` on every prompt and
   add sanitizer/readback tests;
4. prove Brain/response-style/Ponytail changes on an existing session.

Do not rewrite the provider's retained history or silently start a new session.

## P0 — Muse guide/tool consistency — done

Implemented both bounded options together:

- `scripts/cortex-context-mcp/server.mjs` honors `CORTEX_CONTEXT_GUIDE_ONLY`
  and exposes `list_capabilities`/`read_capability` only;
- `lib/cortex-context-mcp.ts` builds that profile without question routing
  and without the `memory` guide (`cortexContextGuideOnlyMcpSpawnSpec`);
- `lib/meta-model-api/muse-code-turn.ts` attaches it to interactive Muse
  sessions alongside the management-only `cortex` MCP;
- the session routes render a Muse-specific core/index
  (`CortexContextBackend='muse-subscription'`, chosen via
  `metaTurnUsesMuseCode`) that discloses `capability_snapshot` as absent and
  omits action-MCP tool instructions, the `memory` and installed-app guides,
  the council hint, and the Concierge and Chrome DevTools prompts.

The unfiltered context server was not attached, and the management-only
`cortex` MCP was not widened. Guide reads, memory mutation, questions and
action access remain separate. Covered by
`verify:cortex-capability-context`; live-provider new/resume proof is still
owed per [Live acceptance](#live-acceptance).

## P1 — capability parity decisions

- Wire `nativeAutomationMcpSpawnSpec` into Kimi's existing ACP MCP list, or mark
  scheduled-task tools intentionally unsupported in both prompt and UI.
- Decide whether interactive Muse should receive installed App MCPs, Obsidian
  or automation. Add them only with session/turn binding and live provider
  proof; otherwise filter their guidance.
- (Done for guidance rendering via `CortexContextBackend` + `metaTurnUsesMuseCode`;
  still owed for any other `EngineKind`-only context branch.) Add an explicit
  backend capability profile for Meta API versus Muse instead of branching
  only on `EngineKind` where context is rendered.
- Audit voice, delegation, Council, error-fix and messenger callers against the
  same profile; they must not inherit ordinary-chat claims accidentally.

## P1 — drift prevention

Generate a small context receipt in tests from the real engine assembly:

```text
backend + surface + new/resume
  -> stable delivery channel
  -> hidden delivery channel
  -> MCP server names
  -> exact enabled tool names and predicates
  -> guide names advertised
```

Fail when a guide is advertised without its reader or when a tool server is
attached without its documented predicate. Keep secrets and capability values
out of the receipt.

## Live acceptance

For each backend, use a disposable project/session and ask a natural-language
case that requires one guide and one live capability. Verify visible transcript,
provider-native retained state, MCP startup and disk/process cleanup. Repeat on
a resumed turn after changing response style or Ponytail.

Required matrix: Claude, Codex, Meta API, Muse subscription, Local,
Antigravity, Grok ACP and Kimi. Packaged Electron/native claims remain separate
from dev runs.

## Done means

- no red cell remains in [`context-matrix.md`](context-matrix.md) without an
  explicit intentional-unsupported note;
- all backend fixtures pass;
- real-provider new/resume evidence exists or is marked blocked;
- the compact guidance never names a missing reader/tool;
- the legacy “all seven” prose is corrected to match the verified matrix.
