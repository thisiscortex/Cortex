### Codex inline visualization plugin

The optional curated `visualize` plugin emits standalone `visualize{…}` lines
referencing local HTML fragments. Cortex recognizes the convention only in
assistant Markdown, independently of provider. Its renderer reads the installed
kit from the canonical Codex home (`CODEX_HOME_DIR`), checks plugin integrity,
and uses a Cortex-owned fallback if the kit is unavailable or invalid. No OpenAI
kit assets are vendored.

Cortex registers fragments inside the user's home, the per-user temporary
directory, or `/tmp` (`lib/visualize/resolve.ts`). Codex's skill leaves the save
location to the model and a workspace-write sandbox often picks `/private/tmp`,
so `/tmp` is accepted for visualize only, and only for files the current user
owns because `/tmp` is world-writable; the general file-preview policy still
refuses it. For ordinary Codex turns (not Meta) where a visualize plugin is
installed, `lib/visualize/guidance.ts` appends a short developer-guidance
paragraph naming `<os.tmpdir()>/cortex-visualize/`. It rides the same
host-guidance channel as other guidance, so resumed turns pay its tokens through
`thread/inject_items`; `CORTEX_VISUALIZE_GUIDANCE=0` switches it off, and
fixtures that compare exact instructions set that. A rejected path shows
"Visualization unavailable: …" with the reason above the raw reference.
Codex emits the reference as an OpenAI content entity wrapped in private-use
markers (U+E200 `visualize` U+E202 `{json}` U+E201), not the bare form its skill
documents; `lib/visualize/parse.ts` accepts both. Before this, every real Codex
visualization showed as raw text whatever its path.

Brain Editor saves do not change provider selection or an in-flight turn. Exact
selected revisions now own their source evidence as well as profile Markdown;
retrieval uses revision-scoped bounded store reads and a content-keyed cache.
Cloning, renaming, avatar changes and rebuilding remain library operations. The
rebuild compiler receives an explicit bounded snapshot of selected saved sources
and creates a new Brain; it does not auto-select that result. Claude/Codex execution
support is unchanged.
