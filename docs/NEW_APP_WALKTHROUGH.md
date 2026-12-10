# Shipping an App Store app: a worked example

`NEW_APP_PLAYBOOK.md` is the reference — schemas, strategy options, known gaps.
This is the companion: one app taken end to end, in order, with the failures
that actually fired and how each was caught.

The example is **Caveman** (`thisiscortex/cortex-app-caveman`), a `git-pin`
addon contributing one MCP server and three capability guides. It is the
smallest interesting shape: no managed service, no window, no settings, no host
bridge — so what remains is the packaging and publishing machinery every app
pays for.

The headline lesson: **a local-checkout install proves almost nothing about a
real one.** v0.1.0 passed 14 end-to-end checks from a checkout and failed 100%
of registry downloads. See "The verification ladder".

---

## 1. Decide the strategy from what upstream publishes

Caveman's MCP server is an MIT Node launcher plus a BSL-licensed Go binary the
launcher downloads. The npm package `caveman-mcp` was **not published** — the
plan assumed `npm-pin` and had to change.

```bash
npm view caveman-mcp versions   # E404 → npm-pin is off the table
```

Check this before writing the manifest. `git-pin` was the answer: the launcher
lives in the upstream tree and needs nothing but Node builtins.

> Do not assume a package exists because a README installs it. Caveman's README
> documents `npx caveman-mcp`; the package is unpublished. Also confirm you have
> the right project — `caveman` on npm is an unrelated templating engine.

## 2. Pin the COMMIT, never the tag object

```bash
git rev-parse v2.5.0     # 58d8b30… ← the TAG OBJECT. Wrong.
git rev-list -n1 v2.5.0  # f9a039a9… ← the commit. Right.
```

`gitFetchSource` fetches the SHA, checks out `FETCH_HEAD`, then re-reads `HEAD`
and compares. An annotated tag's own SHA resolves to the commit it points at, so
the comparison fails:

```
source_pin_mismatch: The checkout of … is at f9a039a9…, not the pinned 58d8b30…
```

This is the pin check doing its job. Confirm the pinned tree still ships every
path your manifest names before you commit to it:

```bash
git ls-tree <sha> mcp/bin/ skills/caveman/
```

## 3. `surfaces.mcp` ignores `cmd` — ship a Node entry point

The schema takes `cmd`, and `installedAppMcpSpecs()`
(`lib/appstore/engine/mcp.ts`) throws it away. It always spawns Cortex's own
`findNodeBin()` with `args[0]` resolved inside `current/`, and **drops a server
whose path is missing without an error**.

So this cannot point at `node_modules/.bin/<something>`. The app ships a shim:

```js
// mcp/server.mjs — the manifest's args[0]
import { pathToFileURL } from 'node:url';
await import(pathToFileURL(launcherPath()).href);
```

Importing rather than spawning matters: the upstream launcher already spawns the
real binary with `stdio: 'inherit'`, so an in-process import gives the binary
this process's stdio — no extra pipe hop, no second process to leak.

The env the spawn provides is fixed and small: `ELECTRON_RUN_AS_NODE`,
`CORTEX_APP_ID`, `CORTEX_APP_CURRENT_DIR`, `CORTEX_APP_DATA_DIR`.

## 4. Put caches under `CORTEX_APP_DATA_DIR`

`uninstallApp` does `fs.rmSync(paths.root)`, and `data/` is inside `root`. Any
cache you place there is reclaimed automatically; anything you put in `$HOME`
outlives the uninstall.

Caveman's binary is ~27MB, so the shim and the adapter both derive
`CAVEMAN_HOME` from `CORTEX_APP_DATA_DIR` — one shared helper, because if the
two disagreed the adapter would warm a cache nothing ever reads.

Two non-obvious details, both found by running it:

- The Go server opens its recovery store under that directory and **does not
  create it**. Pointed at a missing path it dies mid-MCP-handshake with `open
  recovery store`, which reaches a session as a server that simply never
  answers. Create the directory yourself.
- Measured: uninstall reclaimed 49.6MB and left nothing in `~/.caveman`.

## 5. `install.adapter` — the post-strategy hook

Runs after the strategy, before services (`engine/index.ts`). Use it for work no
declarative block can express. Caveman uses it to pre-warm the signed binary
download so the *install* pays for it instead of the first session stalling
through an MCP handshake.

