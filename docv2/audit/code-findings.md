# Code audit findings

Baseline: merged workspace on 2026-12-10. Generated evidence is under
`docv2/audit/generated/code/`.

## Complete mechanical read

The code audit read and hashed every recognized code file, including runtime,
tests, fixtures, scripts, native sources and product/add-on code:

| Evidence | Count |
| --- | ---: |
| Code/style/template files | 4,027 |
| Code/style/template lines | 700,760 |
| Tests/fixtures | 769 |
| API route files with methods | 396 |
| Static declarations/selectors | 113,504 |
| Explicit JS/TS exports | 10,919 |
| Resolved local import edges | 11,803 |
| Unresolved local import strings | 81 |
| Literal IPC channel occurrences | 627 |
| `process.env` variable names | 672 |
| MCP/tool-name candidates | 406 |
| Code files without a documentation owner | 0 |

Every row, hash and owner is in `generated/code/files.tsv`. Route owners are in
`generated/code/route-owners.md`; IPC/env/tool evidence has separate generated
indexes.

## What required documentation changes

- The old exact-path coverage claim was false; V2 now generates file evidence
  and keeps hand-written docs at feature ownership level.
- All 396 API routes resolve through `docv2/source/owners.json`; the exact
  legacy-document gap count is regenerated in `audit/generated/legacy-gaps.md`.
- Provider context is not uniform despite shared route assembly. Kimi resume and
  Muse guide-reader mismatches are P0 work, not hidden by “all seven” prose.
- Product/provider source under `scripts/`, `electron/`, `native/`, `packages/`
  and add-ons needs its feature owner; it is not only a React/Next codebase.
- Tests and fixtures are evidence for the owning feature, not product truth.

## Hotspots

The largest coordinators remain pressure points and must be searched by symbol:

- `electron/internal-browser-main.js` — browser, extension, wallet and bridge;
- `components/SessionsApp.tsx` — workspace composition across many features;
- `electron/main.js` — native controller composition;
- `lib/engines/codex-app-server.ts` — transport, context, MCP and lifecycle;
- `lib/voice/codex-realtime-session.ts` — speech/executor orchestration;
- session routes — turn assembly plus lifecycle integrations.

V2 routes their responsibilities to multiple small feature files rather than
pretending a coordinator is one subsystem.

## Static-analysis limits reviewed

The 81 unresolved local import strings are dominated by deliberately partial
Comp CRM overlay source, generated transcript-worker modules, copied Electron
fixture layouts and verifier strings resolved in temporary trees. They are
listed, not silently dropped. Static extraction also cannot prove dynamic IPC/
tool names or runtime reachability; those remain owner/verifier/live gates.

The registry uses 810 generic fallbacks for shared UI/core/Electron/test/style
infrastructure. Fallback means “shared owner”, not unread: every file is hashed
and its declarations/imports are inventoried. A new API route cannot use that
fallback; every first route segment requires an explicit feature owner.

## Runtime evidence remains separate

Reading all code does not prove provider accounts, native permissions, signed
packages, physical calls, Windows hardware or external services. Those claims
remain labelled and gated by `docv2/verification/README.md`.
