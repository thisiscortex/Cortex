# `cortex-app-checkout` fixture

Exercises the `git-pin` strategy: the app's runtime IS a pinned checkout, fetched
into `vendor/` by `install.sources` before the strategy runs.

`scripts/verify-appstore-git-strategy.ts` stubs `fetchSource` with a writer that
lays down a real `vendor/server.mjs`, so the SERVICE that starts afterwards is a
real process on a real port — the part a stub cannot tell the truth about.

`cortex/adapter.mjs` stands in for the dependency install (`npm ci`, a compile)
that no manifest field describes, and asserts the checkout is already on disk
when it runs.
