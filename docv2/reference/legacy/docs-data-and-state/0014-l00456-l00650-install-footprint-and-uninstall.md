### Install footprint and uninstall

`install.sh` and `install.ps1` record what they created in
`<data dir>/install-footprint.tsv` (owner-only on macOS): a
`# cortex-install-footprint v1` header, the identity records `product`, `app`,
`data`, `config`, `userdata` and `bundleid` (rewritten on every run), then records merged
across runs — `link` (a `~/.local/bin` symlink and its target), `runtime`
(`bun`/`node` the installer downloaded), `brew`/`brew-cask`/`winget` packages it
added, and on Windows `shortcut`, `path-entry` (User PATH) and `registry` (HKCU
keys). It is written once the support files are in place and again at the end,
so a run that fails later can still be uninstalled.

`uninstall.sh` (macOS) and `uninstall.ps1` (Windows) live in the source tree and
ship in the support bundle (they are not synced to the dist repo). Windows registers
`HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\<product>` with a
copy of `uninstall.ps1` in the app directory, so the app appears in
Settings → Apps. The uninstallers trust the footprint only after checking each
path against the shape the installer writes; without a footprint (installs that
predate it) they remove only the default app, data, `.env` and userData
locations. They stop processes by executable path (never by argv), take down
Docker Compose stacks whose compose file is inside the data dir, remove
Cortex's Claude Desktop hook entries through the app's own `uninstallHook()`
(Electron Node mode) and marker-owned skill folders (`.cortex-obsidian-skills`,
`.cortex-mcp-creator`) in the Codex and Claude skill roots — the latter only
when no other `~/.cortex-ai-sessions*` product remains. The macOS script also
unregisters the app and its nested helper bundles from LaunchServices and, when
removing data, the per-bundle-ID items macOS keeps outside userData
(`~/Library/Preferences/<id>.plist` through `defaults delete`, `Caches`,
`Saved Application State`, `HTTPStorages`, `WebKit`). The Claude Desktop hook
script always lives under `~/.cortex-ai-sessions/hooks/` (the hook installer
does not read the product profile), so a W3I or renamed-build uninstall finds
no hook of its own and leaves that shared entry to Cortex. Links and
shortcuts go only while they still point where the installer left them.
`--keep-data`/`-KeepData` keeps the data dir, `.env` and userData and drops
only the footprint.
Settings → Uninstall runs the same script from the packaged app
(`lib/app-uninstall.ts`). With “Keep my data” off it first uninstalls each
installed App Store app through the Store's own lifecycle
(`components/app-uninstall/storeAppUninstall.ts`: `/api/appstore/install`
polled to success, AI Trader through its native confirmation, `flag` products
skipped because they live only in settings), one at a time, stopping at the
first failure for Retry or Skip and continue; keeping data keeps the apps.
The script then runs detached from a temp copy, and appends its output to
`~/Library/Logs/<product> Uninstall <timestamp>.log` (`%TEMP%` on Windows),
which outlives the app, and removes its staged copy when it finishes. Without
a footprint, both scripts refuse a pinned data dir that is not the product's
default and a data dir with no `settings.json`: the app location is shared by
every HOME, so a development instance or a scratch HOME can never resolve to
the installed app. Provider CLIs, their sign-ins and transcripts, Homebrew
and winget packages are never removed; the downloaded Bun (and, on Windows,
`cortex-node`) go only with `--remove-runtimes`/`-RemoveRuntimes`.

Server-side paths use `STATE_DIR` from `lib/paths.ts`:

