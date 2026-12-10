### Production-like builds

```bash
bun run build
bun run dist:dir
```

Tools launched inside packaged Cortex can inherit Next's serialized standalone
configuration. For a source build in that environment, use
`env -u __NEXT_PRIVATE_STANDALONE_CONFIG bun run build`; otherwise Next can fail
before compilation with `generate is not a function`. The mounted renderer
verifier's React Profiler assertions require development React: use
`NODE_ENV=development bun run verify:session-transcript-renderer` if the host
has exported `NODE_ENV=production`.

`dist` and `dist:dir` generate a minimal `.next/electron-app` runtime manifest before Electron Builder runs. Add new Electron package imports to `electron/write-app-manifest.mjs`; generation fails on unlisted static or unreviewed dynamic imports. Electron source files that require repository-owned CommonJS modules outside `electron/` must also list those runtime files explicitly in `electron-builder.config.cjs`; `electron/product-profile.test.js` guards the packaged product port policy dependency. The post-pack hook removes only per-route NFT deployment traces from the
materialized app copy; source traces and server manifests are preserved.
After packaging, run `bun run verify:bundle-budget` to enforce the 60/60 MiB ASAR/unpacked limits for either a macOS `.app` or Windows `win-unpacked` output (the unpacked limit includes the CUA SDK dylib on macOS; standalone size is reported but not capped). The gate loads packaged native runtime modules through the executable when the host can run the target architecture. `bun run bench:session-memory --standalone <directory> --json <file>` benchmarks the production server on port 3197 with Node 22 and isolated temporary state. The release workflow runs architecture, budget and packaged native/startup gates after each build.

`bun run bench:chat-lock` measures disposable session/project vault create,
unlock, lock and restore phases without reading user transcripts.
`bun run bench:chat-lock-graph --docs 1600` measures exact targeted Knowledge
Graph removal at a representative note count. Compare runs sequentially on the
same machine; parallel runs intentionally measure disk contention instead.

`bench:ui-requests` measures read-only renderer network/React commits with the
production standalone and an owned browser profile. Use Node 22 (or set
`CORTEX_BENCH_NODE` to its absolute executable); `--scenario`, `--label`,
`--selection` and `--json` pin the workload and raw results. `--url` attaches to
an existing target without restarting it. External append uses a copied Codex
fixture under OS temp and checks the server-resolved file before writing; an
attached dev fixture also requires an empty owned `cortex-ui-bench-fixture-*`
root and the existing catalog test-root environment. Results and source-map
attribution live in `docs/audits/ui-perf/`. `verify:session-catalog-etag` and `verify:session-catalog-conditional` cover catalog validators and mounted no-change sharing. Run `verify:session-catalog-freshness` with Node 22 and a current standalone for a real temporary-home sidebar deadline. `verify:session-runtime-etag` checks runtime validators; `verify:session-runtime-approval` mounts actual approval, reattach and usage wait hooks, including the ≤1.5 s approval deadline, cadence and cancellation proofs. Run `verify:session-page-etag` for
page validators and `bun scripts/verify-session-transcript-renderer.mjs
--page-etag-only` for mounted Bridge/Panel 304 and epoch behavior. The complete
renderer verifier includes this proof and retains all previous assertions.

`bun run verify:new-session-view-isolation` checks the production owner helper,
the renderer send single-flight gate, and a focused mounted `ChatShell`
transition from old history/live tail to a fresh draft and canonical adoption.
Add `--reduced-motion` to the underlying renderer command when changing its
transcript remount/reset behavior.


`build` verifies the Next application. `dist:dir` creates an unpacked Electron application after a standalone Next build; use `bun run dist` for distributable artifacts. Release orchestration sets `APP_PRODUCT_ID=cortex|w3i`; `electron-builder.config.cjs` derives package identity and artifact names from the selected profile, and `afterPack` bakes that profile into resources. The standalone build trace explicitly includes Next's runtime-loaded incremental-cache implementation and both the standalone-copy and `afterPack` boundaries assert it exists; this prevents Electron from opening a black window when its local Next server cannot start. The session-transcript worker is additionally asserted as a byte-identical regular ESM asset at each boundary; run its unpacked verifier through Electron's executable after `dist:dir`, not the checkout's Node. Before signing, the `afterPack` hook materializes Bun-generated standalone symlinks that still point into the source checkout, because macOS rejects external or absolute destinations inside a signed bundle; portable relative links contained by the app remain links. A link resolving outside both the app and source checkout stops packaging instead of copying arbitrary host data. The path-aware standalone state policy is asserted again after materialization, so a traced symlink cannot reintroduce local agent settings/worktrees, Accountant data, credentials, or other runtime state. Every boundary also checks the standalone root against `STANDALONE_ROOT_ALLOWLIST` and fails on any unreviewed top-level entry: local releases build in the working checkout, where `STATE_DIR` is the repository root, so a Next file-tracing wildcard can otherwise ship conversation state (cortex-v1.0.147 through v1.0.160 shipped `session-forks/` this way). A new state path under `STATE_DIR` must be added to the policy's forbidden roots; `electron/standalone-state-policy.test.js` fails until it is. Avoid `path.resolve()` or other path calls on a template like `` path.join(importedDir, `${name}.json`) `` in server code: the tracer cannot evaluate the imported directory and anchors the wildcard at the checkout root. The build deliberately excludes Pocket's large weights. App release workflows never package the weights; the verified `Pocket-English-model.tar.gz` lives in its own immutable `thisiscortex/pocket-tts-model-weight-dist` GitHub Release. Use `scripts/provision-pocket-model.mjs` with an authorized `HF_TOKEN` only when publishing a new dedicated model release. Production outputs go to `.next/` and `dist-electron/`; development output goes to `.next-dev/`. These generated directories must not be edited or committed as source.