Two corrections to what you might assume:

- **It gets the full stack environment**, not just `CORTEX_APP_CURRENT_DIR`:
  also `CORTEX_APP_DATA_DIR`, `CORTEX_APP_RUNTIME_DIR`, per-source commit vars,
  generated secrets and port vars, merged over `process.env`. It does not get
  the host token — that is what keeps an install step from becoming an app with
  permissions.
- **stdio is `['ignore','pipe','pipe']`** — it has no stdin. An adapter that
  tries to drive something interactively will hang.

Fail loudly. An adapter that swallows a network error ships a store card that
installs "successfully" and then hangs every session — strictly worse than a
failed install.

## 6. The release archive must declare its directories

This is the one that only appears on a real download.

`build-release.mjs` listing individual files:

```js
const PACKAGE_PATHS = ['cortex-app.json', 'cortex/adapter.mjs', 'mcp/server.mjs'];
```

produces an archive with **no Directory entry** for `cortex/` or `mcp/`. Tar
creates them implicitly on extraction, and `inspectAndExtractArchive` then walks
the extracted tree rejecting anything the archive did not declare:

```
registry_archive_unsafe: The extracted package contains an unexpected filesystem entry.
```

List the **directories** instead, and have the build check its own output:

```js
const PACKAGE_PATHS = ['cortex-app.json', 'cortex', 'mcp', 'README.md', 'LICENSE'];
// then: read the archive back, assert every entry is a File or Directory,
// that the set matches EXPECTED_ENTRIES exactly, and that every entry's
// parent directory is itself an entry.
```

A hand-written `EXPECTED_ENTRIES` stops being maintainable the moment a package
ships a tree rather than a handful of files. Expand `PACKAGE_PATHS` on disk
instead and compare the archive against that — same assertion, no list to keep
in sync — and while you are walking the tree, refuse anything that is not a file
or directory there, where the message can name the path, rather than letting the
installer find it on a user's machine. Check the ceilings below in the same
pass, and print the numbers: a package that grows into one of them should say so
at build time.

Other archive rules the installer enforces: no symlinks or special files, no
duplicate paths, ≤2048 entries, ≤128MB extracted, and a root `cortex-app.json`.

Also keep the build deterministic (`portable: true, noMtime: true, prefix: ''`)
and verify it — two consecutive builds must produce the same SHA-256. `prefix`
must be empty: the engine unpacks the archive **as** the package directory, so a
`cortex-app-<id>/` top level buries the manifest one level too deep.

## 7. `surfaces.skills`, if you contribute guides

Paths are relative to `current/`, so a guide inside a `git-pin` checkout is
addressed through it: `upstream/skills/caveman/SKILL.md`. They are read on
every turn by `lib/cortex-skills/registry.ts`, which means:

- A **bundled Cortex guide always wins a name collision** — an app cannot
  shadow core instructions by picking their name.
- App guides appear in the always-injected index as **names only** (the index
  runs near a tested byte ceiling). Their descriptions reach the model through
  `list_capabilities`, not the prompt.
- A guide the **user** names with a leading `/name` is inlined into the turn by
  `cortexSkillInlineForMessage`, so no discovery round trip is needed.
- Frontmatter descriptions may be YAML block scalars (`description: >`). Core
  parses those; if yours renders as a bare `>` you are on an old build.

Keep the set small. Three guides cost ~15 bytes in the index; thirty would
crowd a budget shared with every other app.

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

## Native packages and uninstall outside the app root

For an executable native skill such as Impeccable, build the pinned upstream and
use its installer with the local bundle. An isolated staging project avoids
installer migrations overwriting existing user skills; publish the exact staged
files only after checking collisions and recording a durable receipt. Native
resources must be exercised through the provider, not just read as Markdown.

API 1.4 adds `lifecycle.beforeRemove` for external-resource cleanup before
uninstall/replacement. Test modified files, partial install, active runtime,
cleanup failure/timeout and retry. Preserve user artifacts, and leave the app root
available on failure. Hooks installed independently by users are outside the
receipt; do not advertise that the app can undo them. API 1.4 must ship before a
wrapper requiring it is published. See `scripts/verify-appstore-lifecycle.ts` for
the generic engine contract tests.

## The verification ladder

Each rung catches a class the one below it cannot. v0.1.0 passed rungs 1–3 and
failed rung 4 for every user.

