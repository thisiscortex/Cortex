# Product variants

This repository supports two desktop product identities over one shared
platform: Cortex (`cortex`) and W3I (`w3i`). `main` owns the neutral product
contract, both profiles, and empty W3I extension entrypoints. Product-specific
W3I runtime modules are owned by the long-lived `w3i-main` branch.

## Identity contract

`ProductProfile` is the only source for package/product names, bundle ID,
Electron `userData`, writable state directory, Chromium partition, release
repository/tag/artifact names, branding assets, and OS metadata. Profiles are
checked in as `products/cortex/profile.json` and `products/w3i/profile.json`.
`productName` remains the technical bundle/executable identity (`W3I.app` in the
release archive and `W3I.exe`; see below for the macOS install path); `marketingName` is the name shown by the OS and in the workspace
(`Web3Intelligence`). Electron Builder uses the marketing name for macOS bundle
metadata and Windows executable version information while `executableName`
keeps the bundle path stable. The macOS `afterPack` hook adds localized display
metadata before signing. The Windows installer reads the packaged profile for
shortcut labels. Neither display-name path changes `appId`, `userData`, the
state directory, or release asset names.
Windows shortcuts also store that exact `appId` as their AppUserModelID; the
installer and packaged notification adapter register the corresponding per-user
display name. Cortex and W3I notification identities remain separate, including
when a legacy shortcut needs repair.
Historical `CORTEX_*` environment variables and protocol names remain
compatibility interfaces; they do not select a product or permit shared state.

Fincept Terminal (`fincept-terminal`), Vibe-Trading (`vibe-trading`), and fomo
(`fomo`, app repository `thisiscortex/w3i-fomo`) are W3I-only catalog apps.
Their hosted and app-owned listing templates declare `products: ["w3i"]`;
default/Cortex catalog requests omit them and W3I opts in with `include=w3i`.
Their app IDs and signed package tracks remain compatible across the fomo
repository rename. AG-UI/MCP, site bridge, and native App API 1.5 confirmation
are shared host infrastructure, so their presence on `main` does not make these
apps Cortex products. The native confirmation title uses the running Electron
app name. Meta setup, its connection gate, and setup errors use the active
profile’s `marketingName`; its sign-in instructions use `browserName`.

The resolver selects exactly one product in this order:

1. explicit `APP_PRODUCT_ID` from CI or a local launcher;
2. immutable `resources/product-profile.json` in a packaged application;
3. a configured noncanonical development identity;
4. the `w3i-main` checkout name for local development;
5. Cortex for `main` and the fail-safe fallback.

`scripts/electron-dev.js` resolves once and passes the resulting environment to
both Next and Electron. Electron main also passes that resolved ID to the
workspace preload through a BrowserWindow argument; preload rejects a missing
or invalid ID rather than silently defaulting to Cortex. Packaged builds bake
the selected profile during `afterPack`; packaged runtime never needs Git or a
branch name.

The main workspace renderer remains context-isolated with Node integration
disabled. Its trusted preload is intentionally unsandboxed because it loads the
checked-in product registry before exposing its fixed renderer bridge; that
does not grant Node access to renderer content.

## Extension boundary

Shared coordinators load product entrypoints instead of containing scattered
product conditionals. The stable entrypoints are:

- `products/<product>/extensions.ts` for App Store and renderer declarations;
- `products/<product>/electron-extensions.js` for native lifecycle owners;
- `products/<product>/preload-extensions.js` for context-isolated bridge
  fragments.

Registries reject duplicate IDs, entries belonging to a different product, and
preload key collisions. Electron extensions use `start()` and `dispose()`;
disposal runs in reverse registration order. W3I entries remain empty on
`main`; `w3i-main` adds imports only through those entry files. Next routes for
W3I features remain additive route files which validate input and delegate to
W3I domain modules.

On `w3i-main`, `products/w3i/electron-extensions.js` owns the Hedge Fund,
Auction, One Tap Sell, and Sweet Wallet Dashboard controllers, while
`products/w3i/preload-extensions.js` owns their bridge namespaces.
`products/w3i/extensions.ts` owns W3I App Store definitions and its
`renderer.analytics` Firebase declaration (shared `lib/analytics/` is a no-op
for a product without one), and
`components/appstore/w3iNativeAppAdapters.ts` is the keyed presentation adapter
for native status/install/open/uninstall actions.

