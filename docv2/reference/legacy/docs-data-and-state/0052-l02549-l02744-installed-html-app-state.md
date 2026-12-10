## Installed HTML app state

Project detection and runtime decisions added to the inspect path are read-only
derived metadata in this phase. They do not add an index field or a new state
root: every inspect re-resolves the canonical HTML path and engine-owned session
cwd, rereads bounded project markers and recomputes the decision from the current
snapshot hash. A `cortex-miniapp.json` is ordinary user Project source, not
Cortex state, and it may contain only the documented exact-field relative-path,
capability and compiled-adapter contract—never a grant, token, command or saved
permission answer. Native runtime receipts remain separate owner-only state;
the installed index stays version 1 and records only a verified committed native
runtime projection after the two-phase install succeeds.

Electron native-source preflight is also derived and read-only. Every Inspect
rebuilds an in-memory version-1 manifest containing ordered relative paths,
per-file SHA-256/size, aggregate bounds, compiled adapter/version, entry and a
deterministic source hash. Absolute project root and parsed package metadata stay
server-side; the renderer receives only the path-free inventory/check summary.
`node_modules`, `.git`, build/cache/output roots, logs, `.env*`, `.npmrc`,
`.yarnrc.yml` and `.pypirc` never enter the manifest/hash or a future managed
workspace. The manifest is not persisted and is not native trust, build or local
validation state.

Both native adapters require the source-owned package contract documented in
`MINIAPP_NATIVE_LAYOUT.md`: root `index.html`, exact
`packageManager:"bun@1.3.14"`, only `bun.lock`, and hash-bound
`cortex:build`/`cortex:run` script bodies. npm/pnpm/Yarn and legacy Bun lockfiles
remain ordinary source bytes but make preflight ineligible. Generated `dist/`
is excluded from source/authorship evidence; Electron main deletes stale managed
output and recreates it only through `bun run cortex:build` after exact-revision
confirmation.

On Windows, frozen Electron dependency commands use a private temporary junction
to this same managed revision so Bun does not exceed legacy path limits. The
full source-hash directory, trust, dependency receipts and cache remain in place;
only the execution alias is removed when the command finishes. macOS paths are
unchanged.

`native-trust/<app-id>.json` is the owner-only v1 acceptance receipt for one
Electron source hash/adapter/file-byte inventory. `native-workspaces/<app-id>/
<source-hash>/source/` is the stable-read managed copy of exactly those manifest
files; sibling `workspace.json` binds the same receipt plus preparation time and
`current.json` is a metadata-only pointer. All files are `0600` and directories
`0700` where supported. Before dependency preparation these roots contain no
excluded dependency/build/cache/credential files or generated output. The
separate confirmed dependency step creates only workspace-owned
`source/node_modules`, `runtime-home/`, `tmp/`, `bun-cache/` and a `0600`
`dependencies.json`. That receipt binds app ID, source hash, `bun.lock` hash,
adapter/version, Bun version, `frozen:true`, `lifecycleScripts:false`, timestamp
and a bounded redacted log tail. It contains no command path, source path or
credential. Exact retries reuse the content-addressed directory; a newer source
leaves the old receipt stale rather than authorizing it. Uninstall validates and
removes only the exact app-owned workspace/trust targets.

Windows x64 Rust setup reuses compiler files under
`CORTEX_DATA_DIR/toolchains/rust-windows-x64/{cargo,rustup}`, separate from
each app's frozen dependency workspace. The existing private-state ACL helper
secures the owner directory; linked paths are refused. Setup removes its
temporary checksum-bound `rustup-init.exe`. Progress/log tails are process-local;
readiness after relaunch is established from actual pinned binaries. Custom
Cargo/Rustup homes and `--no-modify-path` preserve the machine PATH and the
user's default Rust installation. Builder injects these homes only into Windows
Tauri builds, preserving its credential-free environment allowlist.