**1. Manifest parses.** `readCortexAppManifest()` against your file. Catches
schema and `cortexApiRange` mistakes in a second.

**2. Install from a local checkout.**

```bash
CORTEX_APPSTORE_ENGINE=1 CORTEX_APP_SOURCE_<ID>=<checkout> bun run dev
```

Drive it with the real bindings, not the stubbed ones
`verify-appstore-dev-install.ts` uses — everything that can go wrong here lives
inside `run` and `fetchSource`. Assert what landed on disk, that the MCP reaches
`installedAppMcpSpecs()`, that the guides reach `listCortexSkills()`, and that
uninstall withdraws **both** surfaces and the disk.

Does **not** exercise: the archive, the signature, the token, the download.

**3. Install from the extracted tarball.** Same harness, `CORTEX_APP_SOURCE_<ID>`
pointed at a directory extracted from `dist/`. Catches a path missing from
`build-release.mjs`.

Does **not** exercise: archive-entry validation, since you extracted it yourself.

**4. Install through the registry.** The only rung that runs
`resolveRegistryPackage` → signature verify → token mint → GitHub download →
digest check → `inspectAndExtractArchive`. Against production, or locally:

```
APP_STORE_PACKAGE_REGISTRY_URL=http://127.0.0.1:3200/api/appstore/registry/v1
SHOP_WEBSITE_URL=http://127.0.0.1:3200
CORTEX_APPSTORE_REGISTRY_ALLOW_LOOPBACK_HTTP=1
```

Copy a real `appstore-subscription.json` into the test `CORTEX_DATA_DIR` — the
source-token route checks the licence before it mints. Note the route body field
is `app_id`, not `appId`.

**5. A real session.** Build the spawn config the way the engine does
(`codexAppMcpArgs` / the `--mcp-config` object) and drive an actual agent. This
is what proves the model can see and call your tools, as opposed to the spec
merely existing.

**6. The Store card, in the app.** Everything above drives the engine directly.
Nobody installs that way: a user opens the Store, searches, and clicks Install.
Run the DEV build — `bun run electron:dev`, never the released `.app`, which does
not carry your core changes — and do the whole loop by hand: search, Install,
Uninstall, Install again. A listing still marked `coming_soon` becomes
installable on the dev card when `CORTEX_APPSTORE_ENGINE=1` and
`CORTEX_APP_SOURCE_<ID>=<checkout>` are set (for example in the gitignored
`.env.local`, which Next reloads without a restart).

This is the only rung that exercises the card itself: that the listing renders,
that the search finds it, that the progress and version chips update, and that
Uninstall is reachable and honest. Check it against disk rather than the UI's own
word — a manifest app installs to
`$CORTEX_DATA_DIR/appstore/<id>/` (NOT `apps/`, which is the legacy
script-installer namespace), with `install-state.json`, `current/`, `data/`,
`runtime/` and `logs/` inside it. After an uninstall that whole directory should
be gone, and `GET /api/skills?provider=<p>` on the active dev-server port
should no longer list your guide — a file removed while the capability index
still serves the body is a bug this rung catches and rung 2 does not.

Then send one real message. For a router-plus-MCP app, the failure mode that
matters is the model reading your router and answering from its own knowledge
without loading anything, which looks exactly like success. The provider's own
transcript is the evidence: Codex writes `~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl`,
where an MCP call appears inside a `custom_tool_call` as
`mcp__<app_id_with_underscores>__<tool>`. Marketing Skills' first real turn shows
`load_skill({name:"pricing"})` followed by
`read_resource({skill:"pricing", path:"references/tier-structure.md"})` — the
adjacent-resource read being the whole reason the app has an MCP at all.

---

## Publishing

Order matters: a card published before its asset exists fails Install for
everyone.

1. Push the app repo. Tag `vX.Y.Z` — Cortex strips the `v` and requires an exact
   `\d+\.\d+\.\d+`, and `cortex-app.json`'s `version` **must match the tag** or
   resolution fails with `registry_manifest_identity_mismatch`.
2. Attach `dist/<asset>.tar.gz` to a GitHub Release. Not a draft, not a
   prerelease — both are rejected.
