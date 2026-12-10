---
name: claude-render-watch
description: Re-check a new Claude Code release for chat-rendering changes and port them into Cortex chat-markdown.
---

# Claude Render Watch

On demand: given an installed Claude Code version, find what changed in how
it renders chat (assistant markdown), and port each new case into
`packages/chat-markdown` (plus `components/markdown` for host-only
behavior), test-first, leaving changes uncommitted.

## Prerequisites

- REA CLI on PATH under Node 22: `export PATH="/opt/homebrew/opt/node@22/bin:$PATH"`.
  Verify with `rea doctor`. Use the CLI — not the MCP server — for every
  heavy step: the full JS graph evidence is hundreds of MB and kills MCP stdio.
- Installed Claude Code versions live under
  `~/.local/share/claude/versions/<ver>` (one Mach-O `Bun`
  binary each, `__BUN` section holds the bundle).

## Step 1 — Extract this version's JS (never full-extract)

Full `extract-artifact` always fails: 3681 bytecode entries declare
overlapping slices of one shared region, so the logical total (~441 GB)
exceeds any disk. Only the JS contents are real (~70 MB). For version
`<ver>` into a scratch dir (outside the repo):

```sh
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"
W=/tmp/claude-render-<ver>; mkdir -p $W
rea inspect-artifact ~/.local/share/claude/versions/<ver> \
  --artifact-limits '{"expanded_bytes":9007199254740991}' \
  --evidence_output $W/inspect.json >/dev/null
```

Then carve content entries by their recorded offsets (entry
`$bunfs/root/cli` is the entry point):

```python
import json, os
d = json.load(open('$W/inspect.json'))
occ = d['records'][0]['normalized_result']['occurrences']
con = [o for o in occ if o.get('source_location')
       and (o['logical_path'].endswith('.js') or o['logical_path'] == '$bunfs/root/cli')]
print('entries:', len(con), 'MB:', round(sum(o.get('declared_size') or 0 for o in con) / 1e6, 1))
src = open(os.path.expanduser('~/.local/share/claude/versions/<ver>'), 'rb')
root = '$W/src'
for o in con:
    rel = o['logical_path'].split('$bunfs/root/')[-1] or 'cli'
    if '/' in rel or '..' in rel:
        continue
    if rel == 'cli':
        rel = 'cli.js'
    loc = o['source_location']
    src.seek(loc['offset'])
    data = src.read(loc['length'])
    if len(data) != loc['length']:
        print('SHORT', rel)
        continue
    open(os.path.join(root, rel), 'wb').write(data)
```

Sanity: `node --check $W/src/cli.js` must pass, `head -c 200` shows the
`// Version: <ver>` header. If fewer than ~100 `.js` files carve out, the
bundle layout changed under REA (known break: 2.1.340 uses a new `__BUN`
magic and REA 7.0.0 enumerates only ~158 doc entries). Fall back to
raw-binary probes — `strings -a <binary> | grep -c -F <marker>` for each
probe below — and compare survival against the previous version's binary.
Stack markers (marked, lowlight, budget sentence, streaming caches) prove
the pipeline was kept; missing dispatcher strings only prove the code is
packed differently, never a behavior change. If even the stack markers
are gone, stop and report the probe as blocked — do not invent parity.

## Step 2 — Locate this version's render pipeline (names are minified)

Never trust symbol names; they change every release. Follow markers:

1. `grep -l 'markdownTokens' $W/src/*.js` → chunks owning the render cache.
2. The hook returning `{markdownTokens, highlightedCode}` is the pipeline
   root. Find who calls it and which chunk exports it (check that chunk's
   `import ... from"/$bunfs/root/chunk-*.js"` lines).
3. From the caller, follow the token-render call into its origin chunk —
   that file holds the per-token dispatcher (a `switch`/case chain over
   marked token types). Confirm the lexer: `marked.lexer overflow`.

## Step 3 — Run the probes, diff against the baseline

All probes are counts plus one context sample. A probe that moves means a
render change; a brand-new token `case` is a new feature.

- Token cases: `case"blockquote"`, `case"code"`, `case"codespan"`,
  `case"em"`, `case"strong"`, `case"del"`, `case"heading"`, `case"hr"`,
  `case"image"`, `case"link"`, `case"list"`, `case"list_item"`,
  `case"paragraph"`, `case"space"`, `case"br"`, `case"text"`,
  `case"table"`, `case"escape"`, `case"html"`, `case"def"`.
- Budget notice: `Syntax highlighting stops here`.
- Streaming: `openFence`, `openTable`, `stablePrefix`, `gapAfterChunks`,
  `isLinkless`, `markdownTokens`, `highlightedCode`.
- Markers: roman-numeral table near `An(`, alpha helper (`fromCharCode(97`),
  task-list `[x]`/`[ ]`, table alignment (`center`/`right` pad logic),
  codespan `defanged`, issue-link `#(\d+)` + `/-/issues/`, heading style
  (`bold.italic.underline`), `mailto:`, `~~` strikethrough fallback.

Baseline (Claude Code 2.1.332, reversed 2026-12-09): marked lexer; all 20
token cases above; budget notice present
("Syntax highlighting stops here. This message has more code than is
highlighted at once."); all streaming markers present with windowed ANSI
strip; `markdownTokens`/`highlightedCode` Maps + `structuredDiff` WeakMap;
nested ordered markers 1./a./i. + task boxes; ASCII tables (min width 3,
left/center/right) with a screen-reader prose mode; codespan URLs
hyperlink, others stay literal; only `owner/repo#num` links (bare `#num`
does not); images fall back to alt/title text else bare URL; h1 is
bold+italic+underline; `del` falls back to `~~`; `hr` renders `---`;
mermaid ships for artifact-preview publishing, not terminal chat.

## Step 4 — Port each diff, test-first

For every new/changed probe, in this order:

1. Add a failing test in `packages/chat-markdown/src/markdown.test.tsx`
   (host-only behavior goes in
   `components/markdown/cortexMarkdown.test.tsx`). Web-adapt, don't mirror:
   terminal ANSI has no browser equivalent — translate (e.g. linearized
   screen-reader tables become `scope="col"` headers; depth markers become
   CSS list styles; OSC8 hyperlinks become anchors).
2. Implement in `packages/chat-markdown/src/` (slots first: new UI strings
   need a `ChatMarkdownLabels` entry with an English default; wire the three
   locale files and both adapters).
3. Run `bun run verify:chat-markdown` (unit suites must be 51+/51 green;
   the Electron p95 gate is environment-sensitive — report its number, do
   not chase it) and `bunx tsc --noEmit`.
4. Update `packages/chat-markdown/README.md` and `docs/FEATURES.md` in the
   same change. Leave everything uncommitted for review.

If a probe is unreadable (heavier minification, moved pipeline), stop and
report which probe failed and what replaced it — do not invent parity.