The same workspace/trust schema now binds either
`electron/cortex-electron-v1` or `tauri/cortex-tauri-v1`; a receipt for one pair
is stale for the other. A trusted Tauri revision may contain
`tauri-dependencies.json`, private `cargo-home/`, `cargo-target/`, Bun cache and
temporary roots. The receipt binds the combined Cargo/Bun lock hash, exact Bun,
cargo and rustc versions, frozen/locked flags, redacted bounded tail and install
time. It contains no registry token, proxy, source path or host credential.
Pinned adapter `cortex-tauri-v1@1.2.0` uses Bun 1.3.14 plus cargo/rustc 1.92.0.
A Tauri revision
may additionally contain `frontend-dist/`, `adapter-icons/`,
`tauri-adapter-build.json`, `local-artifact/`, `local-artifact.json` and
`dev-consent.json`. The frontend directory contains only the bounded regular
`dist/` tree produced by the managed `cortex:build` invocation, never
`node_modules` or `src-tauri`; the icon/default-window inputs are adapter-owned
generated state. Electron artifacts likewise contain this generated tree under
their app resources. Artifact and
consent receipts bind the same source/lock/adapter, bundle, binary and artifact
hashes and are invalid after any tuple changes.

The standalone `@cortex/miniapp-cli-sdk` owns no durable Cortex state. It reads
the user's existing Codex, Claude, Muse Code, Antigravity, Grok or Kimi executable/auth
home through a reviewed child environment, so the SDK itself writes no
credential, token, endpoint, app grant or receipt. Prompts exist in child stdin,
NDJSON, process memory or an owner-only temporary prompt file, never argv;
normalized events and bounded redacted errors are returned to the app-owned
transport only. Codex `--ephemeral`, Claude `--no-session-persistence` and Muse
Code `--no-session-log` suppress provider transcripts when requested.
Antigravity, Grok and Kimi expose no qualified no-session mode, so their SDK
agents default to persistence and reject explicit ephemeral configuration.
With explicit `persistSession:true`, the provider instead writes its ordinary
`~/.codex/sessions` or `~/.claude/projects` transcript. The SDK holds the
current provider ID in process memory and returns it to the native app; it does
not persist the ID itself. If the app saves that ID for relaunch, it belongs in
app-owned native state and must never be accepted from an untrusted renderer.
Cortex reads the same provider transcript directly, so no duplicate Cortex
session, transcript copy, token or registration record is created.
The packaged read-only SDK copy under `standalone/miniapp-cli-sdk`
contains only `package.json` plus its declared publish files. A generated native
project may copy those bytes into its own `vendor/miniapp-cli-sdk`; that vendored
source is project data, not mutable Cortex state.

Computer control by a standalone Mini App keeps its state in the app's own
`userData`: `computer-use/driver/<descriptorId>/<target>/` plus `active.json` (the
verified driver), `computer-use/audit.jsonl` (action name, app, result and code
only: never text, coordinates, element ids or images) and `cli-settings.json#computer`
(`apps`, and `consent` bound to the app version). Per-run handoff and socket
folders are owner-only temp directories deleted when the run ends. The hosted
preview keeps no durable computer state: a grant lives in memory on its window
and ends with it.

The same revision root may contain `electron-cache/`, the checksum-verified
package runtime under managed `node_modules/electron/dist`, `dev-profile/`, and
two owner-only receipts. `electron-runtime.json` binds source/lock/adapter,
Electron version, platform, architecture, relative executable, binary SHA-256/
size and preparation time. `dev-consent.json` repeats that tuple plus the native
consent time. Neither stores an absolute source path, command, environment or
credential. A source/lock/binary change makes consent unusable; uninstall
removes the whole app-owned root after Electron main stops its process tree.

That revision root may also contain `native-debug.log`, owner-only mode `0600`
where supported. A new owned run resets it; the file then holds at most 1 MiB of
redacted, timestamped `system|stdout|stderr` records, including Electron's
forwarded renderer console. It may contain app-authored diagnostic text, so it
is never attached to a provider prompt, support archive or network request
automatically. Debug IPC returns only a maximum 128 KiB tail and never the path.
Stop/failure keeps the last run for inspection; a new run replaces it, and
uninstall removes it with the app-owned native workspace.