`STATE_DIR/session-metadata/` holds write-once, owner-only JSON records keyed
by a hash of provider, provider home and session ID. Records contain the
absolute cwd, slug, first-capture creation time and create/fork/continue/resume
origin; fork records reference their existing immutable fork archive. They
contain no prompt, transcript, credential or capability token. Publication is
atomic and preserves existing records. The directory is excluded from Git,
Next standalone tracing and packaged releases.
`STATE_DIR/session-metadata/directories/<sha256>.json` is the one mutable part:
keyed by an original directory, it holds that directory's identity (volume,
file ID, birth time) and where it was last found, so a renamed or moved project
is followed without rewriting session records. It also stores the `projectId`
from `<project>/.config.cortex.json`, the one file Cortex writes inside a user
project: a random ID, the folder path and a creation time, excluded through
`.git/info/exclude`, so a project copied elsewhere and then deleted can be found
again. It is safe to delete. See
[Session metadata](SESSION_METADATA.md) for Windows paths and capture timing.

```text
CORTEX_PROJECT_DIR, when set; otherwise the active product state directory in packaged runtime, or process.cwd() in ordinary web development
```

In a packaged install, `electron/main.js` sets `CORTEX_PROJECT_DIR` to the
configured support directory or the active profile's hidden state directory.
The historical variable name is a compatibility interface, not Cortex product
ownership. Cortex and W3I profiles use different state, Electron `userData`,
`sessionData`, and Chromium partition roots; no product may read or migrate the
other product's root. The one exception is session fork lineage: both products
list the same provider transcripts, so a fork made in one must nest under its
parent in the other. `electron/main.js` sets `CORTEX_SHARED_STATE_DIR` to
`~/.cortex-ai-sessions-shared` for the released Cortex and W3I profiles, and
`lib/paths.ts` places `session-forks/` and `session-merges/` there
(`SHARED_STATE_DIR`, falling back to `STATE_DIR`). Nothing else is shared. A
renamed develop build and ordinary development keep both stores in their own
root. On launch, `electron/shared-session-fork-state.js` copies this product's
own pre-existing `session-forks/` and `session-merges/` entries that the shared
root lacks: shared entries win, symlinks are skipped, each new entry is staged
then renamed, and the product's own copy is kept so an older build still finds
its forks. It never reads the other product's root. Chat Lock derivative capture
of a locked parent's fork archives therefore also applies to the other product.
In ordinary Next
development it comes only from an explicit process override or that checkout's
`.env`, and otherwise uses the repository root. Development intentionally does
not read the packaged app's `~/.cortex-ai-sessions.env`.

`DATA_DIR`/`SCRIPTS_DIR` are different: they derive from the running server cwd
so bundled helper scripts can be found inside the standalone resources.

The installed support/state root contains release-owned `subscriber/`,
filtered Core `scripts/`, launcher files, a generated runtime-only
`package.json`/`bun.lock`, and `support-runtime.json` (schema 1: entrypoints,
source files and bare imports with line evidence). These are release inputs,
not conversation/auth state. `setup.command` recognizes the inventory marker
outside a source checkout and installs only the runtime manifest into the
root `node_modules/`. That module tree is generated and untracked. Updates
replace support inputs while preserving settings, credentials and messenger
profiles. `scripts/install-support-runtime.mjs` stages a fresh generated module
tree, strips TypeScript declarations, standard JS/CSS source maps and fluent-ffmpeg's
coverage report from that generated runtime (JS, data, native binaries and
licenses remain). Runtime errors use compiled locations when maps are absent.
It then validates inventory imports, swaps `node_modules`, and reclaims obsolete
dependencies. `.support-runtime-install.lock` stores the
installer PID; `.support-runtime-backup` supports rollback/interrupted-rename
recovery. `.support-runtime-stage-*` holds generated install inputs and modules,
with a `.cortex-support-stage.json` PID/schema marker; a later install reclaims
a marked stage only after that owner is dead. Symlinked module/backup containers
are rejected. These generated files never include conversation or login state
and remain untracked. Repository setup retains its full development manifest
and postinstall skip; unmarked legacy setup is unchanged.

Old provisioned bot source may remain inert after an update; managers never
execute that fallback. Messenger dependencies/browser provisioning belong to
their App Store `current/runtime/` trees. This migration touches only Core's
generated root modules; existing browser/Python caches are not deleted.

Do not conflate the read-only packaged application/resources directory with the
writable state directory.

