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

## P0 — Muse guide/tool consistency

The standard Cortex core advertises `cortex_context.read_capability`. Choose one
of these explicit contracts and test it:

- preferred: add a guide-only `cortex_context` profile exposing only
  `list_capabilities` and `read_capability`, then attach that bounded profile to
  interactive Muse sessions; or
- if Muse cannot safely host it: render a Muse-specific capability core that
  omits every unavailable guide/tool claim.

Do not attach the current unfiltered context server merely to obtain guide
reads: it also carries `memory_write` and `memory_forget`, and question routing
can be enabled by additional credentials. Do not turn the current
management-only `cortex` MCP into broad action authority as a side effect.
Guide reads, memory mutation, questions and action access remain separate.

## P1 — capability parity decisions

- Wire `nativeAutomationMcpSpawnSpec` into Kimi's existing ACP MCP list, or mark
  scheduled-task tools intentionally unsupported in both prompt and UI.
- Decide whether interactive Muse should receive installed App MCPs, Obsidian
  or automation. Add them only with session/turn binding and live provider
  proof; otherwise filter their guidance.
- Add an explicit backend capability profile for Meta API versus Muse instead
  of branching only on `EngineKind` where context is rendered.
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
