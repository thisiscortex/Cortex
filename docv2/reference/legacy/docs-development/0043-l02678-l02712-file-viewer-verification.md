## File viewer verification

`bun run verify:file-viewer` runs native read/sender/picker/window regressions,
file-target and syntax fixtures, then mounts the production File viewer inside
an isolated Electron window. The mounted proof reads synthetic local text/code,
Markdown, HTML, image and PDF through the actual native controller; checks HTML
source-first UI/Code switching, opaque sandboxing, preview-local storage,
gesture zoom and the separate-window handoff; checks visible
syntax colors in both themes, paging/context, missing-file recovery, picker
grants, process/system-temp roots, nested document/project path resolution,
unique bare-basename recovery, duplicate/incomplete fail-closed behavior,
native project-root containment and sanitized missing-path errors,
native Copy path/Copy page/context-menu copy, late-response rejection and file
context menus. It creates temporary
userData/sessionData before Electron ready, retains real HOME and never uses a
user conversation as a fixture. The window is visible by default for PDF display inspection;
`CORTEX_FILE_VIEWER_VISIBLE=0` is only a nonvisual test mode. Artifacts are printed on completion.

Also run `verify:chat-markdown`, `verify:chat-markdown:surfaces`,
`verify:file-preview`, `verify:session-transcript-renderer`, typecheck and the
normal application build. Native macOS Finder behavior and physical Windows
Explorer/package behavior remain distinct from synthetic IPC assertions.
Baseline/replay instructions are in `plans/file-viewer/baseline-2026-10-27/`.

When invoking checks from a packaged Cortex session, remove inherited
`__NEXT_PRIVATE_STANDALONE_CONFIG` for a source build: it is serialized runtime
configuration, not a complete source-build config. The normal source build used
for File viewer verification is
`env -u __NEXT_PRIVATE_STANDALONE_CONFIG NODE_OPTIONS=--max-old-space-size=8192 bun run build`.
The transcript renderer's Profiler assertions require
`env -u __NEXT_PRIVATE_STANDALONE_CONFIG NODE_ENV=development bun run verify:session-transcript-renderer`
when the calling host inherited `NODE_ENV=production`. The full renderer suite
also invokes its existing catalog-delete race/generation-tail checks before
comparing the strict expected assertion list.

