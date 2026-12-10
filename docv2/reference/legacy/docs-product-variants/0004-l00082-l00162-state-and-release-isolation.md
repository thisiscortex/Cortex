## State and release isolation

`build:isolated-test` derives an Isolated Test profile from the explicitly
selected product (or the current checkout profile), preserving its product ID
while separating package/bundle identity, Electron storage, app state and
browser partition. Its explicit isolated-test bundle/state suffixes also exclude released-app
shared fork lineage. The snapshot clears release metadata and is locally signed
for testing only. CLI-provider auth/history remains provider-owned and is not
cloned or isolated by this application profile.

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

Electron applies the product-specific app name, `userData`, `sessionData`,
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

For a `main` to `w3i-main` integration, use a merge commit on a temporary
integration branch. Run `git merge-tree` and list files modified by both sides
before merging. Resolve shared implementations to the current `main` version,
then reconnect W3I only through its profile and extension entrypoints. Never
choose an entire side wholesale for identity, state paths, packaging, or
release files.