3. In `thisiscortex`:
   - `data/listings.json` — the card. `repository_id` is server-owned and
     stripped from the public `/api/listings` response; it is also what
     `resolveGitHubSourceRepositoryId` reads to mint download tokens.
     `logo_url` is optional (see below).
   - `data/appstore-registry.unsigned.json` — `track` + `authorization`. Stamp
     `generatedAt` while you are there.
   - Sign: `APP_STORE_REGISTRY_PRIVATE_KEY=<key>.pem npm run sign:appstore-registry`.
   - Add one assertion each to `scripts/verify-appstore-registry-route.ts` and
     `scripts/verify-github-source-token.ts`.
   - `npm run verify:appstore-registry && npm run verify:github-source && npm run build`.
4. Deploy, then read the **live** `/api/listings` and
   `/api/appstore/registry/v1` rather than assuming propagation.

**The GitHub App must be able to reach the new repo.** Token minting fails with
GitHub 422 otherwise, surfacing as `registry_authorization_failed`. This cannot
be tested from a dev checkout if the local `.env` names a different installation
than production — verify against the org installation, or after deploy.

When rung 4 does fail at authorization, find out which of the two it is before
touching anything: run the SAME rung against an app that is already published and
known good (`cortex-app-humanizer`), through the same registry. If that one fails
identically, the problem is the installation your `.env` names, not your new
repo — and the answer is to wait for the deploy, not to change the package. Both
failed with the same 502 here; the moment the registry was live, rung 4 passed
against production untouched.

### Store icon

`logo_url` on the listing, served from `thisiscortex/public/assets/`. It is
schema-optional and practically required: without it the card falls back to the
lucide glyph on the accent tile that every add-on shares, so a Store full of
icon-less add-ons is a column of identical green squares.

A 256×256 PNG painted `#050706` edge to edge — the tile repaints that colour and
the image goes full-bleed at 40×40 with a 10px radius, so transparency is wrong
and artwork in the corners is clipped. It is `listings.json` only: no registry
re-sign, no version bump.

[`NEW_APP_ICON.md`](NEW_APP_ICON.md) has the full spec, the house style, a
headless-Chrome recipe for machines with no image tooling, and the 40px check
that is the only one that can tell you the design failed.

---

## Things that are cheap to get wrong

- Keep dev artifacts out of the repo. `engine/stage.ts` copies the package
  directory wholesale, skipping only `.git`, `node_modules`, `.DS_Store` — a
  stray upstream clone or `.venv` collides with the engine's own `sources[]`
  fetch.
- Do not add the id to `lib/appstore.ts`. Manifest apps are discovered by the
  registry.
- Measure **fresh** input (`input_tokens − cached_input_tokens`) and hold cache
  state constant when comparing turns. Comparing a cold run against a warm one
  inverts the result.
- Third-party licences: state plainly what the package redistributes and what it
  only downloads at install onto the user's own machine. They are different acts
  under most source-available licences.

## See also

- `docs/NEW_APP_PLAYBOOK.md` — the reference: full schema, all strategies,
  `@cortex/app-sdk`, engine gaps.
- `docs/NEW_APP_ICON.md` — the store icon: spec, house style, how to render one
  and how to check it at the size it is actually seen.
- `lib/appstore/manifest.ts` — the validator; the error messages are the spec.
- `lib/appstore/engine/index.ts` — install order: preflight → stage → fetch →
  materialize → secrets → strategy → adapter → services → health.
- `scripts/verify-caveman-appstore.ts` — a worked rung-2/3 harness, kept in core
  because Caveman predates the convention below.
- `cortex-app-marketing-skills/` — the resource-rich catalog worked twice:
  `package-only` at v0.1.0, `git-pin` at v0.2.0. Read `UPSTREAM.md` for why the
  pin lives where it does, `cortex/catalog.mjs` for an index that doubles as a
  read boundary, and `scripts/verify-appstore.ts` for a harness that spawns the
  MCP over real stdio and asserts what it must refuse.
- `cortex-app-humanizer/scripts/verify-appstore.ts` and `verify-session.ts` —
  the same ladder for the *minimal* shape (one `surfaces.skills` entry and
  nothing else), and the current convention: **the harness lives in the app's
  repo**. Worth reading for what it asserts about a guide's IDENTITY — the
  frontmatter `name`, not the path, is what the guide is indexed under, so a pin
  that drops it registers the guide under its containing directory and `/name`
  matches nothing.
