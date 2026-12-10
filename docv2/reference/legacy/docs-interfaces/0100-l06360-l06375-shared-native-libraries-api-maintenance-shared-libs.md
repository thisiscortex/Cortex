### Shared native libraries (`/api/maintenance/shared-libs`)

`POST /api/maintenance/shared-libs` hardlinks byte-identical native libraries
(for example torch and numpy binaries actually installed in each runtime) across Cortex's Python venvs into
`<data>/shared-libs/store`. Same-origin only (an `Origin` that does not match
`Host` gets 403). A dry run is the default; only `{"dryRun": false}` changes
files. The JSON result is `{status: "done"|"already-running", dryRun, groups[],
relinked, bytesSaved, skipped[], pruned[], holder?}`; `bytesSaved` counts an
inode only when its last extra path was replaced, `skipped[].reason` names why
a path was left alone (signed app bundle, cross-volume, changed during the run,
store entry mismatch). Only one apply runs at a time. Environment: the App Store
stack environment carries `UV_CACHE_DIR=<data>/shared-libs/uv-cache` and
`UV_LINK_MODE=hardlink` unless the variable is already set; `CORTEX_SHARED_LIBS_DEDUPE=0`
disables the automatic run after the Pocket venv build; `CORTEX_VOICE_STT_DIR`
overrides the voice-stt root. CLI: `bun run dedupe:shared-libs [--apply]`.

