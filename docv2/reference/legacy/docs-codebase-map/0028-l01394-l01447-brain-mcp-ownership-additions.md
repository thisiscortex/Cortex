### Brain MCP ownership additions

- `components/perspectives/{YoutubeSourcePane.tsx,useYoutubeSource.ts}`: unified
  channel/video source entry, progressive channel expansion, seed retention,
  stale-request cancellation and twenty-source UI guard.
- `app/api/perspectives/youtube/resolve/route.ts`: additive public metadata
  resolver; legacy scan remains channel-only.
- `tests/perspectives/youtube-video-api-mcp.test.ts`: video resolver/build
  contract and MCP parity coverage.

- `tests/perspectives/youtube-{channel,api-mcp,build}-baseline.test.ts`,
  `youtube-ui-baseline.fixture.tsx`, `scripts/verify-youtube-ui-baseline.cjs` and
  `scripts/run-brain-youtube-baseline.cjs`: pre-implementation channel/YouTube
  unit and mounted-component baseline, with immutable JUnit/JSON/log snapshots
  under `plans/brain-youtube-video-input/`; the original pre-implementation
  snapshot remains immutable alongside executable video-input acceptance cases.

- `lib/perspectives/history.ts`: scoped durable selection-event journal, legacy
  migration, bounded cursor/range reads and settings-receipt recovery.
- `components/perspectives/{BrainChangeDivider,PerspectiveController}.tsx`,
  `brain-change-divider.module.css`, `brainHistoryPlacement.ts`, `useBrainHistory.ts`:
  persistent avatar dividers projected separately from provider messages into
  ChatBody/history and ActiveTurnTail, with scoped paged reconciliation.
- `scripts/verify-brain-history{,-route,-ui}.ts` and
  `scripts/session-transcripts/brain-history-regression.tsx`: isolated storage,
  API/MCP, placement and mounted Electron regression coverage.

- `lib/perspectives/{build,jobs,job-owner,media,preferences,session}.ts`: shared build,
  provider/home/session-owned UI/MCP job lifecycle, fixed local transcription, host preference state and
  canonical selection service used by renderer routes and Cortex MCP.
- `lib/cortex-tools/brains.ts`: fixed Brain tool adapter; schemas and validation
  stay in `scripts/cortex-mcp/core-tools.mjs` and `lib/cortex-tools/contract.ts`.
- `app/api/perspectives/preferences/route.ts`: shared pins/order/view and
  seed-only legacy localStorage migration.
- `components/perspectives/useBrainBuilds.ts`: shared job discovery, queue/cancel,
  reload recovery and current-hook UI completion handling; manager status uses
  the existing co-located theme tokens.
- `components/perspectives/BrainBuildProgress.tsx` and `BrainBuildPopup.tsx`:
  shared source counters/stage progress and the global background popup;
  co-located CSS and placement helper own layout.
- `components/perspectives/{BrainBuildObserver.tsx,brainBuildNotifications.ts}`:
  workspace-level owner-scoped progress observation, bounded in-memory receipts,
  poll handoff from session hooks, and navigation back to the owning Manager.
- `components/perspectives/BrainProgressBar.tsx`: accessible determinate or
  indeterminate primitive shared by source lookup, submission and job progress.
- `app/api/session/[slug]/[sessionId]/perspective/builds/route.ts`: canonical
  session-scoped GET/POST/PATCH job list/start/cancel surface.
- `scripts/verify-brain-jobs-ui.cjs`: mounted Electron job discovery, queue/cancel,
  reload recovery, phase/error and explicit-selection regression coverage.
- `scripts/verify-brain-compiler.ts`: captures the tool-disabled inference prompt
  to check valid 200–499 character sources, later-source retention and input budget.
- `scripts/verify-brain-mcp-contract.mjs`: strict Brain schema and authenticated
  MCP transport checks; runtime/media/live-provider proof remains separate.

