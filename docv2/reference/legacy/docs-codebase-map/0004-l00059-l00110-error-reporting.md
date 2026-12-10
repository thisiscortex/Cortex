## Error reporting

| Location | Ownership |
| --- | --- |
| `electron/observability/` | Shared projection, configuration, signed queue, host, SDK/bootstrap, console/IPC/error boundaries, health observer, private-map packaging and isolated packaged fault probes |
| `lib/observability/` | Generated trusted source/route/channel JSON shared by Next and Electron, Next/browser capture, request isolation, native bridge types and environment scrubber |
| `instrumentation.ts`, `instrumentation-client.ts`, `app/global-error.tsx` | Framework bootstrap, request/root error boundaries |
| `app/api/observability/health/route.ts` | Private content-free native-host liveness probe |
| `components/observability/` | Error-reporting Settings panel and co-located token-based CSS |
| `products/cortex/observability.json` | Public Cortex-only Sentry ingest/project configuration |
| `scripts/observability/`, `scripts/verify-observability.ts`, `scripts/verify-observability-electron.mjs`, `scripts/verify-observability-packaged.mjs` | Source/route/channel inventory, route loader, source-map upload, policy/delivery/health/lifecycle fixtures and disposable Electron/package qualification |

Behavior, data boundaries and qualification: [OBSERVABILITY.md](OBSERVABILITY.md).

Use this map to get from a task to the smallest relevant part of the repository. `AGENTS.md` is the task router; this file explains the implementation areas in more detail.
Use this map to get from a task to the smallest relevant part of the repository. `AGENTS.md` is the task router; this file explains the implementation areas in more detail.

`components/chat/composer/ComposerWorkingDirectory.tsx` and its co-located
`composer-working-directory.module.css` own the visible draft folder button,
keyboard-accessible menu and browser directory input. The existing native
`pickDirectory` bridge opens folder selection/creation. The workspace hook
`components/session-workspace/hooks/useLastActiveWorkingDirectory.ts` remembers
the last opened local session cwd for unscoped New Session drafts. Mounted
checks live in `scripts/session-transcripts/working-directory-regression.tsx`
and `composer-toolbar-regression.tsx`.

`NewLocalSession` and `NewSessionButton` open `NewSessionContextMenu.tsx`
(`new-session-context-menu.module.css`) on right-click or keyboard context-menu
activation. Its create-folder item calls the existing `startNewFolder` workspace
action, and its body portal clamps to the zoomed viewport with native-view occlusion.
`lib/project-label.ts` generates project names; `lib/session-catalog/engine-labels.ts`
gives engine lists the catalog's names. `RecentsHeading.tsx` holds the slot that `LocalPanel` fills with
`CollapseAllFoldersButton.tsx`; `hooks/useSidebarCollapsedProjects.ts` owns each
folder's remembered open state.
`NewFolderButton.tsx` sits beside `NewSessionButton` (`new-local-session.module.css`)
and calls the same action directly.

Sidebar folder organization is owned by
`components/session-workspace/sidebarFolders.ts` (validated storage/drag schema,
canonical session identity and display projection), `hooks/useSidebarFolders.ts`
(profile-local preferences, placement and subscriptions),
`SidebarFolderDropTarget.tsx` / `sidebar-folders.module.css` (drop feedback),
and `deleteGroupedSessions.ts` (exact visible-member deletion).
`LocalPanel` projects the catalog while keeping Pinned on canonical rows;
`ProjectGroup` resolves all row actions through the original slug.
`useSidebarDragAutoScroll` scrolls `#sidebar-body` during a sidebar drag, also
while the cursor is outside the list.
`useWorkspaceKeyboardShortcuts` and Electron's File menu/preload own new-session
and new-folder shortcuts. `scripts/verify-sidebar-folders.ts` checks grouping
and deletion boundaries; `scripts/session-transcripts/sidebar-folders-regression.tsx`
mounts real shortcuts, LocalPanel and drag/drop through the composer toolbar verifier.

