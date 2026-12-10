Build an interactive architecture map of this codebase with `archmap`.

You do not draw the map. You write **one JSON file** — the semantic layer — and a
CLI checks it against a parsed index of the real code before rendering. Anything
you invent is rejected with a specific reason, so guessing costs you a round
trip and gains you nothing.

## The loop

```bash
archmap scan --since <git-ref> [--filter <dir>]   # 1. facts
# 2. read .archmap/facts.json, write .archmap/ir.json
archmap verify                                     # 3. gate
archmap build                                      # 4. render to .archmap/map.html
```

Repeat steps 2–3 until `verify` exits 0. Then build, and tell the user the path.

Everything is relative to the current working directory, so this works on any
repo. If `archmap` is not on PATH, run `node <clone>/archmap/cli.mjs` instead, or
`-C <dir>` to point at a project other than the one you are sitting in.

Pick the scan scope from what the user asked for. A whole repo of more than
~400 source files makes an unreadable map — use `--filter` on the subsystem they
care about and say that you scoped it. Use `--since` whenever they mention a
branch, a release, or "what changed"; it is what puts CHANGED and IMPACTED
badges on the map.

## What facts.json gives you

Read it, do not re-derive it. It is the output of a real parser.

| Field | Use it for |
| --- | --- |
| `files[]` | The only paths that exist. Every path you write must be one of these. |
| `symbols[]` | Exported symbols per file. The only valid `entrypoints`. |
| `edges[]` | Real cross-file `imports`/`calls`/`references`, with weights. The only backing for an edge you draw. |
| `directories[]` | Directory rollup — read this first to plan your groups. |
| `hubs[]` | The most depended-upon files. A map that omits these is wrong. |
| `tests` | Which test files cover which source file. The renderer attaches these itself. |
| `diff` | Changed and impacted files. The renderer badges these itself. |

Read source files only when a name is genuinely ambiguous and the answer changes
how you group or describe something. Start from `hubs` and `directories`, and
read the top of the two or three files you are least sure about. Do not read
every file — the index already told you the structure; you are supplying meaning.

## What you write: .archmap/ir.json

Schema: `archmap/schema/architecture.schema.json`. Shape:

```jsonc
{
  "schema": "archmap/architecture@1",
  "title": "<system>, as a person would name it",
  "groups": [{ "id": "trust-gates", "title": "Trust gates", "order": 3 }],
  "nodes": [{
    "id": "schema-contract",
    "title": "Schema contract",
    "group": "trust-gates",
    "kind": "validation",
    "description": "What this module is responsible for, in one or two sentences.",
    "files": ["src/schema/index.ts"],
    "entrypoints": ["validateDiagram"],
    "constraints": ["An invariant a future change must not break."]
  }],
  "edges": [{ "from": "renderer", "to": "schema-contract", "kind": "calls", "label": "validates" }],
  "flows": [{ "id": "validated-delivery", "title": "Validated delivery",
              "steps": ["cli", "renderer", "schema-contract"] }]
}
```

### Sizing

- **3–7 groups.** They are vertical lanes, ordered left to right along the
  direction work flows: entry on the left, external dependencies on the right.
- **10–30 nodes**, each covering **1–5 files**. One node per directory is too
  coarse to be useful; one node per file is a file tree, not a map.
- Every indexed file should belong to exactly one node. `verify` fails below 60%
  coverage.

### Naming

Name a group after the **role it plays**, not the folder it lives in: "Trust
gates", "Render pipeline", "Browser artifact" — not "lib", "utils", "src/core".
The point of the map is to say something the directory listing does not.

A description says what the module is responsible for. "Loads JSON, runs
cross-mode gates, and writes one standalone HTML artifact" is useful. "Handles
rendering logic" is not — it could describe anything.

Constraints are the most valuable field and the easiest to skip. They are the
invariants someone would break next month: a lease that must be released, a
budget that must not be exceeded, an ordering that must hold. Take them from
comments and guard clauses you actually read.

### Edges

Draw an edge only when `facts.edges` contains a real relationship between a file
of the source node and a file of the target node. Keep the ones that explain the
system — usually 1.5–2 edges per node. A map with every real edge drawn is a
hairball.

If two modules genuinely interact through something static analysis cannot see —
config, IPC, HTTP, a registry loaded at runtime — say so explicitly:

```json
{ "from": "host", "to": "worker", "kind": "calls", "inferred": true,
  "evidence": "host spawns the worker binary named in config/worker.json" }
```

Inferred edges render dashed and dimmed. This is the honest option, not the
escape hatch: an `inferred` edge with vague evidence is worse than no edge.

### Flows

2–5 end-to-end paths a reader can follow, named for what happens ("Spoken
answer", "Validated delivery"). Steps are node ids in order. Prefer consecutive
steps that have a real edge between them — the renderer highlights those.

## When verify fails

Every error names the rule, the location, and the fix. Apply it literally.

- `invented-file` — the path is not in the index. Do not guess a path from a
  module name; copy one from `facts.files`, or drop the claim.
- `invented-symbol` — the error lists the real exported symbols for that node.
  Pick from them.
- `invented-edge` — either delete the edge, or mark it `inferred` **and** write
  evidence you can point at.
- `duplicate-file` — two nodes claim one file. Decide which one owns it.
- `low-coverage` — either add modules for the uncovered directories the error
  names, or narrow the scan with `--filter` and say so.

Do not weaken the gate to make it pass. `--min-coverage` exists for deliberately
partial maps, not for hiding an incomplete one.

If `scan` reports `source: fallback`, the repo has no CodeGraph index: only
relative imports were resolved and there are no call edges. Say so when you
report back, and keep the map coarser — the gate is weaker than usual because
the facts are.

## Reporting back

Tell the user the absolute output path to `map.html` in backticks, the scope you scanned, the coverage percentage,
and — if you used `--since` — how many modules came back changed. If you marked
any edge `inferred`, say which ones and why. That is the part of the map you are
asking them to take on trust.
