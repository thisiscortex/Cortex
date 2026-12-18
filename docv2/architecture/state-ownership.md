# State ownership

Paths are interfaces. Do not move or merge a root without a migration and
product-isolation review.

Detailed legacy path/state material remains searchable by heading in the
lossless [`DATA_AND_STATE.md` reference index](../reference/legacy/docs-data-and-state/README.md).

## Provider-owned state

- Claude: `~/.claude/projects` and provider login/config roots.
- Codex: `~/.codex/sessions` and its pinned home.
- Antigravity: Google/`agy` conversation and brain roots.
- Grok: `GROK_HOME` or `~/.grok`.
- Kimi: `KIMI_SHARE_DIR` or `~/.kimi`.
- Muse: Muse-owned retained sessions; Cortex stores only a read projection.

Cortex reads these through provider adapters. They remain the resume authority.

## Product support/config state

`CORTEX_DATA_DIR` is profile-owned support/config data. It includes managed
provider API-key records and user MCP definitions. It is not the same as the
running server cwd.

## Cortex mutable state

`STATE_DIR` is `CORTEX_PROJECT_DIR` when set, otherwise the development cwd.
It owns settings, session settings, metadata, pins/tags, perspectives, Local and
Meta isolated homes, sidecar state and feature-specific stores/caches.
Packaged Cortex reads `CORTEX_PROJECT_DIR` from the launch environment or
`<CORTEX_DATA_DIR>.env` and falls back to the product data directory if the
configured folder is missing. Only explicit setup may write this binding.
The root dependency hook sets `SETUP_SKIP_INSTALL=1` so `setup.command` and
`setup.ps1` leave both the installed config and checkout `.env` untouched,
including during local release preparation. Verify with `bun run verify:release-candidate`.

`SHARED_STATE_DIR` owns only cross-product session fork/merge lineage. No other
product state is shared.

## Electron/Chromium state

Electron `userData`, session data and persistent partitions are product/profile
owned. Internal Browser ownership scopes visibility/actions but does not create
a separate login partition per session.

## Product analytics (Firebase / GA4)

The Cortex workspace renderer loads Firebase Analytics for the
`thisiscortex-8609d` project, shared with thisiscortex.com and separated by the
`app_name` event param `Cortex Desktop` (the user property alone did not reach
GA4 from the desktop shell). The config is a public web
identifier set declared in `products/cortex/extensions.ts`
(`renderer.analytics`); a product without it never loads the SDK.

It sends only `desktop_first_launch` and `desktop_session_start`
(`lib/analytics/events.ts`), each with `app_name` and `build_channel`: `packaged` for a
released app, `dev` for anything else (a source checkout or Cortex Builder
clone), decided by `app.isPackaged` in `electron/product-analytics-main.js`.
Params are identifiers and flags only. Google also receives its standard
device/browser metadata and IP. Electron main keeps the first-launch record in
`userData/analytics-install.json` and claims launch state once per process.
W3I uses the same first-launch and build-channel rules through
`electron/analytics-install-state.js`, so its events carry `build_channel` too.
Adding an event means extending `AnalyticsEventName` and this paragraph.

## Generated versus durable

`.mcp-ui`, `.visualize`, derived projections and indexes are rebuildable caches.
Provider transcripts, settings, grants, receipts and feature stores are durable
only when their owner documents recovery/migration behavior.

## Sources

- `lib/paths.ts`
- `electron/main.js`
- `electron/product-profile.js`
- `electron/shared-session-fork-state.js`
- owning subsystem store modules

## Bundled third-party binaries

DeskDive ships read-only inside the app (`<resources>/deskdive`, pin and licenses
in `standalone/addons/deskdive`). It has no mutable state, receipt or managed
root; `build-resources/` is a gitignored build staging directory. See
[`deskdive.md`](../features/system/deskdive.md).