Do not introduce `.gitattributes merge=ours`, dynamic filesystem discovery,
positional registration, or `if (product === 'w3i')` branches in shared
coordinators. A new product capability belongs in its product entrypoint and a
separate feature module.

## State and release isolation

`build:isolated-test` derives an Isolated Test profile from the explicitly
selected product (or the current checkout profile), preserving its product ID
while separating package/bundle identity, Electron storage, app state and
browser partition. Its explicit isolated-test bundle/state suffixes also exclude released-app
shared fork lineage. The snapshot clears release metadata and is locally signed
for testing only. CLI-provider auth/history remains provider-owned and is not
cloned or isolated by this application profile.

Windows update discovery uses the active profile's distribution repository and
Windows archive name. W3I selects `W3I-win-x64.zip` from its own public channel,
skipping newer macOS-only or incomplete releases; it does not request a Cortex
archive. Explicit published-channel overrides still take precedence. W3I's
installer remains x64-only and refuses ARM64 hosts.

`build-installer.ps1 -ProductId cortex|w3i` embeds the selected profile, reviewed
installer/setup scripts and checksums. Windows output is `W3I Installer.exe`
or the compatible `Cortex AI Installer.exe`. The profile selects app/archive
identity, public repository and state/config roots; source scripts also use
`APP_PRODUCT_ID` when a local profile is available. Public graphical installs
remove inherited developer GitHub tokens to prevent selecting a private Cortex
channel for W3I. They also clear inherited `CORTEX_VERSION`/`CORTEX_LOCAL_DIR`
and set `CORTEX_PUBLIC_REPO` from the embedded profile. Graphical installs always
resolve that product's newest complete stable Windows release; direct script
invocations retain explicit version/offline overrides.

Electron applies the product-specific displayed app name, `userData`, `sessionData`,
state root, and persistent browser partition before the single-instance lock or
native controller startup. This allows Cortex and W3I to run concurrently
without sharing Chromium data or a lock. Release workflows set only
`APP_PRODUCT_ID`; `electron-builder.config.cjs` and the selected profile own
identity and artifact naming. Self-update restart messages, native update-menu
results, accessibility labels, and the displayed update-log path also resolve
from that active profile instead of embedding the Cortex identity.

The same profile owns disjoint loopback ranges. Cortex desktop uses
`31000–31999` in development and `32000–32999` when packaged; W3I uses
`33000–33999` and `34000–34999`. Host-allocated Store apps use Cortex
`35000–35999`/`36000–36999` or W3I `37000–37999`/`38000–38999` for local
checkout/registry packages respectively. Explicit `PORT` and saved user app
ports remain overrides. Token-authenticated launch-private bridges use
operating-system-assigned ports and exact URLs instead of shared constants.

