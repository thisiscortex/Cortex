### Storage (`/api/storage`)

Same-origin, `runtime = 'nodejs'`, `force-dynamic`, `Cache-Control: no-store`; no response or
request ever carries a filesystem path.

- `GET` returns `StorageUsage` (`lib/storage/types.ts`): `code` (Claude session
  count, transcript and record bytes), `codex` (Codex thread count, rollout bytes
  incl. `archived_sessions`, other `CODEX_HOME_DIR` bytes; absent without Codex),
  `runtime` (Claude Code version count/bytes, App Store app bytes, voice model bytes,
  `otherBytes` = every other folder in the state dir, counted only when
  `CORTEX_PROJECT_DIR` is set because in dev the state dir is the repo), `app` (web cache, browser panes, logs,
  other caches; present only inside Electron), `temp` (entry count and bytes of
  Cortex's own leftovers in the system temp folders; absent when there are none, and
  left out of the panel's total because the temp folders are not Cortex's own storage)
  and `incomplete`. Cached 60 s on
  `globalThis.__cortexStorageScan`; a running scan is joined; `?refresh=1` skips the
  cache. The renderer re-validates the body with `isStorageUsage`.
- `POST {action:'preview', provider?: 'claude'|'codex', olderThanDays: 30|60|90}` (provider defaults to `claude`; anything else is 400) lists the inactive sessions of that provider a cleanup would delete and returns `{token, count, bytes, examples}`;
  nothing is deleted. `POST {action:'run', provider?, token}` deletes exactly that list; a token only redeems for the provider that previewed it.
  A token is single-use and lives 10 minutes (409 `preview_expired`); one cleanup
  runs at a time (409 `busy`). At delete time each session is re-checked and
  skipped if it has an active turn, a live Claude process (Codex: a thread held open by Cortex), or newer activity.
  Deletion goes through `deleteProviderSession` (`lib/session-delete.ts`, shared with
  `DELETE /api/session/[slug]/[sessionId]`). Codex threads are listed one per thread (newest history segment is the head, sub-agent rollouts leave with their parent) and removed through the Codex engine's `deleteSession`.
- `POST {target:'temp', action:'preview', olderThanDays: 1|7|30}` and
  `POST {target:'temp', action:'run', token}` are the same preview → token → run flow for
  the Other group (`lib/storage/temp-files.ts`); any other `target` is 400. The candidate
  list is built in the server from the temp roots: top-level entries only, name matching
  `TEMP_NAME_PREFIXES`, owned by the current user, no symlink, unchanged for the window.
  Each one is re-checked before deletion, so an entry a running task has touched since the
  preview is skipped and counted in `skippedCount`. `examples[].title` is a basename, never
  a path. Its token store and single-run lock are separate from the session cleanup's
  (`globalThis.__cortexStorageTempCleanup`).

Electron (`electron/storage-main.js`, exposed as `claudeSessions.storage`):
`folders()` returns `{ids, stateName}` for the existing ones of `cortex` (userData)/`state` (the product state dir, `~/.cortex-ai-sessions` or `-w3i`)/`claude`/`claudeDesktop`/`codex`/`temp` (`/tmp`, or `os.tmpdir()` on Windows); `reveal(id)` opens `userData`,
`~/.claude`, Claude Desktop's `appData/Claude`, `~/.codex` or the temp folder (the Open folder menu shows Claude/Codex only when installed;
the id is the only argument, the path is chosen in the main process); `clearCacheAndRestart(options)` shows a confirm dialog,
clears Chromium's HTTP and code caches (never cookies or `Partitions`), then
relaunches with `app.quit()`; a development run clears and does not relaunch. Both
only answer the trusted top frame. Electron passes `CORTEX_USER_DATA_DIR`,
`CORTEX_LOGS_DIR` and `CORTEX_CRASH_DUMPS_DIR` to the server; without them the
App caches group is hidden.

