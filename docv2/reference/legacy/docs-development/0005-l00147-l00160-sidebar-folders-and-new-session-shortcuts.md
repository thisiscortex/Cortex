## Sidebar folders and new-session shortcuts

Run `bun run verify:project-labels` for generated names, same-name parents and
name-independent project matching. Run `bun scripts/verify-sidebar-folders.ts` for immutable catalog projection,
identity/fallback/drag validation and exact visible-member deletion (including
partial failure). `bun scripts/verify-session-transcript-renderer.mjs
--composer-toolbar-only` additionally mounts Cmd/Ctrl/native shortcut dispatch,
listener cleanup, drag/drop, canonical opening/deletion, provider isolation,
empty/collapsed folders, collapse/expand all, remembered open state, remount persistence and narrow theme/font layouts.
Keep `bun run verify:session-pins`, typecheck, Electron main/preload syntax
checks and `bun run build` as regressions. Native menu/dialog changes need an app
restart; the mounted drag checks use disposable Electron state and mocked
provider requests, not the user's live conversations.

