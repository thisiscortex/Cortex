## Sentry setup and release checks

See [OBSERVABILITY.md](OBSERVABILITY.md) for SDK ownership, staging activation,
privacy/queue verification and the incident runbook. Use `verify:observability`
and `verify:observability:electron` with disposable state. The coordinated dev
launcher shares only the private reporting bridge with Next. Windows release
and macOS release builds use a deterministic post-Next CLI step to inject and
validate matching Debug IDs in the original and standalone artifacts before
signing. The explicit macOS webpack fallback reuses existing injected IDs.
`sentry:upload-sourcemaps --required` uploads immutable
Next artifacts; local releases read the per-product token described in
[RELEASE.md](RELEASE.md) (the GitHub Actions secret applies only to Actions
builds). No runtime receives this token. Physical Windows/Intel and packaged crash/
symbolication proof remain separate from unit/build success.

`bun run verify:response-styles` checks the API 1.6 manifest declaration,
installed-body/default resolution, Normal override, provider exclusions, the
loopback mutation intent boundary, and existing-session command routing,
collision, forged-slug, unsupported-surface, and active-turn rejection cases.

`bun run verify:perspectives` checks channel URL validation, the current and
legacy YouTube catalog shapes, bounded transcript extraction, atomic storage,
custom avatar replacement, per-session resolution, provider exclusion and
withdrawal guidance without network access. `bun run verify:perspectives:defaults`
also verifies all 68 bundled source categories plus avatar receipts, hashes, signatures and runtime
reads. `bun scripts/verify-perspectives.ts --live` additionally proves
ten real public transcripts from the maintained Neil Patel fixture channel.
`bun run verify:perspectives:identity` runs one live bundled-marketer turn with
the exact **Who are you? What are your strengths?** regression prompt and rejects
provider-identity fallback; it also rejects a newline-bearing instruction-shaped
persona label before provider execution.
After building that real Brain, `bun run verify:perspectives:live-calibration`
runs one clean tool-disabled model turn and requires at least 80% of the
precommitted decision rubric.

`bun run verify:codex-app-server-retries` verifies app-server v2 retry notices
remain nonterminal through recovery, while terminal errors, timeout, and Stop
still reject the turn. It also covers reply assembly: an empty `final_answer`
sent after the real one (a sub-agent's late report starts one more model round)
must not erase the answer, and a turn whose every message is empty still fails
with "finished without a reply".

This document is the operational guide for changing Cortex. Read `AGENTS.md` first for task routing, then use this page to run and verify the change.

For a local macOS test package from the current dirty worktree, use
`bun run build:isolated-test` (or `APP_PRODUCT_ID=cortex bun run build:isolated-test`
for an explicitly requested Cortex test artifact from another product checkout). It snapshots source under the ignored
`.cortex-run/`, excludes Git/build/runtime/user-output roots, clone-copies
`node_modules` (resolving a shared worktree symlink before copying), runs the ordinary `dist:dir` plus packaged smoke/architecture/
budget/voice gates, bakes a product-owned Isolated Test identity with separate bundle ID, app/browser/state
roots and no released-app shared lineage, clears release/update metadata, and
copies the verified arm64 app into
`.cortex-run/isolated-builds/`, prunes only older artifacts bearing its own
`cortex-isolated-test-` prefix, and always deletes its temporary snapshot (which
may contain `.env`) in `finally`. It never creates a branch, clone or worktree,
and it does not sign for distribution, notarize, tag or publish. Run
`bun run verify:build-isolated-test` for its path/exclusion/pruning policy.

`bun run verify:chat-lock` checks the chunked authenticated container, wrong
AAD/corruption rejection, RSA generation-key wrapping, artifact path/link
policy, opaque identity digests, an isolated seal/unlock/materialize/reseal/
remove service round trip, EN/VI/FR responsive/reduced-motion UI structure,
Electron PIN/device key brokering, detached guardian public sealing and provider
secret-scrubbing syntax. Also run typecheck and build. Shipping Touch ID or
crash recovery still requires a signed packaged Mac with Touch ID and physical
Windows DPAPI/process-lifecycle proof; fixtures do not establish those claims.