`clean`, `dist` and `dist:dir` refuse to replace a macOS app currently running
from this checkout's `dist-electron/`. Rebuilding underneath that process removes
the standalone Next child's current working directory and leaves the open app
returning `ENOENT ... uv_cwd`; close the unpacked app and rerun the command.

`afterPack` also downloads or reuses the cached official Node 24.22.2 archive
for the exact target architecture, verifies its source-pinned SHA-256, extracts
it with contained links, and writes the Node/npm/npx manifest under
`Resources/appstore-node/` before signing. `CORTEX_APPSTORE_NODE_ARCHIVE`
provides a pre-fetched offline archive but never bypasses the digest.

macOS and Windows production Next builds use Turbopack by default through
`scripts/next-build-low-memory.mjs`; passing `--webpack` remains an explicit
diagnostic fallback. The wrapper consumes that compatibility flag because the
pinned Next 15 CLI selects Webpack by receiving no bundler flag. On the measured
Windows checkout, a clean 8 GiB-heap Turbopack compile completed in 36.2 seconds
instead of the successful webpack
baseline's 33.6 minutes; the complete standalone command, including safety
verifiers, tracing, Debug IDs and asset checks, completed in 2 minutes 55.6
seconds with the existing 8 GiB heap limit and a 4.2 GiB peak across Node
processes. Do not treat these build numbers as release qualification: the packaged gates in
`docs/RELEASE.md` remain mandatory.
On the same Windows qualification checkout, a later clean `dist:dir` completed
in 278.1 seconds (48 seconds in Next compilation), including the standalone
verifiers, trace pruning, Debug-ID injection, asset copy, native rebuild,
Electron packaging and signing hooks.

On the Apple Silicon macOS qualification checkout, clean Turbopack compiles
completed in 23–24 seconds. The explicit Webpack fallback completed in 6.6
minutes with the release 8 GiB heap. Before static-resource signing was pruned,
the signed arm64+x64 packaging phase took 501 seconds and the complete directory
build took 649.7 seconds. With the reviewed sign-ignore policy, packaging took
111 seconds and the complete build—including architecture, bundle,
native-module and launch smokes—took 261.8 seconds. The complete Turbopack build
peaked at about 5.4 GiB RSS. These local measurements demonstrate the intended
build path; they do not replace release notarization or physical Intel
qualification.

Packaged renderer verification accepts both webpack's nested
`static/chunks/app` layout and Turbopack's flat `static/chunks` layout, then
applies the same recursive Git Review byte-contract checks to either output.

macOS and Windows production Next builds also enable `experimental.webpackMemoryOptimizations` and
`experimental.webpackBuildWorker`. Cortex's large server/client graph and hidden
source maps make webpack's default representation expensive; Next's built-in
optimization interns duplicate strings and purges the shared input filesystem
after compilation. The build worker moves webpack compilation out of the Next
orchestrator, allowing the parent process to release its graph. It does not split
each compiler into an independent heap or replace appropriate release-machine
heap sizing. Neither setting changes the standalone, source-map or tracing
contracts. `verify:next-output-isolation` pins both settings. A lower heap is not
proof by itself: release qualification must still measure the exact Windows
build with Docker and other large workloads quiesced, then run the unchanged
packaged gates.

Server minification is disabled for the Windows desktop archive. Keeping the server
unminified avoids a whole-program transformed copy of the server graph while
private source maps are generated; runtime semantics stay unchanged. Production
maps retain module, source-file and line mappings but omit embedded source
content and column mappings on Windows to bound its compiler graph. Sentry retains
file/line symbolication while source context and column precision are unavailable.
Sentry's bundler asset rewriting is disabled for desktop Turbopack builds.
Immediately after Next exits, `scripts/observability/inject-source-map-debug-ids.mjs` injects Debug
IDs into `.next/server` and `.next/static`, mirrors the exact injected server
bytes into the standalone subset, validates every packaged server ID against the
original, and leaves the later upload step read-only. Mirroring is required
because two independent Sentry CLI injection passes assign different IDs even
when their input files were identical.

