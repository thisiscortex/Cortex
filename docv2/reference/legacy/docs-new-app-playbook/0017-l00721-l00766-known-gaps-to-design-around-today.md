## Known gaps to design around today

These are current limitations of the shared engine, not per-app choices —
worth checking before you commit to a design that needs one of them:

- **No digest-pinned Docker images** (`strategy-docker.ts` — see above). A
  `docker-compose` app must pin via `install.sources` (git commit) instead.
- **`git-pin` has no build step.** The checkout is fetched and verified, and
  that is all. A tree that needs `npm ci`, `pip install` or a compile declares
  `install.adapter`, which runs right after the strategy in a child process with
  the stack environment. There is deliberately no `install.build`.
- **`git-pin` has no partial checkout either.** `gitFetchSource` is
  `init` → `fetch --depth 1 <sha>` → `checkout FETCH_HEAD`, so the app gets the
  entire repository at that commit — there is no sparse-checkout, path filter or
  ignore list. If only part of that tree should be reachable, an MCP that
  resolves reads inside one directory is not enough on its own: bound reads to
  the set your app actually indexed, and assert in the harness that the paths
  you excluded are refused. Otherwise "we only expose the skills" is a claim
  about your intent, not about your code.
- **`artifact` does not run a probe.** CapForge and cua-driver both execute the
  installed binary and compare its stdout digest; the engine strategy does not,
  because that means the install executes freshly-downloaded third-party code as
  the host. `expectedInstalledPaths` is the check; an app that needs more uses an
  adapter. The descriptor schema is `lib/appstore/artifact-descriptor.ts` — NOT
  CapForge's `runtime-manifest.ts`, which whitelists its own component ids.
- **Private release artifacts reuse the package source credential.** Artifact
  downloads are anonymous, except for one case (`lib/appstore/engine/artifact-source-auth.ts`):
  an install resolved from the signed registry whose entry carries
  `authorization: github-source-token` sends that app's short-lived GitHub token
  to release-asset API URLs of the *same* repository —
  `https://api.github.com/repos/<owner>/<repo>/releases/assets/<id>` — and to
  nothing else, including the pre-signed object-store redirect. Pin that API
  URL (not `browser_download_url`, which a private repo answers with 404) and
  allow `objects.githubusercontent.com` / `release-assets.githubusercontent.com`
  as redirect hosts. A local checkout install stays anonymous, so its harness
  primes the download cache. Verify with `bun run verify:appstore-artifact-source-auth`.
- **No embedded/cookie-bearing browser surface.** `window`/`settings` are
  single-origin, webview-less `BrowserWindow`s. To act inside a site the user is
  signed into, use the App API 1.11 site bridge below; there is still no
  primitive for an app to run its own OAuth flow in a browser.
- **Only one event type** (`turn.completed`). If your app needs a different
  host-side trigger, it doesn't exist — you'd be adding it to
  `lib/appstore/manifest.ts`'s `APP_EVENTS` and
  `lib/appstore/events-dispatcher.ts` as a prerequisite, not something you
  can request from inside your own app's code.