See `PRODUCT_VARIANTS.md` for resolver precedence and the baked packaged
profile contract.

Sensitive Builder and AI Trader state uses the shared private-state boundary.
Private-file replacement is atomic and fail-closed on every platform. On
Windows the writer first creates a collision-resistant empty `wx` staging file,
removes inherited ACLs and verifies current-user plus SYSTEM-only access from a
locale-neutral SID-based SDDL export while the same handle remains open, writes
and flushes through that handle, closes it, and uses rename as the final commit.
No fallible filesystem cleanup or ACL operation follows the rename. A
pre-commit ACL, write, flush, close, or rename failure therefore keeps the
previous canonical bytes and attempts staging-file cleanup best-effort without
masking the primary error. Cortex-owned parent
directories are cached only after their hardened ACL passes verification, and a
cache hit revalidates the live DACL so path replacement or ACL tampering cannot
bypass repair;
existing shared parents retain their ACL and only the new file is hardened.
For Cortex-owned containers, POSIX retains exact `0700` directories/executable
helpers and `0600` files. Windows does not treat `chmod` bits as proof: creation
removes inherited broad ACL entries with direct `icacls.exe` argv and grants full
control only to the current user SID plus LocalSystem, then rereads the effective
ACL and fails closed if inheritance, Everyone, Authenticated Users, or the
built-in Users group remains. Symlink targets are rejected and sensitive file
replacement is atomic. A private file deliberately placed below an existing
shared/user-owned state parent instead uses file-only hardening: the file keeps
the same `0600` or current-user-plus-LocalSystem protection, but Cortex never
changes that existing parent directory's mode or ACL. A missing parent created
for that purpose is hardened; an existing state-root symlink remains usable.
Root-level `project-pins.json`, `session-pins.json`, and `display-names.json`
use this shared-parent path because development may intentionally point
`STATE_DIR` at a checkout. The JavaScript implementation deliberately writes no
private bytes until the new file's DACL passes, but Node's `openSync` cannot pass
a Windows `SECURITY_ATTRIBUTES` descriptor at object creation. Therefore this
does not prove race-free metadata enumeration or exclude a handle opened between
creation and DACL hardening. Full Windows staging confidentiality requires a
native `CreateFileW(..., SECURITY_ATTRIBUTES, CREATE_NEW, ...)` boundary with
the current-user/LocalSystem DACL attached atomically at creation; do not claim
that stronger property from the JavaScript writer alone.
This applies to Builder credentials/config/MCP tokens/release plans and logs,
plus native AI Trader install/config/screenshot/order-failure and inference
temporary state; a security failure aborts the owning operation.

Windows setup stores or reuses only an interpreter that passed the bounded
Python version/architecture probe. `PYTHON_BIN` is an explicit candidate, not a
blind trust override; the selected literal executable path is reused for
package and voice provisioning. Generated Python environments and model caches
remain replaceable runtime state and are not packaged or tracked.

Comp AI CRM uses `CORTEX_DATA_DIR/apps/comp-crm/` (the `DATA_DIR`-derived
Cortex application data root) as a mode-`0700` managed root. Its replaceable
`source/` checkout, `config.json`, mode-`0600` `crm.env`, `postgres-runtime/`,
`postgres-data/`, install receipt, and bounded runtime log are Cortex-owned. The
overlay, embedded-Postgres package lock/helper, and MCP sidecar are read-only
packaged scripts; upstream source, downloaded native binaries, builds, and
generated databases are never packaged.

Configuration updates atomically replace `config.json` and retain a mode-`0600`
`config.backup.json`. If the primary cannot be parsed, Cortex preserves it as a
timestamped corrupt artifact and recovers the last valid backup; secrets remain
in the separately protected environment file. The install receipt records the
pinned upstream identity, manifest digest, exact output hashes, build markers,
and embedded Postgres runtime used for fast reactivation. It contains no secret
or CRM business data and is revalidated before runtime startup.

