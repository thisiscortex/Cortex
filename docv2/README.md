# Cortex documentation v2

`docv2/` is the maintained, code-backed, feature-sized documentation set. It is
designed so an engineer or model can load one bounded topic without reading a
multi-thousand-line omnibus file.

Runtime code remains the source of truth. `docs/` is a compatibility reference;
its full Markdown content is preserved as checksum-verified chunks under
[`reference/legacy/`](reference/legacy/README.md). Specialized release/new-app
playbooks stay active where V2 links them. Never treat a plan or generated
inventory as proof that a feature shipped.

Status: the core legacy-to-V2 migration and authority switch are complete.
Runtime/platform qualification remains feature-specific and is reported without
promotion in [`verification/status.md`](verification/status.md) and
[`verification/fix-plan.md`](verification/fix-plan.md).

## Read only what the task needs

1. Start with this page.
2. Pick one feature from [`features/README.md`](features/README.md).
3. For a provider turn, also read [`providers/README.md`](providers/README.md),
   that provider's file, and [`providers/context-contract.md`](providers/context-contract.md).
4. For a process or trust-boundary change, use
   [`architecture/README.md`](architecture/README.md).
5. For an HTTP change, use the generated
   [`audit/generated/http-routes.md`](audit/generated/http-routes.md) plus the
   owning feature file. The route source remains authoritative for payloads and
   status codes.
6. Use [`verification/README.md`](verification/README.md) before claiming done.

## V2 layout

| Directory | Owns | Normal reader |
| --- | --- | --- |
| `architecture/` | Processes, runtime modes, turn flow, trust and state boundaries | Read only for cross-feature work |
| `providers/` | One local engine/source per file and the context-delivery contract | Provider and agent-context work |
| `features/` | One user-visible or operational capability per file | Default entry point |
| `verification/` | Acceptance order and focused checks | Before implementation handoff |
| `audit/` | Scope, legacy comparison, gaps and migration plan | Documentation maintainers |
| `audit/generated/` | Reproducible file/route evidence | Tools; not normal prompt context |
| [`source/`](source/README.md) | Coarse directory-to-feature ownership | When locating an implementation owner |
| [`reference/legacy/`](reference/legacy/README.md) | Lossless, checksum-verified split of every legacy Markdown line | Detail fallback and migration proof |

## Document contract

Every hand-written feature/provider file should answer only these questions:

- What is the shipped behavior and what is explicitly not supported?
- Which runtime owner and trust boundary implement it?
- Which state and interfaces does it own?
- Which exact source paths should be read before editing?
- What is the smallest meaningful verification?

Facts and future work do not share a section. A file marked **Plan** describes
work not yet shipped. Generated files are replaced by their generator and are
never edited manually.

## Size rules

- Target: 40–160 lines per hand-written file.
- Hard review trigger: 250 lines. Split by behavior, not by arbitrary page count.
- A feature may link to architecture/provider contracts; it must not copy them.
- Inventories are generated. Do not maintain route, path or file lists twice.
- Historical investigation stays under `plans/` and is linked only when it
  explains a current limitation or an unproven acceptance gate.

## Audit baseline

The V2 audit scans every Git-tracked and non-ignored workspace file. Separate
code evidence reads/hashes every recognized source file and extracts route,
import/export, IPC, environment and tool-name evidence. The legacy splitter
proves every source Markdown byte can be reconstructed.

See [`audit/README.md`](audit/README.md) for scope and limitations and
[`audit/findings.md`](audit/findings.md) for the actionable result.
