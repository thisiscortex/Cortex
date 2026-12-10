# archmap

An interactive code map that a model writes but cannot fake.

The structure — which files exist, which symbols they export, which module calls
which — comes from a parsed index, never from the model. The model supplies only
the part a parser cannot: how to group the code, what to call each group, what
each module is responsible for, and which end-to-end flows are worth following.

Between the two sits `verify`, which rejects any path, symbol or relationship
that is not in the index. A map that names a module that does not exist does not
render.

## Use

```bash
node archmap/install-instructions.mjs     # once
```

That puts an `archmap` command on PATH and installs the agent instructions for
every engine: Claude, Codex and local get a native `SKILL.md`; Antigravity, Grok
and Kimi get a pointer block in `AGENTS.md`. Add `--project <dir>` to write that
block into a different repo, `--dry-run` to see where everything would land.

Then, from any repo:

```bash
archmap scan --since main --filter lib/voice   # facts
archmap verify                                  # gate
archmap build                                   # render to .archmap/map.html
```

Open the HTML in any browser. It is one self-contained file — no server, no
network, no dependencies.

Everything resolves against the current working directory, so a session opened
on any project maps that project. `-C <dir>` points somewhere else.

## How it fits together

```
codegraph index ─┐
                 ├─> facts.json ─> [ model writes ir.json ] ─> verify ─> map.html
regex fallback ──┘        ▲                                      │
                          └──────────── errors name the fix ─────┘
```

- `lib/facts-codegraph.mjs` — reads `.codegraph/codegraph.db` through
  `node:sqlite`, rolling symbol-level edges up to file level.
- `lib/facts-fallback.mjs` — for repos with no index: resolves relative imports
  and top-level exports with regexes. Coarser, still deterministic.
- `lib/git-diff.mjs` — changed files for a git ref, plus blast radius walked
  backwards through the dependency edges.
- `lib/verify.mjs` — the gate. Six rules: invented files, invented symbols,
  invented edges, duplicate ownership, unknown node ids, and a coverage floor.
- `lib/render.mjs` + `assets/template.html` — the standalone viewer. Diff
  badges, related tests and evidence lines are derived here from the facts, not
  copied from the IR.

## Scope

`--filter <dir>` limits which files appear on the map, but tests and blast
radius still see the whole repo — a map of `lib/voice` still knows that
`scripts/verify-realtime-voice.ts` covers it.

Whole-repo maps above a few hundred source files are unreadable. Map a subsystem.
