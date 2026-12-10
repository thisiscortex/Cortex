# Audit findings

Initial baseline: commit `2d09a727a8407b80c0ca925e0ef00add87cc2c05`,
2026-12-02. Counts below are refreshed for the 2026-12-09 merge of
`origin/main`; generated JSON remains authoritative.

## What is good in the current docs

- The legacy set distinguishes runtime code from historical plans.
- `AGENTS.md` has strong task routing and verification requirements.
- Provider/state/trust-boundary prose contains many important invariants that
  should be preserved.
- Route, Electron, MCP and provider contracts are documented in substantial
  detail.

V2 keeps those facts; it changes ownership and retrieval granularity.

## Keep, add, remove

| Legacy area | Keep | Missing / needs work | Redundant / should leave the hot path |
| --- | --- | --- | --- |
| `FEATURES.md` | Shipped behavior and explicit non-features | One owner per small capability; current source/verification links | 28-section omnibus and feature facts repeated in architecture/interfaces |
| `ARCHITECTURE.md` | Process, trust and ownership invariants | Separate turn, state, runtime and trust contracts | Feature walkthroughs, product histories and duplicated runtime-mode prose |
| `PROVIDERS.md` | Provider-native storage/transport/limits | Backend-specific context matrix, especially both Meta modes | Shared feature prose and claims that collapse all seven engines |
| `INTERFACES.md` | Stable payload/event/IPC semantics | Generated exact route/method inventory and route-owner links | Manual global route list, repeated automation blocks, long product narratives |
| `DATA_AND_STATE.md` | Root ownership, secrets, migration rules | Small feature stores linked from each owner | Per-feature implementation detail repeated elsewhere |
| `CODEBASE_MAP.md` | Task-to-owner routing | Generated exhaustive file inventory plus coarse directory ownership | Promise that every path is hand-maintained in prose |
| `DEVELOPMENT.md`, `RELEASE.md`, specialized playbooks | Focused operational procedures | Links from owning v2 feature cards | Do not merge them into a new omnibus file |

Historical decisions, benchmark output and partially implemented plans are useful
evidence, but they are extra for normal task context. Keep them under `plans/`
or audits and link only when a current limitation depends on them.

## Structural problems

The six largest legacy omnibus files now total 27,261 lines. They remain too
large for targeted human or model use:

| File | Lines | Largest H2 section |
| --- | ---: | ---: |
| `docs/FEATURES.md` | 8,112 | Multiple feature families in one file |
| `docs/INTERFACES.md` | 6,900 | Routes, IPC and product protocols together |
| `docs/ARCHITECTURE.md` | 4,353 | Cross-layer and product narratives together |
| `docs/PROVIDERS.md` | 3,249 | Provider and product bridges together |
| `docs/DATA_AND_STATE.md` | 2,963 | Global roots and feature stores together |
| `docs/CODEBASE_MAP.md` | 1,684 | Hand-maintained file inventory |

Feature, architecture, interface, state and file ownership are repeated across
files. Updating one behavior therefore requires finding several distant prose
blocks, and duplicated sections can diverge.

## Coverage claims are not mechanically true

`docs/README.md` says `CODEBASE_MAP.md` names every tracked source path and
`INTERFACES.md` has an exact route/method inventory. Against the current tree:

- 5,412 repository files were scanned. Exact line and byte totals are regenerated
  in `generated/summary.json` rather than copied here, which avoids a
  self-referential count changing when this sentence does.
- 3,164 non-test implementation/build/sidecar files were classified.
- Only 1,233 of those files appear by exact path in the six legacy core docs;
  1,931 do not.
- All 396 API route files export a detectable HTTP method.
- 39 routes have no exact route text anywhere in the six core docs.

These numbers do not say all 1,931 files need individual prose. They show that
the stated exact-path anchor cannot currently be used as a drift guarantee.

## Concrete drift and duplication

- `docs/INTERFACES.md` contains the Codex/Meta automation and
  Claude/Local/Antigravity/Grok automation paragraphs twice (around lines
  5,772–5,793 and 5,811–5,832).
- `docs/PROVIDERS.md` repeats one Grok/Kimi ACP event bullet.
- Exact-looking legacy references include removed or moved Core paths such as
  `app/builder-assistant/page.tsx`, `lib/project-directory.ts`,
  `lib/accountant-agent-context.ts` and
  `electron/cortex-builder-assistant-main.js`. Some other reported paths are
  examples or external-app paths; the audit deliberately does not auto-delete
  them.
- The route gap list includes current Memory, OpenBot, session fork/merge,
  Builder and Local Concierge endpoints. See
  [`generated/legacy-gaps.md`](generated/legacy-gaps.md).

## Provider-context finding

The route-level context assembly is mostly shared, but delivery strength and
tool parity differ by provider. Existing docs explain pieces of this across
architecture/provider/interface files; there is no single executable matrix.

Most important gaps:

- the focused system-prompt verifier directly proves Claude, Codex and Grok
  CLI, but not Local, Meta API, Muse subscription, Antigravity, Grok ACP or Kimi;
- Antigravity has no native system-instruction channel and places stable Cortex
  guidance inside hidden user-role runtime memory;
- Muse subscription concatenates `systemPrompt` and the user prompt into one
  MSP text item;
- Meta has two materially different backends under one `EngineKind`;
- native automation/MCP availability is not identical across all seven engines;
- docs sometimes say “all seven” where the implementation has explicit
  subscription or surface exceptions.

The exact current matrix and the implementation plan are in
[`../providers/context-matrix.md`](../providers/context-matrix.md) and
[`../providers/context-plan.md`](../providers/context-plan.md).

## Decision

Do not use the mechanical legacy split as the maintained documentation. V2 uses
feature cards with one owner, links to shared contracts, generated inventories
for exhaustive lists and an explicit provider-context matrix. The original
legacy files and their lossless chunks remain compatibility/history references;
open live acceptance belongs to each feature and does not revoke V2 authority.
