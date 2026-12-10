### Resource-rich catalogs need a router

Caveman proves that its three `SKILL.md` files are registered, but its verifier
does not execute an adjacent resource through a real provider. The capability
reader returns Markdown only; relative `scripts/`, `references/`, and assets do
not become provider-native resources automatically.

For the larger Anthropic, Matt Pocock and Marketing Skills catalogs, the
production pattern is therefore one `surfaces.skills` router plus one read-only
installed-app MCP. The MCP searches an explicit catalog, loads an exact skill
with provenance and policy warnings, and reads contained resources with
traversal/symlink/size gates. Vendor scripts are never run by the app; a
provider may execute a reviewed script only through its normal approval path.
The tool surface is fixed — `search_skills`, `load_skill`, `read_resource`,
`catalog_status` — and `scripts/verify-skill-catalog-apps.ts` in core asserts
that exact list, so a new catalog joins the pattern rather than inventing one.

The Anthropic and Matt Pocock snapshots use `package-only`: the signed wrapper
archive is already the complete runtime and no second clone is needed. Marketing
Skills shipped that way as v0.1.0 and then moved to `git-pin` for v0.2.0, which
is the same catalog under a different trust story and worth understanding before
you pick:

| | `package-only` snapshot | `git-pin` checkout |
|---|---|---|
| Upstream files | inside your signed archive — you are redistributing | fetched on the user's machine — you are not |
| Archive | as large as the catalog (1MB, 512 entries) | the wrapper only (20KB, 13 entries) |
| Install needs | nothing | `git`, network, and the whole repo on disk |
| Reviewed by | reading the diff of the vendored tree before signing | reading what the pin contains before bumping it |
| Read boundary | the archive: you cannot read what you did not package | **your code**: the clone brings `evals/`, `.github/`, `scripts/` down too |

Neither is more correct. `package-only` is the honest choice when the licence
permits redistribution and you want the review to be a diff; `git-pin` is the
honest choice when you would rather not redistribute at all. What changes is
where the risk moves — under `git-pin` an index built at install becomes the
read boundary, and "not indexed" only means "not readable" if the tools enforce
it. Marketing Skills' harness therefore asserts the refusals directly:
`evals/evals.json` under a skill, `skills/cro/SKILL.md` through the shared tree,
`.github/workflows`, `scripts`, plus traversal and absolute paths.

Two more things that catalog surfaced, both cheap to repeat:

- **Rank by word, not substring.** Scoring `description.includes(term)` over a
  sentence's own tokens put a dozen unrelated skills above `cro` for "my landing
  page isn't converting" — the two-letter fragments matched everything. Tokenize,
  drop terms under three characters, and score a name match far above a
  description mention.
- **Verify the pin with the code that consumes it.** A `git-pin` catalog assumes
  a tree shape, and nothing in the engine checks that shape. Run the install
  adapter's own indexer against a fresh clone (Marketing Skills'
  `scripts/inspect-pin.mjs`) before bumping a pin, so a moved directory or a
  renamed skill fails on your machine rather than on a user's.

---

