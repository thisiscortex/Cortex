### Sidebar agent control

- `lib/cortex-tools/sidebar.ts`: bounded MCP folder list, one-directory creation,
  exact provider session checks, private desktop dispatch and outcome errors.
- `components/session-workspace/sidebarAgent.ts`: synchronous renderer command
  handler using the existing sidebar folder store, with saved owner readback.
- `components/session-workspace/hooks/useSidebarAgent.ts`: deadline-checked native
  request subscription; `hooks/useMcpSessionDraft.ts`: native blank-draft adoption
  with provider-reset ordering and optional sidebar placement.
- `electron/sidebar-agent-main.js`: request/receipt correlation, main-window/frame
  ownership and bounded timeout; `electron/session-open-main.js`: private
  authenticated `/sidebar` host alongside `/open`.
- `scripts/verify-sidebar-agent.ts`: disposable filesystem/private HTTP/IPC/store
  integration; `scripts/session-transcripts/sidebar-agent-regression.tsx`: mounted
  Electron hook, expiry, cross-provider draft and listener lifecycle regression.
- `scripts/verify-sidebar-e2e.mjs`, `scripts/sidebar-e2e-main.cjs`: full Next app,
  real MCP stdio/API/private host/preload/IPC/sidebar development E2E using a
  disposable provider catalog/profile and test-only authorizing turn. Includes
  reload persistence, UI drag/shortcuts/context menu and transcript-byte proof.

`components/session-workspace/hooks/useSidebarPlacementRows.ts` resolves moved
sidebar rows outside their source project page through the bounded catalog
resolver. It overlays display metadata without advancing native page cursors,
and invalidates results on provider/catalog-visibility generation changes.

`components/chat/composer/composer-footer.module.css` owns the compact shared
footer row: optional session project actions and editable draft working folder
on the left, plus the optional quota slot on the right, with no separate
keyboard-hint row. The session project actions are always
`components/session-apps/SessionAppsToolbar` (fold, Apps, Make it a mini app),
which places the session's project bar after itself. The project actions use one bar,
`components/session-workspace/project-bar/ProjectRunBar.tsx` (name + run-state
dot, Run/Reload, Stop, Code, Debug, ship slot) in the
`ProjectSessionBar.tsx` shell, driven by a `ProjectRunController`
(`projectRun.ts`); `ProjectStatusLine.tsx` is the matching header line under
the session name. A Cortex Builder session takes priority with
`components/cortex-builder/{BuilderSessionBar,useBuilderProjectRun,BuilderStatusBadge}`
(dev app run, Debug via `electron/builder-dev-debug-main.js`); Release opens
Builder on the project for both kinds; otherwise `components/installed-apps/useMiniAppSession.ts` (lifted to
SessionsApp, shared by `MiniAppSessionBar` and `MiniAppStatusLine`) selects the
inspect-gated entry and picks `useNativeMiniAppRun` (local Electron process) or
`useHostedPreviewRun` (preview window, `html-preview:status`/`close`), and
`MiniAppNativeDebugDialog.tsx` owns process/log diagnostics;
`lib/installed-apps/session-artifact.ts`
nominates assistant HTML candidates newest-first and keeps older valid entries
available when a secondary-file turn fails inspection; it grants no authority.
`lib/installed-apps/native-setup-action.ts` owns the shared non-technical
author/install/preview → Install as app/Run contract plus the distinct native
setup action/translation keys, so prompt routing and visible buttons cannot
drift.

