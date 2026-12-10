# @cortex/chat-markdown

Cortex chat Markdown pipeline: Streamdown rendering, remark plugins
(GFM, breaks, issue links, visualize directive, slash commands),
streaming block splitting and repair, lowlight code highlight, tables,
and copy controls. ChatGPT reply markup stays host-side
(`components/markdown/chatgpt/` + `lib/chatgpt-markup/`).

## Source of truth

The Cortex monorepo is the source of truth. This package is published by
subtree split (see `scripts/release-chat-markdown.sh`), mirroring
`@cortex/app-sdk`. Cortex consumes the released tag through a git URL;
bumping the tag plus `bun install` is the whole update flow.

```json
"@cortex/chat-markdown": "git+https://github.com/thisiscortex/cortex-chat-markdown.git#semver:^1.0.0"
```

A published version is immutable: never move a tag, always cut a new
minor/patch release and bump the consumer.

## Boundary

The package never imports host code. Everything host-specific arrives
through `ChatMarkdownSlots`:

- `renderFence` — custom fences (Cortex renders mermaid here)
- `renderLink` / `renderInlineCode` — file targets, previews, downloads
- `renderVisualize` — visualize directive body
- `labels` — translated UI strings (English defaults ship in the package)
- `writeText` — clipboard writer (defaults to the web clipboard API)

`components/markdown/` in the monorepo is the Cortex adapter: it binds
translated labels, the Electron-aware clipboard, file targets, mermaid,
visualize, and GPT sidechat widgets, then re-exports stable paths so
existing importers keep working.

## Code blocks, Claude-style

Fences render a language header, a gutter with line numbers starting at
`startLine` (CSS counters, so copy and text selection stay clean), a
`diff` mode for unified hunks, and a wrap/truncate toggle. Past the
highlight budget (2000 lines or 200k chars) the block stays plain with a
`highlightPaused` notice, mirroring Claude Code. No parser swap: the
remark pipeline is unchanged.

Unrenderable images keep their alt/title text (else the bare URL), and a
codespan that is exactly one http(s) URL becomes a link — both match
Claude Code's terminal renderer, adapted for the browser.

`owner/repo#123` refs linkify to the GitHub issue (Claude resolves the
session remote; the host-free default is github.com). Nested ordered lists
use depth markers `1./a./i.` via CSS, and table headers carry
`scope="col"` — the web counterpart of Claude's linearized
screen-reader tables.

## Worker-safe entries

`@cortex/chat-markdown/highlight` exposes the tokenizer without pulling
React or Streamdown, for syntax workers. Keep worker entries `.ts`:
Bun 1.3 does not resolve package subpath exports that point at `.tsx`.

## Verify

- `bun test packages/chat-markdown/src/` — host-free rendering contract
- `bun test components/markdown/cortexMarkdown.test.tsx` — Cortex slots
- `bun run verify:chat-markdown` — unit tests plus the Electron
  streaming/parity renderer (p95 budget included)
- `bun run verify:chat-markdown:surfaces` — popup/reasoning/sub-agent
