# Runtime modes

## Web development

`bun run dev` starts Next. HTTP-only features work. Electron-only browser,
native bridge, PTY, web-history and OS capabilities are unavailable unless a
real native controller supplies the expected loopback environment. A mock or
route fixture is not native acceptance.

## Electron development

The Electron development launcher coordinates Next and `electron .` using one
resolved product profile. The renderer uses a development URL; main/preload and
provider children are real local processes. Dev state must not overwrite a
released app's profile-owned state.

## Packaged Electron

Next runs from standalone packaged resources. Electron resolves product
identity before child processes, sets state/support roots, owns Chromium
partitions and loads only packaged assets. Missing copied scripts/native
artifacts can pass source tests but fail here.

Desktop Turbopack builds load `@jitl/quickjs-singlefile-cjs-release-sync`
as a server external. Its embedded WebAssembly bytes must survive unchanged
for Accountant template execution. Verify the dependency resolves inside
the packaged standalone directory and the Accountant routes load.

The standalone server keeps Next's `experimental.preloadEntriesOnStart`
disabled. A desktop process has one local renderer and hundreds of App Router
API entries; eagerly requiring every entry before the first workspace request
adds cold-start module and antivirus I/O without benefiting later route
correctness. Pages and API routes load lazily on first use instead.

## Desktop shutdown

Electron waits for the main process cleanup and the Local Concierge host
before quitting. Either owner can resume quit first. A repeated quit request
while cleanup is in flight waits for the same work, including chat sealing
and stopping active server turns. The chat lock controller uses one fresh
loopback HTTP connection for concurrent lock-all callers. It requires a valid
lock list before releasing guardians for sealed chats. A failed request blocks
normal quit and can be retried by a later explicit quit.

On Windows, run `bun run verify:windows-unpacked` repeatedly against the
packaged app. Check the exit code, the 30-second post-report deadline and
the absence of remaining packaged processes, in addition to all eight checks.

## Product isolation

Cortex and W3I may share code and provider transcripts, but not Electron
`userData`, Chromium partitions, mutable product state, single-instance locks,
updater identity or product-only extensions. Session fork/merge lineage is the
intentional shared-state exception.

## Acceptance implication

For renderer/provider/Electron/native changes, verify the real app before
encoding a regression fixture. For release/packaging work, follow
`docs/RELEASE.md`; v2 does not replace that specialized procedure yet.

## Sources

- `electron/main.js`
- `electron/product-profile.js`
- `electron/development-instance.js`
- `scripts/electron-dev.js`
- `next.config.mjs`
- `lib/product/`

## Bundled server exit

In packaged builds Electron main restarts the bundled Next server if it exits unexpectedly, on the same port, at most three times per minute (`electron/server-respawn.js`). Quitting does not restart it.