After explicit local packaging consent, the same revision owns
`local-build-consent.json`, `local-artifact.json` and `local-artifact/<name>.app`
on macOS. Windows Electron uses `local-artifact/app/CortexMiniApp.exe` with its
runtime/resources tree; the receipt records `platform:win32` and
`signature:unsigned`. Windows install receipts require the fixed `app` directory
and `CortexMiniApp.exe` relative executable, with identity and whole-tree hashes
verified before launch. Its Start Menu shortcut carries the app's own AUMID.
The receipt binds Installed App/source/lock/adapter/runtime hashes, derived bundle
ID, visible name, architecture, executable and whole-bundle hashes, file/byte
counts, ad-hoc signature status and build time; it is mode `0600` and contains
only paths relative to the revision. A staging directory is promoted by rename.
If packaging/signing/readback fails, staging is removed and the previous
artifact/receipt are restored. Uninstall removes these files with the app-owned
native workspace. They are local runtime artifacts, not DMG/Store distribution
outputs.

After local install, `<Electron userData>/installed-apps/native-installs/<app-id>.json`
is an owner-only receipt for the exact source/lock/runtime/artifact hashes,
bundle identity, product name, architecture, relative executable and
install/validation times. The installed bundle lives under the product-scoped
launcher root at `<launcher-root>/<app-id>/<name>.app`; temporary install and
rollback siblings are private and removed after commit or recovery. The receipt
and app directory are promoted before `index.json.runtime` is committed, but a
record failure restores both previous values. `index.json.runtime` contains the
same path-free validation tuple and never an executable or absolute bundle path.
Open rechecks the receipt and bundle; uninstall stops only processes beneath
that app-ID owner and removes the owner/receipt before deleting the existing
app-owned workspace and portable data. LaunchServices/Spotlight registration is
derived OS metadata, not Cortex state: install and every Open force-register the
exact `.app`, then best-effort imports and reads back
`kMDItemCFBundleIdentifier`. The receipt may retain
`spotlightIndexed:false` for the just-completed install, but indexing policy
never invalidates verified app bytes. Uninstall best-effort unregisters the
same owned bundle before byte removal.

The native broker capability is not state. Its 256-bit token lives only in the
running Cortex process and the exact child environment; it is never written to
the artifact, receipt, index, Project source, portable store, log or renderer.
The Unix socket is mode `0600` under a bounded short temporary path (Windows
uses a product/app-scoped named pipe), and is removed on broker close. The
installed `.cortex/native-bridge.cjs` contains transport code but no endpoint,
token or app-specific value. Its sibling `runtime.json` contains only version,
stable app UUID, visible title, validated product storage-owner name and the
relative original main entry; it has no absolute path or credential. The fixed
bootstrap and storage runtime use that descriptor to keep portable data on the
same stable app UUID, so hosted and offline native writes share one owner-only
store instead of synchronizing copies.

`<Electron userData>/installed-apps/` is product- and development-profile
scoped. `index.json` is an atomic owner-only v1 index containing app id/title,
generated icon descriptor (`background`, `accent`, fallback `glyph`, bounded
`symbol` motif), visible integer `revision`, runtime snapshot hash and
pre-vendoring source hash, provider/session/canonical source
path and authored/downloaded provenance, external
origin allowlist, hash-bound grant, remembered per-action prompts, optional
path-free native runtime validation record, and install/update timestamps. For a
confirmed source outside both Project and Home, the
source additionally records `projectCopyPath` pointing at the immutable managed
copy inside that Project. It contains no provider credential or host bearer.
Indexes written by older builds may contain `llmProvider`; schema migration
accepts it so the app remains readable, but unified AG-UI ignores and drops it
on the next record write. Provider/model/reasoning always come from current
Cortex settings and are never miniapp state.

