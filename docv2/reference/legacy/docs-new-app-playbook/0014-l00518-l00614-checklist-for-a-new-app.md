## Checklist for a new app

**The install log is automatic.** A manifest app needs no code for
`logs/install-<id>.log`: `installApp`, `uninstallApp` and
`recoverInterruptedUninstall` write it themselves, including every command the
engine runs and its output. Check that file first when an install misbehaves. A
product with its own installer in core must register in
`scripts/verify-appstore-install-log.ts`, which fails until it does.

> **Python / bun.** A user machine has neither. `bun` is bundled with the desktop app. `python` in `preflight`
> makes Cortex download its own pinned CPython 3.12 once (`<data>/runtimes/python/…`, shared by every app, one
> download even when several apps install at once) and put `python`/`python3` on the adapter PATH
> (`CORTEX_APPSTORE_PYTHON` names the binary). Declare `python>=3` instead of telling users to `brew install python`.
> `ffmpeg` in `preflight` does the same for FFmpeg + ffprobe (`CORTEX_APPSTORE_FFMPEG`): GPL static build with libx264, aac,
> loudnorm, ass and subtitles, downloaded once and shared. `uv` does the same for Astral's uv (`CORTEX_APPSTORE_UV`).
> Any of `python`, `ffmpeg`, `uv` in `preflight` requires `"cortexApiRange": ">=1.22 <2"` so an older Cortex never offers the app. It has no `rubberband`; an app that needs that filter must say so.

1. Decide `install.strategy` and confirm the `preflight` tools it needs are ones
   Cortex already knows how to check for. The strategy answers one question —
   **what does upstream publish?** — because that is where the pin lives:

   | Upstream publishes | Pin | Strategy |
   |---|---|---|
   | a package on the npm registry | `pkg@1.2.3` | `npm-pin` |
   | only source | a 40-char commit SHA (`git rev-list -n1 <tag>`, **not** `git rev-parse <tag>` — an annotated tag's own SHA fails the engine's `HEAD` check with `source_pin_mismatch`) | `git-pin` |
   | prebuilt binaries | `sha256` + exact byte count | `artifact` |
   | a multi-container stack | image digest *or* source commit | `docker-compose` |
   | complete reviewed files already inside the signed app archive | registry archive digest | `package-only` |

   `package-only` declares no `sources`, npm, compose, or artifact block. The
   engine stages the verified app package and performs no second network or
   package-manager action; an optional adapter can validate the staged files.

   **`package-only` and `git-pin` both fit third-party content, and they differ
   in what you are doing legally and what you have to gate.** `package-only`
   puts upstream's files inside your signed archive: you are redistributing, so
   the licence has to permit it and its notice has to travel with the copy — and
   in exchange the archive IS the read boundary, since nothing you did not
   package can be read. `git-pin` fetches on the user's machine, so you
   redistribute nothing and your archive stays small, but there is **no partial
   checkout**: the whole upstream repo lands in `current/<into>/`, CI fixtures
   and workflows included, and the gating becomes yours to write. Marketing
   Skills moved from the first to the second and the review that mattered moved
   with it — from "what did we package" to "what can a tool reach".

   A manifest declares exactly ONE. Docker and npm are not mutually exclusive in
   practice — an `npm-pin` app can own a compose side-car from its own control
   service, which is what `cortex_app_test_app` does — but only one of them can
   be the thing Cortex verifies before running your code.
2. Write `cortex-app.json`, keeping `surfaces` and `permissions` to the
   minimum your app actually uses.
3. If you need a long-running service, write `control/server.mjs` — model it
   on `cortex-app-gitnexus/control/server.mjs`: own config file under
   `CORTEX_APP_DATA_DIR`, `/health`, and whatever REST endpoints your
   `window`/`settings` surfaces call.
4. If you expose agent tools, write `mcp/server.mjs` as a stdio MCP server.
   If you're wrapping an upstream package's own MCP server, proxy it (see
   GitNexus's `mcp/server.mjs`) rather than reimplementing its tools —
   proxying also gives you a place to enforce policy (e.g. GitNexus's
   read-only mode filters a write tool the upstream server doesn't itself
   support disabling).
5. Write your own `scripts/bump-version.mjs` / `build-release.mjs` /
   `publish-release.mjs` / `release-notes.mjs` — copy GitNexus's, they're
   generic apart from the `id` and the list of packaged paths.
6. Write the verification harness **in your own repo**, not in Cortex core.
   Copy `cortex-app-humanizer/scripts/verify-appstore.ts` (and its
   `cortex-core.mjs`) for the shape: it installs into a scratch
   `CORTEX_APPS_ROOT` and exercises install → service start → surface open →
   uninstall end to end, importing core's real modules — the manifest
   validator, the install engine, the capability registry — rather than
   modelling them.

   It lives with the package because that is what it tests: a harness in core
   goes stale the moment the app changes, and nothing in core needs it to
   ship. `cortex-core.mjs` finds the checkout (`CORTEX_CORE_DIR`, else the one
   sibling directory that looks like one) and fails loudly on zero or several.
   Older apps — GitNexus, Caveman — still have theirs in core; do not add
   another.

   Run it at every rung of the ladder in
   [`NEW_APP_WALKTHROUGH.md`](NEW_APP_WALKTHROUGH.md), and make rung 4 (a real
   registry download) opt-in rather than skipped-and-forgotten: it is the only
   rung that exercises the signature, the token mint, the download and the
   archive-entry validation, and it is the one that fails after the other three
   pass.
7. Do **not** add your product id to `lib/appstore.ts`. A manifest app is
   discovered by the registry, not hardcoded into the legacy catalog.
8. **Draw the store icon** — see [`NEW_APP_ICON.md`](NEW_APP_ICON.md). It lives
   in `thisiscortex/public/assets/` and is wired by `logo_url` on the listing,
   so it needs no registry re-sign and no version bump; skip it and your card
   shows the same lucide glyph on the same accent tile as every other add-on.
   Nothing in the ladder can fail on a missing or bad icon, which is exactly why
   it is easy to forget.
9. **Write the store card copy for users, not reviewers** — see "Store card
   copy" below. Like the icon it is unsigned listing data: fixing it needs no
   re-sign and no version bump.

