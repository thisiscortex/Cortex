# Legacy-to-v2 migration plan

Status: **Core migration complete**. Runtime/platform evidence continues under
the owning feature verification gates.

## Phase 1 — baseline and structure — complete

- Generate a reproducible every-file and every-route inventory.
- Record concrete legacy gaps and duplicate content.
- Establish the v2 size, ownership and generated-inventory rules.
- Create feature and provider routing pages.
- Document the actual provider-context path and a parity plan.

Exit gate met: file/route audit and link/size verification pass.

## Phase 2 — feature extraction — complete

For each row in `AGENTS.md`:

1. read the current implementation owner and focused verifier;
2. create or complete one bounded feature file;
3. move only current facts from the relevant legacy sections;
4. link shared architecture/provider/state contracts instead of copying them;
5. mark unproven platform/runtime claims explicitly;
6. record the v2 path beside that `AGENTS.md` routing row.

Exit gate met: task routing uses V2; hand-written files remain below 250 lines.
All 25 legacy Markdown files are preserved in 688 lossless chunks of at most
200 lines, so detail was not discarded during semantic extraction.

## Phase 3 — executable drift checks — complete

- Make the audit fail on a newly unmapped API route.
- Add a feature-owner manifest for runtime directories and routes.
- Validate local Markdown links and source paths.
- Add the provider matrix plus focused system-prompt/capability-context tests;
  full backend parity remains in
  [`../providers/context-plan.md`](../providers/context-plan.md).
- Generate MCP/tool, IPC and environment inventories and route their source
  files to owning V2 cards; semantic parity remains an owner verification gate.

Exit gate met locally: every code file and route has an owner; stale hashes,
missing owners, broken links, oversized hand-written docs, changed legacy bytes,
incomplete/unindexed feature/provider cards, broad-owner route regressions or
missing provider rows fail `scripts/verify-docs-v2.mjs`.

## Phase 4 — live acceptance — continuous per feature

Run disposable real Cortex turns for all seven local engines and both Meta
backends. Capture only bounded, secret-free context/tool receipts. Prove new and
resumed turns, per-surface exclusions, opt-in MCPs, Stop and current guidance.

Documentation authority does not convert static evidence into runtime proof.
Every matrix cell must carry real-runtime evidence or remain explicitly
blocked/unproven before its provider capability is claimed as qualified.

## Phase 5 — switch authority — complete

- `AGENTS.md` and `CONTRIBUTING.md` route maintained work to V2.
- Legacy omnibus files have migration banners and remain intact for compatibility.
- Their complete bytes are also split/checksummed under `reference/legacy/`.
- Keep release and specialized external-app playbooks separate when they are
  already appropriately scoped.

Exit gate met by the routing, owner and link verifiers.

## What not to do

- Do not delete `docs/` in the same change that introduces v2.
- Do not claim a plan or fixture is shipped behavior.
- Do not copy generated route/path lists into hand-written pages.
- Do not flatten Meta API and Muse subscription into one context contract.
- Do not use file count as proof of semantic correctness.