The explicit Windows webpack fallback externalizes the Node-side
Sentry/OpenTelemetry runtime packages while keeping `@sentry/nextjs` bundled.
Those packages otherwise expand to more than one thousand repeated modules
across its App Router route entries. Default desktop Turbopack keeps the existing
package graph; this avoids a Turbopack version-mismatch externalization warning.

The standalone policy rejects generated runtime/index trees and local build
caches from packaged output, including `.next/cache/`, `.next-dev/`, `.cortex-run/`, `.archmap/`,
`.gitnexus/`, `core/target/` and ignored app checkouts such as
`addons/w3i-hedge-fund/`. Next can still enumerate a dynamic trace wildcard
before applying those exclusions. In a long-lived checkout these trees can hold
tens of thousands of files and add several GiB of heap without changing the
packaged application.

`build:standalone` also moves the largest trace-only trees atomically to a
same-volume sibling stash while `next build` runs, then restores them on success
or failure. It moves only generated development output, indexes, build targets,
ignored app checkouts and REA verifier scratch directories; persistent Cortex
state and release locks remain in place. A later build restores an interrupted
stale stash before starting, while a live stash blocks concurrent builds. Never
delete a `.claude-sessions.next-trace-stash-*` sibling manually: it contains the
original generated state until restoration completes.

If a running dev server recreates `.next-dev/` during the build, restoration
keeps the active directory and moves the stashed copy to a unique
`.<checkout>.next-dev-preserved-<uuid>` sibling, logging its location. It does
not merge or overwrite either tree, and the preserved copy is outside both
file tracing and automatic stale-stash recovery. This also handles interrupted
build recovery. Divergent recreations of other stashed paths still stop the
build and preserve the stash for inspection.

The managed optional `scripts/computer-mcp/.venv` is also stashed and restored.
Its Python symlinks may resolve outside the repository, which Turbopack rejects
during tracing; it is runtime-provisioned state, not packaged source.

The standalone trace also excludes `scripts/**` and `addons/**` from every
route. On desktop Turbopack, `scripts/next-turbopack-adapter.cjs` additionally
prunes each generated trace to reviewed standalone roots before Next copies it;
the wrapper then removes direct Next copies such as `.env` immediately after the
build. `electron/copy-assets.mjs` replaces broad script/add-on traces with
reviewed copy policies and asserts the required runtime assets are present. The
adapter also aliases `node:` built-ins to their equivalent bare names so dynamic
external chunk filenames remain portable.

`scripts/next-build-low-memory.mjs` also scrubs inherited packaged Next runtime
configuration before spawning the source build. A build launched from inside
Cortex must not reuse `__NEXT_PRIVATE_STANDALONE_CONFIG` from the running
packaged server; the explicit `--webpack` fallback also drops inherited
Turbopack selectors.

The mounted session-transcript renderer verifier similarly forces
`NODE_ENV=development`. Packaged Cortex launches inherit `production`, where
React intentionally disables Profiler callbacks even though the tested DOM
updates still render; commit-isolation assertions therefore require the
development React build regardless of the shell that started the verifier.

For an unpacked local macOS build with `CSC_IDENTITY_AUTO_DISCOVERY=false`,
`dist:dir` finishes with `scripts/sign-macos-local-adhoc.mjs`. It preserves the
normal Electron helper entitlements, adds local library-validation allowance,
removes individual signatures from the reviewed static-resource allowlist, and
gives only the packaged AXe subprocess the same local allowance so its reviewed
ad-hoc-signed frameworks can load, then reseals the framework/app with an ad-hoc
hardened-runtime signature. The signer resolves the active product profile, so
W3I uses its own app path, executable, helper names and entitlements while
static assets are excluded before signing. Developer
ID release signing remains owned exclusively by the release scripts.

The Windows release build disables webpack's production filesystem cache. A
cold Cortex build otherwise creates an approximately 2 GiB cache pack and keeps
its serialization graph beside the compiler graph; exact-tag release builds do
not benefit enough from a later incremental rebuild to justify that peak. macOS
keeps the existing filesystem-cache behavior. Once Sentry Debug-ID rewriting is
outside webpack, the Windows wrapper defaults `NEXT_WEBPACK_PARALLELISM` to `32`
to maximize throughput without restoring the removed asset-rewrite peak. An
explicit override remains authoritative; non-Windows builds retain Next's
existing cache and parallelism behavior.