HTML artifacts installed as desktop apps follow the same boundary. Cortex owns
`cortex://app/<id>`, `cortex-installed-app://<id>/`,
`persist:cortex-installed-app-<id>` and `~/Applications/Cortex Apps/`; W3I owns
the corresponding `w3i://`, `w3i-installed-app://`, `persist:w3i-…` and
`~/Applications/Web3Intelligence Apps/` identities. The record/snapshot/audit
root is always the active product's Electron `userData/installed-apps`; neither
product discovers, migrates, launches or removes the other's apps. A dev launch
uses `<product> Development` userData and therefore cannot mutate the installed
release's apps or launchers. Packaged native Electron Mini Apps embed only the
validated product storage-owner name and app UUID; their bootstrap derives the
same product portable store and a separate `<product> Installed Apps/<uuid>/native-runtime`
profile, so Cortex/W3I/release/development and same-title apps remain isolated
even when the workspace process is closed.
Electron native trust and managed source copies remain below that same active
product root (`native-trust/`, `native-workspaces/`). Their receipts bind the
product-owned Installed App UUID and source hash, so Cortex, W3I and each
Development profile cannot trust, reuse, prepare or uninstall another profile's
native workspace. Workspace-owned dependency cache/HOME/temp, `node_modules` and
the exact-lock dependency receipt remain under that same product/app/source-hash
root and are never shared across profiles. Electron runtime, native-run consent,
dev profile and live process ownership use that same boundary.
Windows source shortcuts retain the owner product with a bounded
`--installed-app-product=cortex|w3i` argument and retain the Development owner
with `--installed-app-development`. Both require a valid installed-app UUID;
packaged builds ignore these selectors and use their baked identity. Windows
Development shell storage is separate from ordinary product shell storage.
macOS keeps its existing bundle-marker/profile selection.
Transient HTML previews are isolated the same way at the origin boundary:
Cortex registers `cortex-html-preview://<uuid>/` and W3I registers
`w3i-html-preview://<uuid>/`. Their bounded snapshots live only in the owning
Electron process and disappear when the preview window closes.
Each installed shell adds the app UUID below that product's native userData and
bundle/AppUserModelID namespace. Its private Next server still reads only the
owning product's installed-app index; a Cortex shell cannot resolve W3I state or
vice versa.

The shared-model feature keeps its consumer ledger under the active profile's
state-directory name and its fallback GGUF/GGML cache under
`$XDG_CACHE_HOME/<product>-models`. Upstream Hugging Face, Ollama, and Whisper
stores retain their native paths; product-owned metadata is never migrated
from the other application.

For a `main` to `w3i-main` integration, use a merge commit on the currently
checked-out `w3i-main` branch. Creating or switching a branch or worktree
requires an explicit user request, as required by `AGENTS.md`. Run
`git merge-tree` and list files modified by both sides before merging. Resolve
shared implementations to the current `main` version,
then reconnect W3I only through its profile and extension entrypoints. Never
choose an entire side wholesale for identity, state paths, packaging, or
release files.

## macOS artifacts

Both profiles declare `macArm64Artifact` and `macX64Artifact`: Cortex uses
`Cortex-arm64.zip`/`Cortex-x64.zip`, W3I uses `W3I-arm64.zip`/`W3I-x64.zip`.
On `w3i-main`, the release workflow fixes `APP_PRODUCT_ID=w3i` and resolves
artifact names from that profile. Both native runner jobs retain the W3I
release/extension checks, tag checkout and packaged bundle-ID assertion.
Workflow dispatch accepts an optional existing W3I tag; leaving it empty runs
build/smoke only, with no publication. Source changes were integrated directly
on the existing branch after explicit user authorization; no temporary branch
or worktree was created.

Publication requires both zips plus support and Intel smoke; releases are
prereleases until repository variable `INTEL_MAC_RELEASE_QUALIFIED=true` is set
after physical acceptance. Inspect identity/state/extension natives on both
architectures. `verify:macho-arch` rejects any foreign-architecture Mach-O in
the app, including unpacked/standalone dependencies. Local W3I packaging uses
`APP_PRODUCT_ID=w3i`; this does not bring W3I-only extensions into `main`.

## Verification

Run `bun run verify:product-platform`, `bunx tsc --noEmit`, `git diff --check`,
and a production build after product-platform changes. W3I additionally runs
its focused feature and release verifiers. A packaged acceptance pass must
prove the baked product profile, product-owned state paths, browser partition,
bundle ID, updater repository, and artifact names.
`.github/workflows/w3i-main-boundary.yml` fetches `origin/main`, runs
`scripts/verify-main-merge-readiness.mjs`, and then runs the product/W3I gates,
typecheck, whitespace check, and production build with `APP_PRODUCT_ID=w3i`.

For W3I, also inspect `Info.plist` and `en.lproj/InfoPlist.strings` in packaged
arm64 and x64 apps and confirm the Dock, Finder, About, update dialogs and notifications
show `Web3Intelligence` on a real macOS install. An in-app update must preserve
W3I state directories. `install.sh` installs the release archive's `W3I.app`
as `/Applications/Web3Intelligence.app` and removes an older `/Applications/W3I.app`
with the same bundle ID once the new copy is in place.
