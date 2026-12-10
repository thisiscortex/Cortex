## Release flow (after the app already exists)

Every release after the first follows the same four-step loop GitNexus uses;
none of it touches Cortex core.

1. **Bump the version** — `node scripts/bump-version.mjs --patch|--minor|--major`
   (or `release:publish --bump ...`, see below) keeps `package.json` and
   `cortex-app.json`'s `version` in lockstep. Never rebuild or republish an
   existing version number.
   Anything the archive carries counts as a change, `README.md` included — if
   your package ships its README (most do), editing it changes the archive's
   bytes and needs a bump like any other change.
2. **Package deterministically** — `bun run release:package` runs
   `scripts/build-release.mjs`, producing:
   - `dist/<id>-<version>.tar.gz` (only the paths the manifest lists —
     `cortex-app.json`, `control/`, `cortex/`, `mcp/`, `settings/`, `LICENSE`,
     `package.json` for GitNexus's set; adjust to your own layout). List
     **directories**, not the files inside them: naming `cortex/adapter.mjs`
     alone produces an archive with no Directory entry for `cortex/`, and the
     installer rejects the directory tar creates implicitly with
     `registry_archive_unsafe`. A local-checkout install never touches the
     archive, so this only shows up on a real download,
   - `dist/<id>-<version>.release.json` (archive byte count + SHA-256,
     manifest SHA-256),
   - `dist/<id>-<version>.release-notes.md` (a copy-ready JSON block built
     from the above).
3. **Commit, tag, push** — commit the version bump, push `main`, then create
   and push the **immutable** tag `v<version>`. The tag is what CI/anyone
   re-verifies the package rebuilds identically from; it never publishes
   anything by itself.
4. **Publish the GitHub Release** — from the same clean checkout, once the
   tag is visible on GitHub: `bun run release:publish`. This refuses a dirty
   working tree or a tag not pointing at `HEAD`, rebuilds the archive locally
   (so what's uploaded is provably what's tagged), uploads it with `gh`, and
   uses the local `.release-notes.md` as the GitHub Release body.
5. **Update the registry** — copy the release's copy-ready JSON block into
   the `thisiscortex` App Store registry (a separate repo), sign the registry
   locally with the maintainer key (`lib/appstore/trusted-registry-keys.ts`
   holds the *public* key Cortex core trusts — never edited per release),
   verify the signature, then commit and push `thisiscortex`. The store card
   (`data/listings.json`) and the icon it points at live in that same repo and
   are unsigned, so a card or icon fix ships without touching the package —
   see [`NEW_APP_ICON.md`](NEW_APP_ICON.md).

Step 5 is the only step where Cortex core's trust boundary is involved, and
even there no code changes — the registry is signed data Cortex core already
knows how to verify (`lib/appstore/registry.ts`). A routine app release never
requires a Cortex core PR.

