# Documentation audit

This audit answers three separate questions. Keeping them separate prevents a
file inventory from being mistaken for semantic proof.

## 1. Mechanical coverage

`node scripts/docs-v2-audit.mjs` reads every Git-tracked and untracked
non-ignored regular file except its own generated output. For each file it
records:

- path, byte size, text-line count and SHA-256;
- text/binary and purpose classification;
- whether the six legacy core docs contain its exact path;
- for `app/api/**/route.ts`, the route and exported HTTP methods.

Outputs:

- [`generated/summary.json`](generated/summary.json)
- [`generated/file-inventory.tsv`](generated/file-inventory.tsv)
- [`generated/http-routes.md`](generated/http-routes.md)
- [`generated/legacy-gaps.md`](generated/legacy-gaps.md)

`node scripts/docs-v2-code-audit.mjs` separately reads every code file and
extracts hashes, declarations/exports, local import edges, API methods, literal
Electron IPC channels, environment-variable uses and MCP/tool-name candidates.
It assigns every code file and route to an owner through
`docv2/source/owners.json`.

Code outputs:

- `generated/code/summary.json`
- `generated/code/files.tsv`
- `generated/code/owners.md`
- `generated/code/route-owners.md`
- `generated/code/ipc-channels.md`
- `generated/code/environment-variables.md`
- `generated/code/mcp-tool-candidates.md`

This is the literal every-file/every-text-line pass. Binary files are hashed and
classified rather than decoded as source. Static symbol/import extraction is a
semantic routing aid; dynamic calls still require reading the named owner.

## 2. Semantic feature review

Runtime source was grouped by owning feature and checked against the legacy
feature, architecture, provider, interface, state and code-map sections. The
result is routed through [`../features/README.md`](../features/README.md) and
the provider context review under [`../providers/`](../providers/).
The legacy section destination map is
[`legacy-to-v2-map.md`](legacy-to-v2-map.md).
Code-level conclusions are in [`code-findings.md`](code-findings.md).
The latest upstream integration is summarized in
[`main-merge-2026-12-09.md`](main-merge-2026-12-09.md).

A path mention is not enough to prove a correct document. Conversely, a missing
exact path can still have prose coverage. Exact-path gaps are therefore routing
signals that require semantic review, not automatic bug reports.

## 3. Runtime acceptance

Static review does not prove visible UI behavior, provider behavior, packaging,
native hardware, signed artifacts or external services. Those gates remain in
[`../verification/README.md`](../verification/README.md). This documentation
pass did not launch every product/provider/native path.

## Scope exclusions

- `node_modules`, `.git`, ignored build/cache/runtime state: not part of the
  scanned repository surface.
- External app-owned sibling repositories: referenced as external owners, not
  claimed as audited here.
- Binary semantics: inventory/hash only.
- Historical plans: scanned and classified, but never treated as shipped facts.
