## Build, CI and operation

`build:observability-inventory` regenerates trusted source/route/channel inventories
from repository source plus the explicitly owned new feature files. Run it when
adding/moving an owning file. The webpack loader targets API route source only.
It preserves the existing NextIntl plugin, development distDir isolation and
private-state tracing policy. Main's SDK is also in the minimal Electron manifest.

Release IDs derive from product/tag/commit in immutable `version.json`, with
`<platform>-<arch>` dist. Next uses the same release. Windows builds generate
private maps, then a deterministic post-Next Sentry CLI step injects Debug IDs
into the original server/static artifacts after the compiler graph has been released.
It mirrors those injected server bytes into the standalone subset and validates
that both copies carry matching IDs before hashes/signing. macOS keeps the
existing Sentry webpack injection. Runtime
paths are normalized consistently in frames and debug images. The later upload
step is read-only and never injects or rebuilds signed artifacts.

Before signing, `electron/observability/package-assets.js` removes maps only from
the packaged `.next/server` and `.next/static` copy. Original build maps and
post-build injected JS Debug IDs stay unchanged for CI upload. The packager copies complete
Sentry core runtime modules because Next tracing can omit dynamically required
files. Fatal projection reads matching build Debug IDs synchronously; canonical
server paths survive repeated sender/queue/upload projection.

The Windows webpack diagnostic fallback keeps `@sentry/nextjs` in the compiled
integration boundary but treats `@sentry/core`, the Node/server/OpenTelemetry
Sentry packages and `@opentelemetry/api` as server runtime externals. Default
desktop Turbopack builds do not apply this override. Turbopack receives the
same API-route observability loader and private server/browser maps through its
own Next configuration; an unpacked/standalone launch is required after changing
either bundler path.

CI uses `bun run sentry:upload-sourcemaps --required` with `SENTRY_AUTH_TOKEN` scoped
only to that step. The secret is configured in `thisiscortex/Cortex-AI`; optional
`SENTRY_ORG`/`SENTRY_PROJECT` override the organization and project baked in
`products/<id>/observability.json`. A product reports, builds hidden source maps
and requires a release upload only when it has that file; products may share one
Sentry project, since every event carries the host-set `product` tag and a
`<product>@<tag>+<commit>` release, and structured fingerprints start with the product. Never put the token in a
renderer/public env, shipped env file or provider process. A local build needs no
upload token; a telemetry release requires upload before promotion. Upload only
`.next/static` and `.next/server`, never a mutable state/root wildcard. For local
release preparation, run the same upload command against the exact final artifacts.

The direct macOS local release driver requires a Sentry token for a published
Cortex release: `SENTRY_AUTH_TOKEN`, or else the product's `SENTRY_AUTH_TOKEN_<PRODUCT>` line in the
gitignored `.env.local`. It removes that variable from the build environment,
then passes it only to the source-map uploader after the final dual-architecture
build and before any release assets are uploaded. A single-architecture debug
build may omit the token; if provided, it also uploads its maps. GitHub's Actions
secret cannot be read back into a local shell.

The Windows local release driver accepts the same `SENTRY_AUTH_TOKEN` process
environment variable, or else the same `.env.local` line.
A normal direct release of a product with a baked Sentry configuration requires it, removes it before
dependency installation/build/packaging, and exposes it only while uploading
the exact `.next/static` and `.next/server` artifacts. `-BuildOnly` may omit the
token or uploads when one is provided; `-PublishOnly` assumes the matching build
already completed its upload. The driver clears the token before returning.
Find incidents by release, runtime, route/channel and category. Diagnose using the
retained code location, then reproduce with a disposable profile. Disable reporting
in Settings for local opt-out; disable the Sentry client key/revert the baked
destination for deployment rollback. Revalidate queue delivery and symbolication
after SDK upgrades. Native dump collection and additional tracing require their
own data-policy and platform qualification; they are not enabled by this feature.

