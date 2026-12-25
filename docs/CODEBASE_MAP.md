# Codebase Map (legacy omnibus)

> Use [`../docv2/source/README.md`](../docv2/source/README.md) and generated
> per-code-file owner evidence for maintained routing.

- `lib/voice/context/startup-memory.ts`: bounded process-only, identity/revision
  scoped semantic orientation, source selection, structured-output validation,
  single-flight generation and lock/TTL eviction for voice prewarm/start.
- `lib/voice/context/startup-memory.test.ts`: source/coverage/revision/evidence
  validation and cold/warm orientation budget regression checks.
- `lib/voice/realtime-speech-gate.test.ts`: reordered host/WebRTC result delivery,
  interruption, delayed old task and consecutive-turn audio gate regressions.
- `scripts/analyze-voice-latency.mjs`: content-free local timing report with
  p50/p95, missing-tool coverage and explicit acoustic/proxy distinction.
- `scripts/analyze-voice-latency.test.mjs`: uncertainty, deduplication and
  provider/model/reasoning separation checks for latency reporting.

## Skill bundle installer

- `app/api/skill-bundles/route.ts`: loopback install intent, asynchronous jobs,
  Antigravity configuration lease and per-job status.
- `scripts/mcp-creator/skills/mcp-creator/scripts/install-bundle.mjs`: reviewed
  recipe validation, complete payload, dependency install/probe, MCP stdio smoke,
  native registration/readback and durable receipts for four providers.
- `scripts/mcp-creator/skills/mcp-creator/references/install-all.md`: repository
  inspection and recipe preparation workflow linked by the mcp-creator skill.
- `scripts/verify-skill-bundles.mjs`: dependency, four-adapter, stdio, collision,
  path and idempotence regression verification.
- `scripts/verify-skill-bundle-route.ts`: loopback Origin/intent and route error
  contracts, including Next standalone hostname reconstruction.
- `scripts/mcp-creator/skills/mcp-creator/scripts/remove-bundle.mjs`: owned
  provider unregistration, unchanged payload cleanup and shared dependency release.
- `scripts/verify-local-media.ts`: temp-path, byte-range and canonical containment
  checks for `app/api/local-file/route.ts`.

## Tool description ownership

`lib/tool-descriptions.ts` owns pure provider-description selection, exact tool
input templates (as `toolDescriptions` message keys plus values) and bounded
one-line formatting; `lib/tool-command-meanings.ts` owns shell command parsing,
secret redaction and the plain-language command table.
`components/chat/work/useToolDescriptionTranslate.ts` formats the keys with
next-intl.
`ToolInvocationBlock.tsx` consumes it for card previews; `TurnActivityDisclosure.tsx`
consumes it for tool progress in grouped timelines. `scripts/verify-tool-descriptions.ts`
runs as part of `verify:chat-work-ui`.


The integrated macOS primary toolbar is owned by
`electron/main-window-options.js` (native chrome and main-window launch marker),
`electron/preload.js` (`windowChrome`), `app/layout.tsx` (pre-hydration marker),
`components/window-chrome/WindowChrome.tsx` (post-hydration marker restoration),
and `app/globals.css` (safe insets/drag regions/sidebar and chat alignment).
`electron/main-window-options.test.js` covers platform selection;
`scripts/verify-integrated-titlebar.cjs` mounts production window options,
preload, appearance script and CSS with representative toolbar markup in an
isolated Electron window.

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

## Top-level layout

Selection Reply is owned by `components/chat/selection/` (same-row selection,
provider entry keys, range restoration, zoom-aware positioning, action registry
and co-located CSS) and `components/chat/selection-reply/` (draft memory, reply
box/highlight, quote chip, composer bridge and staged chip strip). `ChatShell`
mounts the layer once; `ChatComposer` publishes its acceptance/send bridge and
batches staged replies through its existing submission handler. The four row
renderers expose `data-entry-key` without changing their React history keys.
`lib/selection-reply-format.ts` owns the provider-independent wire convention;
`replyFormat.ts` additionally strips hidden context from newly selected quotes.
`scripts/verify-selection-reply.ts` covers wire/parser and disposable real-reader
round trips. `scripts/session-transcripts/selection-reply-regression.tsx` mounts
the actual shell/composer in isolated Electron; run `bun run verify:selection-reply`
for both checks, or the complete transcript renderer verifier for integration.

Session side chat is owned by `lib/session-side-chat/` (capabilities record,
prompts, bounded replay history, `globalThis` registry, Claude stream-json and
Codex `thread/fork` runners, service and route helpers),
`scripts/side-chat-guard/` (read-only policy served by the `/api/session-side-chat/guard` HTTP PreToolUse hook),
`app/api/session/[slug]/[sessionId]/side-chat/` (start/settings/stop, `message`
NDJSON, `interrupt`) and `components/session-side-chat/` (docked panel,
per-session client store and hook, header entry, quote helper, workspace glue
hook, co-located CSS). `lib/stores/slices/session-side-chat-slice.ts` holds the
active target plus per-target open/prefill maps. `lib/session-workbench.ts` and
`components/session-workbench/` own the session-keyed right-dock tabs, the
Workbench tool menu embedded below Browser New-page History, and the
Browser/Terminal/File/Side-chat adapters, including provider-aware
exact Browser owners, draft resource adoption and the confirmation-preserving
side-chat close event. `electron/workbench-shortcuts.js`, the Window menu,
preload focus bridge and `SessionWorkbenchHost.tsx` route indexed-tab and
contextual close shortcuts without bypassing resource cleanup.
`lib/session-workbench-context.ts` builds bounded hidden
open-resource metadata; `WorkspaceSplitPane`
only coordinates the chat/workbench split. `SelectionReplyLayer` adds the
**Start a side chat** action. `scripts/verify-session-side-chat.ts` covers the guard, history, service
and both runners against `fixtures/session-side-chat/` fakes;
`scripts/session-transcripts/session-side-chat-regression.tsx` is its mounted
Electron selection → side chat check.

Send feedback is owned by `lib/session-feedback/send-feedback.ts` (transcript
build and clamp, hosted POST, error mapping),
`app/api/session/[slug]/[sessionId]/feedback/route.ts` and
`components/session-feedback/` (`SessionFeedbackButton` in the header More
menu, the portal `SessionFeedbackDialog`, co-located CSS).
`scripts/verify-session-feedback.ts` (`bun run verify:session-feedback`) covers
the guards, payload, hosted error mapping and locale parity with a stubbed fetch.

`packages/chat-markdown/` owns the chat Markdown pipeline (`@cortex/chat-markdown`,
v1.0.0, MIT; monorepo is the source of truth, released by subtree split via
`scripts/release-chat-markdown.sh`). `MarkdownMessage.tsx` configures
Streamdown; `MarkdownBlock.tsx` keeps the first-block slash-command rule;
`streamingBlockCache.ts` owns the bounded, per-message Windows streaming tokenizer
and inline-repair caches; `streamingBlockCache.test.ts` compares them against
the original parser across prefixes, rewinds and reference definitions. macOS
keeps the existing splitter/repair path.
`markdownPlugins.ts` (host aggregator over `@cortex/chat-markdown`, plus the
ChatGPT-only markup plugins) and escaped HTML. `lib/chatgpt-markup/` holds the
tag list, the code-aware tag parser and the server-side component data
enrichment; `components/markdown/chatgpt/` turns the parsed tree into Markdown
nodes and draws the data components (citations, files, link and product cards,
images, video, map, charts, graphs, SVG). `style.ts` maps layout attributes to
CSS, `latex.ts` compiles graph expressions, `expression.ts` and `program.ts`
run data-only reply code (no eval) and `template.ts` removes programmed
sections.
`MarkdownMessage.tsx` selects these plugins and whole-document splitting under
the `chatgpt:` web-artifact boundary or `ChatGptMarkupContext` (set by `ChatBody`
for `source="chatgpt"`). `splitMarkdownBlocks.ts` keeps reference
definitions together and withholds incomplete table rows.
`markdownComponents.tsx` maps semantic elements to `MarkdownPre.tsx`,
`CodeBlock.tsx`, `MarkdownTable.tsx` and default link/code leaves; host
behavior (mermaid, file targets, visualize, extra labels, clipboard writer)
arrives through `ChatMarkdownSlots`. Code fences render a language header, a
CSS-counter line-number gutter starting at `startLine`, a `diff` mode for
unified hunks and a wrap/truncate toggle; the remark pipeline is unchanged.
`highlightCode.ts` lazily loads the curated lowlight languages and doubles as
the worker-safe `@cortex/chat-markdown/highlight` entry (keep worker entries
`.ts`: Bun 1.3 does not resolve package subpaths pointing at `.tsx`).
`components/markdown/` is the Cortex adapter: translated labels, host slots,
`MarkdownLink.tsx`/`MarkdownInlineCode.tsx` file targets, `linkTargets.ts`
media/file/download policies, `MarkdownPathContext.ts` cwd from `ChatShell`,
the lazy strict `MermaidBlock.tsx` with portal viewer `MermaidFullscreen.tsx`
and `useMermaidZoom.ts`, plus `cortexComponents.tsx` for static reference
renders. `MarkdownCopyButton.tsx` owns clipboard feedback;
`UserMarkdownMessage.tsx` owns raw/expanded state. Styles live in
`markdown.module.css` (`@cortex/chat-markdown/styles`).
`components/format.tsx` retains `timeAgo` and a compact compatibility wrapper.
`components/format.test.js`, `packages/chat-markdown/src/markdown.test.tsx`,
`components/markdown/cortexMarkdown.test.tsx`,
`packages/chat-markdown/fixtures/messages.ts` and
`scripts/markdown/{run-renderer.mjs,renderer-harness.tsx}` provide the
`verify:chat-markdown` contract, mounted interaction, Mermaid render/fallback
coverage and streaming benchmark.
`scripts/markdown/{surface-fixtures.ts,surfaces-harness.tsx,verify-surfaces.mjs}`
provide `verify:chat-markdown:surfaces`: a real native popup IPC/controller/preload
run for all seven providers, plus reasoning, read-only child transcripts, result
previews and narrow-window/theme checks with deterministic transcript fixtures.


Session-open fast paths: `components/session-workspace/sessionOpenPreview.ts`
and `workerPageRequest.ts` share pending canonical GETs, with independent aborts
and no completed-response cache. `hooks/useSessionAuxiliaryReady.ts` latches
optional work after canonical paint/idle; `hooks/useSessionGoalRead.ts` owns the
goal metadata read formerly embedded in `openChat`. Checks live in
`scripts/verify-worker-page-request.ts` and
`scripts/session-transcripts/session-ready-regression.tsx`.
`scripts/electron-dev-diagnostics.cjs` and its `.test.js` observe bounded,
content-free exception diagnostics in the development Next process without
changing error handling. The existing opening preview helper
uses the assembled history first and a four-page/60-second opening-only fallback,
wired into `openChat`. `components/session-workspace/workerTranscriptHistoryCache.ts`
owns the bounded renderer history/cursor LRU and evicted loaded-range hints;
`useWorkerTranscriptPolling.ts` restores it with navigation ownership and
`lib/session-transcripts/poll-state.ts` stages range-complete replacements.
`scripts/verify-session-history-restore.ts` covers assembled-window restoration,
cursor exhaustion, append/truncation, navigation rejection and eviction backfill.
`components/chat/history/useStableHistoryArray.ts` stabilizes immutable turn
slices for the content-only memo boundaries in `composites/MessageRow.tsx`.
`useContinuousHistory.ts` starts bounded reads on upward approach to the top
and distinguishes anchor compensation from user scrolling. Worker polling gives
a queued older read priority after the current poll and commits its new cursor
before releasing that read. `scripts/session-transcripts/load-more-regression.tsx`
checks mounted bubble reuse, fresh export/index/content and queued cursor order
inside the existing renderer verifier. The same verifier's
`session-navigation-scroll-regression.tsx` proves cached and same-key history
reopens clear stale gestures and start at the transcript tail.
`components/session-workspace/hooks/useSessionOpenTiming.ts` owns development-
only readable/synced open measures. The worker's `pageFieldFromParsedRequest`
uses the page contract's `generationFor` directly rather than building a full
probe page. Polling recognizes typed revision-conflict errors and rebases one
older read while preserving navigation cancellation and requested coverage.
`lib/session-transcripts/context-tail.ts` reads bounded authoritative token facts
for Codex-format providers; `lib/engines/codex.ts` owns legacy fallback and the
context route skips full history when facts exist. `page-contract.ts` selects a
byte-bounded range with one size check/binary search; `worker-probe.ts` coalesces
identical in-flight page jobs with independent per-reader cancellation.

`lib/session-transcripts/open-tail-preview.ts` owns bounded, version-checked,
display-only Codex opening previews, called by `readSessionOpeningPreview` in
`page-service.ts` and the page GET's `preview=1` branch.
`scripts/verify-session-open-tail.ts` covers complete-turn previews, a bounded
standalone-text fallback for long active turns, and rejection of orphan results.
`lib/session-transcripts/claude-observation.ts` owns unchanged-file caching,
revision keys and read-only Claude busy/terminal observations used by
`lib/sessions.ts`. `lib/external-session-observation.ts` is the total provider
policy and external-busy error contract. The main workspace polls supported
local transcripts and keeps observation separate from owned stream controls.

`lib/session-transcripts/{cache-limits,response-cache,response-source}.ts`
owns cache-limit parsing, the process-wide raw JSON response LRU with a per-body
admission ceiling and cheap inactive-source validation for the legacy session GET.
`scripts/verify-session-response-cache.ts` covers shared bounds, LRU promotion,
configuration, response hits after parsed eviction, raw-byte fidelity, oversized
canonical bypass, selectors, mutation invalidation and live bypass.

`lib/session-transcripts/{jsonl-source,json-response}.ts` owns descriptor-backed
large Codex-format full reads and bounded JSON serialization.
`scripts/verify-session-memory-streaming.ts` checks exact canonical wire/source
parity and cancellation. `scripts/verify-session-transcript-worker-host.ts`
additionally checks idle retirement/restart without interrupting active/queued
jobs. Engine facades remain synchronous for turns/fork/export.

`scripts/install-support-runtime.mjs` owns staged release dependency activation,
reclamation and recovery. `scripts/verify-support-runtime-install.mjs` checks
upgrade/failure/source/symlink/lock/recovery. Messenger runtime and browser
provisioning remain owned by the separate App Store packages.

Shared app inference and readiness are owned by
`lib/appstore/ag-ui/{contract,runtime,transport}.ts`,
`lib/appstore/mcp-services.ts` and `lib/engines/installed-app-services.ts`.
`packages/app-sdk/ag-ui.{mjs,d.ts}` is the process-side client.
`scripts/verify-appstore-ag-ui.ts` and
`scripts/verify-appstore-mcp-services.ts` verify their shared contracts.

Vibe-Trading lives outside core in the sibling repository
`cortex-app-vibe-trading`. Its adapter, services, MCP shim, guide and
verification scripts belong to that package. See
[APPSTORE_FINANCE_APPS.md](APPSTORE_FINANCE_APPS.md) for pins and status.

Vibe's Hyperliquid implementation is app-owned at `cortex/hyperliquid/`, with
`cortex/hyperliquid.patch` and `cortex/apply-hyperliquid.py` binding its upstream
profile/service/mandate/portfolio glue. `cortex/hyperliquid-ui/` owns the account
picker; `cortex/cortex-ui/` owns provider readback; `cortex/full_api.py` owns MCP
dispatch and reconciliation. Its maintained contract is `docs/HYPERLIQUID.md`
in that sibling repo, verified by `scripts/verify-hyperliquid.py` and the real
App Store ladder. These files do not belong in the core connector registry.

| Path | Role |
|---|---|
| `app/` | Next.js App Router entry points and HTTP routes. |
| `components/` | Client UI, including the workspace shell, chat, browser, graph, usage, and terminal. |
| `lib/` | Provider engines, orchestration, persistence, integrations, and shared domain logic. |
| `lib/api-client.ts` | Shared renderer HTTP transport: Axios instance and typed JSON helpers, plus native-`Response` fetch for uploads, ETags, cancellation, and streams. Axios timeout errors display “Connection timed out. Please check your network connection.” |
| `electron/` | Desktop main process, native BrowserView, terminal, recorders, IPC, and packaging hooks. |
| `scripts/` | Provider web helpers, MCP sidecars, setup helpers, and focused verification scripts. |
| `bot/`, `subscriber/` | Optional WhatsApp and subscriber worker processes. |
| `assets/`, `public/` | App icons and renderer static assets. |
| `docs/` | Current architecture and maintenance documentation. |
| `plans/` | Historical or proposed implementation plans; useful context, not current authority. |
| `.github/workflows/` | Build/release automation. |
| `setup.command`, `setup.ps1` | Cross-platform dependency/bootstrap entry points, including the update-time managed Pocket TTS Python runtime and verification of the GitHub Release model plus bundled Jarvis clone. |

Generated directories such as `.next/`, `.next-dev/`, `dist-electron/`, `node_modules/`, runtime `.sessions/`, caches, uploads, and browser profiles are not source.

## Entrypoints

| Entrypoint | What starts there |
|---|---|
| `app/page.tsx` | Main renderer page and `SessionsApp`. |
| `app/layout.tsx` | Global metadata, fonts, and CSS. |
| `app/globals.css` | Global tokens plus most application styling. |
| `app/knowledge/page.tsx` | Full-page Knowledge Graph route. |
| `app/council/page.tsx` | Full-page Council route (`components/CouncilView.tsx`); orchestrator in `lib/council/`, streamed by `app/api/council/route.ts`. |
| `app/@modal/(.)knowledge/page.tsx` | Intercepting modal form of the Knowledge Graph route. |
| `app/@modal/default.tsx` | Empty/default parallel-modal slot. |
| `app/icon.png` | App Router/browser page icon. |
| `electron/main.js` | Desktop window, Next server, preload, native services, deep links, and lifecycle. |
| `scripts/verify-translation-hooks.mjs` | Source AST gate for unconditional `useTranslations` calls in React components and custom hooks. |
| `electron/dev-shutdown.js`, `electron/dev-shutdown.test.js` | Hermetic development-only Electron-main/launcher signal ordering: await Local Concierge close/dispose and audio-route restoration before normal quit, with a larger bounded parent grace before process-group cleanup. |
| `scripts/electron-dev.js`, `scripts/electron-fast-dev.js`, `scripts/next-dev.js`, `scripts/next-dev-bundler.cjs`, `scripts/electron-dev-platform.js`, `scripts/local-concierge-dev-launch-preset.js`, `scripts/electron-{dev,fast-dev}.test.js`, `scripts/run-local-concierge-windows-phone-link-dev.ps1` | Turbopack-first HMR development plus an optional production-renderer fast mode, a `CORTEX_DEV_TURBOPACK=0` Webpack diagnostic fallback, and platform-total executable/termination selection. Fast mode stages standalone static/public assets while retaining the development Electron identity/state and intentionally has no HMR. macOS/POSIX retains positive-PID-first graceful Electron-main shutdown before detached process-group cleanup, while Windows prefers native `.exe` shims and has a fixed trusted `.cmd` fallback. The exact local macOS Phone/BlackHole preset invokes the wrapper's read-only prepare handshake, verifies its fixed guard path, injects only the frozen development flags, and lets the launcher mint fresh sibling-host credentials. The Windows launcher separately enables Phone Link handoff and the explicit Voicemeeter development profile; tests cover binary selection, argv, exit propagation, preset rejection, and preflight handshake validation. |
| `scripts/next-clean-env.cjs`, `scripts/next-clean-env.test.cjs` | Cross-platform Next CLI wrapper that removes packaged-host `__NEXT_PRIVATE_*` snapshots before dev/build/start so the checkout's config, product and output isolation remain authoritative. |
| `thisiscortex/cortex-messenger-runtime: bot/index.js` | WhatsApp direct-message auto-reply, configured group-accountant routing, and safe current-group discovery through the existing client. |
| `thisiscortex/cortex-messenger-runtime: bot/telegram/index.js` | Telegram direct-message auto-reply over MTProto: QR login, two-step password, session persistence. Groups and channels are ignored. |
| `thisiscortex/cortex-messenger-runtime: bot/shared/` | Settings/session mapping, the Claude/Codex/Local turn, state and event logging, and the orphan guard — one implementation for both messenger sidecars. |
| `subscriber/index.js` | Subscriber process. |

## Renderer components

| File | Responsibility and reasons to edit |
|---|---|
| `components/SessionsApp.tsx` | Main workspace controller: navigation, session lists, provider/source selection, settings, Store drawer coordination, Git, browser, auth, goals, macros, transcript-export downloads, and most modal coordination. This file is large and cross-cutting; search for the exact state/action before editing. Phase 1/2 extraction moved self-contained surfaces into the folders and files below — see AGENTS.md's "Component structure and file budgets". |
| `lib/stores/app-store.ts`, `lib/stores/slices/` | The one shared Zustand store for state with real multi-site fan-out (e.g. `installed-products-slice.ts`), composed of slices. See AGENTS.md's "State: shared store vs local state vs props". |
| `components/provider-onboarding/` | Per-provider CLI install/login cards (Claude, Codex, Antigravity, Grok, Kimi) extracted from `SessionsApp.tsx`. |
| `components/SettingsModal.tsx`, `components/settings/` | Settings dialog. `SettingsModal.tsx` holds the category registry and the voice, permission, graph, memory and pet sections; `SettingsShell.tsx` owns the two-pane dialog (a panel mounts on first visit and stays mounted, so drafts survive category switches), `SettingsNav.tsx` the grouped nav, `AppearanceSection.tsx` font size and language, and `settings-shell.module.css` the layout. |
| `components/local-llm/` | Local LLM runtime setup/settings UI and its `helpers.ts` (install URLs, progress labels, provider-choice derivation), extracted from `SessionsApp.tsx`. |
| `components/git-review/` | Change Review panel with an owner-routed top-right close control, per-turn chat-card hydration, inline/split diff rendering, and shared diff-parsing `helpers.ts`, extracted from `SessionsApp.tsx`. |
| `components/appstore/AppStorePanel.tsx` | App Store catalog, install/open/update operations, product-specific setup dispatch, and its private installer log. Extracted mechanically from `SessionsApp.tsx`; internal decomposition remains deferred. |
| `lib/appstore/app-size.ts`, `lib/appstore/legacy-install-size.ts`, `components/appstore/formatAppSize.ts`, `scripts/verify-appstore-app-size.ts` | Bounded-parallel installed-app folder sizing, indefinite install-state-bound JSON cache, per-open background refresh/poll single-flight, GB/TB/PB presentation, its isolated sparse-file verifier, and the install-folder map that sizes pre-manifest (receipt-less) products. |
| `components/appstore/AppStoreHeader.tsx`, `AppStoreToolbar.tsx`, `AppStoreCard.tsx`, `AppStoreDetailDialog.tsx`, `AppStorePreview.tsx`, `AppStoreProductIcon.tsx`, `appStoreView.ts`, `appstore.module.css` | The storefront UI ported from the Web3 Intelligence App Store mockup: header (title, search, Pro pill, close), Discover / My apps / Updates tabs with category filter and sort (default, size largest/smallest first), a card with screenshot + icon + short description + one primary action (Get / Open / Update / Manage), and the native `<dialog>` details popup. Presentational only; `AppStorePanel.tsx` supplies state and actions (`describeProduct`, `primaryActionFor`, `renderProductControls`). `lib/appstore-pass-tier.ts` maps listing names to a pass tier (Cortex Pass toolkit, Builder Collection, Creator apps; unknown listings get no tier) and drives `AppStorePassFilter.tsx` (chips), `AppStorePassBadge.tsx` and `AppStoreAccessAction.tsx` (full-width Install / Upgrade / View price button) on each card; `useCortexAccess.ts` reads `/api/appstore/subscription?scope=access`. `lib/appstore-entitlement.ts` (`requireProductEntitlement`) lets Cortex-tier apps pass the install gate on Cortex access; unknown products stay Builder-only. `appStoreView.ts` holds tab/search/category filtering, size sorting (apps without a known size stay last in catalog order) and per-product accent tones. |
| `lib/appstore-copy.ts` | Store copy (`category`, `shortDescription`, `details`) for products bundled inside Cortex, plus temporary screenshots in `public/appstore-previews/`. Remote-only products carry the same fields in the hosted listing. |
| `components/appstore/AppStoreSubscriptionBanner.tsx`, `AppStoreSubscriptionBanner.module.css` | Active/locked subscription presentation, including verified Whop license-management navigation, explicit access refresh, checkout CTA, and responsive local styling. |
| `components/appstore/useAppStoreRestore.ts` | Store button's launch/busy wrapper; the coordinator routes its fixed active-product restore URL into native session preflight. |
| `components/appstore/useWhopPurchaseRestore.ts`, `components/appstore/whopPurchaseRecoveryUrls.ts` | Feature-owned pending/capture refs, native start/cancel commands, exact recovery URL guards, generation-safe callbacks and private login/license snapshot suppression. Extracted from `SessionsApp.tsx`. |
| `electron/whop-purchase-restore.js`, `electron/whop-purchase-restore.test.js` | Cookie-first native Whop restore controller: existing-session navigation, sign-in/return, cookie events plus polling, owned-page/generation isolation and bounded lifecycle cleanup; no cookie IPC or entitlement grant. |
| `scripts/verify-whop-restore-electron.cjs` | Real Electron cookie/session/bridge navigation and mounted React hook lifecycle tests with isolated local page fixtures, without Whop accounts or user browser data. |
| `components/appstore/modals/` | Per-product App Store config modals (CRM, Crucix, Postiz, Dopamine, Callbot) and the paywall modal, rendered by `components/appstore/AppStorePanel.tsx`. |
| `components/web-conversations/` | Sidebar Chat tab list (`ChatPanel`), Cowork panel, the web-history error card, and the ChatGPT/Claude.ai floating side-chat popups, extracted from `SessionsApp.tsx`. `SideChatResizeHandle.tsx` and `side-chat-resize.module.css` own bounded, transient corner resizing for ChatGPT without transcript rerenders. |
| `components/web-artifacts/`, `lib/web-artifacts/`, `app/api/web-artifacts/` | Remote side-chat complete-HTML extraction; `chatgpt-widgets.ts` binds attached visualize/AppBlock HTML to message-scoped markers; `ChatGptInlineContent.tsx` interleaves isolated frames with ChatGPT prose; `chatGptInlineWidgets.ts` in web-conversations hydrates completed replies, and `ChatGptTranscript.tsx` there wraps `ChatBody` for both the main view and the sidechat. Local-cwd isolation, bounded process-memory snapshots, bounded inline sizing, focused carousel navigation and Internal Browser handoff. |
| `components/web-conversations/locked/` | ChatGPT server-side Lock chat UI: `useLockedChats` (PIN held in memory ~60 s), row menu, PIN dialog, "Locked chats" group, API client and `locked.module.css`. Mounted by `ChatPanel` and `ChatGptPopup`. |
| `lib/browser-actions.ts` | Generic browser-side actions shared across the app: clipboard copy, opening an external URL, and the Claude Desktop deep-link/download action. |
| `electron/whop-license-capture.js`, `lib/appstore-subscription.ts`, `app/api/appstore/subscription/route.ts` | Product-scoped purchase recovery: exact Whop Software-app path automation, bounded license candidate extraction, Cortex/W3I hosted validation, and atomic owner-only persistence. `useWhopPurchaseRestore.ts` owns the short-lived renderer orchestration and prevents recovery snapshots from entering chat context. |
| `components/SideChatLauncher.tsx` | Shared floating side-chat selector/anchor: remembers the chosen side chat per provider, exposes hover/focus/touch switching, and owns the fan menu's keyboard and reduced-motion behavior. |
| `components/CliUpdatesSection.tsx` | About-modal UI for manual provider CLI version checks, confirmation, progress polling, and managed-path disclosure. |
| `components/updater/useCliUpdateBusy.ts`, `components/updater/cliUpdateBusyCache.ts` | Whether a conversation's provider CLI is being replaced right now: a store-backed read plus the single event-driven refresher that keeps it current without per-conversation polling. Disables the composer in `ChatShell`. |
| `components/ChatView.tsx`, `components/chat/ChatShell.tsx`, `components/chat/ActiveTurnTail.tsx`, `components/chat/history/useContinuousHistory.ts` | Continuous loaded transcripts with automatic older-history reads near the top, prepend anchoring, bottom-follow and navigation cleanup; no renderer pagination or history-search toolbar. Source-ordinal actions, inherited read-only cutoffs, composer behavior including caret-aware local `@` file/folder mentions, streamed events, attachments, approvals, steering, goals, automations and realtime voice-overlay reconciliation remain intact. `ActiveTurnTail` is the subscription boundary for an active local-CLI turn: the canonical transcript changes only at terminal commit while its live tail updates independently. |
| `components/chat/sentAttachments.ts` | Builds submitted user rows with inline image previews and filename text for other files; synchronous local Blob URLs cover draft and upload latency, remain available while persisted/proxied images load, and bridge whole-row transcript replacement. Partial readbacks retain the latest submitted images. Tracks mounted previews for cleanup. Shared by the main workspace and Claude.ai/ChatGPT side chats. |
| `scripts/session-transcripts/image-preview-regression.tsx` | Mounted renderer check that partial and canonical readbacks retain the visible local Blob preview while remote loading is unavailable, narrow user bubbles contain intrinsic-width thumbnails, and the shared lightbox preserves its double-click and gesture-anchored zoom, bounded drag-to-pan and native-view occlusion contracts. |
| `lib/live-turn-tail.ts`, `lib/chat-reveal.ts` | Conversation-keyed external snapshot store and reveal scheduler for the active local-CLI turn. Adjacent publications coalesce to one animation frame (or a microtask outside the browser), while a terminal clear invalidates any queued stale publication. Navigation clears the old key; identity adoption moves its pending/snapshot tail atomically to the canonical key. Reveal flushes immediately rather than retaining its 16 ms interval when the document is hidden or the user prefers reduced motion. Neither has durable ownership. |
| `lib/composer-mentions.ts` | Pure active-mention range detection and file/folder insertion semantics shared by the composer and its focused verifier. |
| `components/chat/composer/ComposerSubmitActions.tsx`, `composer-submit.module.css`, `useComposerToolbarRail.ts` | Extracted Send/Stop/steering presentation with localized labels, opaque enabled/disabled states and fixed stacking above the scroll rail; zoom-correct rail fades and popover positioning. |
| `lib/prompt-suggestions.ts`, `lib/prompt-suggestions-settings.ts`, `lib/engines/codex-prompt-suggestion.ts`, `app/api/prompt-suggestion/route.ts`, `components/chat/composer/{useComposerSuggestion.ts,ComposerSuggestionHint.tsx,composer-suggestion.module.css}`, `components/prompt-suggestions/` | Predicted next message after Claude/Codex turns: per-session slot registry, Claude `--prompt-suggestions` capture in `claude.ts`, Codex `thread/sample` producer, the composer request/ghost text/Tab chip, and the Settings → Permissions switch. Verified by `bun run verify:prompt-suggestions`. |
| `components/chat/composer/ComposerToolbar.tsx`, `ComposerVoiceButton.tsx`, `ComposerVoiceSessionControls.tsx`, `ComposerDictationButton.tsx`, `ComposerProjectControls.tsx`, `composer-toolbar.module.css`, `composer-voice-button.module.css` | Composer layout: +/voice/model/reasoning on the left, dictation and Send/Stop on the right; extracted voice and project presentation keeps lifecycle/callback ownership in `ChatComposer`. |
| `components/chat/composer/PlusMenu.tsx`, `ComposerMenuGroup.tsx`, `composerMenu.ts`, `composer-more.module.css` | Grouped + panel and named section portal hosts for permissions, behavior, tools, and project. Feature controls stay mounted while the panel is closed, retain their own data/side effects, and keep existing provider/install gates. Click-away/Escape, native-view occlusion and action focus are panel-owned. |
| `components/session-workspace/ActionMacroControls.tsx`, `action-macro-controls.module.css` | One presentation block for recording and saved Records. `ActionMacroButton.tsx` retains recorder/status/list/permission/popover ownership and passes the existing callbacks to this leaf. |
| `scripts/session-transcripts/composer-toolbar-regression.tsx` | Mounted production toolbar/menu checks: 18 theme/font/width combinations, +-first primary order, the quota footer below the input shell, grouped action/records callbacks and column bounds, zoom-aware model popup, native occlusion, retained toggles/permission callbacks, draft-preserving manager actions and manual voice Stop ownership. |
| `scripts/session-transcripts/composer-voice-stop-regression.tsx`, `composer-realtime-fixture.ts` | Mounted composer call lifecycle proof with a test-only transport: manual Stop and host/spoken end-call restore dictation, while executor completion, connection errors and stale call events retain the correct selection. Only the focused verifier substitutes the transport; production media code is unchanged. |
| `scripts/session-transcripts/composer-submit-regression.tsx` | Mounted production composer regression for fade/Send separation, popover bounds at every font scale, distinct disabled/enabled states and preserved Send/Stop/steering callbacks. Runs in the full and `--chat-popup-only` renderer verifier. |
| `scripts/session-transcripts/send-scroll-regression.tsx` | Mounted Enter/send regression proving a delayed optimistic append and multi-line composer collapse leave the reader at its exact position until the user row mounts, then reach the new live tail without a delayed jump back to the previous turn. Runs in the full renderer verifier and focused `--send-scroll-only` mode. |
| `components/chat/composer/VoiceDictationBar.tsx`, `DictationWaveform.tsx`, `useVoiceDictation.ts`, `voice-dictation.module.css` | One-shot composer microphone recording, live waveform, cancellation and review/send transcription. The bar owns Enter-to-send and Shift+Enter-to-review across its focused controls; the hook releases microphone tracks and ignores cancelled transcription results. |
| `components/VoiceTurnBubbles.tsx`, `components/VoiceWorkChip.tsx` | Realtime user/assistant speech bubbles and the turn-level disclosure that collapses voice-originated executor tools while leaving diffs/approvals visible. |
| `app/builder-assistant/page.tsx` | Builder-owned embedded side-sheet page served from the Cortex origin: renders the shared `ChatView` over the assistant bridge stream, plus Builder MCP state/policy, steering, Stop, repository-scoped session resume/new-chat, sidebar-picked conversations, and reused Jarvis capture/playback. |
| `lib/voice/` | Voice turn policy/system guidance, safe spoken-approval parsing, realtime browser preflight/executor context, native-browser handoff routing, persona presets, realtime timing, safe bilingual relay phrases, progress cadence, structured Stop/steer/status control and serialized delegated-work pumping, adaptive browser VAD capture with Electron-compatible processing fallbacks, local bridge protocol types, metrics, model routing, repo vocabulary correction, narration coalescing, sentence-buffered PCM Jarvis playback with an optional pitch-preserved calm tempo outside Electron and direct PCM fallback in Electron, hosted TTS env-key config, no-OS-voice silent fallback, plus app-server realtime protocol/client/session ownership, its dedicated non-pooled session holder, provider relay-tool policy, and the native-node robot DSP output graph/procedural impulse response. |
| `lib/voice/system-prompt.ts`, `lib/voice/persona.ts` | Shared task-focused communication policy for local voice, realtime speech, relay/executor instructions and live personality updates: no unsolicited request restatement or generic filler; only observed progress and confirmed results. |
| `lib/voice/realtime-speech-gate.ts` | Ordinary WebRTC playback and live-transcript guard: delegation mutes model preambles; spoken-turn-correlated host/result cues permit real progress/results, with bounded host windows, suppressed-turn draining, replay protection and barge-in reset. The client combines it with manual Deaf across element and Jarvis graph/fallback paths; phone media bypasses it. |
| `lib/voice/narration/coalescer.ts`, `lib/voice/narration/describe.ts` | Local narration and shared safe tool descriptions, including factual tool discovery, latest observed activity, repeated-status suppression and silence for thinking/unknown activity. |
| `lib/voice/face-points.ts` | Encoded, reference-derived particle placement and luminance targets for the speaking-only sculpted Jarvis head. |
| `components/WebConversationPopup.tsx` | Gemini/Grok.com floating side-chat popup: list/read/send, bounded recent-window search, opened-body indexing, canonical recovery, Grok auth/reconnect UX, full-chat handoff, inline Continue-in-CLI entry, and shared voice input for text-only web conversations. |
| `components/ConversationSearchResults.tsx` | Shared side-chat search field/results rendering for ChatGPT, Claude.ai, Gemini, and Grok.com popups; renders the ChatGPT entity filter tabs (All/Chats/Images/Documents) with per-type rows (image thumbnails, document/download actions) and opens the media preview lightbox. |
| `components/MediaPreviewModal.tsx`, `components/media-preview/{useImageZoom,useImagePan}.ts` | Reusable `AppOverlay` portal lightbox for chat, tool-result and proxied ChatGPT library media: inline image render or document placeholder, each with a download action; image double-click toggles 100%/200% around the clicked point, trackpad pinch zooms continuously around its gesture point, and a zoomed image supports clamped drag-to-pan with `grab`/`grabbing` feedback; dismiss on backdrop click or Escape while occluding Electron native views; the backdrop and panel are `-webkit-app-region: no-drag` so the integrated title-bar drag region cannot swallow header button clicks. |
| `components/useConversationSearch.ts` | Shared side-chat search hook: account-backed ChatGPT/Claude search plus bounded Gemini/Grok recent-window title/opened-body matching. |
| `components/InternalBrowser.tsx` | Browser UI chrome, tabs, page actions, recorder, extension tools, diagnostics, history, and wallet UI. |
| `components/internal-browser/BrowserActionsPanel.tsx` | Browser Actions list for stopped unsaved and persisted recordings, with Save, replay, and removal callbacks. |
| `components/internal-browser/ActionRecordingCard.tsx` | Shared recording card used by Context and Actions; recording summaries, Save, and replay controls. |
| `components/internal-browser/browser-recordings.ts`, `browser-recordings.module.css` | Merge context recordings with saved recordings without duplicate IDs, shared recording formatting, and the scoped unsaved-recording hint. |
| `scripts/internal-browser-recordings-fixture.tsx`, `scripts/verify-internal-browser-recordings-ui.mjs` | Mounted production browser recording UI regression fixture for Stop, Save, deduplication, removal, locale, and theme behavior. |
| `components/KnowledgeGraphApp.tsx` | Knowledge Graph workspace controller and searches. |
| `components/KnowledgeGraphView2D.tsx` | 2D canvas graph rendering, labels, hit areas, and interaction. |
| `components/UsageView.tsx` | Usage summaries, quota views, provider filters, and session drill-down. |
| `components/usage/useUsageData.ts` | Separate summary/provider quota request lifecycles, cancellation, summary-only scan polling and periodic per-provider quota refresh. |
| `components/chat/primitives/ContextWindowProgress.tsx`, `components/composer-quota/ComposerQuota.tsx`, `QuotaDetails.tsx`, `useComposerQuota.ts`, `quota-model.ts`, `composer-quota.module.css` | Separate session-context and live account-quota indicators grouped Context → Quota in the main composer footer. Context is a circular SVG progress whose hover/focus tooltip owns token details and whose button form reuses native compression; quota owns model bucket selection, responsive popover, visibility/online subscription and turn-end revalidation. Wired through `ChatShell` and the optional `composerFooter` slot in `ChatViewProps`/`ChatComposer`; popup composers retain quota alone until they expose session context usage. |
| `components/composer-quota/QuotaSwitchBanner.tsx`, `useQuotaAlternatives.ts`, `alternative-providers.ts`, `prepareQuotaContinuation.ts`, `QuotaContinuationCoordinator.tsx` | Translated ≤10% quota banner through `composerNotice`: signed-in destination dropdown, guarded Continue action, shared quota polling/readiness, click-time source/target checks, canonical session cwd/full transcript attachment, navigation/duplicate fencing and main-workspace popup coordination. Reuses the existing Continue draft pipeline; no auto-send, fork, new backend API or persisted receipt. |
| `components/settings/storage/*`, `lib/storage/{types,walker,plan,scan,claude-sessions,claude-cleanup,codex-sessions,codex-cleanup,session-cleanup,temp-files}.ts`, `lib/session-delete.ts`, `app/api/storage/route.ts`, `electron/storage-main.js`, `storage` bridge in `electron/preload.js` | Settings › Storage panel, folder scan/cache, Claude and Codex inactive-session cleanup, and the Other group's temp-folder cleanup (`temp-files.ts`, `TempFilesPanel.tsx`) |
| `components/session-debug/{SessionDebugController.tsx,SessionDebugContext.tsx,SessionDebugPanel.tsx,useSessionDebugFeed.ts,session-debug.module.css}`, `lib/session-debug/store.ts`, `app/api/session-debug/route.ts`, trace hooks in `lib/engines/claude.ts` (`runClaudeTurn`, `spawnAndStream`) and `lib/engines/codex-app-server.ts` (`CodexAppServerClient`) | Session debug view: five quick clicks on an assistant avatar open a drawer showing the spawned command, what was sent (stdin / JSON-RPC) and what is being received. Claude and Codex only so far |
| `components/disk-warning/{DiskSpaceBanner.tsx,useDiskSpace.ts,disk-store.ts,open-storage.ts,disk-warning.module.css}`, `lib/disk-space/{level,enospc,read,read-types,poller}.ts`, `app/api/disk-space/route.ts`, `disk-space:open-storage` in `electron/main.js`/`preload.js`, `isDiskFullError` use in `ChatComposer.tsx` and `lib/fixable-error.ts` | Low-disk-space banner above the composer (warning only; levels ok/low/critical/unknown), ENOSPC send notice, Open Storage button |
| `components/network-status/{NetworkStatusBanner.tsx,NetworkErrorCard.tsx,useNetworkStatus.ts,network-status.module.css}`, `lib/network/network-unavailable.ts`, the offline branch in `codexProtocolError` (`lib/engines/codex-app-server.ts`), `ChatBody.tsx` and `lib/fixable-error.ts` | Floating app-wide offline banner (mounted in `SessionsApp.tsx`), `network_unavailable` classification of provider transport failures, and the chat's "No internet connection" card (no AI repair) |
| `components/folder-access/{FolderAccessBanner,FolderAccessErrorCard,FolderAccessNotice}.tsx`, `components/folder-access/{useFolderAccess,events,open-privacy-settings}.ts`, `components/folder-access/folder-access.module.css`, `lib/folder-access/{area,check,errors}.ts`, `app/api/folder-access/route.ts`, send preflight in `app/api/session/new/route.ts` and `app/api/session/[slug]/[sessionId]/route.ts`, `open-files-and-folders-settings` pane argument in `electron/main.js`/`preload.js` | macOS per-app folder access (TCC) for session folders: preflight before the CLI starts, late-EPERM mapping, composer banner with Open Privacy settings/Check again, refused-send notice and new-session error card |
| `components/voice-model/VoiceReplyModelControl.tsx`, `voice-model.module.css` | **Replies** control in the live voice stage (`JarvisVoiceStage`): edits the app-wide Balanced / Chat model `voiceExecutorModel` policy mid-conversation. Balanced is the default and uses the selected chat model with a supported medium reasoning floor for delegated work; legacy Fast values migrate to Balanced. Server side: `applyVoiceModelPolicy` in `lib/voice/routing.ts` and `lib/voice/executor-model-selection.ts`. |
| `components/usage/QuotaStrip.tsx`, `QuotaBar.tsx`, `quota-format.ts`, `usage.module.css` | Usage quota composition, duration-based windows and Spark buckets, remaining bars, local estimates, formatting and responsive styles. |
| `components/BotControl.tsx` | WhatsApp auto-reply and Cortex Reflex coordinator. WhatsApp account polling/state lives in `components/messengers/hooks/useWhatsAppAccounts.ts`; the coordinator mounts account tabs and existing sections without owning account storage. |
| `components/messengers/` | Shared Auto-reply card plus WhatsApp multi-account tabs, isolated account settings/contact spaces, sync progress, portal-based per-contact action dialog with a lazy same-contact conversation picker, and the provider-session reply selector shown in existing contact conversations. `ConversationReplyControl` reuses the session header; no second transcript viewer exists. |
| `components/telegram/` | Telegram's row plus the overlays it owns: QR, two-step password, and the settings dialog (credentials, persona, logs). |
| `components/session-workspace/` | Self-contained workspace controls and pure renderer helpers extracted from `SessionsApp.tsx`: App Store drawer, provider/model and Meta controls, Docker installer, action macros, knowledge-graph launcher, conversation-import UI/contracts, session/project menus, new-session controls, MCP command routing, goal-state normalization, session identity/URL parsing, browser-context attachment, storage parsing, context-token estimation, and the shared contracts/helpers plus Continue-in-CLI control used by web conversation panels. The coordinator retains cross-feature state and wiring. |
| `components/session-workspace/HoverScrollTitle.tsx`, `components/session-workspace/HoverScrollTitle.module.css` | Overflow-aware local-session title primitive: measures the hidden text distance, derives duration from one fixed pixel velocity, starts shortly after row hover, and preserves an ellipsis/tooltip under reduced motion. |
| `components/ponytail/` | Cortex-native per-session Ponytail mode selector, distinct P-with-tail mark, hover/focus level descriptions, and token-based responsive styling. It changes only Cortex session state; no upstream plugin or provider configuration is installed. |
| `components/response-style/` | Server-readback response-style composer control and its request-generation-safe sync hook. It distinguishes the effective Cortex default from a conversation Normal override, reports unsupported providers, and refreshes after App Store state changes. |
| `components/perspectives/` | Avatar-triggered pinned Brain picker with an unpinned-current selection fallback/provider context, per-turn timeline-based channel-avatar projection with provider fallback, persistent pin/order/library-view preference helpers, searchable flat/category-stack manager, drag ordering, request-safe session/library state hook, explicit post-scan video/category confirmation, YouTube/manual-source creation and token-based responsive styles. Live quality coverage is owned by `scripts/evaluate-default-perspectives.ts`, `scripts/evaluate-perspective-distinctiveness.ts` and the durable reports under `plans/perspectives/`. |
| `public/default-perspectives/` | Pinned read-only default Brain registry, security report, license, 68 sanitized untrusted Markdown corpora, and 68 hashed local avatars copied into standalone/package runtime. |
| `components/accountant/AccountantApp.tsx`, `components/accountant/{AccountantPhoneChips.tsx,accountant-polish.module.css}` | Dedicated multi-account Cortex Accountant dashboard plus compact health strip and removable employee-phone chips: full-label account tabs, selected bot/QR lifecycle, account-owned company/Google overview, and shared settings entry point. |
| `components/accountant/{CompanyConversationActions.tsx,CompanyConversationPicker.tsx,company-conversation-actions.module.css,company-conversation-picker.module.css}`, `lib/accountant-company-sessions.ts` | Responsive company conversation status/actions, keyboard-accessible new-conversation confirmation, lazy same-workspace existing-session picker, and account-scoped active/previous session mappings. |
| `components/AccountantSettingsModal.tsx` | Account-scoped WhatsApp Accountant company/group-name selection, hidden derived slug, cached group-member employee selection, reminder, Google Account, report-template and receipt-sync settings; shared Accountant-instructions editor; web fallback and native-window editor. |
| `components/messengers/WhatsAppProgressBar.tsx` | Shared indeterminate/determinate WhatsApp lifecycle primitive reused by Auto-reply and the Accountant Start/Sync/Fetch flows. |
| `components/ScheduledTasksManager.tsx` | Desktop-wide native scheduler manager: filtering, provider/status display, pause/resume/delete, and task-detail editor entry. |
| `components/mcp-manager/ProviderMcpManager.tsx`, `components/mcp-manager/AntigravityMcpModal.tsx`, `components/mcp-manager/AntigravityMcpCatalog.tsx`, `components/mcp-manager/antigravity.module.css` | Provider-specific manager routing; Antigravity live Desktop Store search, read-only native configuration and My MCPs modal. |
| `lib/codex-plugin-catalog.ts` | One-shot `codex app-server` `plugin/list` read for the Codex Plugins tab (display name, descriptions, remote logo, category, featured order); `lib/mcp.ts` falls back to `codex plugin list --json` when it fails. Claude plugins sort by `installCount` with the source repo owner's GitHub avatar as logo; Claude directory MCPs sort by `popularity_rank` with an author-favicon fallback. Plugin install/uninstall/enable/disable run async with a 180 s timeout. |
| `components/mcp-manager/DirectoryBrowse.tsx`, `DirectorySection.tsx`, `DirectoryRow.tsx`, `FilterChips.tsx`, `directory-browser.module.css` | Claude-style Directory browse layout for the MCP and Plugins tabs: filter chips (All/Installed/category, or All/Installed/Available), a "Your connectors/plugins" section above Popular/Available with Show all, flat divider rows with kind · author meta and status; any search/chip/Show all collapses to one results list. Presentational; `McpManagerModal` maps its data to `BrowseItem`s. |
| `components/McpManagerModal.tsx`, `components/mcp-manager/AntigravityMcpModal.tsx`, `components/mcp-manager/AntigravityMcpCatalog.tsx`, `components/user-mcps/UserMcpsPanel.tsx`, `components/user-mcps/useUserMcps.ts`, `components/mcp-manager/directory.module.css` | MCP discovery, connection, editing, removal, Antigravity Store and My MCPs UI; browser-safe observed transport plus provider-scoped Diagnose/Self-fix/Retry that refreshes readback without replaying unknown mutations. |
| `components/QuickTerminal.tsx`, `components/terminal/TerminalContextMenu.tsx` | xterm renderer, Electron PTY controls and right-click Copy/Paste menu; retained output replays at the PTY's recorded geometry before the visible dock is fitted after layout. |
| `components/ios-simulator/` | macOS local-session simulator dock, bridge types and co-located theme styles: device selection, live bounded JPEG presentation, point-scaled tap/swipe, stdin typing, explicit device controls and bounded background build status. |
| `components/mobile-emulator/`, `components/android-emulator/` | Platform backend selector plus macOS/Windows x64 Android AVD panel: acknowledged `createImageBitmap` canvas presentation, point-scaled input, computer-keyboard capture, fixed navigation keys and build status. |
| `components/GlobalSearch.tsx` | Cross-session search UI with isolated local Knowledge Graph and side-chat source sections; web hits open the matching floating side chat. |
| `components/message-reveal/useMessageReveal.ts` (+ `MessageRevealCover` loading cover), `lib/message-reveal.ts`, `lib/stores/slices/message-reveal-slice.ts` | Scroll a conversation to a Global Search match: load older pages until the message is present, smooth-scroll, flash. Verified by `bun run verify:message-reveal`. |
| `components/global-search/` | Shared local/web result row for Global Search (date, matched excerpt, per-chat **See more**) with `useSessionMatches`; `lib/session-match-search.ts` finds every matching message of an opened local, ChatGPT or Claude.ai transcript. |
| `components/FixableErrorBlock.tsx` | Error diagnosis/fix workflow presentation and controls. |
| `components/NativeViewOcclusion.tsx` | Coordinates DOM overlays with Electron native views. |
| `components/format.tsx`, `components/format.test.js` | Compact compatibility wrapper around the shared Markdown renderer plus `timeAgo`. `components/markdown/linkTargets.ts` owns media/file/download policies; adapter link/code leaves subscribe to installed preview extensions. `useFilePreviewChips()` remains a compatibility subscription for existing surfaces. |
| `components/chat-hud/ChatHudShell.tsx` | Chat HUD's real chat surface (plans/cortex-chat-hud): mounts `ChatView` with `surface="chat-hud"` for an existing local session or a provider-only new-session draft, loaded via `app/page.tsx`'s `?cortexWindow=chat-hud` branch; the first draft turn adopts its returned durable identity in place. Owns the Hermes-style spotlight chrome and provider/session switcher. Behind `CORTEX_CHAT_HUD`; see the plan's README status line. |
| `components/computer-use/ComputerUsePreview.tsx`, `computer-use-preview.module.css` | Active-turn-only latest-evidence screen preview and compact action/status presentation shared by workspace chat and Chat HUD; it fetches only the opaque memory-cache reference and never initiates capture. |
| `components/pets/DesktopPetWindow.tsx`, `lib/pets/` | Isolated `?cortexWindow=pet` renderer, v2 atlas geometry/activity frames, clockwise 16-direction pointer mapping, reduced-motion behavior, and typed main/pet preload bridges. |
| `public/pets/cortex-orbit/` | Bundled Codex-compatible v2 Cortex Orbit metadata, transparent 8x11 animation atlas, source/preview images, and generation prompts; copied into standalone/package output with the rest of `public/`. |
| `components/chat-hud/useChatHudHandoff.ts`, `useLiveTurnObserver.ts`, `useChatHudClickThrough.ts`, `useChatHudBandState.ts`, `useChatHudComposerDrag.ts`, `useChatHudRecentSessions.ts` | HUD target report/goto/close reconciliation, live-turn replay, DOM hit-test click-through, idle/recent/engaged transcript-band state, long-press native movement, and lazy cross-provider recent-session loading. |
| `components/useSessionStream.ts` | Standalone NDJSON line-framing + shared-reducer consumer hook; not yet wired into `SessionsApp.tsx`'s own direct-POST path (which stays authoritative), used by the chat-hud surface and its tests. |
| `lib/chat-hud.ts` | Renderer-side (no React) chat-hud query/target parsing, typed `window.chatHud`/`window.claudeSessions.chatHud` bridge facades, and provider→`ChatView` source mapping. |
| `lib/session-stream-events.ts`, `lib/session-stream-reducer.ts` | Provider-neutral NDJSON event union and the pure chronological reducer both the direct session stream and the live-turn broker's replay consume — the shared contract plans/cortex-chat-hud/03-target-architecture.md §1 calls for. |
| `lib/computer-use-presentation.ts`, `lib/computer-use-result.ts`, `lib/computer-use-preview-cache.ts` | Browser-safe presentation contract/selector, exact allowlisted MCP-result projection (including Codex code mode's bounded flattened CallToolResult envelope after exact tool identity), bounded process-memory PNG/JPEG/WebP cache, metadata-only self-debug incident creation and filtered Sentry reporting for invalid image/cache exceptions. |
| `lib/live-turn-broker.ts`, `lib/session-event-sink.ts` | Process-memory bounded replay buffer (spine/body eviction, cursor gap semantics) that makes one owner's NDJSON turn observable by a second renderer, and the shared publish-then-enqueue sink wired into both session POST routes. |

## Server routes

Every route is a thin boundary under `app/api/**/route.ts`. Detailed methods and contracts are in `INTERFACES.md`.

| Route area | Directory | Domain implementation |
|---|---|---|
| Local sessions and controls | `app/api/session/`, including `/context`, `/export`, and `/name`, `app/api/projects/`, including `/name`, `approvals/`, `goal/` | `lib/sessions.ts`, `lib/session-export.ts`, `lib/project-sessions.ts`, `lib/display-names.ts`, `lib/session-rename.ts`, `lib/engines/`, context/turn-control registries, goal modules |
| Installed response styles | `app/api/response-styles/settings/route.ts`, `app/api/session/[slug]/[sessionId]/response-style/route.ts` | `lib/response-style/` owns manifest discovery/body bounds, provider/surface eligibility, command collision parsing, canonical session checks, loopback mutation intent, persistent default/override resolution, and install/remove reconciliation. |
| Brains | `app/api/perspectives/` (including `preferences/route.ts`), `app/api/session/[slug]/[sessionId]/perspective/{route.ts,builds/route.ts}` | `lib/perspectives/` owns public-channel parsing, public transcript retrieval, bounded tool-disabled compilation, owner-state storage, loopback mutation intent and per-turn Claude/Codex resolution; session routes and MCP share `lib/perspectives/session.ts`. |
| Document previews (manifest API 1.8) | `app/api/file-preview/handlers/route.ts`, `app/api/file-preview/open/route.ts` | `lib/file-preview/` owns the reserved-extension set, manifest-backed handler discovery, and the path policy; `electron/app-surface-main.js` owns the `${appId}:file-preview` window; `components/file-preview/` syncs handlers and subscribes `formatText` callers; `lib/stores/slices/file-preview-slice.ts` holds the claimable set. |
| Composer project-file mentions | `app/api/project-files/route.ts` | `lib/project-files.ts` owns canonical home confinement, git-first/bounded-walk name enumeration, ranking, short bounded caching, and structured filesystem errors; `scripts/verify-project-file-mentions.ts` covers the route, enumeration, cache, helpers, IME/IPC/package anchors, and Electron syntax. |
| Chat HUD live-turn observer (`CORTEX_CHAT_HUD`) | `app/api/session/live-turn/route.ts` | `lib/live-turn-broker.ts`; same-origin GET-only snapshot/NDJSON replay of an in-progress local turn, no bearer capability, never calls Stop/steer/approval itself |
| Chat HUD recent sessions (`CORTEX_CHAT_HUD`) | `app/api/session/recent/route.ts` | GET-only cross-provider merge of existing local sessions, sorted by provider-owned `mtime`, used only by the HUD switcher; the no-focus shortcut opens a provider-only HUD draft instead |
| Provider auth/install | `app/api/*-cli/` | matching `lib/*-cli-auth.ts` and runners |
| Claude/Codex API-key access | `app/api/provider-auth/[provider]/route.ts` | `lib/provider-auth.ts` owns private redacted state/runtime adapters; `components/provider-auth/` owns Settings and composer-attention UI; `scripts/provider-api-key-helper.mjs` is Claude's fixed secret reader; `scripts/verify-provider-api-keys.ts`, `verify-codex-provider-api-key.ts`, and `verify-provider-api-key-models.ts` cover storage, runtime auth and exact key-scoped model catalogs. |
| Provider CLI sign-out | `app/api/provider-signout/[provider]/route.ts` | `lib/provider-signout.ts` reads the subscription login and runs each provider's own logout (Antigravity through its ACP `logout`); `components/provider-signout/` owns the Settings "Signed-in accounts" section and the `cortex:provider-signed-out` event `SessionsApp` uses to re-check send gates. |
| Uninstall from Settings | `app/api/app-uninstall/route.ts` | `lib/app-uninstall.ts` checks that the server belongs to a packaged app (`CORTEX_NODE_BIN`) with the support bundle's uninstaller in the data dir, then starts that `uninstall.sh`/`uninstall.ps1` detached from a temp copy; `components/app-uninstall/AppUninstallSection.tsx` is the Settings section; before a data-deleting uninstall, `useStoreAppRemoval.ts` + `storeAppUninstall.ts` remove installed App Store apps through the Store's own lifecycle. |
| Provider CLI updates | `app/api/cli-updates/` | `lib/cli-update-manager.ts`; `?busy=1` backs the composer gate through `lib/stores/slices/cli-update-busy-slice.ts` and `components/updater/` |
| Remote web conversations | `app/api/claude/`, `app/api/codex/`, `app/api/gemini/`, `app/api/grok/` | source adapters plus the credential-contained Electron bridge for Gemini/Grok, including Grok auth/warm/reconnect control routes for the side chat |
| Local LLM | `app/api/local-llm/`, including the scoped agent plan/confirm/status/cancel route | `lib/local-llm*.ts`, `cortex-skills/local-llm/SKILL.md`, `scripts/verify-local-llm-agent.ts`; `release-smoke` is a launch-flag-gated packaged verification route and returns `404` normally |
| Realtime voice | `app/api/voice/realtime/` (`start`, `events`, `append`, `audio-control`, `prewarm`, `stop`, `voices`, `response-diagnostic`, `playback-ready`, `recover`) | `lib/voice/codex-realtime-session.ts`, app-server protocol/client, relay progress/control/timeline modules, `realtime-native-browser-relay.ts`, native/relay executor policy, and the shared session-turn gate |
| Browser/computer/macros | `app/api/internal-browser/`, `computer-control/`, `action-macro/` | matching `lib/` facades and Electron services |
| Computer Use live preview | `app/api/computer-use/preview/[id]/route.ts` | GET-only same-origin access to the bounded process-memory frame cache; no capture, path, session or mutation input |
| Standard CSV artifact download | `app/api/artifact-download/route.ts` | `lib/artifact-download.ts` resolves only a regular, non-symlink `.csv` below the canonical user-home or temporary root; `components/format.tsx` transforms a standard `sandbox:/absolute/path.csv` transcript link into its attachment request. |
| Skool CSV download | `app/api/skool-social/export/route.ts` | `lib/skool-export-download.ts` resolves only the fixed, email-redacted `STATE_DIR/skool-social/<group>/members.csv` artifact; `components/format.tsx` converts the narrow `cortex-download://skool-members?group=<slug>` MCP result link into the same-origin attachment request. |
| Knowledge Graph | `app/api/knowledge-graph/` | `lib/knowledge-graph/` |
| Messenger MCP tools | `app/api/messenger-tools/mcp/route.ts` | `lib/messenger-tools/{contract,run,whatsapp,contacts,accountant,messaging,host,reflex}.ts`, `lib/reflex-webhook.ts`, `scripts/cortex-mcp/messenger-tools.mjs`, `cortex-skills/messenger-tools/SKILL.md`; WhatsApp/Telegram/Cortex Reflex/Accountant setup tools verified by `scripts/verify-messenger-tools{,-route}.ts` |
| Core Cortex MCP tools | `app/api/cortex-tools/route.ts` | `lib/cortex-tools/`, `scripts/cortex-mcp/core-tools.mjs`; capability-gated Knowledge/Usage/CLI/session/tooling/Council/update-status tools plus 20 Brain tools via `lib/cortex-tools/brains.ts` and `cortex-skills/brains/SKILL.md`; Brain contract coverage is `scripts/verify-brain-mcp-contract.mjs`, existing core coverage is `scripts/verify-cortex-core-tools.ts` |
| MCP | `app/api/mcp/` | `lib/mcp.ts` and sidecars |
| User-created MCPs | `app/api/user-mcps/` | `lib/user-mcps.ts`, `lib/gemini-user-mcp.ts`, `lib/mcp-creator-skill.ts`, `components/user-mcps/`, `scripts/mcp-creator/` |
| Usage | `app/api/usage/` | `lib/usage/` |
| Git | `app/api/git/` | `lib/git-review.ts` |
| OpenBot AG-UI coworker | `app/api/openbot/ag-ui/route.ts` | `lib/openbot-ag-ui/` owns bounded input, prompt/tool projection, SSE/error behavior, and private diagnostics; OpenBot remains thread/tool-execution owner |
| Add-ons/workers | `app/api/appstore/`, app-owned messenger workers, `subscriber/` | installer and manager modules |
| Chrome DevTools MCP App Store lifecycle | `app/api/appstore/install/route.ts` | `lib/chrome-devtools-mcp-installer.ts` installs/removes the exact locked npm package and records the global product flag; the route accepts no package/browser/runtime authority |
| Travel Flights legacy migration | `app/api/settings/route.ts` (`GET` starts it) | `lib/appstore/legacy-travel-flights.ts` moves an install of the retired bundled add-on onto the `travel-flights` manifest package through the generic engine (`resolveInstallPackage` → `startOperation` → `installApp`). The app itself — MCP, sources, adapter, harness — lives in `thisiscortex/cortex-app-travel-flights`. Verified by `bun run verify:legacy-travel-flights-migration`. |
| WhatsApp Accountant | `app/accountant/`, `app/api/accountant/` | `components/accountant/`, `lib/accountant-{scope,config,skill,google-*}.ts`, `thisiscortex/cortex-messenger-runtime: bot/accountant/`, and `components/AccountantSettingsModal.tsx`; `scripts/verify-accountant-multi-account.ts` proves state/path isolation |

Postiz configuration and runtime startup are owned by `lib/postiz-config.ts`,
`lib/postiz-runtime.ts`, and
`lib/postiz-config-fields.ts`, exposed through
`app/api/appstore/postiz-config/route.ts` and
`app/api/appstore/postiz-env/route.ts`, and rendered by the focused Postiz modal
inside `components/SessionsApp.tsx`. Native provider-page capture is constrained
by `electron/postiz-provider-capture.js` and dispatched by
`electron/internal-browser-main.js`. Voice TTS key creation uses the parallel,
fixed `electron/voice-api-key-automation.js` plan after provider login and
emits its one-time key only to the existing TTS configuration writer.

Skool Social is separate from Postiz's Skool feed publisher. `lib/skool-mcp.ts`
mints a Cortex-only browser capability for `scripts/skool-mcp/server.mjs`; the
server owns supplementary roster export, resumable feed-engagement harvest,
profile enrichment, and per-group member/CSV state under
`STATE_DIR/skool-social`. `electron/internal-browser-main.js` owns the exact
credential-contained Skool allowlist and persistent account-wide write counter:
harvesting may submit only `POST /polls/:id/vote?idx=0` for an unanswered poll.
A stale session opens only the fixed Skool login page.
`app/api/skool-social/export/route.ts` serves only the fixed email-redacted CSV
through a group-slug boundary, never a raw local path.
`cortex-skills/skool-social/SKILL.md` guides typed and delegated voice turns;
`scripts/verify-skool-mcp.ts` exercises the bridge with safe fixtures.

Comp AI CRM is owned by `lib/comp-crm/` and
`app/api/appstore/crm-config/`/`app/api/appstore/crm/`. The Store panel is
`components/appstore/AppStorePanel.tsx`; its desktop product/setup windows are owned by
`electron/comp-crm-main.js`, and `lib/comp-crm/electron-lifecycle.ts` serializes
runtime/install mutations with that native host. `scripts/comp-crm/` contains only the pinned,
hash-verified thin overlay, native-Postgres bootstrap/lock, and verifier inputs;
`scripts/crm-mcp/server.mjs` is the Cortex-owned provider sidecar, and
`cortex-skills/comp-crm/` is the on-demand onboarding guide available to local
LLMs. `lib/headless-structured-inference.ts`
extracts the strict tool-disabled Claude/Codex/Grok/Muse/Antigravity one-shot
boundary shared by App AG-UI and the supported AI Trader adapters.

## Provider and conversation core

Selected-turn fork: `components/session-fork/ForkFromHereButton.tsx` is the
icon-only per-turn action, carried through ChatShell/ChatBody's `onForkTurn` and
MessageRow's metadata slot into the existing `ForkSessionDialog`. Shared
`lib/session-fork/message-cutoff.ts` defines the message-selection digest;
`resolve-message-cutoff.ts` resolves it against server-owned full history before
`service.ts` snapshots the completed prefix. `scripts/verify-session-fork-service.ts`
covers cutoffs and `scripts/session-transcripts/fork-from-here-regression.tsx`
adds mounted icon/click/dialog/request checks to the renderer verifier.

| File/group | Role |
|---|---|
| `lib/engines/types.ts` | Provider-neutral engine interfaces and event types. |
| `lib/session-turn-gate.ts`, `lib/session-activity.ts`, `app/api/session/activity/route.ts`, `components/session-workspace/hooks/{useSessionActivity,useUnseenFinishedSessions,useSessionAttention}.ts`, `components/session-workspace/{LocalPanel,ProjectGroup,PinnedSessionsGroup,SessionActivityIndicator,SessionFinishedIndicator,SessionAttentionIndicator}.tsx` | Ephemeral sidebar working/unread path. Answered activity snapshots provide the renderer-only finished fallback dot, while the validated task-notification IPC supplies bounded completion excerpts and privacy-safe permission/question attention independently of delivery preferences. The active row clears attention, and the prop-only leaves preserve catalog ownership and virtualized row geometry. |
| `lib/session-pins.ts`, `app/api/session-pins/route.ts`, `components/session-workspace/{PinnedSessionsGroup.tsx,PinnedSessionsGroup.module.css,sessionRowActions.ts,hooks/useSessionPins.ts}` | Codex-style pinned sessions. An owner-only ordered per-provider pin list; `LocalPanel` (with `pinsEnabled`, Local CLI tab only) owns the hook and renders the Pinned section above project groups, while `ProjectGroup`/`SessionContextMenu` expose Pin/Unpin. Recent rows reuse loaded project pages; older rows use the bounded catalog resolver without inflating project cursors. Drag reorder and session/folder pruning retain their existing semantics. `scripts/verify-session-pins.ts` plus mounted sidebar coverage verify order, provider isolation, resolution, pruning and corrupt-state recovery. |
| `lib/chat-lock/`, `app/api/chat-lock/`, `electron/chat-lock-{main,guardian}.js`, `components/chat-lock/`, `lib/knowledge-graph/{index,vault}.ts`, session/project menus and engine/catalog gates | Canonical encrypted local-chat vault: streaming container crypto, policy/artifact store, normalized read leases, provider turn materialize/reseal, asynchronous Electron PIN/RSA broker, detached public-only guardian/cold-start repair, protected-chat sidebar/dialog/focus timeout, exact Knowledge Graph contribution pruning with safe full-rebuild fallback, and global vendor-index filtering without vendor-store mutation. `scripts/verify-chat-lock*.ts`, `scripts/verify-knowledge-graph-session-removal.ts`, the chat-lock benchmarks and Electron main/guardian tests cover crypto corruption, seven-engine restoration, graph privacy, performance and crash-seal boundaries. |
| `lib/display-names.ts`, `lib/session-rename{,-capabilities,-guard}.ts`, `lib/{engine-display-names,session-activity-policy}.ts`, `app/api/projects/[slug]/name/route.ts`, `app/api/session/[slug]/[sessionId]/name/route.ts`, `components/session-workspace/{InlineRename,LocalPanel,ProjectGroup,ProjectContextMenu,SessionContextMenu}.tsx`, `components/session-workspace/sessionRename.ts` | Folder/session renaming. Folder and fallback-provider session aliases use one cached owner-only atomic store; Claude appends native `custom-title`, while Codex/Meta use native app-server thread naming and reject empty reset. Total provider records own labels/persisted-active policy; the rename guard uses bounded cached Codex-family summaries before any full-reader fallback. Routes reconcile the catalog best-effort after mutation, and the renderer owns optimistic/header updates plus retry-on-refresh-failure while preserving derived labels/titles. The Core MCP's name-only current-chat form emits a renderer intent and reuses the inactive-session route after the turn; exact other targets remain immediate. Writable CLI sources share one read-only-aware predicate; messenger rows expose none. |
| `components/chat-popup/usePopupControls.ts`, `components/chat-popup/PopupComposerActions.tsx`, `components/secondary-chat/useSessionApprovalSync.ts` | Shared popup composer control wiring, provider/session settings readback, attachments and inline cross-window approval synchronization. |
| `components/session-workspace/FastModeControl.tsx`, `components/session-workspace/FastModeControl.module.css`, `components/session-workspace/AgentControls.tsx` | Shared accessible Claude/Codex Fast control used by the main workspace and regular chat popup; capability-gated display, pending-save disablement and provider-authored speed/cost context. |
| `components/session-workspace/conversationViewOwner.ts`, `components/SessionsApp.tsx`, `components/chat/ChatShell.tsx`, `components/session-workspace/WorkerTranscriptChatBridge.tsx` | Renderer-only conversation ownership. Atomic navigation binds active key and chat state to one monotonic epoch; guarded async writes and explicit draft adoption prevent old history/live-tail/worker projections from crossing into a new draft. `scripts/verify-conversation-view-owner.ts` and `scripts/session-transcripts/new-session-view-isolation-regression.tsx` cover ABA rejection and the mounted history/tail boundary. |
| `lib/rea.ts`, `lib/rea-server.ts`, `components/session-workspace/ReaToggle.tsx`, session settings/routes, `components/SessionsApp.tsx`, popup composer controls | REA beta provider/install policy and explicit per-session UI/persistence. New drafts carry the flag to first-send; existing sessions mutate the canonical scoped settings row; absent installs, voice/HUD/Builder and unqualified providers remain off. |
| Sibling `cortex-app-rea`: `lib/dependencies/`, `mcp/{server,proxy,upstream-worker}.mjs`, `cortex/before-remove.mjs` | Task dependency catalog, immutable recipes/probes, async prepare jobs and leases, complete upstream MCP relay and guarded lifecycle. Core `lib/appstore/engine/mcp.ts` supplies App API 1.20 host permission mode; installed code remains app-owned. |
| `components/session-workspace/ProjectOpenWithMenu.tsx`, `components/session-workspace/project-context-menu.module.css`, `lib/project-open-with.ts`, `electron/project-open-with.js` | Hover/click/keyboard project app submenu, provider cwd resolution, typed desktop bridge, installed-app allowlist and fixed-argv launch. |
| `electron/main-clipboard-ipc.js`, `electron/main-clipboard-ipc.test.js` | Main-process system clipboard handlers behind the workspace `clipboard` bridge. |
| `electron/project-open-with.test.js`, `scripts/session-transcripts/{chat-tools-regression.tsx,popup-control-fixture.ts}` | App launch boundary and mounted popup tool/file/approval/menu regression coverage. |
| `lib/chat-popup.ts`, `electron/chat-popup-{url,main,preload}.js`, `components/chat-popup/`, `components/secondary-chat/useLiveTurnObserver.ts`, `components/session-workspace/sessionPageUrls.ts` | Regular local-session popup: canonical target parsing/bridges, sender-bound one-window-per-identity controller, restricted popup lifecycle, shared bounded live-turn observer/reducer, and extracted worker-page URL helpers. The popup route branches before `SessionsApp`, keeps the main workspace visible, and has no persistent window/transcript copy or HUD policy reuse. |
| `components/secondary-chat/{turn-state,mergeTurnTranscript}.ts`, `components/chat-popup/usePopupTranscript.ts`, `components/chat-hud/useHudTypedTurn.ts` | Secondary-chat request lifecycle, canonical/live boundary reconciliation, popup history owner, and HUD direct POST owner. |
| `electron/task-notification-{native,permission-main,preferences-main,activation}.js`, `components/task-notifications/`, `components/session-workspace/hooks/{useTaskNotificationFocusedAttention,useSessionAttention}.ts`, `lib/session-notification-{policy,presentation}.ts`, `public/sounds/`, `scripts/generate-notification-sounds.mjs` | Native permission/consent and install/update onboarding, session-name/first-reply presentation, focused-delivery/kind/sound preferences, localized in-app/native routing, preference-independent sidebar activity, one-use Allow once approval actions, schema-v2 single-file custom-audio lifecycle, generated 44.1-kHz built-ins, Settings recovery, exact-session activation, and caller-specific notification exclusion. |
| `components/session-workspace/hooks/useRequestedSessionReveal.ts`, `scripts/session-transcripts/notification-sidebar-reveal-regression.tsx` | Notification-only, one-shot Local-sidebar project expansion and exact active-row reveal without keyboard-focus transfer, plus mounted below-fold/collapse/catalog-delay/grouped/missing/latest-request regression ownership. |
| `native/notification-permission/permission.mm`, `scripts/build-notification-permission.cjs`, `scripts/verify-notification-permission-electron.cjs` | macOS in-process Node-API authorization query/request, version-matched Xcode 26/27 SDK development/package compilation, and read-only isolated Electron proof. |
| `electron/windows-notification-shortcut.js`, `electron/windows-notification-shortcut.test.js`, `scripts/verify-windows-notification-registration.cjs`, `scripts/verify-windows-installer-shortcut.ps1` | Product-selected packaged Start Menu AUMID repair, identity ownership fixtures, real Windows missing-setting/explicit-Allow/silent-probe removal proof, and installer shortcut/registry readback on Windows PowerShell 5.1 and PowerShell 7. |
| `scripts/verify-session-notification-flow.ts`, `scripts/session-transcripts/notification-popup-regression.tsx`, `electron/task-notification-{activation,permission-main,preferences-main}.test.js` | Real broker/route goal-continuation and caller-policy proof; mounted consent/Settings/peer-terminal/dedup/font-scale regressions; native permission, preference persistence/protocol, and exact-owner activation fixtures. |
| `lib/session-completion-feed.ts`, `lib/session-notification-presentation.ts`, `lib/approval-registry.ts`, `lib/ask-user-question.ts`, `app/api/questions/request/route.ts`, `app/api/session/{notifications,completions}/route.ts`, session routes/event sink, `electron/task-notification-{main,permission-main,preferences-main}.js`, `electron/preload.js`, `components/task-notifications/`, notification hooks | Task/attention path: bounded completion/approval/question edges, session-name and first-final-paragraph copy, shared question validation, launch-token-authenticated no-store feed, one-use non-question Allow once capability, exact-origin/version-scoped permission onboarding and preferences, target-aware focused policy, one-shot sound, and exact-session activation. Scheduled and other independent notification owners remain excluded. |
| `lib/engines/index.ts` | Engine selection/creation. |
| `lib/engines/claude.ts`, `scripts/verify-claude-session-cleanup.ts` | Claude CLI adapter, including the host-derived explicit per-process Fast boolean merged into its single settings JSON, plus exact transcript/per-session tool-result deletion with sibling/project-memory preservation and sidecar-symlink non-following proof. |
| `lib/engines/codex.ts` | Codex engine selection and shared behavior, including native-chat-only forwarding of the host-derived per-turn Fast tier. |
| `lib/engines/session-directory.ts` | Exact-rollout cwd resolver plus bounded metadata-only page-source and host lifecycle-reconciliation dispatch for Codex, Meta and Local; portable-fork preparation additionally resolves Antigravity cwd by exact session ID from its provider cache. It deliberately does not replace project-level unique-cwd resolution for project actions. |
| `app/api/session-catalog/{route,resolve/route}.ts`, `lib/session-catalog/{types,store,service,adapters,file-memo,provider-home,watch}.ts`, `components/session-workspace/hooks/useSessionCatalog.ts`, `scripts/verify-session-catalog-{snapshot,page,route,adapters,watch,relaunch,electron-mount}.{ts,mjs}` | Additive metadata catalog path: owner-only 500-row immutable shards, atomic recovery, canonical provider/home/slug/session identity, unchanged flat cursor API, one sidebar project-head response with five durable rows per project, fixed-five project cursors, bounded exact-row resolution, watcher-dirty plus fallback refresh, explicit mutation refresh and mounted last-good consumption. Codex plain-JSONL metadata scanning excludes `thread_source: subagent` rollouts so a surviving active child cannot recreate a missing parent row; compressed archives retain their bounded index-only path. Successful renderer deletion invalidates target page/required flights, decrements indexed state idempotently even for off-page projections, and never retains an expanded tail across a generation/home change. Independent scanners cover all seven local engines without changing CRITICAL legacy resolver/list symbols. Provider files are untouched; partial coverage stays explicit and legacy `/api/projects` remains intact. |
| `lib/project-pins.ts`, `lib/project-pin-order.ts`, `app/api/project-pins/route.ts`, `components/session-workspace/{ProjectHeader,ProjectContextMenu,ProjectSessionPager}.tsx`, `components/session-workspace/{ProjectHeader,ProjectSessionPager}.module.css`, `scripts/verify-project-pins.ts` | Owner-only per-provider project-pin preference and target-only mutation boundary; visible project heads join rank after Chat Lock filtering. The accessible header owns collapse/context-menu keyboard behavior plus a separate compact project-scoped new-session action without nesting action buttons inside the toggle. The renderer keeps pinned project groups above unpinned groups without resetting fixed-five page depth/cursors and exposes project-local Load more/error/retry outside virtualized row geometry. The verifier covers persistence, monotonic order, validation, read/write caps, permissions and full/partial project-delete pruning. |
| `lib/reflex-workspace/`, `app/api/reflex-workspace/route.ts`, `components/reflex-workspace/`, `scripts/verify-reflex-workspace.ts` | Cortex Reflex **Set up workspace** button: creates a `reflex <name>` folder with three linked sessions. Stimulus and Action start first so the Settings session's first message can carry both ids and the `cortex_reflex_*` guidance; the three sessions get a gear, bolt and activity icon in the sidebar (`ProjectGroup` reads `useReflexRoles`). `lib/messenger-tools/reflex.ts` shares `new-session.ts` for its test sessions. |
| `lib/project-tags.ts`, `lib/project-tags-shared.ts`, `app/api/project-tags/`, `components/project-tags/`, `scripts/verify-project-tags.ts` | Sidebar folder colors and tags: owner-only `project-tags.json`, the Categories filter in the Recents heading (selection in `cortex.sidebar-tag-filter`), tag management (also reachable from the folder color and tag popover), the folder color and tag popover. |
| `app/api/session-forks/`, `lib/session-fork/{types,registry,service,boundary,history,snapshot,operation,prepare,durable-prepare,idempotency,request-store,codex-source,context,capability,first-send,dispatch,adoption,target-store}.ts`, `lib/antigravity-store.ts`, `lib/antigravity-cli-runner.ts`, `lib/engines/antigravity.ts`, `components/session-fork/`, `components/session-workspace/createSessionStream.ts` | Portable-fork implementation: total seven-provider portable registry with native disabled, server-derived completed boundary/cwd/home/revision, process-turn plus persisted-active rejection, immutable visible-text archive plus content-free omission summary, restart-safe request reservation, explicit ready/reconciliation/adopted status, forward/backward byte-bounded history reader with authoritative cursors and a 2 MiB single-message hard cap, whole-turn bootstrap compiler wired into only the first hidden provider request, capability/digest-bound exclusive dispatch, provider readback and one canonical target receipt. Antigravity resolves writable CLI brain JSONL or an exact imported read-only parent file and forwards full reads; its runner rejects `import:*` resume before auth/spawn. The session menu/dialog creates same/cross-provider drafts; prepared hints recover clean/adopted state across relaunch without persisting capability/cwd/history; lineage helpers keep inherited rows once as a display-only prefix, disclose omitted-category counts, page backward after child paging using server cursors, preserve rendered row identity/scroll anchors, and expose exact multi-generation parent navigation without changing provider transcript/usage ownership. The stream consumer adopts `session_adopted` once before ordinary second-send resume. `scripts/verify-session-fork-recovery.ts` covers usage identity, three-generation retention, ENOSPC/unknown/corrupt recovery, flag-off readback and lifecycle resource bounds; `scripts/verify-session-fork-source-adapters.ts` exercises all seven production source engines and 49 target-bound bootstrap/dispatch/adoption contracts in isolated stores. Live provider certificates/native qualification remain separate gates. |
| `lib/engines/codex-thread-names.ts` | Read-only lookup of Codex's own generated thread names and normalized cwd metadata from `<codex home>/state_<n>.sqlite`, with the rename log `session_index.jsonl` outranking `threads.name`. Codex-only, signature-cached over the durable database plus WAL and the rename log (not SQLite's read-mutated SHM coordination file), and silent on failure. A project list falls back to a truncated session ID when neither the index nor rollout supplies a title; a session GET can retain `null`. |
| `lib/engines/codex-thread-name-repair.ts` | The one Codex state-database write: fills a blank `threads.name` from `session_index.jsonl` with Codex's own rename statement, never inserting rows or replacing names; failures leave the database untouched. |
| `lib/session-title-generation.ts`, `lib/engines/codex-thread-title.ts`, `lib/engines/claude-session-title.ts` | Desktop-app-style generated names for new Cortex Codex and Claude chats. The shared module owns Codex's title prompt, the `{title, description}` schema, normalization and the job lifecycle; `/api/session/new` starts the provider's side call alongside the first turn and applies the name only after that turn ends, and only if the session has no explicit name yet. Codex runs an ephemeral, read-only, low-effort app-server side thread (`gpt-6-luna`, falling back to the account default) and names it through `renameCodexSession`; Claude runs a one-shot `claude -p` on haiku (no tools, MCP, settings or saved session, scratch cwd, after `ensureClaudeLoginFresh`) and appends an `ai-title` entry, which a user `custom-title` still outranks — or keeps the CLI's own `ai-title` when it wrote one. Forks and other providers are skipped; every failure leaves the derived title. |
| `lib/session-title-pending.ts`, `app/api/session/title-pending/route.ts`, `components/session-workspace/SessionTitleSkeleton.tsx`, `hooks/usePendingTitlePoll.ts` | Title skeleton while a generated title is pending: the route's first `turn` event carries `titlePending`, the route tracks the job by session id when the first turn ends, and the renderer polls until it settles, then shows the returned title; `usePendingSessionRows` keeps the row (skeleton, then generated title) across the catalog listing until the catalog has that title. |
| `lib/engines/codex-project.ts`, `scripts/verify-codex-session-paths.ts` | Shared Codex-format catalog/rollout/page project identity with Windows verbatim-path normalization and the existing Documents/Codex Chat grouping; real SQLite-to-catalog-to-page/export regression and stale catalog-policy rebuild, without rewriting provider transcripts. |
| `app/api/session/[slug]/[sessionId]/page/route.ts`, `lib/session-transcripts/{page-client,poll-state,page-service,worker-probe,page-contract,page-fragments,codex-host-policy}.ts`, `scripts/session-transcripts/{worker,line-reader,zstd-line-reader,zstd-scratch,renderer-harness}.{mjs,tsx}`, `scripts/verify-session-transcript-{control-under-parse,worker{,-parser,-host,-resource,-page},incremental-parser,renderer,line-reader,page-client,poll-state,page-contract,page-fragments,page-route,zstd-scratch}.{ts,mjs}` | The protocol-v6 page worker owns one active job/32 queued jobs, a 128 MiB accounted normalized/incremental LRU, and validated descriptor-backed pure parsing. Stable append resumes at the last complete record with bounded partial-tail and fixed/tail guard reads; rewrites, truncation, rotation, compressed input and incremental failures are classified full-worker fallbacks. `read_page` exposes lossless UTF-8 page fragments/updates under the original transcript revision; native zstd streams complete decoded records to an owner-only scratch, then parses them under the compressed archive revision. The worker returns parsed session/cwd plus persisted active-turn facts/open-turn IDs; the host checks metadata revision, resolves a bounded title, materializes selected whole-field/change-summary/MCP facts, and reconciles claim/lease/recovery into a separate representation revision. Successful stale plain-JSONL recovery discards that page and rereads once; a cursor stays stale. Item IDs use immutable provenance rather than generation, and the polling reducer returns prior state for an identical page, stages unresolved replacements, auto-continues initial or replacement fragment windows, preserves the earliest opaque cursor, and rejects late/navigation-stale responses. Mounted Electron verification spans repeated polls, stable DOM/disclosure/scroll, valid append/rewrite, Load Earlier chronology, navigation/send abort, unavailable lifecycle, initial partial continuation, and the ChatShell prepend anchor. |
| `components/session-workspace/hooks/useWorkerTranscriptPolling.ts` | Feature-owned worker page polling lifecycle: navigation/send epoch reset, stable callback refs, in-flight/request ordering, abort propagation, timer/focus/visibility refresh, automatic continuation of staged or initially incomplete generations, late-response suppression, and last-good retention when a hot provider changes through both bounded read attempts. A first read with no validated page still exposes the source-change failure. It exposes reducer state to thin renderer wiring and deliberately does not pass page DTOs through legacy `mergeConversationRefresh`. |
| `app/api/session-forks/links/route.ts`, `lib/session-fork/target-store.ts` (`findSessionForkLinks`), `components/session-fork/{forkTree.ts,useSessionForkInfo.ts,ForkRowToggle.tsx,forkLineageOpen.ts}`, `scripts/verify-session-fork-tree.ts` | Sidebar fork tree. The hook asks the host once per settled session id for durable receipt/manifest links (no polling; adoption arrives as `cortex:session-fork-adopted`). `forkTree.ts` is the pure title and row-order logic; an adopted fork's optional `display.json` marker plus the renderer rename event preserve explicit user names across native catalog readback. `ProjectGroup` windows its tree-ordered rows, so every row index there refers to tree order. The route answers only for ids the caller names, so it cannot enumerate Chat Lock-hidden sessions. Receipts live in the shared lineage root (`lib/paths.ts` `SHARED_STATE_DIR`, migrated by `electron/shared-session-fork-state.js`), so Cortex and W3I show the same tree. `forkLineageOpen.ts` loads the inherited prefix beside the transcript, with the 3 s display gate and the renderer cache. |
| `components/session-workspace/hooks/useProjectSessionWindow.ts`, `components/session-workspace/{ProjectGroup,ProjectSessionPager}.tsx` | Sidebar session-row windowing after transport paging. Every expanded project keeps its header and observes the real `#sidebar-body` viewport; repeated fixed-five Load more can grow the logical list without eagerly downloading siblings. A visible large project mounts at most 96 visible/overscan sessions plus active/menu/edit overlays; pager/status controls stay outside row geometry. |
| `components/session-workspace/WorkerTranscriptChatBridge.tsx`, `components/session-workspace/workerTranscriptPolicy.ts`, `components/session-workspace/hooks/useRunningTurnReattach.ts`, `scripts/session-transcripts/session-reattach-live-regression.tsx` | Mounted renderer bridge plus explicit transcript-ownership policy. Ordinary attached NDJSON sends exclude worker polling; an exact key/provider/navigation-epoch reattach keeps Cortex Stop/steer ownership while the selected Codex/Meta session reads persisted progress. Complete worker snapshots reconcile canonical rows without copying the abandoned live tail; stale navigation and replacement owners fail closed. Non-worker providers retain their legacy path. Worker cursor controls are deliberately not mapped onto legacy `ChatPageState` offsets. The focused Electron fixture proves hidden/pre-terminal updates, no duplicate final, terminal ordering and per-session singleflight. |
| `scripts/verify-session-ux-electron.mjs`, `scripts/session-ux-electron-main.cjs` | Isolated full-app fixture regression: real Electron HOME, scratch `userData`/`sessionData` and nonpersistent partitions, validated temp Codex transcript root, 317-file→170-session/159-project catalog with one 12-session project, initial five rows, zero eager cursor requests and exactly two project-page requests for 5 → 10 → 12; first/full timing from DOM ready; 30 idle polls with row/disclosure/visual-anchor/draft stability; append, automatic upward-scroll loading, no history toolbar/page controls, session round-trip and duplicate-key rejection. Not a real-data launch/switch latency certificate. |
| `components/chat/history/useContinuousHistory.ts` | Extracted transcript scrolling owner: automatic top-edge fetch with bounded busy retries, stable element/height prepend compensation over two animation frames and at most two seconds of resized-content settling, cancelled on user gestures/navigation, plus follow-tail only when the reader is at the bottom, and viewport-resize compensation (stay pinned to the bottom, else keep the top visible row in place) since `#chat-body` disables native `overflow-anchor`. Any upward scroll or upward wheel/key intent releases the tail at once (a held pointer pauses following); only a move back toward the end re-pins. It also exposes `atEnd`/`scrollToEnd` for `primitives/ScrollToEndButton.tsx`, the floating jump-to-latest control, and `releaseTail` for find-in-session. All loaded rows stay scroll-accessible, including new arrivals. |
| `components/session-workspace/HeaderMoreMenu.tsx`, `header-more-menu.module.css`, `scripts/session-transcripts/header-tools-menu-regression.tsx` | Single Session tools hub for every right-side actionable session-header control. `SessionHeader` keeps only passive App Program/Goal status visible; primary tools, contextual actions, Background Tasks/Subagents and the former overflow controls live inside two groups. Workbench rows use their existing open/focus paths while close lifecycles stay on the owning surface. The panel remains mounted so portal/nested dialogs survive, supports button/link/details roots, restores trigger focus on Escape, counts only active top-level controls and is covered by a focused mounted regression. |
| `components/keyboard-shortcuts/{KeyboardShortcutsHost,KeyboardShortcutsDialog}.tsx`, `shortcutCatalog.ts`, `keyboard-shortcuts.module.css`; `components/session-workspace/hooks/useWorkspaceKeyboardShortcuts.ts`; `scripts/verify-keyboard-shortcuts.ts` | Help → Keyboard Shortcuts dialog plus workspace-owned renderer shortcuts, including Settings on `Cmd/Ctrl+,`. Handlers stay with their features; `shortcutCatalog.ts` is the list to update when adding a shortcut. The verifier fails on a native menu accelerator missing from the catalog or a label missing from a locale. |
| `components/chat/find/SessionFindBar.tsx`, `SessionFindButton.tsx`, `useSessionFind.ts`, `findTextRanges.ts`, `session-find.module.css`; `components/usePlatformShortcut.ts` | `Cmd/Ctrl+F` find-in-session for `ChatShell` (not the Chat HUD). `ChatShell` owns the `useSessionFind` state shared by the bar and the header toggle button, whose tooltip uses the hydration-safe `usePlatformShortcut` label (`⌘F` or `Ctrl+F`; also used by the sidebar Global Search tooltip). A capture-phase window listener claims plain `Cmd/Ctrl+F` while the transcript is visible, and `useWorkspaceKeyboardShortcuts` opens Global Search only on `Cmd/Ctrl+Shift+F`. Matches are case/diacritic-folded text ranges inside `.bubble` content, painted through `CSS.highlights` (`::highlight` rules scoped to `#chat-body`), re-scanned on DOM mutation at most every 250 ms, and revealed with `releaseTail` so streaming does not pull the reader away. |
| `components/chat/composites/ImageResultGallery.tsx` | Codex-style result gallery for a completed turn's images (`assistantTurnResultImages` in `TurnActivityDisclosure.tsx`): the selected image large, a thumbnail rail beside it (under it in narrow columns), per-image load fallback. Styles in the co-located `ImageResultGallery.module.css`. |
| `components/chat/composites/ImageContextMenu.tsx`, `components/chat/primitives/downloadImage.ts` | Right-click menu for chat images (`useImageContextMenu` returns the handler plus a body-portaled menu): download via fetch→blob→`<a download>` with the image's name and an extension from its MIME type, falling back to opening the image; or open it in a new tab. |
| `components/chat/useUsageLimitRuntimeWait.ts` | Restores a confirmed process-owned Claude/Codex quota wait after session navigation, rebinds Stop to its original turn, and polls the lightweight runtime readback through retry/completion without persisting UI state. |
| `scripts/session-transcripts/catalog-timeout-regression.tsx` | Mounted catalog-hook regression with a virtual deadline clock: dev cold-start allowance, independent page deadlines, progressive retry after failure, last-good retention, provider-switch fencing and timer cleanup. Runs through the renderer verifier's `--catalog-ui-only` mode in development and production environments. |
| `components/chat/work/ReasoningText.tsx`, `WorkProgressText.tsx`, `ToolCallGroup.tsx`, `groupToolActivity.ts`, `work.module.css` | Memoized, fully visible provider reasoning/progress and consecutive tool groups with one counted disclosure row; the latest tool description is visible above each closed group, with the full ordered descriptions inside; real prose/images retain timeline boundaries. `ActiveTurnRow` sends the complete chronological turn through live `TurnActivityDisclosure`; completed `AssistantTurnRow` keeps only the final result outside its process disclosure. |
| `components/session-workspace/hooks/useLocalTurnRenderer.ts` | Owns the local typed-stream renderer formerly inline in `SessionsApp`: scoped live-tail publication, reasoning chunk coalescing by block ID, reveal, tool-UI patching, steering, goals and terminal canonical commit. Shared by new/resumed sends. |
| `scripts/session-transcripts/live-thinking-regression.tsx`, `scripts/verify-claude-thinking-stream.ts` | Mounted production stream-hook/ChatShell coverage for partial thinking, chronology, tool- and steering-ending quiet-frame wait ownership, approval/question/goal replacement, completion/Stop/error/navigation cleanup and reduced motion, plus a fake Claude CLI handshake proving new/resumed chunks arrive before block stop with no snapshot replay/signature display. |
| `scripts/session-transcripts/work-disclosure-regression.tsx` | Mounted owned/external/goal turn lifecycle, event-order, growing group and independent tool disclosure/reset checks, a 1,000-call collapsed burst, plus EN/VI/FR light/dark/font-scale/narrow layouts; used by the full renderer verifier and `--work-ui-only`. |
| `lib/session-transcripts/codex-parser.ts`, `scripts/verify-session-transcript-parser.ts`, `scripts/fixtures/session-transcripts/` | Pure, injected-hook Codex JSONL normalizer, its import-boundary/golden verifier, and SHA-256-bound pre-cutover legacy oracle fixtures. `parseRollout` uses it through host-owned callbacks; worker artifact/page/cache work remains S05.B–F. |
| `lib/background-tasks/`, `app/api/session/[slug]/[sessionId]/background-tasks/`, `components/background-tasks/`, `scripts/verify-background-tasks.ts` | Claude and Codex background tasks: provider capability record, Claude transcript parser (launches + `<task-notification>`), output-file guard, `lsof`/process-group liveness and Stop; Codex rollout parser (`codex-rollout.ts`) and app-server `thread/backgroundTerminals/*` service (`codex-service.ts`, with `lib/engines/codex-live-threads.ts`; `lib/engines/codex-held-threads.ts` keeps a turn's app-server alive while its terminals run); list/output/stop routes, header control with Running/Finished panel and per-viewer clear. |
| `lib/subagents.ts`, `lib/subagent-support.ts`, `app/api/session/[slug]/[sessionId]/subagents/`, `components/subagents/`, `scripts/verify-subagent-{transcripts,backend-cache,open-performance}.ts`, `scripts/bench/ui-request-render-bench.mjs`, `scripts/fixtures/subagents/` | Provider capability registry, parent-bound Codex/Claude/Muse child discovery, revision-keyed bounded Codex header/registry caches, content-free route timing, read-only child transcript API, bounded renderer SWR/in-flight ownership and deferred nested discovery, drawer/tree/cards, plus redacted correctness, large-hidden-payload verifier and owned production drawer benchmark. |
| `build-session-transcript-parser.mjs`, `lib/session-transcripts/parser-artifact.ts`, `scripts/session-transcripts/generated/codex-parser.{mjs,manifest.json}`, `scripts/verify-session-transcript-parser-artifact.mjs`, `scripts/verify-session-transcript-parser-resolver.ts` | S05.B generated Node ESM parser plus source/artifact digest manifest, resolver and dev/standalone verifier. The default worker client validates the artifact before launching; packaging copies and byte-checks it alongside the transcript worker. Worker parsing/cache/page behavior remains S05.C–F. |
| `lib/engines/meta.ts` | Feature-gated Meta engine dispatching API-key sessions to the isolated Codex app-server and subscription sessions to Muse Code, with a shared rollout reader. |
| `lib/meta-model-api/{access-mode,muse-code-host,muse-code-pool,muse-code-turn,muse-code-projection}.ts` | Persist the opt-in backend preference without changing the API key; discover the host-owned Muse CLI and quota/model protocol; share one warm `muse serve` host per binary with per-session workspace/event routing and warm-only quota reads; run subscription turns; project Cortex-started Muse sessions for existing transcript readers. |
| `lib/meta-model-api/{muse-code-subagent-events,muse-code-subagents,muse-code-history,muse-code-items,muse-code-rebuild}.ts` | Validate native/legacy child lifecycle events; incrementally cache the parent-bound registry; read bounded MSP history; share child/projection conversion; atomically repair inactive projections with a writer guard. |
| `lib/meta-model-api/muse-code-turn-lifecycle.ts` | Keep the exact host, session listener and writer ownership after a timed-out interrupt until terminal/exit proof permits cleanup; unrelated workspaces remain available. |
| `scripts/rebuild-muse-code-projections.ts`, `scripts/verify-muse-code-pool.ts`, `scripts/verify-muse-subagents.ts` | Explicit legacy projection repair; hermetic shared-host workspace/routing/idle/quota tests; Muse parent-binding, child-read and registry performance verification. |
| `lib/meta-model-api/muse-code-cli.ts`, `components/provider-onboarding/MuseCodeInstallCard.tsx` | Official Muse CLI resolution and fixed vendor install commands; Meta setup install/progress/retry/readback through the shared CLI update manager. |
| `lib/meta-model-api/muse-code-item-order.ts` | Ordered MSP completion queue: preserves item start order when a tool completes after its answer. |
| `components/session-workspace/MetaModelApiSetupModal.tsx` | Extracted Meta setup dialog with API-key and Muse Code subscription controls. |
| `app/api/meta-model-api/mode/route.ts` | Intent-gated access-mode preference route; existing config route remains API-key-only. |
| `lib/meta-model-api/muse-code-login.ts`, `app/api/meta-model-api/login/route.ts` | Bounded process-wide Muse device-login lifecycle, first-party URL parsing, redacted polling and cancellation; `scripts/verify-muse-code-login.ts` verifies subprocess cleanup, expiry/error/success and key isolation. |
| `components/provider-onboarding/MuseCodeLoginFlow.tsx`, `useMuseCodeLogin.ts`, `muse-code-login.module.css` | Always-mounted Meta login owner around the setup modal: starts login, opens Internal Browser through the existing workspace callbacks, shows code/cancel, and refreshes readiness on completion. |
| `scripts/verify-muse-code-subscription.ts` | Hermetic mode/key-preservation, fake MSP turn/resume, secret scrubbing, and projected transcript verifier. |
| `lib/engines/codex-app-server.ts` | Shared Codex app-server transport; native Codex Fast uses only `turn/start.serviceTierForTurn`, never thread/process/config state. |
| `lib/engines/codex-held-threads.ts` | Process-wide registry of durable Codex app-servers held after their turn (background terminals, idle hold): hold/take/borrow/touch/release, poll, inactive TTL, LRU and max-hold bounds. |
| `lib/engines/codex-held-thread-peers.ts` | Cross-instance markers for held Codex threads: a peer that hits the writer lock asks the holder instance to yield an idle thread, then retries resume. |
| `lib/codex-session-leases.ts`, `app/api/codex-lease/resolve/route.ts`, `scripts/codex-lease-client.mjs` | Codex and Claude session leases: process-scoped (Claude: session-scoped) MCP credentials resolved per call from Codex `tools/call` `_meta` to the running Cortex turn and its per-turn credentials; app approval references. |
| `lib/engines/claude-held-sessions.ts`, `lib/engines/claude-turn-metrics.ts` | Claude CLI processes kept between a session's turns (off unless `CORTEX_CLAUDE_HELD_SESSIONS=1`), and the per-turn timing and spawn-input log. |
| `lib/codex-harness-capabilities.ts` | Shared Codex/Meta host MCP and dynamic-tool attachment predicates. |
| `lib/meta-model-api/{config,client,proxy,request-security}.ts` | Meta credential lifecycle, supported-model probe, host-only fixed-destination loopback proxy, and loopback/intent/body trust checks for setup/probe routes. |
| `electron/standalone-state-policy.js` | Shared path-aware tracing/removal/assertion policy preventing machine-local runtime state, credentials, transcripts, development worktrees, and private data below mixed source/state roots from entering standalone or packaged Electron output. `STANDALONE_ROOT_ALLOWLIST` fails the build on any unreviewed top-level entry, and its test fails when a `path.join(STATE_DIR, …)` state path is not forbidden. |
| `electron/next-tracing-policy.js`, `electron/next-tracing-policy.test.js` | Early Next/NFT guard against inferred checkout-wide runtime asset globs; retains real imports and bounded assets, with a real-tracer regression fixture. Wired by `next.config.mjs`; verify with `bun run verify:next-tracing`. |
| `scripts/next-build-low-memory.mjs`, `scripts/next-output-file-tracing-policy.cjs`, `scripts/next-turbopack-adapter.cjs`, `scripts/verify-next-output-isolation.mjs` | Production Next build boundary: Windows defaults to Turbopack while macOS retains webpack; trace-only checkout state is recoverably stashed, generated Turbopack traces are pruned to reviewed standalone roots, Windows-invalid `node:` chunk names are avoided, direct state copies are removed, and platform/bundler isolation is covered by fixtures. |
| `scripts/observability/inject-source-map-debug-ids.mjs` | Post-Next source-map Debug-ID injection/mirroring for original and standalone server parity. |
| `app/api/voice/assets/[asset]/route.ts`, `electron/copy-assets.mjs`, `electron/copy-assets-policy.js` | Voice asset readback from the packaged four-file directory or development packages; standalone asset copying and explicit exclusions for non-runtime script inputs. |
| `electron/write-app-manifest.mjs`, `scripts/verify-bundle-budget.mjs`, `scripts/bench/session-memory-bench.mjs` | Reviewed Electron runtime dependency manifest and import guard, archive-size gate, and isolated production standalone memory/latency benchmark. |
| `scripts/build-support-bundle.mjs`, `scripts/support-runtime-policy.mjs` | Stage the cross-platform installer support archive with the standalone script filter; inventory sidecar imports and generate an exact-version runtime-only manifest and normalized lock. |
| `scripts/bench/dependency-install-bench.mjs` | Compare manifest/lock snapshots in fresh temporary dependency trees: one warm-up, five alternating pairs, input hashes, raw wall times and logical byte/file inventories. Lifecycle scripts are disabled; this does not measure full application installation. |
| `scripts/verify-support-bundle.mjs`, `scripts/verify-installer-support.mjs` | Temporary archive content/20 MiB budget checks, installed sidecar syntax and import resolution, extracted parallel-download success/failure/concurrency tests, and source/support/postinstall setup selection. |
| `lib/engines/codex-text.ts` | Codex text/CLI fallback. |
| `lib/codex-external-turn.ts` | Shared external Codex concurrency error code and user-facing message. |
| `lib/codex-remote-control/` | Codex Remote Control: `manager.ts` (CLI on/off, status, pairing, devices, `daemonOwnsCodexThread`), `daemon-socket.ts` (WebSocket-over-Unix-socket JSON-RPC and the child-process adapter the engine drives), `types.ts`. UI in `components/codex-remote-control/`, route `app/api/codex-remote-control/`, verifier `scripts/verify-codex-remote-control.ts` + `scripts/codex-remote-control/`. |
| `lib/dots/` | ChatGPT Dots: `api.ts` (chatgpt.com `cloud-aeons` and DM-room reads/sends via `codex-web.ts`), `watcher.ts` (process-wide poller, cache, read-mark sync and `dot_message` notifications), `chatgpt-app.ts` (is the ChatGPT desktop app open; open it), `preview.ts`, `types.ts`. Routes `app/api/dots/` (`route.ts`, `earlier/`, `chatgpt-app/`), UI `components/dots/` (`DotsDock` entry, bubble, panel, message list, activity/link cards, ChatGPT-app hint, composer, `useDotsState`/`useDotsUnread`, `DotsSettingsSection` in Settings → Desktop), verifier `scripts/verify-dots.ts`. |
| `lib/codex-browser-policy.ts` | Shared Codex feature override set that disables provider-owned Browser Use, external/in-app browser, full-CDP, and standalone web search for Cortex-owned realtime execution. |
| `lib/engines/antigravity.ts` | Antigravity adapter. |
| `lib/engines/grok.ts` | Grok adapter. |
| `lib/engines/kimi.ts` | Kimi adapter. |
| `lib/engines/local.ts` | Local OpenAI-compatible model adapter. |
| `lib/context-compaction.ts` | Total provider capability map for native context compression and automatic-compaction disclosure. |
| `lib/context-control-registry.ts` | Per-provider/session serialization lock for context operations. |
| `lib/session-turn-gate.ts`, `lib/live-turn-broker.ts`, `app/api/session/live-turn/route.ts`, `lib/voice/realtime-native-turn-gate.ts` | Process-global provider/session ownership, bounded observer replay and the native realtime startup/handoff/turn state machine. Typed turns, relay/native delegated execution, context compaction, and provider CLI update safety share the gate; passive observer disconnect never stops the owner, stale replay returns an explicit gap, and a moved turn identity removes its obsolete lookup. Long-lived speech processes use synthetic keys so they do not occupy an idle durable thread. Native shutdown quarantines retain the app-server PID and recover by rechecking the process group on the next acquire. |
| `lib/voice/codex-realtime-session.ts`, `lib/voice/realtime-executor-context.ts`, `lib/voice/realtime-relay-tools.ts`, `lib/voice/conversation-identity.ts`, `lib/voice/relay-handoff.ts`, `lib/voice/relay-progress.ts`, `lib/voice/relay-phrases.ts`, `lib/voice/realtime-timeline.ts`, `lib/voice/realtime-executor-session.ts` | Realtime app-server ownership, canonical product/provider-home/session continuity identity, finalized-transcript-to-tool correlation, exact execute/read-session/control/end-call/audio-tool validation, exact-session metadata/canonical alias binding independent of group cwd conflicts, query-aware bounded current-session transcript readback that needs no provider resume, bounded Memory/browser/runtime context, browser-disabled speech/executor policy, bounded replay, safe serialized host speech, per-job progress/timing, one-slot queued work, Builder's token-free live release snapshot on voice handoff/steer, provider-neutral delegated execution through the shared Stop/steer plane, and the exact Codex sub-agent detection/bounded hidden-history handoff used to mint a standalone continuation. Control intent comes only from the model's structured tool call; no regex, language keyword table, or phrase list can trigger End call, Mute, Deaf, or Undeaf. |
| `lib/voice/realtime-browser-intent.ts`, `lib/voice/realtime-browser-preflight.ts`, `lib/voice/realtime-native-browser-relay.ts` | Realtime-only spoken browser normalization, bounded Cortex Internal Browser preflight/context compaction, and native Codex browser-handoff routing. |
| `lib/voice/realtime-continuity.ts` | Bounded process-scoped speech continuity keyed by canonical product/provider-home/provider/session/cwd identity rather than the per-call speech thread. It supports fail-closed draft adoption, duplicate suppression, LRU eviction and distinct transport resume handles. Verified by `verify:realtime-continuity`. |
| `scripts/verify-voice-session-opening.ts` | Isolated real-format provider archive regression for >64 MiB decoded history, exact-session cwd despite group conflicts, proved sidebar aliases, wrong-project/missing rejection, concrete capability errors, unchanged source hashes and scratch cleanup on decode success/failure. Runs as `verify:voice-session-opening` under Node; native UI/provider acceptance is separate. |
| `lib/voice/result-playback-ready.ts`, `lib/voice/realtime-turn-health.ts`, `lib/voice/realtime-input-device.ts` | Legacy-client single-use bounded pre-result playback barrier, quiet-capture/RTP-aware turn recovery and microphone identity/ownership policy; focused tests in corresponding `.test.ts` files and `realtime-event-stream.test.ts`. `scripts/voice-tests/input-ownership.ts` tests actual local WebRTC replacement/Mute/Stop ownership without a provider; `scripts/voice-tests/unclipped-playback.ts` verifies complete forwarding and gain continuity across delegation/results in raw and DSP modes. |
| `lib/voice/realtime-ui.ts` | Transport-mirroring reducer plus deterministic reconciliation of ephemeral speech/work overlays with provider-owned transcript rows and renderer-known typed provenance. |
| `lib/voice/cinematic-filter.ts`, `lib/voice/impulse-response.ts` | Default-on native Web Audio Jarvis robot DSP graph with a dominant parallel machine branch, muted-first raw handoff, hot-toggle lifecycle, true Off bypass, and deterministic procedural room impulse response. |
| `app/api/session/[slug]/[sessionId]/context/route.ts` | Context status GET and native compression POST boundary. |
| `lib/controlled-turn-runner.ts` | Normalizes turn lifecycle, events, approval/interrupt/goal control. |
| `lib/usage-limit-continuation.ts` | Classifies Claude/Codex subscription exhaustion, resolves an authenticated future reset, keeps Stop abortable while waiting, exposes process-scoped wait readback for session reopen, and safely resumes or retries the provider turn. |
| `lib/workspace-system-prompt.ts` | Builds stable server-owned guidance that makes a resolved absolute cwd the default project target for typed and realtime local turns. |
| `lib/sessions.ts` | Local transcript discovery, parsing, metadata, and persistence; shared Claude project labels preserve recorded directory names and recognize Desktop No folder scratch workspaces. |
| `lib/external-session/`, `app/api/session/[slug]/[sessionId]/external-runtime/route.ts`, `app/api/external-session/claude-desktop/`, `components/external-session/`, `electron/claude-desktop-{bridge-{main,policy,ipc},hook-installer}.js`, `native/claude-desktop-bridge/bridge.mm` | Local macOS Desktop controls: exact Desktop/CLI identity; tool permissions answered through the installed `PermissionRequest` hook (registry, endpoint, installer, About switch) in the ordinary approval card; native read-only dialogs and receipt-bound AXPress Stop; sender-bound IPC and authenticated host. Native activity also guards sends before transcript flush. |
| `scripts/build-claude-desktop-bridge.cjs`, `scripts/verify-claude-desktop-{metadata,hook,runtime,route}.ts`, `scripts/verify-claude-desktop-bridge-native.cjs`, `electron/claude-desktop-bridge-{main,policy,ipc}.test.js` | Atomic native Node-API build plus isolated identity, hook/installer/script, receipt, HTTP/ownership, sender and host fixtures; explicit read-only physical qualification. |
| `scripts/session-transcripts/desktop-runtime-regression.tsx` | Mounted Desktop hook regression for an approval-raced GET followed by 304 idle validation: clears a stale unconfirmed notice without replaying permission. Runs in `verify:session-runtime-approval`. |
| `lib/session-export.ts`, `app/api/session/[slug]/[sessionId]/export/route.ts` | Read-only, provider-neutral full-session and selected-turn export with explicit full-history engine reads, chronological visible events, bounded redaction, source-message counts, and Markdown/JSON attachments. |
| `app/api/conversation-mcp/route.ts`, `lib/conversation-mcp/{contract,backend,read,operations,open}.ts`, `lib/session-open/bridge.ts`, `electron/session-open-main.js` | Active-turn capability boundary, strict tool arguments, fixed loopback adapters to existing history/catalog/fork/import/merge routes, exact local-session workspace/popup opening through a private native host, sanitized chronological transcript fragments using `lib/session-export.ts`, and bounded approval/deduplication/readback receipts. No second transcript/index store. |
| `scripts/cortex-mcp/conversation-tools.mjs`, `scripts/verify-conversation-mcp.ts`, `cortex-skills/session-tools/SKILL.md` | Twelve conditional conversation tools in the existing Cortex MCP, stdio/HTTP and real isolated session-open/fork/adoption/merge/import owner-service fixture gate, and compact on-demand operating guide. |
| `lib/response-style/` | Shared installed response-style primitive: public types, manifest-backed installed discovery, bounded body reads, Claude/Codex eligibility, current-state prompt resolution, app/install lifecycle reconciliation, exact direct-command parsing with native/duplicate collision rejection, canonical provider-session ownership checks, and loopback mutation intent validation. |
| `lib/perspectives/` | Cortex-owned evidence-backed problem-solving Brains: validated types, bounded atomic mutable store, read-only bundled-default registry, local bounded BM25 retrieval over packaged Markdown and custom normalized transcripts with containment/source diversity/LRU/injection exclusion, public YouTube catalog/transcript adapter, shared `build.ts` compilation flow, shared UI/MCP asynchronous `jobs.ts` with scoped `job-owner.ts`, bounded staged `media.ts` transcription, host-owned `preferences.ts`, shared canonical `session.ts` selection, revision archives, mutation intent and exact-revision per-session prompt resolution. |
| `lib/file-preview/` | Shared document-preview primitive: the reserved extension set (`reserved-extensions.ts`, Node-free so `components/format.tsx` can import it), manifest-backed handler discovery that swallows corrupt packages so transcript rendering cannot throw, the canonicalising path policy, and the renderer-side open client. |
| `lib/project-directory.ts` | Guarded resolution and permanent deletion of user-confirmed project working directories. |
| `lib/session-metadata/{antigravity,path,store,native,transcript,resolve,project,engine,location,relocate,temp,temp-roots,marker,search}.ts`, `scripts/verify-session-metadata.ts` | Default private, write-once session directory capture across local engine creation/fork/continue/resume/readback plus native Codex Realtime adoption/resume; provider-native metadata readers including Antigravity trajectory protobuf workspace URIs, full-record JSONL cwd fallback, Windows drive/UNC normalization and directory authority for engine/catalog projects. See `SESSION_METADATA.md`. |
| `lib/types.ts` | Cross-app session/message types. |
| `lib/agent-config.ts`, `lib/agent-models.ts`, `lib/agent-fast-mode.ts` | Provider configuration, model catalog and pure final-turn Fast resolver; `getSelectableAgentModelCatalog` adds bounded chat-only Claude/Codex Fast capability metadata and ChatGPT Web rows, while base/strict catalog consumers remain unchanged. |
| `lib/claude-model-history.ts`, `scripts/verify-agent-model-discovery.ts` | Async newest-transcript metadata selection and backward model-hint reading; verifies legacy selection parity, Unicode boundaries, bounded recent-tail I/O, configured-model scan avoidance, catalog coalescing, Claude Pro Extra Usage model-family entitlements and fail-closed chat-only Fast probes. |
| `scripts/verify-fast-mode.ts` | Focused global-settings, capability, route derivation, provider isolation, Claude settings merge, Codex turn-tier and main/popup Fast contract verifier. |
| `components/session-workspace/hooks/useProviderModelDiscovery.ts`, `scripts/session-transcripts/model-discovery-regression.tsx` | Automatic picker discovery after target-history readiness, once per provider visit; mounted coverage for transient reset gaps, drafts, setup/errors and rapid provider navigation. Root-owned picker values and explicit refresh callbacks remain in `SessionsApp`. |
| `components/session-workspace/recoverSessionOpen.ts`, `components/FixableErrorBlock.tsx`, workspace/popup callers | User-triggered bounded session-open self-fix: refresh derived catalog, prove exact session readback, then reopen through the existing surface owner. Generic feature diagnosis remains separate. |
| `lib/chatgpt-web-app/` | ChatGPT Web model routing through the GPT x Codex App Store app: slug predicate, coded errors, managed control-service client, per-process Codex route, picker rows and Stop interrupt. |
| `lib/cli-update-manager.ts` | Managed provider CLI provenance, vendor version checks, fixed update/install commands, bounded jobs, and post-update verification. |
| `scripts/verify-cli-auth-status.ts` | Delayed local CLI fixtures for Claude/Codex status-route responsiveness, shared in-flight probes, successful-status caching, login/error recovery, timeout cleanup and fresh turn checks. |
| `lib/session-settings.ts` | Legacy per-session permission/Ponytail modes, Computer/Obsidian, voice narration/mode/name, realtime output-filter preferences, and the internal one-time former-Off-default migration marker. Its provider-aware accessors scope session routes, response styles, voice, approval turns, and portable-fork children by provider/home/session; permit legacy fallback only without an identity collision; move exact draft rows to canonical children; and retain ambiguous legacy rows on deletion. A fork child starts independently of its parent. Spoken language is detected per utterance and is not persisted. |
| `lib/ponytail.ts` | Validates the default-off native Ponytail level, declares provider eligibility, and renders the compact MIT-attributed system/developer guidance with Cortex precedence guardrails. |
| `lib/message-usage.ts` | Attaches token/usage information to messages. |
| `lib/turn-model.ts` | Normalizes bounded per-turn model metadata and collects chronological model attribution for rendering. |
| `lib/chat-change-summary.ts` | Summarizes code/worktree changes for chat UI. |
| `lib/chat-reveal.ts` | Shared typewriter that paces streamed reply text onto any chat surface. |
| `lib/conversation-project.ts` | Safe, versioned UI-conversation archive import, source-declared fidelity/completeness, asset download/redaction, generated project context, and verification. |
| `lib/ui-conversation-sources.ts` | Total capability map for UI conversation sources: labels, Continue-in-CLI support/default target, source URLs, desktop requirements, and side-chat search capability disclosures. |
| `lib/conversation-search-types.ts` | Shared side-chat search state/capability/result types and result/window-size constants. |
| `lib/side-chat-body-index.ts` | Renderer-memory Gemini/Grok opened-body index with bounded entries/text and preview extraction for recent-window search. |
| `lib/web-conversation-project.ts` | Gemini/Grok Continue-in-CLI adapter: minimized-bridge import, linear message reconstruction, fidelity warnings, and archive normalization. |
| `lib/web-conversation-types.ts` | Gemini/Grok.com normalized source, page, summary, detail, and error contracts. |
| `lib/web-conversation-bridge.ts`, `lib/web-conversation-route.ts` | Authenticated Next-to-Electron request client plus cursor/error route helpers. |
| `lib/gemini-web.ts` | Gemini batchexecute framing and normalized list/read/send readback. |
| `lib/grok-web-history.ts` | Grok.com REST list/read/send readback normalization. |

### Provider-specific support

| Provider/source | Files |
|---|---|
| Claude | `lib/claude-cli-auth.ts`, `lib/claude.ts`, `lib/claude-desktop.ts`, `lib/cli-update-manager.ts`, `scripts/claude_*.py`, `scripts/claude_cookies_win.mjs` |
| Codex/ChatGPT | `lib/codex-cli-auth.ts`, `lib/codex-web.ts`, `lib/codex-locked-chats.ts` (ChatGPT server-side Lock chat), `lib/cli-update-manager.ts`, `scripts/codex_*.py` |
| Antigravity | `lib/antigravity-cli-auth.ts`, `lib/antigravity-cli-runner.ts`, `lib/antigravity-store.ts`, `lib/cli-update-manager.ts` |
| Grok | `lib/grok-cli-auth.ts`, `lib/grok-cli-runner.ts`, `lib/grok-acp-runner.ts`, `lib/grok-store.ts`, `lib/cli-update-manager.ts` |
| Kimi | `lib/kimi-cli-auth.ts`, `lib/kimi-cli-runner.ts`, `lib/kimi-acp-runner.ts`, `lib/kimi-store.ts`, `lib/kimi-cli-installer.ts`, `lib/cli-update-manager.ts` |
| Gemini web | `lib/gemini-web.ts`, `lib/web-conversation-bridge.ts`, `electron/web-conversation-main.js`, `app/api/gemini/`, `components/WebConversationPopup.tsx` |
| Grok.com web | `lib/grok-web-history.ts`, `lib/web-conversation-bridge.ts`, `electron/web-conversation-main.js`, `app/api/grok/`, `components/WebConversationPopup.tsx`, `electron/preload.js` |
| Local | `lib/local-llm.ts`, `lib/local-llm-adapter.ts`, `lib/local-llm-runtime.ts`, `lib/local-llm-model-catalog.ts`, `lib/local-llm-install.ts`, `lib/local-llm-tool-probe.ts`, `scripts/local_whisper_transcribe.py`. `scripts/verify-local-llm-adapter.ts` checks the real Responses adapter with a loopback model fixture: simulated Windows recovers textual tool calls, macOS/Linux preserve streamed text, and the verifier restores the host platform after each case. |
| Realtime voice | `electron/voice-main.js`, `electron/preload.js`, `components/voice-setup/`, `lib/voice/`, `app/api/voice/`, `app/api/voice/realtime/`, `scripts/stt_daemon.py`, `setup.command`, `setup.ps1`. `components/voice-setup/VoiceSetupDialog.tsx` shows missing local STT/Pocket setup and progress from the existing trusted installers. `lib/voice/codex-realtime-client.ts` and `codex-realtime-call-media.ts` also own the module-private business-call route: opaque-bootstrap decoding, closed Cortex or development-only dual-BlackHole profile resolution, exact unique device selection, preferred stereo capture with AEC/NS off and browser input gain on, exact output sink, mute-first startup, and device-loss fail-close. `scripts/verify-codex-realtime-media-route.ts` is its deterministic proof. |
| Cortex Builder add-on | `lib/builder/`, `app/api/builder/`, `components/cortex-builder/`, `lib/cortex-builder-mcp.ts`, `scripts/cortex-builder-mcp/server.mjs`, `lib/cortex-develop-source.ts` |
| Session apps toolbar (every CLI session: list of mini apps, what runs, stop, switch app, new app from the conversation) | `components/session-apps/` (`SessionAppsToolbar` shell, `AppsPopover`/`AppRow`, `useAppCatalog`, `useMiniAppRuns`, `useAppNavigation`, pure `miniAppRunModel` and `newMiniAppPrompt`), `lib/installed-apps/session-apps-dir.ts` (conversation-owned `mini-apps/<slug>/`), `scripts/verify-session-apps.ts` (`verify:session-apps`); Cortex's own row: `CortexAppRow`/`useCortexApp`, `lib/builder/cortex-app.ts`, `app/api/builder/cortex-app`; uninstall: `useMiniAppRuns` → `installed-apps:uninstall`, `keepUninstalledMiniApp` in `lib/builder/mini-apps.ts`; deleting an app: `DeleteAppDialog`/`useAppRemoval`, `lib/builder/mini-app-removal.ts`, `app/api/installed-apps/removal`; `installed-apps:run-states`, `close-runs`, `removal-plan` and `delete-app` in `electron/installed-app-main.js`; quit cleanup in `electron/installed-app-dev-runner.js` (`shutdown`) and `lib/builder/develop-run.ts` (`stopAllDevelopRunsForQuit`) |
| Cortex Builder mini app packaging (DMG + Windows installer) | `lib/builder/miniapps/` (`kit`, `source`, `icon`, `sync`, `release`, `target`, `windows-cloud`), `installer/miniapp-kit/`, `app/api/builder/miniapps/release/route.ts`, `components/cortex-builder/mini-app/useMiniAppRelease.ts`, `scripts/verify-cortex-builder-miniapp-package.ts` |
| Mini app App Store submission | `lib/builder/miniapps/store/` (`layout`, `package`, `verify-release`, `preflight`, `submission`, `limits`), `installer/miniapp-kit/appstore/`, `app/api/builder/miniapps/store/route.ts`, `components/cortex-builder/mini-app/` (`StoreSubmitSection`, `StoreListingForm`, `useMiniAppStore`), `scripts/review-miniapp-store-submission.ts`, `scripts/verify-cortex-builder-miniapp-store.ts`; thisiscortex `lib/api/app-submissions.ts` and its Apps Script |
| Cortex Builder shared release pieces (Cortex and mini apps) | `lib/builder/preflight-checks.ts` (tool, archive-tool, signing, notarization, disk and file checks both preflights call), `components/cortex-builder/RepoPicker.tsx` (the repository list of Cortex step 2 and the mini app Source step) | Each flow still builds its own list of checks and owns its selection; a check of the Mac, tools, signing or disk is written once |
| Cowork | `lib/cowork.ts` |
| Telegram auto-reply | `thisiscortex/cortex-messenger-runtime: bot/telegram/`, `thisiscortex/cortex-messenger-runtime: bot/shared/`, `lib/telegram-bot-manager.ts`, `lib/telegram-config.ts`, `lib/sidecar-process.ts`, `app/api/telegram-bot/`, `components/telegram/`, `components/messengers/` |
| WhatsApp Accountant | `thisiscortex/cortex-messenger-runtime: bot/accountant/`, `thisiscortex/cortex-messenger-runtime: bot/index.js`, `lib/bot-manager.ts`, `lib/accountant-config.ts`, `lib/accountant-skill.ts`, `lib/accountant-google-sheets.ts`, `lib/accountant-google-drive.ts`, `lib/accountant-google-reports.ts`, `lib/accountant-report-template.ts`, `lib/accountant-agent-context.ts`, `app/api/accountant/`, `components/AccountantSettingsModal.tsx` |

## Local Business and Direct-number Call Concierge foundation

This is a disabled, fail-closed foundation rather than a physical-call product.
Its owner-bound renderer surface can review a campaign and, behind a separate
flag, stage one masked direct number for proposal review; there is no
renderer-facing Electron IPC registration, native call application, or
Callbot/OpenMontage integration.

| File/group | Role |
|---|---|
| `lib/local-concierge/types.ts`, `schema.ts`, `state-machine.ts`, `authority.ts`, `coordinator.ts` | Versioned campaign/attempt/public-snapshot types, deterministic English/Vietnamese/French/German/Spanish automatic direct-intent parsing, total legal-state table, and exact authority predicates. The coordinator owns retained internal compatibility handoff/review routes and the development automatic direct path. A supported lane binds one actual user turn to one private target/purpose, persists proposal then one-message authority, dials through a sealed capability, accepts only exact connected evidence, and routes Stop/completion through one owner/campaign terminal flight and exact native hangup. Unsupported, ambiguous, negative, broad, or repeated-number prompts produce no target or proposal. A Stop received before terminal persistence upgrades that shared flight and wins the final state without a second native action. The transient `BusinessCallRealtimeAdapter` may start after manual acknowledgement or automatic connection; it receives only the process-memory brief and one-use lease. Public projections omit owner session IDs, phone hashes, provider place IDs, and attempt facts/summaries. |
| `lib/local-concierge/store.ts`, `json.ts` | Narrow `STATE_DIR/local-concierge/` campaign snapshot/event/quarantine store with bounded duplicate-key-aware JSON, atomic snapshots, append/fsync events, protected-data rejection, revision checks, rollback/fail-closed owner reads, and ambiguity-to-recovery behavior. A direct target persists only its neutral/masked/opaque-hash projection; restart lacks the process-memory raw target and therefore invalidates it into recovery. Stop, terminal, and recovery paths invalidate active/pending authority. |
| `lib/local-concierge/runtime.ts` | Process-local Next runtime construction. It creates the coordinator, runs its recovery pass before exposing it to routes, then freezes the singleton; a new process therefore cannot rediscover a durable nonterminal campaign as a live call after its private direct target and media state disappeared. |
| `lib/local-concierge/feature-flags.ts`, `macos-continuity-capability.ts` | Root and independently false legacy-named renderer bridge, `directCall`, `placesSearch`, MCP, assisted/automatic dial, macOS Continuity handoff, Windows Phone Link UIA automation, business-call Realtime, non-production macOS development Call Audio, production doctor eligibility, and unattended-campaign switches; plus the private per-launch AES-GCM target capability minting format. The renderer bridge gates the nonvisual supervisor/native path and retained compatibility routes; it is not a visible UI flag. The capability binds opaque operation scope plus E.164 and expires in at most 60 seconds; no renderer/provider receives its key or plaintext target. |
| `lib/local-concierge/call-audio-runtime.ts`, `call-audio-artifact.ts`, `call-audio-doctor.ts`, `call-audio-coreaudio-evidence.ts`, `business-realtime-attempt.ts`, `business-realtime-media.ts`, `business-realtime-adapter.ts`, `scripts/verify-local-concierge-call-audio-{runtime,artifact,doctor,coreaudio-evidence}.ts`, `scripts/verify-local-concierge-{business-realtime,business-realtime-attempt,business-realtime-adapter,business-realtime-isolation}.ts`, `scripts/verify-codex-realtime-media-route.ts`, `native/macos-call-audio-{driver,doctor,helper}/` | macOS Call Audio release/doctor contracts, one-use attempt/media-start registries, production and development adapter factories, the closed dual-BlackHole development profile, four-device Core Audio sources, universal read-only native doctor, release/dev package builders, and deterministic verifiers. Production fixes the four Cortex name/UID/direction bindings, fixed HAL path, signed-app manifest, Developer ID/Team/version/signature/receipt/executable/Info.plist hashes, and bounded CoreAudio evidence. The live macro uses two static SPSC rings with bounded passive client registration and one exact started I/O owner per endpoint, a shared sample clock, epoch/callback leases, PCM reset, silence underflow, drop-newest overflow, and concurrent lifecycle proofs. The release pipeline requires Developer ID Application plus Installer signatures, hardened timestamps, notarization/stapling/Gatekeeper, and publishes package/SHA/receipt only after success; its credential-free verifier creates no signed artifact. Dev packaging remains ad-hoc/unsigned. None of these proofs establishes physical dialing/connection, acoustic quality, or a real GPT conversation. |
| `electron/local-concierge-call-audio-assets.js`, `electron/local-concierge-call-audio-assets.test.js`, `electron/after-pack.js`, `electron/preload.js` | Optional macOS production package/manifest/digest/fixed-doctor validation/copy before app signing, absent-only Finder-launch feature defaults, and packaged-only trusted-main-frame `status` / fixed-package `openInstaller` IPC. Advisory ready status requires the fixed doctor to see four exact 48 kHz stereo virtual endpoints; Next's full doctor still owns authorization. The bridge never accepts a renderer path, installs silently, elevates, reloads Core Audio, or selects Phone devices. Omitting/incompletely packaging a release omits the product defaults/artifact. |
| `electron/main-media-permission-policy.js`, `electron/main-media-permission-policy.test.js` | Default-session Chromium audio permission seam and hermetic policy tests. Both Electron permission handlers bind audio-only `media` and output `speaker-selection` to trusted live contents and the exact dynamic app origin; mixed media, subframes, aliases, and destroyed renderers fail closed, and video-only capture is allowed only while `allowsVideoCapture` (the camera lease) says so. A separately composed notification policy grants only after native authorization/app consent readback. macOS microphone TCC remains a separate prerequisite. |
| `electron/local-concierge-call-media-preflight.js`, `electron/local-concierge-call-media-preflight.test.js` | Fixed no-call Chromium proof owned by Electron main for automated macOS readiness. It runs only in the loaded live exact-origin main renderer and uses the shared route owner to snapshot input, normal default output, and distinct macOS system output; it temporarily sets/read-backs BlackHole 2ch input plus BlackHole 16ch for both output selectors, revalidates the renderer, runs the fixed proof, then restores/read-backs before returning. When labels are hidden, it opens only the exact virtual default input, re-enumerates while its one track remains active, and binds the special default track plus its group ID to both the unique default alias and unique real BlackHole 2ch row before stopping it. Real rows accept only the exact bare or Chromium ` (Virtual)`-suffixed canonical labels; pseudo-default, partial, and duplicate rows reject. It then uniquely resolves BlackHole 16ch input plus BlackHole 2ch output, opens processing-disabled exact capture, and attaches an in-memory analyser. Only after capture/analyser readiness can the zero-argument trusted-top-frame bridge start Electron main's fixed native tone through the leased BlackHole 16ch default/system-output route; the renderer creates no source audio or loopback sink and requires a non-flat capture frame. It then stops capture and selects/restores a no-source no-play sink. It exposes only bounded `ready/phase`, including distinct `route`, `permission`, `signal`, and `restore` phases, and coalesces concurrent calls. Tests cover route ownership/restoration, Chrome-realistic default/group binding, hidden-label bootstrap, wrong/default-device binding rejection, exact constraints, native-tone handshake/silent-signal rejection, stream stop, re-enumeration, navigation races, and browser failures with doubles; they never touch Phone, physical system defaults, media hardware, or a network. |
| `electron/local-concierge-macos-wifi-readiness.js`, `electron/local-concierge-macos-wifi-readiness.test.js` | Fixed no-argument/read-only Mac Wi-Fi prerequisite for PSTN/Continuity development calls. It accepts one exact Wi-Fi hardware port and exact radio-on output from bounded `networksetup` calls, reads no SSID/account/handset state, mutates nothing, and maps every ambiguity to one connectivity blocker before Chromium, Phone, or target handling. |
| `scripts/run-local-concierge-macos-dev.sh`, `scripts/lib/local-concierge-macos-dev-profile.zsh`, `scripts/verify-local-concierge-macos-dev-wrapper.zsh` | Read-only macOS development launcher/profile policy and verifier. Empty/`blackhole-dual-development-v1` requires exactly one `BlackHole 2ch` and one `BlackHole 16ch`; the explicit `cortex-driver-v1` alternative requires exactly one heading for each of four Cortex endpoints. Its fixed `--prepare-for-electron-dev` handshake lets the exact one-command preset reuse the same inventory/guard/concurrent-launch checks without spawning a nested launcher. The wrapper enables the fixed Phone automation adapter for a typed direct-call request, while production, non-macOS, arbitrary/label-like profiles, missing/duplicate headings, and mutation/install commands reject before Electron starts. |
| `lib/voice/codex-realtime-call-media.ts`, `lib/voice/codex-realtime-client.ts`, `lib/voice/codex-realtime-session.ts`, `lib/voice/{business-call-result,inbound-call-result}.ts`, `app/api/voice/realtime/{start,stop,events,call-media-diagnostic,business-call-opening}/route.ts` | Private direction-agnostic call-media bootstrap/closed-profile binding, proof-consuming Realtime boundary, and isolated server-owned speech policies. Outbound business calls retain their exact scope/result behavior. Inbound calls receive the sole `cortex_inbound_call.complete_call` tool and a server-only platform discriminator: macOS uses its fixed transcription-disclosing prompt and bounded private redacted-transcript note handoff, while Windows uses its fixed AI-receptionist disclosure and retains only bounded structured message facts with no audio or verbatim transcript. The opening route accepts only the matching session/start generation and appends fixed internal control text; it cannot receive renderer prompt or call data. The trace never transports PCM, device IDs, transcript text, target data, or a call control. |
| `lib/local-concierge/mcp-authorization.ts`, `mcp.ts` | Process-memory provider/session/turn/origin/evidence-digest capability registry; one-use host-private automatic intent for deterministic English/Vietnamese/French/German/Spanish prompts only, campaign grants/draft adoption/revocation, fixed stdio-child environment, and provider guidance. Unmatched prompt text retains no direct target or review fallback. |
| `lib/local-concierge/places/{types,normalize,ranking,google}.ts` | Provider-neutral candidate contract, including neutral `direct_number` provenance, safe public-business/direct-target phone normalization and hashing, deterministic ranking, and a server-only bounded Google Places adapter with explicit field masks and attribution. |
| `lib/local-concierge/simulator.ts` | Virtual-clock, no-network fixture adapters and a scripted campaign runner for deterministic terminal-disposition and evidence/commit-gate verification; it cannot access a device, audio stream, Electron, or a business. |
| `app/api/local-concierge/mcp/route.ts`, `scripts/local-concierge-mcp/server.mjs` | The fixed owner route and stdio façade. It authenticates before body parsing, derives action idempotency, and never accepts a caller-supplied phone, purpose, authority, route, or native command. `call_direct_number_from_user_message` has no arguments and consumes only the host-pinned automatic intent from that same turn. A supported deterministic profile schedules the native lifecycle; unsupported text returns intent-unavailable without staging a proposal, review, or dial. |
| `lib/local-concierge/renderer-route.ts`, `app/api/local-concierge/readiness/route.ts`, `app/api/local-concierge/direct-call/route.ts`, `app/api/local-concierge/business-realtime/pending/route.ts`, `app/api/local-concierge/campaigns/route.ts`, `app/api/local-concierge/campaigns/[campaignId]/{route.ts,direct-review/route.ts,events/route.ts,search/route.ts,request-call-authority/route.ts,approve-call/route.ts,open-macos-phone/route.ts,start-ai-after-call-connected/route.ts,start-ai-before-answer/route.ts,acknowledge-callee-speech/route.ts,report-media-state/route.ts,fail-auto-ai-start/route.ts,complete-auto-call/route.ts,stop-ai/route.ts,stop/route.ts}` | Owner-bound internal renderer bridge and retained compatibility route inventory. No visible Concierge panel or form mounts these routes. `direct-review` remains header-gated, owner-bound, `no-store`, and exists only for a live in-memory direct target; it never changes the normal redacted DTO/event boundary. The prompt/MCP direct-call path does not use it. The pending feed accepts no selector and enumerates only live in-process automatic attempts whose private briefs remain available; watchdog cleanup accepts no reason/result/attempt, first reconciles only an already-recorded exact voice-agent result, and otherwise re-derives exact media/native ownership. Automatic completion accepts no result body and consumes the host-bound summary only after media teardown and native hangup proof. The media-state report route accepts only content-free lifecycle states and remains transient; it cannot release mute or control Phone Link. Readiness reports configuration and bounded native state; any route restoration is allowed only after an explicit idle proof, never during an active or unknown call. |
| `lib/local-concierge/inbound/{state-machine,manager,media-owner,notes}.ts`, `lib/voice/inbound-call-result.ts`, `app/api/local-concierge/inbound/` | Experimental inbound call-assistant domain, separate from campaigns: total arm/ring/answer/connect/wrap transitions, persisted default-off arm state, server-owned post-connect media owner, bounded renderer projection, and one-result/note flow. While armed but idle, its native watcher only observes incoming NotificationCenter controls; it does not run readiness/media preflight, launch Phone, or acquire/change a system audio route. The media owner derives an opaque one-use handoff only from the reviewed native Accept action and exact loopback arm origin; normal completion writes a private redacted note, stops media, and verifies hangup. A missing/redrawn Phone or NotificationCenter control is never caller-end proof. Only after the visible `confirm-ended` action does the manager stop media and ask Electron to release the matching retained route without an End Call action, then re-arm. The read-only `history` feed lists regular note filenames, update times, and local reveal paths; the authenticated `history/[fileName]` read accepts one exact note name and supplies its bounded stored Markdown only to the renderer's scrollable safe Markdown viewer. Inbound notes are atomic `0700`/`0600` state files; transcript content never enters campaign diagnostics or event data. |
| `electron/local-concierge-windows-inbound-{state,watcher,media-window,runtime}.js`, `app/api/local-concierge/inbound/windows/`, `app/local-concierge/inbound/windows/media/page.tsx`, `components/local-concierge/WindowsInbound*.tsx`, `lib/local-concierge/inbound/windows/`, `lib/voice/inbound-call-result.ts` | Integrated Windows incoming Call Assistant. Electron persists the explicit default-off toggle, starts/synchronizes and read-only-preflights VoiceMeeter plus the default Bluetooth Windows Calls line before watching, enumerates native top-level HWNDs for the fixed `ShellExperienceHost`/`ShellHost`/`explorer`/`PhoneExperienceHost` host set, and admits only the exact reviewed English Phone Link incoming-call toast after converting each candidate with UIA or the supported `UserNotificationListener` stream for the Phone Link package's recent exact `Incoming Call` text. It shares the native-call interlock with outbound work, then prepares the fixed route and sandboxed hidden media renderer. After media readiness, the fixed mutation child requires `PhoneCallManager.IsCallIncoming`, a successful `GetAllActivePhoneCalls` result, and exactly one `Incoming` call on the default Bluetooth `PhoneLine` before invoking `AcceptIncomingAsync` once; it requires `Succeeded`, then `Talking` plus `PhoneCallManager.IsCallActive`, and retains that exact child-local call object. The watcher independently enumerates the default line's current calls, classifies `Talking`/`Held`/`Dialing` as busy and exactly one `Incoming` call as ringing even when the Phone Link UIA card is hidden, and fails closed on ambiguous or unavailable Calls results. Call and transport identifiers remain child-local. Notification disappearance during answer neither ends the attempt nor releases the ring claim. After connection, watcher idle only asks the mutation child to inspect the retained call: media ends as caller-hung-up only when that object is `Ended`/`Lost` and the manager is inactive; missing, ambiguous, or still-active evidence keeps the agent alive and is rechecked. Authorized completion calls `EndAsync()` on that same object and requires successful operation plus object-ended and manager-inactive proof, never Phone Link UI idle. The mutation path never opens Notification Center, constructs a call URI, guesses an in-app control, or reads persisted device metadata. Next mints the proof-bound media lease, runs the isolated disclosure-gated Realtime shell, accepts one TTL/cap-bounded structured result, and writes a local note only after native cleanup. The Windows sidebar mirrors the persisted toggle and uses authenticated no-query history/detail reads to list, safely render, or reveal only bounded generated reports under the Windows note directory. A one-use content-free host edge then shows the PII-free saved-message notification. Renderer/native contracts expose no selectors, caller content, arbitrary prompts, devices, transcripts, or PCM. |
| `lib/local-concierge/business-realtime-supervisor.ts`, `components/local-concierge/LocalConciergeRealtimeSupervisor.tsx`, `components/SessionsApp.tsx` | Always-mounted app-level Realtime owners. The business/Windows singleton is reused across Fast Refresh, keeps its pre-answer media gates, claims one exact process-local owner/campaign, and recognizes the platform-normalized result event before leaving the goodbye tail, muting, and finalizing independently of selected chat. The macOS inbound singleton polls only its no-selector pending feed, consumes a one-use opaque bootstrap, explicitly enables call capture/output, requests its fixed opening immediately, and never treats a delayed WebRTC connection-state callback as authority to hang up an already-answered Phone call. The sidebar selects the matching platform state and mutation routes: macOS retains its installed-only Arm switch and confirmation-gated `Call ended` cleanup, while Windows mirrors the Electron-owned default-off enable switch and first-enable disclosure. Both expose only their own private Markdown history feed through the shared scrollable safe Markdown viewer and platform folder reveal action. Denied microphone or call-audio setup failures expose only coarse recovery UI; raw native diagnostics stay in bounded host/readiness surfaces. |
| `scripts/verify-local-concierge*.ts`, `scripts/verify-codex-realtime-media-route.ts`, `native/macos-call-audio-{driver,doctor}/scripts/verify*.sh`, `electron/local-concierge-call-audio-assets.test.js` | Domain/store/redaction/simulator, deterministic English/Vietnamese/French/German/Spanish one-message automatic authority, no-argument MCP automatic intent with unsupported/ambiguous rejection, retained internal compatibility privacy contracts, sealed-target automatic dial/connected/hangup, one-use media/result binding, language-label/command routing, isolated speech policy, and Windows sidebar/history boundary wiring. The Call Audio aggregate also runs driver/dev-package/production doctor/release-policy/packaging checks. These are hermetic or source/artifact proofs; they do not prove a real recipient, acoustic quality, or signed production release. |
| `electron/local-concierge-protocol.js`, `electron/local-concierge-main.js`, `electron/local-concierge-host.js`, `electron/local-concierge-macos.js`, `electron/local-concierge-macos-wifi-readiness.js`, `electron/local-concierge-call-media-preflight.js`, `electron/local-concierge-blackhole-usage-guard.js`, `electron/local-concierge-phone-automation.js`, `electron/local-concierge-system-audio-route.js`, `native/macos-blackhole-usage-guard/`, `lib/local-concierge/native-bridge.ts` | Electron-main-only token-authenticated one-operation host and server client. The manual macOS adapter still sends exact `tel:`. The separate development automated adapter first requires fixed Wi-Fi radio readiness and the fresh fixed Chromium media proof, then runs a no-argument read-only CoreAudio guard that blocks any running client on the canonical BlackHole pair. Main's default automated strategy opens or reuses only a fixed reviewed Phone 26 Keypad AX surface with an empty direct-number field, retains that same AX window through entry, writes only the leading `+`, and presses each remaining E.164 digit through an exact Keypad `AXPress` (using a unique semantic button only inside the fixed keypad grid after a redraw). It requires an exact E.164 echo and one semantic Call `AXPress`, with no Contacts/Recents search; any non-empty reviewed field fails closed without clearing, overwriting, or retrying it. The explicit `tel` strategy instead performs target-free Phone/audio preparation and dispatches exactly one sealed `tel:` request; `dial_requested` is not connected evidence, and an ambiguous request never auto-retries. Main injects one shared 1,500 ms-command-bounded system-route owner into media preflight and Phone automation, under the automated controller's 60-second probe/hangup envelopes. Phone's read-only accessibility probe has a 35-second child bound because the iOS-hosted Phone 26 tree can take more than 20 seconds to complete its semantic active-call scan; it remains below that outer envelope and performs no target/Call action. One fresh readiness result is a five-second single-use receipt consumed by the immediately following dial, avoiding a duplicate physical probe. Before target/Call action, the fixed-path `SwitchAudioSource` helper captures input, normal default output, and the distinct macOS system-output selector; it sets/read-backs BlackHole 2ch input plus BlackHole 16ch for both output selectors because Phone's **Use System Setting** output follows system output. It reserves route ownership before the asynchronous snapshot, rejects concurrent prepare, reports preparing as active, and makes cleanup wait to restore; verified hangup, failure/cancellation, and awaited disposal restore/read back all prior selectors. The passive end monitor never treats missing Phone/NotificationCenter accessibility controls as proof that a real call ended, so an accessibility redraw cannot restore a live call's route. The lease is additionally journaled to Electron `userData` so a crashed or SIGKILLed launch's abandoned defaults are restored (and only ever a dead owner's) at the next startup, and every JXA command appends one bounded, target-free NDJSON diagnostic line, including periodic digit-redacted live-call label shapes while the connection proof is still pending. Because Phone 26 runs the call as FaceTime Audio and hands live controls to NotificationCenter, connection observation requires the banner's paired elapsed-time and call-kind labels (or a Phone End control plus timer); its End control alone is reserved for authorized hangup because it appears while dialing. Hangup checks the reviewed Phone and NotificationCenter windows' direct role-scoped semantic End controls before any NotificationCenter tree crawl, then falls back to bounded NotificationCenter and FaceTime controls before the development-only owner-quit fallback; that fallback is attempted only when FaceTime is running and records a redacted control shape first. In the separately gated press-only profile, the post-Call settle is 500 ms and the pre-answer monitor reads only the shallow NotificationCenter banner, never Phone's tree. The HTTP/provider/renderer surfaces contain only opaque scope/capability and bounded evidence. Windows Phone Link owns the separate assisted/UIA/audio adapter described below. |
| `electron/local-concierge-validation.js`, `electron/local-concierge-windows.js`, `electron/local-concierge-windows-phone-automation.js`, `electron/local-concierge-windows-phone-automation.test.js`, `electron/local-concierge-windows-call-audio.js`, `electron/local-concierge-windows-call-audio.test.js`, `electron/local-concierge-windows-voicemeeter-engine.js`, `electron/local-concierge-windows-voicemeeter-engine.test.js`, `scripts/install-local-concierge-windows-call-audio.ps1`, `native/windows-call-audio-driver/` | Windows-only Phone Link assisted handoff plus separately gated fixed-selector UIA dial/monitor/hangup and exact Windows Calls `PhoneLine`/`PhoneCall` inbound readiness/accept/end, bounded MMDevice/WASAPI endpoint proof, VoiceMeeter Banana engine startup and exact virtual-strip bus readback, and an Electron-main communications-default lease/restore. Native validation uses the same plain-object, opaque-id, and clock rules as macOS. The inbound mutation keeps WinRT call/device identifiers inside the fixed helper, fails closed unless one default-Bluetooth-line call is exactly `Incoming` and `AcceptIncomingAsync` succeeds, and later ends only that retained call through `PhoneCall.EndAsync()` with exact terminal-state proof. The host passes the selected audio profile explicitly; the development VoiceMeeter substitute is never the route default, and readiness restores a stale route only after an explicit idle proof. Bounded engine/route/profile failure reasons are preserved through readiness, with the missing-profile remediation naming the required environment flag. The implementation remains development-only and fail-closed; endpoint/bus/default-device proof does not claim a connected call or bidirectional physical audio. |
| `electron/local-concierge-phone-automation.js` (fresh-readiness and primary-banner fast paths) | The five-second runner-local idle receipt is consumed only by the immediately following Keypad dial, after route preparation; it performs a shallow banner/direct-control recheck and otherwise repeats the full busy proof. The runner admits only one JXA child: cancellation reports promptly but retains its slot until the child exits/errors, while a successor waits a short drain window and then fails closed rather than overlapping accessibility processes. The primary NotificationCenter monitor requires paired elapsed-time and call-kind labels because its End control also appears while dialing. Authorized hangup materializes `entireContents()` once and checks only the measured nested End-control neighbourhood; that control must still be visible, enabled, and expose exactly one `AXPress` before it can end a call. Other layouts keep the bounded tree and all-window fallback. |
| `electron/main-media-permission-policy.test.js`, `electron/local-concierge-{call-media-preflight,protocol,main,host,macos,macos-wifi-readiness,phone-automation,system-audio-route}.test.js`, `scripts/verify-local-concierge-native-bridge.ts` | Node permission-policy/fixed-Wi-Fi/fixed-renderer-proof/fake-adapter/host/macOS-capability and loopback-client tests for exact main-frame audio/output grants, strict input, connectivity blocking, hidden-label permission bootstrap only through exact default BlackHole 2ch, fresh no-call capture/sink/restore before Phone or target handling, one-use readiness consumption, scope/tamper/expiry/replay rejection, manual and automated readiness, sealed-target dial, checked system-setting route, exact default capture/set/readback/rollback/restore, prepare-time exclusivity and cleanup races, connected/end observation, exact hangup, cleanup/disposal, stale-call isolation, host-token isolation, and ambiguous failure. They remain hermetic, never change a physical audio default or drive Phone, and do not prove a real recipient or acoustic quality. |
| `lib/call-assistant/{dependencies.ts,install-state.ts,grant.ts,granted-flags.json}`, `lib/call-assistant-installer.ts`, `lib/appstore.ts`, `app/api/appstore/install/route.ts`, `components/SessionsApp.tsx`, `scripts/install-local-concierge-windows-call-audio.ps1`, `electron/call-assistant-grant.js`, `electron/{copy-assets.mjs,after-pack.js,main.js,preload.js}`, `scripts/electron-dev.js`, `scripts/verify-call-assistant.ts` | Call Assistant Store add-on: closed macOS Homebrew/CoreAudio and Windows VoiceMeeter/VB-CABLE dependency plans, installer-owned guard/setup evidence, pinned verified Windows package download/elevation, fixed platform grant lists, installer/revoke state, exact-top-frame restart bridge, Electron/Next grant appliers, and packaging checks. A settings flag without the guard/setup evidence grants nothing. Packaging carries only the grant JSON plus minimal BlackHole guard source into signed `Resources/standalone/call-assistant-assets`; packaged resolution never falls back to mutable state. Packaged Windows setup provisions shared drivers but remains unarmed while the physical Phone Link route is development-only; macOS's production adapter/doctor and exact native per-call readiness remain the actual packaged-call evidence gates. |
| `lib/call-assistant/windows-dependencies.ts`, `scripts/verify-call-assistant-windows-dependencies.{ts,ps1}` | Read-only Windows dependency inventory: reviewed VoiceMeeter DLL and VB-CABLE's exact registered MEDIA hardware/service identity, signed OEM INF binding and matching legacy/Pack45 x64/ARM64 artifacts. The server reuses the installer's `-ProbeOnly` path; orphaned files/services and staged packages without a device never qualify. Provisioned and normally running drivers remain distinct, and failed OS inventory blocks repair. Regression fixtures exercise registration, fresh vendor readback, native PowerShell module isolation and real hash/ZIP checks without downloads, UAC or driver installation. |
| `lib/call-assistant/windows-reboot{,-contract}.ts`, `components/appstore/CallAssistantSetupNotice.tsx`, `components/appstore/callAssistantSetupStatus.ts`, `components/appstore/call-assistant-setup.module.css`, `scripts/verify-call-assistant-windows-reboot.ts`, `scripts/call-assistant-setup-fixture.tsx`, `scripts/verify-call-assistant-setup-ui.mjs` | Persisted Windows audio-setup boot receipt, fixed read-only CIM boot query and bounded legacy successful-install audit fallback. The setup notice owns its fetch/recheck and extracted Cortex restart control, prioritizes machine reboot instructions and reports unavailable evidence explicitly. Domain and mounted UI fixtures verify persistence, same/later boots, retry/reinstall, probe errors and both themes without installing drivers or rebooting the machine. |

## Turn control, safety, and automation

| File | Role |
|---|---|
| `lib/approval-registry.ts`, `lib/approvals.ts`, `lib/permission-mode.ts`, `lib/provider-permission-policy.ts` | Indexed pending approvals, stable remembered grants, four canonical modes, and total seven-engine policy mapping. |
| `lib/internal-browser-actions.ts`, `lib/internal-browser-capability.ts`, `lib/internal-browser-trust.ts` | Canonical browser action inventory, process-local Cortex MCP provenance, and strict legacy curl compatibility parser. |
| `scripts/verify-approvals.ts`, `scripts/verify-cortex-mcp.ts` | Approval/voice policy and trusted-browser manifest/capability regression gates. |
| `scripts/verify-internal-browser-dom-targeting.ts`, `scripts/fixtures/internal-browser-dom-targeting.html` | Internal Browser target-contract regression gate plus deterministic live fixture: live-viewport clamp, ref format/limits, shared DOM-operation safety anchors, navigation invalidation, focus forwarding, fallback ownership, type-limit parity, route validation before the Electron proxy, and real query/type/select/hover/click/drag/wait/occlusion/stale-ref smoke coverage. |
| `lib/interrupt-registry.ts` | Active-turn interrupt callbacks. |
| `lib/turn-control-registry.ts`, `app/api/session/running/route.ts` | Shared active-turn lookup/control state plus the metadata-only, no-store running-turn snapshot consumed by passive desktop status surfaces. |
| `lib/steering-api.ts` | Validates and dispatches mid-turn steering. |
| `lib/goals.ts`, `lib/goal-loop.ts`, `lib/goal-evaluator.ts` | Goal persistence, continuation loop, and completion evaluation. |
| `lib/action-macro.ts` | Recorder facade and non-Electron fallback. |
| `lib/computer-control.ts`, `lib/computer-control-actions.ts` | Desktop-control bridge and action definitions. |
| `lib/fixable-error.ts` | Diagnosable error model and automated repair workflow. |
| `scripts/permission-hook/hook.mjs` | Provider permission-hook integration. |

Changes here are protocol changes as well as implementation changes. Read `INTERFACES.md` and preserve the confirmation boundary for dangerous operations.

## Browser, extensions, and native desktop

| File | Role |
|---|---|
| `app/api/internal-browser/route.ts`, `lib/internal-browser-actions.ts` | Next-side trust boundary for the Electron native-browser service: capability/exposure checks, request validation, approval gates and explicit `503` when the desktop bridge is absent. There is no second browser engine. |
| `lib/browser-memory.ts` | Compact browser context/memory for agent use. |
| `lib/browser-extensions.ts` | Extension discovery and persisted extension metadata. |
| `electron/internal-browser-main.js` | Native pages, bounded docked/detached pinch-to-zoom, visual-viewport-aware real-input automation with ref/selector targeting, per-page ref epochs, explicit waits, tabs, recording, history, diagnostics, extensions, wallet implementation, fixed provider-credential/key setup, and authenticated AI Trader MCP dispatch for config/prompt/provider control plus prepare/execute/readback; AI Trader itself is excluded from extension loading. |
| `electron/extension-install-review.js`, `electron/extension-install-review.test.js` | Neutral extension-install presentation and focused tests: manifest publisher/version/description formatting plus realpath-contained extension icon selection, while compatibility and permission policy remain owned by the native browser controller. |
| `electron/extension-popup-lifecycle.js`, `electron/extension-popup-lifecycle.test.js` | Pure policy and focused regression coverage for frameless toolbar popups, closable/blur-dismissed app-owned approval windows, and persistent app-owned full-page fallbacks, including MetaMask's first-run onboarding handoff. |
| `electron/wallet-backed-app-renderer-guard.js`, `electron/wallet-backed-app-renderer-guard.test.js` | Shared main-world binding for current and future wallet-backed app windows: suppresses only MetaMask's exact duplicate `wallet_requestPermissions` alert, emits a non-sensitive pending event, preserves every unrelated app alert, and installs once per document lifecycle. |
| `electron/ios-simulator-main.js`, `electron/ios-simulator-host.js`, `electron/ios-simulator-build.js`, matching tests | Main-window-bound CoreSimulator inventory/ownership/adoption/lifecycle, AXe MJPEG/input integration, read-only `simctl` frame fallback, human/agent action leases, launch-bearer/turn-capability loopback host, host-enforced one-use build approval, bounded Xcode discovery and cancellable temporary-DerivedData build/install/launch/readback. |
| `electron/ios-simulator-assets.js`, `native/ios-simulator/`, `scripts/verify-ios-simulator-packaging.mjs` | Exact MobileBuildMCP/AXe/framework provenance, hashes/notices, safe standalone copy, target-architecture thinning and packaged-resource-only resolution proof. |
| `electron/android-emulator-{main,grpc,build}.js`, matching tests | Standard-root SDK discovery, AVD/live-serial reconciliation, owned headless lifecycle, emulator-token discovery, authenticated scaled PNG streaming with newest-frame acknowledgement and ADB fallback, exact Unicode clipboard input, fixed adb controls/UI projection, two-session lease, approved GradleWrapperMain/temp-output/APK install-launch-readback. |
| `lib/ios-simulator/`, `app/api/ios-simulator/build-approval/route.ts`, `scripts/cortex-mcp/{launcher,ios-simulator-tools}.mjs` | Canonical renderer/route owner keys, Next-to-Electron turn capability mint/revoke, live approval-to-one-use-Electron-build grant, owner-only consume-before-serve MCP capability handoff, seven base tools and two non-Plan build-job tools. |
| `lib/android-emulator/`, `lib/mobile-emulator/`, `app/api/android-emulator/`, `scripts/cortex-mcp/android-emulator-tools.mjs` | Shared owner identity, Android turn capability/approval routes and seven base plus two non-Plan build tools. |
| `electron/internal-browser-dom-targeting.js` | Pure bounded/redacted in-page DOM operations used by the Electron browser: element query, fresh target resolution/occlusion diagnosis, editable focus, native select, and selector/text wait checks. It exposes no general page-eval surface and is included by the existing `electron/**/*` package rule. |
| `electron/voice-api-key-automation.js` | Fixed OpenAI/ElevenLabs Voice TTS key-creation plans: official URL/origin/path allowlists, constrained provider-page expression, and narrow one-time key validation. |
| `lib/self-debug/{schema,client,server}.ts` | Scoped session/catalog GET recorder, sanitized incident schema, bounded in-memory rings and process-global request/stage correlation across Next route bundles. |
| `lib/self-debug/{features,feature-store,feature-client,feature-adapters}.ts` | Version-2 app/page/session-operation/Read-Aloud/MCP-operation targets, strict metadata projection, host-owned bounded live/frozen records, passive client references and named diagnosis adapters. |
| `lib/observability/observed-fetch.ts` | Browser-safe same-origin transport-error reporting through the filtered preload/host bridge, without importing the full Next/Sentry SDK into standalone renderer harnesses. |
| `lib/self-debug/{app-install,browser-use,browser-error}.ts` | Existing install/job response and browser action observers; no new mutation authority. Browser failure metadata is scoped to a page/epoch/action interval. |
| `app/api/error-fix/incident/route.ts` | Trusted local immutable feature snapshot capture; rejects target/TTL mismatch and marks missing original evidence unknown. |
| `components/error-recovery/FeatureErrorBlock.tsx`, `components/appstore/AppStoreErrorBlock.tsx` | Feature capture/error panels and preserved App Store Docker/log affordances. |
| `components/internal-browser/useBrowserErrorState.ts` | Error message and its exact response incident share one local state owner, so concurrent tab requests cannot substitute evidence. |
| `scripts/verify-feature-self-debug.ts` | Isolated App Store async/MCP jobs, immutable host snapshots, real v2 diagnosis and browser route/native-bridge fixture; paid provider mocked. |
| `lib/self-debug/{diagnosis,stream}.ts` | Independent read-only diagnostic prompt, per-target attempt ownership and strict error-fix NDJSON terminal handling. |
| `scripts/verify-self-debug.ts`, `scripts/self-debug/renderer.tsx`, `scripts/verify-self-debug-renderer.mjs` | Isolated pre-fix project-identity reproduction, transport/privacy/retention/security/interrupt fixtures and mounted localized error-panel regression. Paid provider turns are mocked. |
| `electron/cortex-builder-assistant-main.js` | Token-authenticated, loopback-only Builder companion bridge for capability negotiation, scoped seven-engine local NDJSON turns/session listing, approvals/steering/Stop, and reuse of the existing voice connection. |
| `electron/web-conversation-main.js` | Fixed-host Gemini/Grok.com list/read/existing-thread send builders, per-conversation send locks, browser-free direct Gemini private-endpoint delivery, canonical readback, and provider-envelope minimization using the persistent native-browser partition. Grok's isolated-world executor is narrowly hosted by `electron/internal-browser-main.js`. |
| `electron/browser-preload.js` | Safe page-to-main events used by inspection and recording. |
| `electron/extension-badge-preload.js` | Extension badge handling for extension pages. |
| `electron/extension-badge-preload-sw.js` | Badge handling in emulated service-worker contexts. |
| `electron/extension-shims/mv3-service-worker-shim.js` | Manifest V3 compatibility shim injected into extension workers; preserves notification/alarm listeners registered by the pre-execution bootstrap. |
| `electron/ai-trader-main.js` | Product lifecycle, subscription-gated separate reviewed-page window, native UI storage/IPC, subscription-gated independent authenticated internal-browser account-monitor launcher/snapshot handoff, utility-engine host requests, inference/snapshot orchestration including optional raw OHLCV chart contexts from Hyperliquid or TradingView MCP, config/prompt/provider control, notification delivery, native control audit logging, and shared one-use Cortex-session plan ownership. |
| `electron/accountant-main.js`, `electron/accountant-preload.js` | One-instance, top-level sandboxed Accountant management-window lifecycle; sender- and subscription-gated Open IPC plus one same-origin, top-frame-only handoff to main Settings → Google Account. No Google setup, browser, bot, process, filesystem or credential-value bridge reaches the dedicated page. |
| `electron/ai-trader-engine.js`, `electron/ai-trader-engine-process.js` | Parent/child lifecycle and fixed request protocol for running the pinned reviewed background bundle in an Electron utility process instead of Chromium's extension system. |
| `electron/ai-trader-native-runtime.js` | Electron-owned official Hyperliquid Info/WebSocket client, account-abstraction-aware balance/order readback, masked/bounded monitor snapshot emission with live/stale state, recent closed fills, net-of-fee coin statistics, and a process-lifetime 24-hour equity ring, public account/market reconciliation, selected-symbol/risk state, candleSnapshot OHLCV collection, heartbeat/reconnect lifecycle, periodic state resync/self-reconnect, and 30-second analysis snapshots. |
| `electron/ai-trader-preload.js` | Narrow bridges for the separate reviewed page and retained Cortex dashboard; exposes no internal tokens or arbitrary worker actions. |
| `electron/ai-trader-native-bootstrap.js` | Main-world compatibility adapter that maps the reviewed page's required storage/runtime shapes onto its context-isolated native preload. |
| `electron/ai-trader-api-client.js` | Fixed-loopback/path/token client from Electron main to private AI Trader Next routes plus the fixed Dopamine TradingView download/installer actions. |
| `electron/ai-trader-plan-registry.js` | Memory-only hashed plan tokens and deterministic Hyperliquid risk/account-mode/freshness binding. |
| `electron/tradingview-mcp-client.js` | AI Trader's bounded client for the Dopamine-managed TradingView MCP: health/recovery, symbol/timeframe normalization, dedicated-tab reuse for multi-symbol opens/captures, conditional raw OHLCV bar collection with or without chart screenshots, reconciled Desktop panes with saved-layout fallback, and label-preserving transient screenshot consume/convert/delete for MCP chart capture. |
| `electron/ai-trader-worker-bridge.js` | Version-pinned injection exposing the exact 49 reviewed UI handlers, shared native storage, Cortex-CLI inference adapter with required BTC context, prompt-derived chart timeframes, raw OHLCV analysis context, confidence-scale normalization, TradingView transport hooks, unified-aware Hyperliquid balance adapter patching, and confirmed Cortex-session execution/readback checks inside the utility engine. |
| `electron/ai-trader-page-bridge.js` | Options-page validation/timeout/error patch, API-key/Cortex-CLI source settings plus visible/remounting raw OHLCV/chart-input controls, TradingView-MCP Open charts delegation, and missing-Desktop installer CTA; original Start Trading, Ask AI, and order controls are left intact. |
| `thisiscortex/cortex-app-ai-trader: runtime/` | Reviewed static options UI and pinned background trading bundle used as native product resources, never loaded as a browser extension. |
| `electron/computer-control-main.js` | Native computer-control service and capture/recording coordination. |
| `electron/native-automation-main.js` | Native local-session task persistence, recurrence calculation, timers, wake/startup recovery, dispatch, and notifications. |
| `lib/codex-app-tools.ts` | Cortex-hosted Codex app-server dynamic tools for project discovery and native automation CRUD. |
| `lib/provider-capabilities.ts` | Provider capability registry and provider-specific conversational automation setup adapters. |
| `electron/macro-hud.html`, `electron/macro-hud-preload.js` | Always-on-top action-recording HUD. |
| `electron/chat-hud-main.js` | Behind `CORTEX_CHAT_HUD` (plans/cortex-chat-hud): singleton frameless/transparent/always-on-top chat-HUD `BrowserWindow` controller — open/close/retarget, geometry persistence and multi-monitor recovery, ready-timeout failsafe, and hide/restore of the main window routed through `attached-view-coordinator.js` rather than calling `mainWindow.hide()` directly. Uses its own `chat-hud:*` IPC namespace, never `macro-hud:*`. |
| `electron/chat-hud-preload.js` | Restricted preload for the HUD window itself: exposes only the `chatHud` ready/setTarget/setIgnoreMouse/moveBy/close/retarget/onGoto/onCursor surface — no terminal, browser, extension, wallet, App Store, or generic IPC authority. |
| `electron/chat-hud-url.js`, `electron/chat-hud-cursor.js`, `electron/chat-hud-bounds.js` | Pure, unit-tested helpers: same-origin HUD URL build/parse/validate; Linux cursor-poll-to-window-local-point conversion (Electron has no ignore-mouse-but-forward-move primitive there); and click/capture arbitration decisions wired through `computer-control-main.js`'s real screenshot and absolute-pointer paths. |
| `electron/keep-awake-main.js`, `electron/keep-awake-main.test.js`, `components/keep-awake/` | Opt-in keep-computer-awake controller: persisted `keep-awake-preferences.json`, running-turn polling, one `prevent-app-suspension` power-save blocker, sender-checked `keep-awake:*` IPC, and the Settings → Desktop switch/hook. Verified by `bun run verify:keep-awake`. |
| `electron/pet-main.js`, `electron/pet-preload.js`, `electron/pet-context-menu.js` | Singleton system-global desktop-pet `BrowserWindow`, settings/geometry persistence, multi-display clamp/snap recovery, global-cursor look, press-versus-drag movement, sender-bound workspace recovery request, turn-activity display state, restricted preload, native Close Pet menu, and capture/click arbitration surface. |
| `electron/main-window-recovery.js`, `electron/main-window-options.js` | Single-flight restore-or-create helper for a hidden, minimized, closed, or destroyed Cortex workspace window, plus the tested primary-window options builder that preserves Electron's normal visible-by-default behavior while allowing the Windows release-smoke window to start hidden. |
| `electron/desktop-overlay-arbitration.js` | Failure-safe composition of Chat HUD and pet hide/restore plus coordinate-action relocation behind the computer-control bridge's existing arbitration contract. |
| `electron/attached-view-coordinator.js` | Generic hide/restore sequencing for every `WebContentsView` owner attached to the main window, so hiding main for the HUD can't strand a stranded browser/preview/AI-Trader view above it. Only the chat-hud controller registers with it today; `internal-browser-main.js`/`ai-trader-main.js` still manage their own view visibility directly. |
| `electron/preload.js` | Main renderer IPC contract, including the main-window `chatHud` open/close/status/onChanged bridge. |
| `electron/app-surface-main.js`, `electron/app-surface-preload.js`, `app/api/appstore/apps/[id]/{surface,settings,service}/`, `lib/appstore/runtime-manager.ts`, `lib/appstore/surface-open-error.ts`, `lib/ipc-error-message.ts` | Product-neutral managed App Store windows and service/host-bridge lifecycle. Windows are cached by app ID + surface, sandboxed, sender-bound, and restricted to the host-validated origin; a code-owned opener registry delegates reviewed extension-wallet products without granting wallet permissions to manifests. One host bridge per app per process (`globalThis`), and a service is restarted when the host-token fingerprint it was started with no longer matches the grant. An `openPath` refusal with `docker_missing`/`docker_not_running` becomes the engine's Docker wording so the card offers Install / Start Docker and retries Open; `ipcErrorMessage` strips Electron's IPC prefix before the card classifies it. |
| `lib/appstore/host-bridge/site-bridge.ts`, `electron/app-site-bridge-main.js` | App API 1.11 site bridge: `browser.siteBridge` reads the app's declared page script from the verified install and forwards it with the manifest origin over the private `app-site-bridge` Electron action, which evaluates it in the user's signed-in tab of that origin. Apps never supply script source, origin or tab. |
| `lib/appstore/manifest-models.ts`, `lib/appstore/host-bridge/{events,errors,models,server,capabilities,browser}.ts`, `lib/appstore/mcp-diagnostics.ts`, `lib/appstore/events-dispatcher.ts`, `lib/models/{ensure,ledger,ollama-service,stores}.ts`, `packages/app-sdk/` | App host capabilities and transport. App API 1.9 validates an app-owned model allowlist and binds its host calls to shared-store ensure/status plus app-owned Ollama leases. API 1.19 adds content-free MCP fatal reporting through the app-scoped bridge and app-bound self-debug evidence; no DSN or arbitrary error text reaches the app. Required models claim the app during install; update/uninstall releases only that app's claims. The SDK exposes bounded methods and the runtime receives shared-store pointers, never an app-private model root. The same API version's background-browser handler maps one permission-gated host call to bounded hidden-page navigation/read/release in Electron; cookies, raw headers and debugger access remain host-owned. |
| `electron/app-background-interaction.js` | API 1.10 exact-button interaction on an existing app-owned background page; expected-URL, visibility, ambiguity and form guards. `app-background-interaction.test.js` covers the dispatch boundary. |
| `electron/main.js`, `electron/single-instance.js` | Window/native-view ownership and service startup, plus same-profile single-instance ownership so a duplicate launch cannot split the renderer from its native browser bridge. |
| `electron/internal-browser-bridge-config.js`, `electron/internal-browser-bridge-config.test.js` | Validate the launch-owned development browser address; verify exact native binding and occupied-port failure without crossing into another desktop's browser. |
| `electron/terminal-main.js` | `node-pty` session lifecycle, resize/write/kill, and renderer event delivery. |
| `lib/platform-support.ts`, `components/platform-support/usePlatformSupport.ts`, `components/cortex-builder/BuilderArchitectureResults.tsx` | Shared Intel feature restriction policy and localized renderer notices from About runtime metadata. |
| `electron/claude-login-store.js` | Points the server (packaged and dev) at the app's own Claude login store, `<data dir>/claude-login`, via `CLAUDE_SECURESTORAGE_CONFIG_DIR`, so no other Claude tool can rotate the app's refresh token. |
| `electron/release-smoke-isolation.js`, `electron/release-smoke-isolation.test.js` | Explicit live-owner temporary appData isolation for packaged macOS and Windows release smoke, preserving the ordinary product singleton and user app. Windows also requires the smoke flag and a report inside its owned root. |
| `electron/standalone-build-traces.js`, `electron/standalone-build-traces.test.js` | Removes per-route NFT deployment traces only from the materialized packaged server, preserving source build traces and runtime manifests. |
| `electron/native-arch-policy.js`, `electron/native-arch-policy.test.js`, `scripts/verify-macho-arch.mjs` | Target-native pruning, required-package assertions and whole-bundle Mach-O release gate. |
| `scripts/prepare-target-arch-modules.mjs`, `scripts/build-macos-architectures.mjs` | Frozen, script-free target dependency staging and one Next build/two macOS packages for local/Builder releases. |
| `scripts/verify-intel-mac-support.mjs`, `scripts/verify-intel-platform.ts`, `scripts/verify-intel-install-guards.ts`, `scripts/verify-intel-whisper.py`, `scripts/verify-macos-app-smoke.mjs`, `scripts/verify-packaged-native-smoke.mjs` | Installer override/atomic workflow tests, platform and dual-artifact tests, isolated packaged launch/About and Electron-native PTY/sharp checks. |
| `scripts/collect-intel-diagnostics.sh`, `scripts/collect-intel-diagnostics.mjs` | Fixed-file, bounded and redacted external Intel tester diagnostics. |
| `electron/node-pty-assets.js` | Locates/copies native PTY support assets for packaging. |
| `electron/copy-assets.mjs` | Copies standalone Next output, static assets, scripts, and runtime dependencies; explicitly excludes CapForge product source, MCP scripts, and fixtures because those ship only in the signed private app package, while W3I uses its exact static-runtime plan. |
| `electron/after-pack.js` | Electron Builder post-pack cleanup/fixups, external-symlink materialization, and a second exact W3I runtime assertion before signing; CapForge product assets are absent rather than copied and re-asserted. |
| `lib/appstore/uv-runtime.ts`, `scripts/verify-appstore-uv-runtime.ts` | Cortex-managed `uv` 0.11.21 (Astral release, sha256-pinned for darwin-arm64, darwin-x64, win32-x64), downloaded on the first `uv` preflight into `<data>/runtimes/uv/`, shared via `singleFlight`, on the adapter PATH (`CORTEX_APPSTORE_UV`). Apps that name `python`, `ffmpeg` or `uv` in `preflight` must declare `cortexApiRange >=1.22 <2` (`manifest_managed_runtime_api_range`). |
| `lib/appstore/ffmpeg-runtime.ts`, `lib/appstore/runtime-download.ts`, `scripts/verify-appstore-ffmpeg-runtime.ts` | Cortex-managed FFmpeg + ffprobe (GPL static builds, never bundled): Martin Riedl 9.0.2 (macOS arm64) and N-122320 (macOS Intel), Gyan essentials 2026-11-02 (Windows x64), each pinned by URL + sha256, downloaded on first `ffmpeg` preflight into `<data>/runtimes/ffmpeg/`, qualified (libx264, aac, loudnorm, ass, subtitles), shared via `singleFlight`, added to the adapter PATH (`CORTEX_APPSTORE_FFMPEG`). No static build here ships `rubberband`. |
| `lib/appstore/docker-start.ts`, `scripts/verify-appstore-docker-start.ts` | Server-side start of a stopped Docker Desktop with wait and resume, single-flight across apps/processes; `requireDockerRunning` calls it so API/CLI/harness installs no longer stop at "installed but not running". The Store card's own autostart and Start/Install Docker buttons remain the UI path. |
| `lib/appstore/python-runtime.ts`, `scripts/verify-appstore-python-runtime.ts` | Cortex-managed CPython 3.12.16 (python-build-standalone 20261026, sha256-pinned for darwin-arm64, darwin-x64, win32-x64), downloaded on first `python` preflight into `<data>/runtimes/python/`, shared via `singleFlight`, added to the adapter PATH by `appStoreNodeEnvironment`. |
| `lib/appstore/archive-lease.ts`, `lib/appstore/archive-sweeper.ts`, `app/api/appstore/maintenance/archives/route.ts`, `scripts/verify-archive-cleanup.ts`, `scripts/archive-cleanup-tests/worker.ts` | Download-archive retention: installers lease their download directory and delete consumed archives after a successful install; the sweeper removes leftovers (content-addressed names only, no symlink following, skips directories with a live lease); the verifier runs real concurrent installer/sweeper processes. |
| `lib/shared-libs/{types,paths,scan,hash,dedupe,maintenance,environment,index}.ts`, `app/api/maintenance/shared-libs/route.ts`, `scripts/dedupe-shared-libs.ts`, `scripts/verify-shared-libs.ts`, `scripts/shared-libs-tests/worker.ts`, `scripts/audit-shared-libs.mjs`, `scripts/verify-audit-shared-libs.mjs` | Shared native-lib store: one content-addressed hardlink store for torch/numpy/scipy/... across venvs (`dedupeRoots`), the single-instance lock, the shared uv-cache environment, the maintenance route and CLI, the read-only audit that measures duplicates and bytes already saved, and verifiers with real processes (mmap survival, concurrent runs, SIGKILL mid-run, real pip force-reinstall). |
| `lib/appstore/runtime-singleflight.ts`, `scripts/verify-appstore-runtime-singleflight.ts` | One shared preparation of a machine-wide runtime (managed Python, Docker start): `globalThis` promise map in process plus an exclusive pid/time lock file across processes with stale takeover. |
| `electron/appstore-node-runtime.js`, `electron/appstore-bun-runtime.js`, `lib/appstore/node-runtime.ts`, `scripts/verify-appstore-node-runtime.ts` | Build-time official Node 24.22.2 archive pins/extraction/resource manifest, plus the pinned bun 1.3.12 binary staged beside it (`bin/bun`, manifest `cortex-appstore-bun.json`; same PATH entry, so adapters and the legacy Crucix/Dopamine/OpenMontage/Comp CRM installers find `bun` with no system install; `appStoreShellPrelude` re-asserts it for `bash -lc` scripts) and runtime-only selection for manifest App Store preflight, adapters, npm/npx, services, MCP and cleanup. Native builds reach the bundled headers through an `npm_config_node_gyp` shim (written to a per-user temp dir) instead of `npm_config_nodedir`, which npm 11 reports as an unknown config. Provider CLIs and the terminal retain their own resolver. |
| `lib/appstore/engine/command-failure.ts`, `lib/appstore/engine/adapter.ts`, `scripts/verify-appstore-adapter-error.ts` | `summarizeCommandFailure` turns a failed child's output into a short message: `npm warn` lines dropped, failure lines preferred, last ~400 characters kept, install-log path appended. Used by the adapter runner. |
| `lib/appstore/host-bridge/socket-path.ts`, `lib/appstore/host-bridge/auth.ts` (`hostEndpointFor`), `lib/appstore/runtime-manager.ts` (`closeAppHostBridge`), `scripts/verify-appstore-host-socket-path.ts` | Host-bridge socket placement: the natural `<app root>/runtime/host.sock`, or a short stable `<tmp>/cx-<hash8>.sock` when that exceeds 100 bytes (AF_UNIX limit); uninstall removes the short socket. |
| `lib/appstore/docker-host.ts`, `lib/appstore/engine/preflight.ts` (`requireDockerRunning`), `lib/postiz-installer.ts`, `lib/openbot-installer.ts` | Docker endpoint fallback (`DOCKER_HOST` from the real account home's docker context or `~/.docker/run/docker.sock`) applied before Docker probes. |
| `lib/script-installer-cwd.ts`, `lib/postiz-installer.ts`, `lib/openbot-installer.ts`, `scripts/verify-appstore-legacy-uninstall-noop.ts` | Teardown of a never-installed legacy script product is a successful no-op instead of `spawn bash ENOENT`. |
| `scripts/verify-appstore-registry-mcp.ts` | Cold Codex-style MCP probe over the registry (`_meta` handshake, `expectedTools`, `mcp: none` declaration, uninstall to `absent`); fixture self-test by default, live with `CORTEX_E2E_BASE_URL`. |
| `scripts/verify-ai-trader-bundle.ts` | Checks the AI Trader artifact, exact 49-message utility-engine policy, original UI controls, required BTC-context screenshot flow, timeframe-bound TradingView captures, optional OHLCV source selection, native socket/snapshot behavior, unified-account fixtures, authenticated MCP integration, provider injection, native control-plane actions, and prepare/execute/readback contract. |
| `scripts/verify-ai-trader-inference.ts`, `scripts/fixtures/ai-trader/` | Credential-free parser/schema/token/risk/registry fixtures for the one-shot inference path. |
| `scripts/probe-ai-trader-inference.ts` | Version-only live CLI capability probe; performs no model inference and accepts no exchange credential. |
| `scripts/verify-accountant-window.mjs` | Credential-free mock Electron lifecycle test plus source anchors for the single-window, sender-bound, no-second-worker Accountant flow. |
| `scripts/verify-desktop-pet.ts`, `electron/pet-main.test.js`, `electron/pet-context-menu.test.js`, `electron/main-window-recovery.test.js`, `electron/main-window-options.test.js`, `electron/desktop-overlay-arbitration.test.js` | Atlas metadata/alpha/cell coverage and transparent perimeters, frame/direction mapping, renderer/preload/composition/packaging anchors, pet sender-bound recovery, native close persistence/re-enable/menu dismissal, workspace recovery single-flight behavior, visible-by-default primary-window options, multi-monitor geometry, and overlay ordering/rollback verification. |

## MCP, skills, and sidecars

- Gmail uses `scripts/google-cloud-mcp/gmail.mjs` (Gmail API, text extraction,
  reply threading), `gmail-auth.mjs` (shared Google consent),
  `gmail-tools.mjs` (phase 1 chat tools), `drive-tools.mjs`, `docs-tools.mjs`,
  `sheets-tools.mjs`, `calendar-tools.mjs`, and `google-api.mjs` (bounded API/workspace helper).
  `tools.mjs` owns schemas, aliases, policy and dispatch.
- Google Account uses `components/google-account/`, `app/api/google-account/`,
  `lib/google-account/` and `electron/google-cloud-credential-host.js`.
  `app/api/google-cloud/mcp/route.ts` brokers provider calls without credentials.
- Gmail Auto-Reply uses `components/gmail-auto-reply/` (`GmailAutoReplyControl`
  is the row in the sidebar Auto-reply card, rendered by `BotControl` when the
  `gmail-auto-reply` add-on is installed; `GmailAutoReplySettingsModal` wraps
  `GmailAutoReplySettings`; `GmailConnection` and its popup/picker choose how Gmail
  is reached; `useGmailAutoReply` owns state),
  `app/api/gmail-auto-reply/route.ts`, and `lib/gmail-auto-reply/` (runtime,
  classification, Gmail API worker, the connector source in `connector-mailbox.ts` and
  `connector-agent.ts`, the add-on gate in `app.ts`/`app-id.ts`,
  and worker tests). `lib/appstore/host-bridge/gmail-auto-reply.ts` serves the
  add-on's MCP (App API 1.23). The host resumes the worker from
  `instrumentation.ts` after a Cortex restart, only while the add-on is installed.

| File/group | Role |
|---|---|
| `lib/antigravity-mcp-manager.ts`, `scripts/verify-antigravity-mcp-menu.ts`, `scripts/verify-antigravity-mcp-menu-renderer.mjs`, `scripts/antigravity-mcp/renderer.tsx` | Secret-free native-config projection and hidden creator guidance; domain and mounted ChatShell/composer/modal checks for Antigravity plus unchanged source gates. |
| `lib/antigravity-mcp-catalog.ts`, `app/api/mcp/antigravity/catalog/route.ts`, `scripts/verify-antigravity-mcp-catalog.ts` | Read-only live catalog via current-user macOS Desktop process/listener discovery, bounded local TLS RPC and safe catalog DTOs; transport/projection/route fixture checks. |
| `lib/antigravity-user-mcp.ts`, `lib/antigravity-mcp-config-lock.ts`, `scripts/verify-antigravity-user-mcps.ts` | agy CLI user-MCP add/remove with native config readback and sanitized failures; shared host-process turn-injection lock; isolated CLI lifecycle/lock verification. |
| `lib/gemini-user-mcp.ts` | Gemini CLI user-scope registration/removal and config readback for My MCPs; resolves its launcher via `findGeminiBin` in `lib/paths.ts`, retains argv boundaries and redacts env values from errors. |
| `lib/mcp.ts` | Persistent MCP server config, process connection, and tool enumeration; Meta operations use its isolated `CODEX_HOME`. |
| `lib/native-agent-mcp.ts`, `lib/mcp-agent-management.ts`, `app/api/mcp/agent/route.ts`, `scripts/cortex-mcp/mcp-management-tools.mjs`, `scripts/verify-mcp-management-e2e.ts` | Typed-turn agent MCP inventory/mutations: exact schemas, redacted summaries/results, active-session/provider authority, card/chat confirmation, ten-minute one-shot pending state, and focused stdio-to-route E2E verification. Native Antigravity persistent-baseline and Muse user-settings routing are covered by `scripts/verify-native-agent-mcp.ts`; Muse receives a management-only session MCP. |
| `lib/mcp-local-runtime.ts` | Passive executable and direct interpreter script checks for local MCP inventory. |
| `lib/appstore/manifest.ts`, `lib/appstore/engine/mcp.ts`, provider runners, `scripts/verify-appstore-session-mcp.ts`, `scripts/verify-appstore-session-mcp-runners.ts` | Installed and API 1.18 session-activated/provider-filtered MCP declarations, host-allocated managed-service port projection, bounded Codex-family timeouts, all-provider filtering before spawn, and isolated install/opt-in/uninstall verification. The child runner fixture checks actual Codex/Meta new/resumed opt-in forwarding with mocked provider transport. |
| `lib/appstore/legacy-install-evidence.ts`, `scripts/verify-appstore-installed-evidence.ts` | Fail-closed installed-state projection for the four pre-manifest products whose settings flag must be backed by their product-owned Builder workspace, Dopamine runtime, Crucix runtime, or Call Assistant setup evidence. Shared by initial/server status, lifecycle tools and feature gates. |
| `lib/appstore/engine/mcp.ts`, `scripts/verify-appstore-mcp-runtime.ts` | Installation-gated manifest MCP discovery across local providers. Packaged children receive the bundled App Store Node path/version plus only their declared product/session environment; development falls back to the existing Node resolver. The verifier rejects undeclared port and secret leakage. |
| `lib/skills.ts`, `lib/command-skills.ts` | Discover installed skills and command-skill metadata, including Meta's isolated roots. |
| `lib/cortex-skills/registry.ts`, `lib/cortex-skills/types.ts`, `cortex-skills/` | Surface-aware compact capability core/index plus trusted on-demand guide bodies for Cortex and Builder turns. The `cortex-builder` guide is Builder-surface scoped and documents the separately attached Builder MCP. `wallet-backed-apps` is the Cortex-surface wallet workflow shared by every App Store product that signs through the internal browser's MetaMask partition; product packages ship only their own specifics and defer to it. |
| `lib/cortex-context-mcp.ts`, `scripts/cortex-context-mcp/server.mjs` | Inject the capability/memory MCP across all seven local engines. Guide names and loopback origin are allowlisted per turn; a route-scoped `ask_user_question` tool appears only when the interactive turn supplies a valid question-routing identity. |
| `lib/cortex-skills/dynamic.ts`, `cortex-skills/session-tools/SKILL.md` | Check-session-by-ID guide using existing conversation MCP reads, optional provider clarification, and runtime-resolved roots for all seven local providers. |
| `lib/cortex-skills/sites-intent.ts`, `lib/cortex-skills/dynamic.ts`, `cortex-skills/sites-hosting/SKILL.md` | Explicit Sites Hosting invocation matching and on-demand/inlined Cortex guide with resolved bundled helper paths; no connector access is granted and Builder is excluded. |
| `scripts/sites/static-site.mjs`, `scripts/sites/publish-source.mjs`, `scripts/verify-sites-hosting.ts` | Buildless JSON template, strict manifest/assets validation, atomic project binding, committed-blob archive and stdin-only credential push preserving checkout/HEAD; real MCP-to-route and isolated source/archive verification. |
| `scripts/analyze-tool-call-latency.mjs` | Read-only per-turn rollout metrics: outer calls, matched outputs, union of tool intervals, time outside tools, error signals, nested tool references and reported token usage; excludes content bodies. |
| `lib/cortex-mcp.ts`, `lib/cortex-context-mcp.ts`, `scripts/mcp-worker-supervisor.mjs`, `scripts/cortex-mcp/`, `scripts/cortex-context-mcp/` | Inject the two required first-party Cortex MCPs across local engines, expose an authoritative per-worker capability snapshot, supervise/reinitialize replacement workers behind stable provider stdio without replaying in-flight calls, and poison/recycle Codex-family held processes after an outer first-party transport closes. The action server returns Browser screenshots as MCP images and conditionally exposes conversation/App Store/core maintenance and voice controls. |
| `scripts/verify-internal-browser-native.cjs` | Real Electron browser smoke in a scratch profile: native navigation/history/tabs, ref targeting, typing/clicks, redaction, recording drafts and persistence, and host-authorized one-shot/persistent script injection. |
| `app/api/session/handoff/route.ts`, `lib/approval-registry.ts`, `components/session-workspace/sessionHandoff.ts`, `components/session-handoff/prepareSessionHandoff.ts`, `components/session-fork/prepareForkDraft.ts`, `components/session-continue/prepareContinuation.ts`, `cortex-skills/session-tools/SKILL.md`, `scripts/verify-session-handoff.ts` | Turn-bound approved MCP handoff event, renderer post-turn fork/JSONL preparation through the same dialog helpers, queued replacement/Stop handling, and focused route verification. |
| `app/api/session-delegation/mcp/route.ts`, `lib/session-delegation/`, `scripts/cortex-mcp/session-delegation-tools.mjs`, `scripts/verify-session-delegation.ts` | Active-parent cross-provider fan-out/fan-in: exact batch approval, host-derived cwd/config, concurrent read lane, serialized write lane, bounded wait/read receipts, child identities and cancellation. |
| `lib/child-turn/run.ts`, `scripts/verify-child-turn.ts` | Shared headless child-turn lifecycle for delegation children and Council members: session-turn lease with canonical-id adoption, active-turn registration, collision refusal and cleanup. |
| `lib/session-delegation/limits.ts`, `lib/session-delegation/slots.ts`, `lib/session-delegation/children.ts`, `lib/child-turn/receipts.ts`, `scripts/verify-subagent-cortex-access.ts` | Delegation bounds (one constants file the MCP schema is checked against), per-level first-in-first-out provider slot pools, the running-subagent registry with its Cortex tool allowlist, durable receipts shared by delegation and Council, and the subagent access verifier. |
| `app/api/session/usage-self/route.ts`, `lib/usage/session-usage.ts`, `lib/usage/aggregate.ts`, provider usage scanners, `scripts/verify-session-usage.ts` | Capability-bound read of one active provider transcript, dashboard-equivalent bucket/pricing aggregation, completed-message selection and unsupported-provider response. |
| `lib/chrome-devtools-mcp*.ts`, `addons/chrome-devtools-mcp/`, `electron/internal-browser-devtools.js`, `lib/appstore/engine/mcp.ts`, `scripts/verify-{chrome-devtools-mcp,internal-browser-devtools}.ts` | Own the versioned isolated Chrome runtime, lifecycle leases, all-provider target selection, and the approval-gated host DevTools adapter for Cortex Browser. Isolated mode injects `chrome_devtools`; Cortex mode extends only the first-party `cortex` MCP and never opens Electron remote debugging. |
| `electron/internal-browser-injection.js`, `scripts/verify-internal-browser-injection.ts` | Approval-gated agent script/CSS injection for the Cortex Browser (`browser_inject` in the `cortex` MCP, `inject-*` actions): one-shot runs, memory-only session-owned registrations re-applied on `dom-ready` or via CDP document-start, URL-pattern and wrapper-escape guards, bridge-token gate. |
| `lib/skool-mcp.ts`, `scripts/skool-mcp/server.mjs`, `cortex-skills/skool-social/SKILL.md` | Product-gated Skool feed-engagement harvesting, supplementary roster export, published-social enrichment, and email-redacted CSV MCP for the Cortex surface. The MCP receives a short-lived browser capability but no Skool credential; the Electron allowlist and persistent native write counter own Skool egress, including only the fixed first-option unanswered-poll vote. |
| `scripts/install-command-skills.mjs`, `scripts/command-skills/registry.json` | Install bundled command skills. |
| `lib/obsidian-skills.ts`, `scripts/obsidian-skills/`, `scripts/verify-obsidian-skills.ts` | Obsidian toggle: vendored kepano/obsidian-skills, per-provider attachment (Claude `--plugin-dir`, Codex sandbox socket access and `CODEX_HOME` copy), vault guidance, and installer. |
| `lib/mcp-creator-skill.ts`, `lib/user-mcps.ts`, `scripts/mcp-creator/`, `scripts/verify-mcp-creator-skill.ts`, `scripts/verify-user-mcps.ts` | `mcp-creator` skill bundle (SKILL.md, server template, `mcp-tool.mjs`), ownership-safe install into provider skill roots, and the user-MCP list/delete backend for the MCP manager's My MCPs tab (`components/user-mcps/`). |
| `lib/openmontage-mcp.ts`, `scripts/openmontage-mcp/` | OpenMontage MCP integration. |
| `lib/ai-trader-mcp.ts`, `scripts/ai-trader-mcp/` | Cross-provider compatibility tools; prepare/execute delegate to Electron's native plan registry. |
| `lib/comp-crm/mcp.ts`, `scripts/crm-mcp/server.mjs` | Turn-bound CRM capability registry and 16-tool stdio sidecar for all seven local engines; write calls retain provider-MCP approvals. |
| `lib/comp-crm/config.ts`, `model-defaults.ts`, `model-test.ts`, `environment.ts`, `installer.ts`, `install-receipt.ts`, `runtime.ts`, `llm.ts`, `llm-gate.ts`, `tool-validation.ts` | Redacted/backup CRM configuration, client-safe default-model draft selection, live model readiness, secret/env ownership, receipt-verified install/deactivate/purge and fast reactivation, Cortex-lifetime process groups, bounded private OpenAI-compatible inference, and strict MCP argument validation. |
| `lib/cortex-builder-mcp.ts` | Resolves the Builder MCP launcher for conversations opted into Builder tools, across all seven local engines. The loopback bridge token travels only in the child's environment, never in provider-visible config. Claude uses its turn config, Codex/Local/Meta use app-server config, Antigravity/Grok use restored temporary config entries, and Kimi uses per-session ACP injection. |
| `lib/native-automation-mcp.ts`, `scripts/native-automation-mcp/server.mjs` | Provider-neutral MCP adapter that scopes native scheduled-task mutations to one provider/project/session. |
| `lib/ai-trader-inference/` | Strict readiness/catalogs, capability fixture, schemas, bounded process/event utilities, Claude/Codex/Grok trading adapters, Antigravity's trading-unsupported contract, shared Muse/Antigravity structured adapters for App AG-UI, restored-UI safe-operation adapter, and metadata-only audit. |
| `lib/ai-trader-internal-auth.ts` | Launch-token, loopback-host, bounded-body, no-store boundary for private AI Trader routes. |
| `scripts/computer-mcp/` | Desktop-control MCP server, recorder, platform adapter, and self-test. |
| `scripts/test-mcp-server.mjs` | Minimal MCP test server. |
| `scripts/comp-crm/overlay-manifest.json`, `scripts/comp-crm/overlay/`, `scripts/comp-crm/postgres/`, `scripts/verify-comp-crm.ts` | Pinned upstream preimage/output hashes, exact CRM overlay/lockfile patches, pinned native-Postgres bootstrap/helper assets, tool/provider/capability contract checks, and optional frozen production build. |
| `electron/comp-crm-main.js`, `electron/crm-oauth-capture.js`, `lib/comp-crm/electron-lifecycle.ts`, `electron/preload.js`, and CRM controls in `components/SessionsApp.tsx` | Sender-bound singleton CRM product window, CRM-only persistent product/setup partitions, entitlement- and saved-port-bound Google-project/Microsoft-app setup wizard, popup/navigation policy, transient review-before-save draft completion, runtime health monitoring, token-authenticated lifecycle barriers, and bounded fresh-proof recovery for an orphaned prepare. CRM has no Internal Browser owner/action. |
| `scripts/verify-comp-crm-window.mjs` | Mocked native-host verification for sender checks, singleton/sandbox policy, entitlement and saved-port rechecks, provider popup isolation, unsafe lifecycle request rejection, orphan recovery, runtime URL rejection, and the real loopback lifecycle protocol. |

### Helper and sidecar script inventory

| Files | Role |
|---|---|
| `scripts/claude_api.py`, `scripts/claude_completion.py` | Claude.ai conversation listing/reading and streamed completion helpers. |
| `scripts/claude_cookies.py`, `scripts/claude_cookies_win.mjs` | Extract Claude authentication on Unix/macOS and Windows. |
| `scripts/claude_file.py`, `scripts/claude_upload.py` | Claude.ai file fetch/upload helpers. |
| `scripts/codex_api.py`, `scripts/codex_send.py`, `scripts/test_codex_send_stream.py` | ChatGPT conversation read/send helpers and offline initial-snapshot/append/patch/citation regressions for new-chat and streaming replies. |
| `scripts/codex_cookies.py` | Extract ChatGPT/Codex authentication. |
| `scripts/codex_file.py`, `scripts/codex_upload.py`, `scripts/codex_transcribe.py` | ChatGPT file, upload, and transcription helpers. |
| `scripts/codex_library_file.py` | ChatGPT library file/thumbnail fetch over the fast chatgpt.com path (tls-client metadata hop + IPv4 urllib binary content hop) for side-chat image/document previews and downloads. |
| `scripts/test_codex_attachment.py` | Manual attachment helper test. |
| `scripts/local_whisper_transcribe.py` | Local Whisper transcription fallback. |
| `scripts/stt_daemon.py`, `scripts/provision-realtime-stt.sh`, `scripts/tts_pocket.py`, `scripts/provision-pocket-model.mjs`, `scripts/voice-assets/`, `scripts/verify-realtime-voice.ts` | Persistent local STT daemon, macOS-version/architecture-aware managed MLX-to-OpenAI-Whisper provisioning and readiness profile, offline Pocket Jarvis streaming PCM helper, checksum-gated materializer for the dedicated model-release repository, bundled configuration/clone assets, and the no-network local-voice protocol/asset/safety verifier. |
| `electron/voice-runtime-main.js`, `electron/voice-runtime-main.test.js` | Read-only optional STT/TTS artifact selection with contained regular entrypoints, source/lock hashes, OS minimum and unit coverage. |
| `electron/voice-runtime-install.js`, `electron/voice-runtime-install.test.js`, `electron/voice-pocket-install.js`, `electron/voice-pocket-install.test.js`, `electron/voice-main.install-runtime.test.js`, `electron/voice-main.install-tts.test.js`, `scripts/verify-voice-runtime-installer.mjs`, `scripts/verify-voice-pocket-fresh-install.mjs` | Explicit STT/TTS artifact install with fixed download identity, hash/path checks, model/profile qualification, rollback and real PCM proofs; unavailable targets retain the legacy installers. |
| `scripts/verify-voice-passive-capability.ts`, `scripts/verify-voice-repository-runtime.mjs`, `scripts/verify-voice-tts-artifact.ts`, `scripts/verify-voice-tts-idle.ts`, `scripts/verify-voice-live-release.mjs`, `electron/voice-main.lazy-start.test.js`, `electron/voice-main.idle.test.js`, `electron/voice-main.missing-model.test.js` | Passive capability no-prewarm test, external STT/TTS real-PCM checks, renewable TTS lease/idle/restart proof, direct public-release install/model download, and native startup/idle/missing-model lifecycle tests. |
| `scripts/voice-setup-fixture.tsx`, `scripts/voice-composer-fixture.tsx` | Isolated browser fixture for computer-use checks of setup dialog, stage progress and actual composer voice-selection wiring; native installer responses are simulated. |
| `components/voice-setup/useLocalVoiceInstall.ts`, `components/voice-setup/useLocalTtsLease.ts`, `scripts/build-voice-setup-fixtures.mjs`, `scripts/fixtures/voice-setup/` | Feature-owned local Jarvis install state/effect, active-session TTS lease and reproducible browser fixtures for both themes/locales and composer reattachment. |
| `scripts/verify-realtime-draft-adoption.ts` | Deterministic native Codex draft-adoption lifecycle verification. |
| `lib/voice/voice-conversion-policy.ts`, `scripts/voice_conversion_daemon.py`, `scripts/bench/voice-conversion-bench.mjs` | Stage-01 voice-conversion protocol limits/types, fail-closed fake pass-through daemon, and credential/model-free framing, ordering, reset, and shutdown bench. This is test infrastructure only; it does not claim an RVC backend or alter shipped voice output. |
| `lib/voice/voice-conversion-config.ts`, `lib/voice/voice-conversion-service.ts`, `app/api/voice/conversion/status/route.ts` | Fail-closed installed-manifest reader, process-local service/status boundary, and no-download conversion preflight. It reports unavailable until a reviewed runtime manifest is installed. |
| `assets/voice-conversion/`, `scripts/verify-voice-conversion.ts` | Placeholder release/manifest contract and hermetic stage-02/03 verification. The placeholder intentionally cannot enable conversion. |
| `scripts/verify-codex-realtime-voice.ts`, `scripts/verify-realtime-relay.ts` | Live authenticated app-server compatibility probes for realtime voice discovery/start plus the ephemeral relay/dynamic-tool contract: write canary, read-policy handoff, environment scrub, and the guard that resume still ignores dynamic tools; intentionally excluded from ordinary CI. |
| `scripts/verify-jarvis-session-read-live.ts` | Live authenticated text-to-voice context proof against an explicit Codex session: the real model must choose the current-session read-only tool, the host returns a bounded query-aware packet from normalized visible history, and the model's final answer must contain precommitted facts without resuming or mutating the target. |
| `scripts/build-isolated-test.mjs`, `scripts/build-isolated-test.test.mjs` | macOS current-worktree test packaging without a clone/worktree: exact owned snapshot/artifact roots, generated/user-output exclusions, clone-on-write dependencies, ordinary unpacked build and packaged gates, receipt, managed-prefix-only artifact pruning and unconditional snapshot cleanup. |
| `scripts/verify-cinematic-filter.ts` | Hidden-Electron `OfflineAudioContext` verifier that bundles the production robot graph, measures total/compressor latency, and proves a true bypass plus an obvious speech-like machine character and room tail. |
| `scripts/verify-realtime-chat-ui.ts` | Deterministic realtime chat reducer/reconciliation verifier covering mirrored transports, replay, barge-in, relay filtering and aliases, queued/running/stopping work state, scoped completion, FIFO dedupe, terminal state, and partial-poll chronology. |
| `scripts/verify-voice-executor.ts` | Offline verifier for safe speech, factual changed progress and silent waiting in realtime/local narration, shared communication policy across voice prompts/personality updates, progress budget/overlap behavior, structured control-tool policy, and source-level queue/speech/prewarm invariants. |
| `scripts/voice-tests/run.mjs`, `scripts/voice-tests/live-playback.ts`, `scripts/voice-tests/playback-fixture.ts` | Repeatable authenticated synthetic-speech proof: Node 22 runner, fixed file-generated input, real WebRTC, production playback client/DSP, fixture host cues/results, preamble suppression and factual progress/result/Deaf checks. Evidence and source hashes remain in an OS temporary directory; it never certifies physical media or durable provider execution. |
| `scripts/voice-tests/serve.mjs`, `scripts/voice-tests/manual.html`, `scripts/voice-tests/sample.txt` | Loopback manual test kit with known title/code/counter/file results, a real 20-second delayed result, persona/output/platform checklist and local JSON export. Serves test data only; owns no Cortex/provider state and leaves the development app alone. |
| `lib/voice/response-policy.ts`, `lib/voice/local-turn-playback.ts` | Shared mandatory speech response rules, plus draft/resumed local-turn ownership of narration, metrics, final-only TTS, Stop/error cleanup and timer lifetime. |
| `scripts/verify-voice-response-policy-ui.mjs`, `scripts/voice-response-policy-fixture.ts` | Real Chromium regression fixture: 100 English/Vietnamese event streams, duplicate completions, Stop/error, timer cleanup and the production final-only PCM TTS request boundary; no physical microphone or speaker proof. |
| `lib/voice/realtime-response-diagnostic.ts` | Metadata-only raw WebRTC event projection and validation shared by the renderer and `app/api/voice/realtime/response-diagnostic/route.ts`; preserves event names/order and available IDs without treating v3 context boundaries as response counts. |
| `scripts/verify-voice-session-recall-baseline.ts` | Hermetic long text-session fixture showing that the provider transcript survives many turns and reader recreation, while the realtime handoff carries only the spoken request and resumes the selected provider session. It does not imply a transcript-read tool is needed. |
| `scripts/verify-ponytail.ts`, `scripts/verify-session-settings.ts`, `scripts/verify-session-turn-gate.ts` | Native Ponytail mode/guidance/wiring checks, deterministic settings cache/default-migration/explicit-opt-out checks, and provider/session overlap/CLI-update ownership checks used by realtime voice. |
| `scripts/verify-file-preview.ts` | Document-preview path policy (traversal, symlinked file and directory escapes, a foreign extension, a directory, a missing file, an embedded newline, and that the returned path is canonical), handler discovery (none, one, two appId-sorted claimants, a package still installing, a corrupt manifest), and both routes against a stub loopback service (happy path, a forbidden path never forwarded to the app, non-loopback, `localhost`, wrong port, the 10 s budget, and no recorded port). Also pins the reserved set to the regexes `components/format.tsx` actually renders. |
| `scripts/verify-session-catalog.ts`, `scripts/verify-session-perf-baseline.ts` | Synthetic Codex resolver/conditional-read and performance-baseline fixtures. The catalog verifier covers exact cwd/home/rollout-cache behavior; the perf baseline reports reader/route/protocol work without user transcript content. Its `--http-matrix` lane starts the built local Next server against an isolated fixture, can pin the server to an explicit Node runtime, emits build/source/harness provenance, and uses a fixture-local preload plus optional process-global probes to prove one cold read/normalization then zero rollout bytes and zero normalizations over 3 × 100 warm conditional GETs. It also covers active SQLite WAL title, settings, page selector/cursor, same-size/same-mtime atomic replacement, same-slug CWD, active lifecycle, dead-owner/expired-lease recovery, and source-deletion invalidation. |
| `scripts/verify-session-transcript-file-identity.mjs`, `scripts/verify-session-transcript-worker.ts`, `scripts/verify-session-transcript-worker-packaged.mjs`, `scripts/verify-session-transcript-worker-unpacked.mjs`, `scripts/verify-session-transcript-worker-host.ts` | Worker protocol fixtures, exact 64-bit identity/collision/replacement regressions, raw worker smoke and bundled host-client smoke. The unpacked command runs the generated metadata/parser/page/field host-client verifier through Electron. Platform discovery and soak qualification remain separate gates. |
| `scripts/verify-response-styles.ts`, `scripts/verify-response-style-routes.ts` | Isolated manifest/default/removal and real existing-session command-route verification for installed response styles, including canonical provider identity, active-turn, surface, explicit-style, invalid-command, and native-command-collision boundaries. |
| `scripts/verify-perspectives.ts`, `scripts/verify-perspective-{calibration,identity}.ts`, `scripts/import-default-perspective-avatars.ts` | Hermetic channel/transcript/storage/avatar/prompt fixture, opt-in real Neil Patel ten-transcript proof, live reasoning calibration and bundled-marketer first-person identity regression; the avatar importer downloads only fixed The Brains media paths and writes the local hash receipt. |
| `scripts/verify-codex-app-server-retries.ts` | Protocol-level app-server v2 retry-notice verifier: recoverable `error {willRetry:true}` followed by completion, terminal error, timeout, and Stop behavior. |
| `lib/engines/codex-app-server.ts` | Shared Codex/Local/Meta app-server transport. Resumed Codex host guidance is appended as one bounded native developer-role item before `turn/start`; unsupported injection fails before model generation. |
| `third_party/ponytail/` | Upstream v4.9.0 source attribution and MIT license for Cortex's compact native adaptation; no executable upstream code is bundled here. |
| `scripts/electron-dev.js`, `scripts/electron-dev-platform.js`, `scripts/electron-dev.test.js` | Starts/waits for Next, launches development Electron, preserves bounded native cleanup before reaping POSIX helpers, and verifies Windows/POSIX binary selection, argv, and exit propagation. |
| `scripts/verify-electron-dev-launch.mjs` | Bounded real development Electron window/readiness smoke using an existing temporary shared state root; requires the AI Trader snapshot while proving POSIX mode/owner or Windows ACL metadata on that parent stays unchanged, then uses normal coordinated shutdown. |
| `scripts/windows-python.ps1`, `scripts/verify-python-qualification.ps1` | Bounded Windows Python executable/version/architecture qualification and hermetic candidate matrix. |
| `scripts/ensure-windows-native-build-tools.ps1` | Qualifies or CI-installs the latest VS 2022 v143 x64/x86 Spectre libraries required by node-pty's Electron rebuild. |
| `scripts/lib/verification-platform.mjs` | Test-only LF normalization, Node CLI fixtures, Windows retry cleanup, browser/Git Bash discovery, Python qualification, Git-index mode, and unsupported-platform assertions. |
| `lib/private-state.ts`, `electron/private-state.js`, `scripts/verify-private-state.ts` | Shared fail-closed POSIX mode/Windows ACL boundary for sensitive Next and Electron state plus effective-permission verification. The Electron file writer also supports an atomic private file below an existing shared parent without changing that parent's mode/ACL. |
| `scripts/verify-windows.mjs`, `scripts/verify-windows-unpacked.mjs`, `.github/workflows/verify-{windows,shared-macos}.yml` | Windows focused aggregate, packaged end-to-end/native-process smoke, publication gate, and shared macOS regression coverage. |
| `scripts/verify-browser-e2e.mjs` | Owns a temporary Next development server and runs browser error-fix plus web-conversation popup E2Es with Chrome/Edge discovery and bounded process-tree cleanup. |
| `scripts/command-skills/registry.json`, `scripts/install-command-skills.mjs` | Bundled command-skill catalog and installer. |
| `scripts/permission-hook/hook.mjs` | Command-hook form of the approval policy, still used by the Claude Desktop bridge. Cortex-run Claude turns use the `/api/approvals/hook` HTTP hook (`lib/approval-hook-policy.ts`) so tool calls never spawn the Electron binary. |
| `scripts/computer-mcp/server.mjs`, `scripts/computer-mcp/platform.mjs`, `scripts/computer-mcp/pyautogui_daemon.py` | Computer MCP transport and native/PyAutoGUI backends. |
| `scripts/computer-mcp/recorder.mjs`, `scripts/computer-mcp/selftest.mjs`, `scripts/computer-mcp/README.md` | Macro recorder, self-test, and operator guide. |
| `scripts/openmontage-mcp/server.mjs` | OpenMontage-specific MCP entry point. |
| `scripts/ai-trader-mcp/server.mjs` | Product-scoped AI Trader status/config/provider/prompt/coin/chart/prepare/execute/mutation MCP entry point. |
| `scripts/test-mcp-server.mjs` | Minimal local MCP fixture. |

## AI Trader application surface

| File/group | Role |
|---|---|
| `app/ai-trader/page.tsx`, `components/ai-trader/` | Retained rollback-safe React dashboard for readiness, strict model selection, disclosure, Hyperliquid connection, coins/risk, optional raw OHLCV inclusion/source selection, HOLD/decision preview, and explicit execution; App Store Open currently uses the legacy options UI instead. |
| `app/ai-trader-monitor/`, `components/ai-trader/AiTraderMonitorPage.tsx`, `app/api/ai-trader/monitor/` | Independent read-only AI Trader Hyperliquid monitor. Electron first creates a native-browser-only session, then the Dopamine-style account dashboard polls a re-whitelisted, masked snapshot for account totals, equity, positions, orders, fills, and net-of-fee coin results; the snapshot is file-private inside the shared project state root without hardening that root itself. It has no Dopamine dependency or trading mutation route. |
| `app/api/ai-trader/config/route.ts` | Normalized non-secret preferences; strict model revalidation and native uninstall reset. |
| `app/api/ai-trader/providers/`, `providers/[provider]/models/`, `providers/[provider]/test/` | Private readiness, strict live catalogs, and explicit one-shot capability test reused by legacy and retained-dashboard first-run verification. |
| `app/api/ai-trader/analyze/route.ts` | Private exact-schema inference endpoint with duplicate-request and override guards. |
| `app/api/ai-trader/legacy-infer/route.ts` | Private bounded reviewed-UI CLI adapter for trade decisions, quality checks, token selection, chart ranking, and history analysis. |

Focused `scripts/verify-*` files are mapped individually in “Verification
scripts” below.

## Knowledge, Git, usage, and persistence

### Knowledge Graph modules

| File | Role |
|---|---|
| `lib/knowledge-graph/index.ts` | Public subsystem exports and high-level entry points. |
| `lib/knowledge-graph/types.ts` | Source document, entity, node, edge, graph, and search shapes. |
| `lib/knowledge-graph/indexer.ts` | Collects bounded conversations, code, docs, commits, and pull-request source documents. |
| `lib/knowledge-graph/extractor.ts` | Heuristic and optional provider-assisted entity extraction. |
| `lib/knowledge-graph/builder.ts` | Orchestrates full builds, limits, deduplication, and graph relationships. |
| `lib/knowledge-graph/vault.ts` | Writes and reparses the Obsidian Markdown source of truth, including incremental contributions. |
| `lib/knowledge-graph/search.ts` | Vault/entity/conversation search and result ranking. |
| `lib/knowledge-graph/lock.ts` | Serializes graph writers and prevents overlapping mutation. |
| `lib/knowledge-graph/colors.ts` | Entity colors for CSS and the canvas graph renderer. |

`lib/obsidian-skills.ts` and `scripts/obsidian-skills/` are the separate live-vault
agent skill integration; they are not the graph builder itself.

### Usage modules

| File | Role |
|---|---|
| `lib/usage/index.ts` | Public usage scan/query entry point. |
| `lib/usage/types.ts` | Normalized usage, quota, summary, and filter shapes. |
| `lib/usage/claude-scanner.ts` | Reads Claude transcript usage events. |
| `lib/usage/codex-scanner.ts` | Reads and deduplicates Codex and isolated Meta app-server rollout usage events; only Codex records yield subscription quota snapshots. |
| `lib/usage/antigravity-scanner.ts` | Estimates local Antigravity transcript tokens for usage/cost; never determines subscription quota. |
| `lib/usage/antigravity-quota.ts` | Bounded zero-turn native CLI quota reader and strict model-group/window normalization. |
| `components/usage/AntigravityQuotaBlock.tsx` | Feature-local Burn model-group remaining bars and stale/unavailable states, using shared quota colors. |
| `scripts/verify-antigravity-quota.ts`, `scripts/verify-usage-quota-renderer.mjs`, `scripts/usage-quota/renderer.tsx` | Native quota parser/process/cache/error verification and mounted remaining color/group/unknown/stale/theme/font-scale/locale coverage. |
| `lib/usage/aggregate.ts` | Filters, groups and prepares chart/session output while accumulating priced cost with BigNumber before one numeric API-boundary conversion. |
| `lib/usage/pricing.ts` | Current model price table, prompt-length price resolvers and exact-decimal event cost calculation. |
| `lib/claude-oauth.ts` | Server-only scoped Claude subscription credential discovery, safe error classification of rejected tokens from `claude auth status`, and one retry after another CLI rotated the credential; no credential values enter route responses. |
| `lib/claude-auth-diagnostics.ts`, `scripts/verify-claude-auth-diagnostics.ts` | Secret-free sign-in diagnostics shared with the installer's `claude-auth-diagnostics.log`: renewal records with a CLI debug log, a while-running stored-login watcher, sign-in-gate events, and flag-only Claude process snapshots. |
| `lib/claude-login-refresh.ts`, `scripts/verify-claude-login-refresh.ts` | `ensureClaudeLoginFresh`: renews an expiring stored Claude login in one detached, never-stopped `claude --print /config` before stoppable CLI work, so a timeout, Stop or quit cannot lose a rotated refresh token. |
| `components/provider-onboarding/useClaudeCliLoginStatus.ts` | Feature-owned advisory Claude status probe/state, bounded request cancellation and generation guards; transient failures retain the last known sign-in gate. |
| `scripts/verify-claude-oauth.ts`, `scripts/verify-claude-auth-status-ui.mjs`, `scripts/claude-auth/ClaudeAuthStatusFixture.tsx` | Hermetic credential/rotation/quota tests and real Chromium auth/Burn rendering proof for genuine logout, transient errors, stale percentages, renewal copy and obsolete responses. |
| `lib/usage/quota.ts` | Live/fallback quota lookup, short-lived caching, and provider-reported exhausted-window reset selection for automatic continuation. |
| `lib/usage/cache.ts` | Versioned incremental scan cache and atomic persistence. |
| `lib/usage/read-lines.ts` | Async transcript line reader, cooperative yielding and streaming zstd child lifecycle. |
| `lib/usage/quota-windows.ts` | Live/transcript quota normalization, per-ID snapshot reconciliation, Claude `rate_limit_event` and Codex app-server rate-limit parsing, sparse observation merges, reset-time extraction and duration labels. |
| `lib/usage/quota-cache.ts` | Coalescing quota loader: failure/success TTL capped at the earliest reported window reset, last-known value, and `ingest` for observations pushed by running turns. |
| `lib/usage/live-quota-ingest.ts` | `globalThis` bridge that lets the Claude engine and `AppServerClient` publish account rate limits to the quota loaders without an engine ↔ usage import cycle. |
| `lib/usage/codex-app-server-quota.ts` | Codex subscription limits via `codex app-server` `account/rateLimits/read` on one shared, idle-closed, turn-less process (the CLI renews the ChatGPT login itself). |
| `components/usage/QuotaLoading.tsx` | Accessible skeleton rows each Burn provider block shows until its first reading of the current opening arrives. |
| `scripts/verify-usage-quota-reopen.mjs`, `scripts/usage-view/renderer.tsx` | Real `UsageView` under a fake clock: reopening after days shows loading (never the previous opening's limits), countdowns from the current clock, implausible resets hidden. |
| `scripts/verify-live-quota-freshness.ts` | Reset-aware expiry, ingest/in-flight ordering, Claude event and Codex app-server parsing, sparse merges and composer poller reset re-read. |
| `lib/usage/quota-cache.ts` | Coalesced live quota requests with success/failure TTL. |
| `lib/usage/live-quota-types.ts`, `lib/usage/quota-poller.ts`, `app/api/usage/quota/live/route.ts` | Live-only composer response contract, shared renderer polling lifecycle with TTL/backoff/abort fencing, and scan-free authenticated quota readback. |
| `scripts/verify-composer-quota.ts`, `scripts/verify-composer-quota-renderer.mjs`, `scripts/composer-quota/renderer.tsx` | Deterministic polling/API/model/i18n verifier and mounted production composer checks for Strict Mode, visibility/online cleanup, provider switches, stale data, keyboard behavior, quota-suggestion threshold/sign-in/filter/dismissal and locale/theme/font-scale/narrow layouts. |
| `scripts/verify-network-status.ts` | Offline classifier positives/negatives (401 stays a login failure), `codexProtocolError` → `network_unavailable` 503 with raw `detail`, fixable-error exclusion, en/vi/fr parity |
| `scripts/verify-storage.ts` | Walker (symlink/hardlink/missing/abort/errors), plan registry, summarize, scan cache/join/invalidate, session listing, cleanup preview/run/skip/expiry/busy, type guards, no-path route, per-provider cleanup (Claude, Codex), full-state plan, en/vi/fr parity |
| `scripts/verify-disk-warning.ts` | Level thresholds/hysteresis, statfs failure, production override gate, no-path response, ENOSPC classification, fixable-error exclusion, poller lifecycle, en/vi/fr parity |
| `scripts/verify-folder-access.ts` | Protected-area classification (home and renderer form, symlink target), probe status mapping, no probing outside protected areas or off macOS, no caching, shared in-flight probe and passive timeout, actionable payload, send preflight, late-EPERM mapping, dev-only deny override, fixable-error exclusion, en/vi/fr parity |
| `scripts/verify-usage.ts` | Pricing, quota, cache coalescing, streaming scanner and aggregation regression verifier. |
| `scripts/verify-usage-dashboard-loading.mjs`, `scripts/usage-dashboard/renderer.tsx` | Mounted summary/provider loading isolation, scan ownership, range refresh and abort-fencing regression harness. |
| `scripts/verify-usage-limit-continuation.ts` | Claude/Codex limit classification, reset-clock parsing, safe continuation-prompt selection, reopen registry cleanup, stream wiring and renderer coverage. |
| `lib/usage/util.ts` | Shared time, number, model, and normalization helpers. |

### Other stateful domains

| Area | Files |
|---|---|
| Git review | Immutable capture/read/Undo in `lib/git-review.ts`; tool-derived non-Git fallback summaries in `lib/chat-change-summary.ts`; Git session route; server lifecycle hooks in both local session POST routes; UI/cache/history/diff, transient card dismissal and current-file preview routing under `components/git-review/`; live card handling in `components/session-workspace/hooks/useLocalTurnRenderer.ts`; `components/chat/{ChatShell,ActiveTurnTail}.tsx` keeps each nonzero card on its owning assistant turn and suppresses only zero-file rows; focused domain, mounted interaction/responsive and packaged regressions in `scripts/verify-git-review.ts`, `scripts/git-review/run-latest-turn-changes.mjs`, and `scripts/verify-git-review-packaged.mjs`; pre-sign artifact gate in `electron/git-review-packaged-contract.js` |
| Global settings/paths | `lib/settings.ts`, `lib/paths.ts` |
| Provider stores | `lib/antigravity-store.ts`, `lib/grok-store.ts` |
| Browser memory | `lib/browser-memory.ts`, Electron browser profile/state |

The persisted paths and ownership rules are documented in `DATA_AND_STATE.md`.

## Add-ons and application lifecycle

| File | Role |
|---|---|
| `lib/appstore.ts` | Built-in Store listing and install coordination. |
| `lib/appstore/api-version.ts`, `scripts/verify-appstore-api-version.ts` | Browser-safe App API version and range/floor comparisons shared by the manifest validator and Store cards; capability-ledger verification guards version drift. |
| `app/api/appstore/mcp/route.ts`, `lib/appstore/lifecycle-{contract,catalog,jobs,service,backend}.ts` | Turn-capability App Store MCP boundary, exact request schemas, catalog and supported actions, bounded operation tracking, mandatory approval and fixed-route reuse of manifest/script, flag, Builder and native AI Trader lifecycle. |
| `scripts/cortex-mcp/mini-app-tools.mjs`, `app/api/mini-apps/agent/route.ts`, `lib/mini-app-agent/{contract,service,operations,desktop}.ts` | `mini_app_*` chat tools: turn-capability boundary, exact fields, approval cards, background operations, and the desktop bridge client. |
| `electron/installed-app-agent.js`, `components/installed-apps/{miniAppAgentEvents,useMiniAppAgentWorkspace}.ts` | Runs agent desktop actions through the click handlers (allowlisted) and tells the window to reread or show Builder. |
| `scripts/verify-mini-app-mcp.ts` | `bun run verify:mini-app-mcp`: real MCP stdio → route → approval registry → agent bridge with fake desktop handlers. |
| `scripts/cortex-mcp/appstore-tools.mjs`, `cortex-skills/appstore/SKILL.md`, `scripts/verify-appstore-lifecycle-mcp.ts` | Six Store tools loaded by the existing Cortex MCP, compact capability guide, and isolated stdio→HTTP→real fixture installer verification including update/repair data retention and uninstall. |
| `electron/ai-trader-lifecycle.js`, `electron/ai-trader-lifecycle.test.js` | Shared native AI Trader install/uninstall dialogs, entitlement, serialization, rollback and shutdown/erase sequence, called from UI IPC and the private host bridge. |
| `scripts/verify-appstore-lifecycle-electron.cjs` | Real Electron loopback lifecycle boundary with temporary userData and inert product effects; proves missing/product/foreign token rejection, exact arguments and native cancellation readback. |
| `lib/appstore/engine/removal.ts`, `scripts/verify-appstore-lifecycle.ts` | Optional API 1.4 before-removal Node hook; validates contained executable, bounds execution, preserves retry state on failure. Native Impeccable installer/receipt/cleanup code lives in the sibling `cortex-app-impeccable` repo. |
| `lib/appstore/{registry.ts,trusted-registry-keys.ts,package-source.ts,state.ts,port-leases.ts}`, `lib/appstore/engine/`, `app/api/appstore/install/route.ts`, `scripts/verify-appstore-engine.ts`, `scripts/verify-appstore-routes.ts`, `scripts/verify-appstore-on-demand.ts` | Signed registry verification, bounded content-addressed package cache, local/bundled source policy, provenance receipts, product-owned API 1.17 port blocks, and generic manifest install/status/uninstall orchestration. API 1.4 adds self-contained `bundled` runtime-path verification; API 1.13 permits a native launch service to stay dormant through install and start on Open. Replacement uses an atomic install journal, retained package tree, materialized-data backup, and Compose partial-failure cleanup to recover interrupted or failed qualification before retry. A pre-stop `service_busy` refusal preserves the old installed service for Settings/Open and retry; rollback only cleans a target service after replacement begins. |
| `scripts/sign-appstore-registry.ts`, `scripts/verify-appstore-registry.ts` | Offline Ed25519 publisher utility and hermetic adversarial registry-to-route full-flow proof. Private keys are external state and never repository inputs. |
| `lib/appstore-subscription.ts` | Owner-only Whop software license persistence, receipt redemption client, hosted subscription-service client, definitive invalid/wrong-product license handling, explicit local expiry normalization, short status cache, and fail-closed Store-open/install/Open gates. |
| `components/settings/license/` (`LicenseSection`, `PassCard`, `useLicenseState`, `license.module.css`) | Settings › License: remove or add the Cortex and Builder pass licenses and broadcast the change. Shared entry: `components/appstore/{LicenseKeyForm,GateLicenseEntry,redeemPassLicense}.ts*` (access gate, Restore dialog, Settings). |
| `lib/openbot-ag-ui/{contract,prompt,handler,runtime}.ts`, `app/api/openbot/ag-ui/route.ts` | OpenBot-specific authenticated AG-UI boundary: byte/count/schema limits, supported text/tool history normalization, surface-tool reply classification, chronological SSE, stable redacted failures, sandboxed current-engine execution, and private bounded lifecycle diagnostics. It is not the internal session stream or a general AG-UI registry. |
| `scripts/verify-appstore-billing-products.ts` | Both-product local-route contract checks for checkout, receipt, status, and private-source authorization, including fixed merchant selection and no cross-product retry. |
| `lib/appstore-checkout-handoff.ts`, `scripts/verify-appstore-checkout-handoff.ts` | Renderer checkout handoff: reveal Internal Browser, dispatch the checkout URL, and dismiss the Store immediately without waiting for the remote page; keep later load failures in the browser while retaining rollback for a synchronous dispatch failure. |
| `electron/appstore-entitlement.js` | Fresh Next-owned entitlement check used before native paid-product windows can open or refocus. |
| `lib/bot-manager.ts`, `lib/messengers/{whatsapp-accounts,whatsapp-conversations,session-map,contact-space,providers,provider-broker}.ts`, `lib/messengers/provider-adapters/`, `bot/shared/host-provider.js`, `lib/accountant-scope.ts`, `app/api/bot/`, `app/api/messengers/contact-space/` | WhatsApp account registry/path derivation, one owned worker/process group per account, account-scoped QR/state/log/settings/contact and Accountant folders, active provider-session mapping with late-result fencing, and server-validated conversation selection. The host-derived cross-provider broker owns bounded worker IPC, workspace resolution, cancellation and compare-and-swap publication; unqualified provider adapters fail closed. Personal retains legacy paths while every registered account can own Accountant state. |
| `lib/telegram-bot-manager.ts` | Telegram sidecar lifecycle, QR/log reads, and the two-step password hand-off. |
| `lib/telegram-config.ts` | Owner-only api_id/api_hash storage and the stored-login check. api_hash is write-only; no view returns it. |
| `lib/sidecar-process.ts` | Shared sidecar process handling: process-group termination, parent-exit cleanup, and pid-file reaping of a sidecar that outlived the app. |
| `lib/subscriber-manager.ts` | Subscriber worker lifecycle. |
| `lib/callbot-installer.ts`, `callbot-install.sh`, `scripts/verify-callbot-release.ts` | Callbot App Store lifecycle plus the fixed credential-free prebuilt release manifest, digest/bundle/native-payload checks, post-verification quarantine removal, and focused verification contract. |
| `lib/callbot-updates.ts`, `scripts/verify-callbot-updates.ts` | CallBot packaged version discovery, platform/Builder release checks, disk-only update cache, and update/rollback verification. |
| `lib/callbot-windows.ts` | Windows Callbot lifecycle: Windows-capable release selection, `win32-x64` manifest validation, verified installer download, silent NSIS install/uninstall, launch, and DirectShow device listing. |
| `lib/callbot-config.ts`, `lib/callbot-config-fields.ts` | Persisted Callbot settings and the curated Cortex configuration schema. |
| `lib/openmontage-installer.ts`, `lib/openmontage-windows-install.ts` | OpenMontage install/update flow; native Windows Python venv, pip and Remotion setup. |
| `lib/crucix-installer.ts`, `lib/crucix-windows-install.ts`, `lib/crucix-runtime.ts`, `scripts/crucix-supervisor.js` | Pinned unmodified Crucix checkout, native Windows prerequisite/npm setup, and detached, browser-suppressed worker lifecycle. |
| `lib/native-command.ts`, `scripts/verify-windows-appstore-install.ts` | Shell-free Windows npm/npx CLI resolution; real native argv and pinned-source line-ending proof. |
| `scripts/verify-windows-appstore-service-stop.ts` | Real Windows service identity-probe outage, retained process/receipt, verified exit and unlocked-directory regression. |
| `scripts/verify-windows-appstore-download.ts` | Windows same-asset GitHub transfer redirects, credential stripping and unchanged macOS/Linux transport behavior. |
| `release/appstore-windows-fixes/`, `scripts/verify-appstore-windows-owner-patches.cjs` | Reviewable Meetily/MarkItDown/Video Use owner patches with exact package/file hashes; isolated patch application and syntax checks that preserve cached packages. |
| `scripts/verify-ai-trader-page-bridge.cjs` | Real Chromium fixture for distinct exchange labels and bounded MutationObserver activity. |
| `scripts/run-electron-fixture.cjs` | Fixed-fixture Electron launcher with an isolated temporary profile, process deadline and post-exit cleanup. |
| `scripts/verify-appstore-platform-isolation.cjs`, `scripts/verify-ai-trader-platform-isolation.cjs` | Frozen pre-fix macOS command, cleanup, environment, service and Chromium label parity; Windows dispatch regressions. These Windows-host fixtures do not replace physical macOS qualification. |
| `lib/crucix-config.ts`, `lib/crucix-config-fields.ts`, `lib/crucix-env.ts` | Redacted managed configuration, field schema, and loopback URL resolution. |
| `lib/crucix-events.ts`, `lib/crucix-dispatch-state.ts`, `lib/crucix-bridge.ts`, `lib/crucix-sse.ts` | Live News plus direct Telegram urgent/top and WHO OSINT normalization, same-sweep market snapshot extraction, cross-list URL/hash point-event dedup/baseline state, HTTP/SSE ingestion, reconnect, and catch-up; source/collector/market deltas are not dispatched. |
| `lib/crucix-subscriptions.ts`, `lib/crucix-dispatcher.ts`, `lib/crucix-turn.ts`, `lib/crucix-skill.ts` | Subscription persistence/filter/rate policy, isolated auto-conversation dispatch, market-context plus news-item turn rendering, trust-fenced raw news data, and credential-bearing skills. |
| `app/api/appstore/crucix-config/route.ts`, `app/api/appstore/crucix-skill/route.ts`, `app/api/crucix/bridge/route.ts`, `app/api/crucix/subscriptions/route.ts` | Crucix configuration, skill, bridge, and subscription HTTP boundaries. |
| `electron/crucix-main.js` | Sender- and subscription-checked dedicated dashboard window, live-data bootstrap, and startup bridge activation. |
| `electron/html-preview-main.js`, `electron/html-preview-snapshot.js`, `electron/html-preview-main.test.js` | Sender-checked any-location HTML capture, stable descriptor/symlink and size checks, same-folder asset snapshotting, cwd-scoped `.archmap/map.html` discovery, and a preload-free sandboxed product-protocol preview with mount/resize responsive fit plus native visual pinch zoom. Same-source opens replace the memory snapshot, focus and reload. The focused test covers detection, validation, protocol isolation, asset confinement, responsive fit, gesture zoom, reuse, navigation and external-link routing. |
| `lib/dopamine-installer.ts` | Staged Cortex-bundled Dopamine install/repair/uninstall, running-service preservation, pinned TradingView MCP setup, and provider plugin registration. |
| `lib/trading-skill-activation.ts` | Current-visible-message trading activation and per-spawn Claude/Codex plugin overrides; unverified caches stay disabled. |
| `lib/dopamine/plugin-safety.ts`, `lib/dopamine/plugin-safety-files.ts` | Offline startup/per-activation migration of known managed/plugin-cache code, atomic readback, scoped discovery and fail-closed filesystem/registry checks. |
| `scripts/verify-dopamine-plugin-migration.ts`, `scripts/verify-trading-skill-activation.ts`, `scripts/verify-trading-engine-activation.ts`, `scripts/verify-trading-app-server-default.ts` | Isolated upgrade/fault/unsafe-path cases, real Claude runner, seven-engine activation matrix and actual app-server child arguments for trading defaults. |
| `scripts/verify-trading-safety-packaged.mjs`, `addons/dopamine-trading/test/tradingview-launcher.test.js` | Passive launcher regression against source and the actual packaged payload; standalone build and macOS/Windows release gates. |
| `lib/dopamine-config.ts` | Public-address and input-only API-wallet credential persistence, readiness reconciliation, supervised trading-service control, TradingView Desktop setup, and authenticated loopback monitor lifecycle. |
| `app/api/appstore/dopamine-config/route.ts` | Dopamine configuration/readiness/service/monitor HTTP boundary. |
| `app/api/voice/tts-config/route.ts`, `lib/voice/tts-config.ts` | About-modal hosted TTS key status/save/remove boundary and sole persistence path for a generated desktop-browser key. It rejects the retired STT profile input and removes a stale managed profile entry on the next save; Live STT is fixed to MLX Whisper Small. |
| `app/api/voice/tts/lease/route.ts`, `lib/voice/tts-provider.ts` | Bounded process-local local-TTS lease renewal/release and 60-second idle shutdown of the Pocket daemon (releasing `voice-tts/.daemon.lock`); the next active voice request restarts the daemon. |
| `lib/voice/model-gate.ts`, `lib/voice/tts-lock.ts`, `lib/voice/pocket/{manifest,model-files,model-install,runtime}.ts`, `app/api/voice/model/route.ts` | VoiceModelGate: Pocket release pin/manifest, cross-process single-instance locks, filesystem readback, release-archive install (verify, extract, delete archive) + uv venv builder, download/cancel/resume state and the typed `needs_voice_model` result. |
| `lib/voice/migrate-legacy-voice.ts`, `scripts/migrate-legacy-voice.ts`, `scripts/verify-voice-migration.ts` | One-time, idempotent, dry-run-capable removal of Qwen3-TTS leftovers (`voice-tts/model-cache`, `voice-tts/qwen`, Qwen consent/profile/locks, stale `voice-tts` ledger claim) and byte-identical duplicate Pocket weights under `scripts/voice-assets/pocket-model/`; a shared HF-cache copy is only reported. |
| `components/voice-model-gate/`, `lib/stores/slices/voice-model-gate-slice.ts` | "Voice for Cortex" prompt: Codex sign-in card (reused) or offline-voice download card with progress/cancel/resume; `VoiceModelGateHost` mounted once in `SessionsApp`; `useVoiceModelGateTrigger` glue in the composer. |
| `scripts/verify-voice-model-gate.ts`, `scripts/verify-voice-single-instance.ts`, `scripts/voice-tests/{fake_tts_daemon.py,pocket-fixture.ts,single-instance-worker.ts}` | Gate/route/manifest verifier and the multi-process single-instance proof (one daemon, one transfer, one prompt, no orphan). |
| `components/chat/primitives/SpeakMessageButton.tsx`, `SpeakMessageButton.module.css`, `lib/voice/tts/read-aloud.ts`, `lib/voice/codex-read-aloud-client.ts`, `app/api/voice/read-aloud/route.ts`, `lib/voice/codex-read-aloud.ts` | Completed-turn Speak/Stop UI, renderer-global mutually exclusive playback, output-only Codex app-server WebRTC `appendSpeech` session, bounded lifecycle/validation, Sentry handled-error reporting, feature-incident Diagnose/Self-fix/Retry, and hosted/local TTS fallback. `MessageRow`/`ChatBody` expose only the final completed assistant answer; `ChatComposer` blocks it while Live voice owns audio. |
| `addons/dopamine-trading/scripts/service-manager.js`, `service-supervisor.js` | Persistent policy initialization plus detached start/stop/status/config control; owns and crash-restarts the trading worker independently of Cortex/LLM turns. |
| `addons/dopamine-trading/scripts/tradingview-ensure.js`, provider `mcp/launcher.mjs` files | Passive MCP launchers plus on-demand locked TradingView CDP recovery for requested chart work: reuse healthy CDP, launch a closed app, restart an app without CDP and retry one first-run self-relaunch. |
| `addons/dopamine-trading/scripts/patch-tradingview-mcp.js` | Installer/Repair patch for the pinned TradingView MCP checkout: rejects collapsed inactive chart targets and preserves legend/study/price-scale labels before screenshot capture. |
| `addons/dopamine-trading/` | Cortex-owned operational trading project: engine/service, supervisor, monitor source, `hl_bot`, validated TradingView Pine sources, backtest code, tests, focused references, provider marketplaces, plugins, and skills; copied into standalone Electron builds and installed into managed state. Generated reports, duplicate archive sources, and legacy setup documents are excluded. |
| `lib/app-updater.ts`, `lib/version-tag.ts` | Release discovery, version tags, detached installer updates, and update-progress reconciliation. Windows reconciles old failed/stale logs with a later matching standalone completion record, or treats a legacy log predating the bundled build as historical. |
| `lib/windows-update-launcher.ts` | Windows hidden independent updater worker, verified immutable installer, shared output forwarding, heartbeat and exit-code persistence; POSIX launcher is separate. |
| `electron/about-preload.js` | Sandboxed standalone About window's sole native capability: reveal the persisted updater log through `show-item-in-folder`. |
| `electron/voice-windows-install.js`, `electron/voice-windows-install.test.js`, `scripts/verify-windows-voice-install.mjs` | Explicit fixed Pocket installation into a staged Windows environment, model/profile/PCM qualification and rollback. The live gate uses fresh temporary STT/TTS roots and a real generated-audio-to-Whisper bridge round trip. |
| `components/updater/updatePopupPlacement.ts` | Pure update-popup placement: converts viewport/native-view rects to font-scale-zoomed units, tries bottom-right then bottom-left, hides only if both are covered. |
| `components/updater/useAutoUpdatePreference.ts`, `components/updater/autoUpdatePreference.ts` | Workspace automatic-check preference readback and ephemeral same-origin About change notifications; reconcile without restarting the app. |
| `scripts/verify-auto-updater.cjs`, `scripts/auto-updater/` | Isolated settings/default preservation plus production AutoUpdater/About Electron renderer fixtures for startup banners, minute polling, dismissal/new releases, cross-window preferences, retries, the sandboxed About preload's See logs IPC, and cleanup; never installs an app. |
| `lib/windows-app-release.ts` | Paginated stable Windows release selection requiring a complete uploaded archive/support/installer asset set. |
| `scripts/verify-w3i-app-update.ts` | Isolated W3I updater orchestration, product channel/archive isolation, tag pinning, voice repair, and duplicate-start verification with fetch/spawn mocked. |
| `scripts/verify-windows-app-release.ts` | Windows release selection fixtures for mixed platforms, x64/ARM64, partial uploads, pagination, and API failures; runs the PowerShell selector verification on Windows. |
| `scripts/verify-windows-release-selection.ps1` | Isolated Windows PowerShell installer selection fixtures; does not execute installation. |
| `release-windows-local.ps1`, `release/windows-local-common.ps1` | Windows local build/publication owner: qualified runtimes, isolated build environment, exact source identity, restoration, packaged gates, guarded GitHub uploads and publication resume. Helpers stay in source and are not packaged runtime assets. |
| `scripts/release-candidate.mjs`, `scripts/release-candidate.test.mjs` | Draft release candidate shared by the macOS and Windows release scripts: open/join before building, shared `support.tar.gz` checksum reconciliation, and publication (as Latest) only once every required platform has uploaded. Release-only; bundled for Cortex Builder beside `release-macos-local.sh`, never in the standalone runtime. |
| `scripts/verify-windows-local-release.ps1`, `scripts/verify-windows-release-artifacts.mjs`, `scripts/verify-windows-release-artifacts.test.mjs` | Actual release entrypoint fixtures, packaged ZIP/support/version/architecture/checksum gate, and real archive mutation regression. Release-only verifiers are excluded from the standalone runtime. |
| `scripts/verify-app-update.ts` | Focused in-app update staging, short-downtime relaunch, exit-failsafe, and provider-CLI separation verifier. |
| `scripts/app-updater-launch.test.cjs` | Isolated launcher spawn/exit/retry reconciliation and physical Windows hidden-worker execution, parent-exit survival, space-containing paths, and installer-failure readback; no downloads or app installation. |
| `scripts/verify-cli-updates.ts` | Focused CLI lifecycle, route-validation, active-turn, and override-safety verifier. |
| `scripts/verify-dopamine-appstore.ts` | Isolated safe-default, address/key validation, credential/token containment, and catalog verifier. |
| `addons/w3i-hedge-fund/`, `electron/app-plugins/w3i-hedge-fund/runtime/` | Pinned private source, security audit record, exact-amount/signing domain with official-SDK vectors, and the credential-free W3I static runtime. The active build contains only native Arbitrum-USDC funding and verified Hyperliquid vault transfer/readback; compromised/broken legacy on-ramp, swap, cross-chain, Solana, legal-signature, spot-sale, and stored-agent-key sources are removed. |
| `electron/wallet-backed-app-main.js`, `electron/wallet-backed-app-main.test.js`, `electron/w3i-hedge-fund-main.js`, `electron/w3i-hedge-fund-preload.js`, `electron/w3i-hedge-fund-main.test.js`, `electron/w3i-hedge-fund-packaging.js`, `electron/w3i-hedge-fund-packaging.test.js`, `scripts/verify-w3i-hedge-fund-appstore.ts`, `scripts/verify-w3i-release.ts`, `scripts/configure-w3i-release-identity.ts` | Reusable provider-adapter wallet connection policy for readiness/install/enable/reload, persistent-partition validation, early renderer-guard binding, and sender-bound approval popup display; plus the Hedge Fund's subscription-gated native install/Open/uninstall, private-loopback bundled runtime registration, sandboxed product window, product-specific popup-only preload action, shared-wallet-state preservation, legacy-partition cleanup, exact static-runtime copy/byte verification, focused source/runtime/catalog/security verification, and profile-based W3I release identity validation. The connection policy owns no IPC channel, product lifecycle, wallet data, or transaction authority; the generic realpath-contained static registration/serving boundary remains in `electron/internal-browser-main.js`. |
| `lib/appstore/engine/mcp.ts`, `scripts/verify-appstore-mcp-runtime.ts` | Installation-gated manifest MCP discovery across all local providers. Each child receives only Node, product identity/current/data directories, and port variables derived from that product's declared managed services; the verifier rejects undeclared port and secret leakage. |
| `lib/appstore/engine/stage.ts`, `scripts/verify-appstore-stage-runtime-deps.ts` | Replace-whole-package staging that excludes root development dependencies and undeclared nested `node_modules`, while retaining a bundled runtime dependency tree only when `expectedInstalledPaths` explicitly descends through it. The verifier covers allowed nested dependencies, their nested children, root-dependency refusal, and undeclared-tree refusal. |
| `electron/w3i-auction-main.js`, `electron/w3i-auction-preload.js`, `products/w3i/electron-extensions.js`, their focused tests, and `scripts/verify-w3i-auction.ts` | Manifest-installed W3I Auction surface adapter: exact loopback URL validation, shared W3I Browser MetaMask partition, sandboxed sender-bound popup-only capability, fixed external-host opening, and cross-repository package/install/MCP verification. Product source owns the seven-tool MCP (six reads plus `prepare_auction_action`, which returns unsigned app-built calldata and cannot sign or submit), the `auction-metamask` skill it ships through `surfaces.skills`, the authenticated control route, the network-scoped Robinhood decoder/preflight/encoding domain, the runtime, and release tooling in private `thisiscortex/w3i-auction`. |
| `electron/w3i-one-tap-sell-main.js`, `electron/w3i-one-tap-sell-preload.js`, `products/w3i/electron-extensions.js`, their focused tests, `public/web3-app-icons/one-tap-sell.png`, and `scripts/verify-w3i-one-tap-sell.ts` | Manifest-installed W3I One Tap Sell adapter: Web3 shelf registration, exact launch-ticket loopback validation, fixed MetaMask/Phantom/Slush/UniSat Chrome Web Store identities, shared W3I Browser extension partition, sandboxed sender-bound provider setup/popup capabilities, fixed EVM/Solana/Sui/Bitcoin explorer opening, cross-repository package/install/MCP verification, and Sell/BuyBack financial review/fail-stop anchors. Product source owns the six-tool read-only MCP, authenticated route, standalone runtime staging, credential store, release metadata, and review UI in private `thisiscortex/w3i-one-tap-sell`. |
| `app/sweet-wallet-dashboard/`, `app/api/appstore/sweet-wallet-dashboard/`, `public/web3-app-icons/sweet-dashboard-*.png` | Dedicated responsive Web3Intelligence Earning Dashboard with four top-level app tabs using SHA-256-pinned mobile branch icons, a local referral-link and QR invite dialog (`invite/InviteFriendDialog.tsx`, `invite/invite-friend.module.css`), extracted `SweetSignInCard.tsx` Google/Apple controls and `useSweetAuthSync.ts` expiry/focus/handoff polling, `useSweetConfigSync.ts` independent post-auth configuration reconciliation and retry, one-time app/provider-bound relay launch/loopback completion/logout (Apple starts from Sweet only), validated app switching, RPC-overrides-only configuration, exact fixed-view data, active-app Profit Wallet and mobile-parity Ads Settings editors, exact-path renderer-cookie GET/PUT routes, and separately authenticated MCP bridge routes. The config contract still excludes endpoint/app/tokens/addresses/accounts and managed RPC credentials; only dedicated renderer routes receive public profit addresses and ad records. |
| `lib/sweet-wallet-dashboard/`, `lib/sweet-wallet-dashboard-mcp.ts`, `scripts/sweet-wallet-dashboard-mcp/` | Separate owner-only app-scoped Sweet session and RPC-override state, distinct renderer/MCP capability tokens, legacy migration, server-only mobile Alchemy defaults, target-app token refresh/rollback and transient RSA relay state, Sweet-owned HTTPS Google/Apple-session relay integration (`auth.ts`), client-safe status/provider types (`auth-types.ts`), bounded single-flight status polling (`auth-polling.ts`, `scripts/verify-sweet-auth-polling.ts`), abortable validated config reconciliation (`config-sync.ts`, verified by `scripts/verify-sweet-config-sync.ts`), shared no-store/CSP callback handling (`auth-http.ts`), validated `referralSwap` profit-wallet and bounded ordered Wallet/Explorer Ad reads/updates, normalized Sweet/Relay/ParaSwap/Jupiter/deBridge/Hyperliquid reads, six active-app analytics tools, and exact acknowledgement-gated ad list/add/edit MCP domain/tests. |
| `app/api/appstore/sweet-wallet-dashboard/auth/start/apple/route.ts`, `app/api/appstore/sweet-wallet-dashboard/auth/callback/apple/route.ts`, `app/api/appstore/sweet-wallet-dashboard/auth/cancel/route.ts`, `scripts/verify-sweet-wallet-dashboard-auth.ts` | Fixed Apple GET launch/loopback completion, same-origin attempt-bound POST cancellation, and isolated Google/Apple route, encrypted session, provider-binding, cancel/verification races, expiry, error and migration verification; included in `verify:sweet-wallet-dashboard`. |
| `electron/sweet-wallet-dashboard-main.js`, `electron/sweet-wallet-dashboard-bridge.js`, `electron/sweet-wallet-dashboard-main.test.js`, `scripts/verify-sweet-wallet-dashboard.ts` | Free (no install/subscription) native lifecycle with reset and a loopback open-only bridge for `sweet_dashboard_open`, sandbox/no-preload/permissionless product window, path-scoped HttpOnly renderer-cookie provisioning, exact reset cleanup, and focused catalog/API/mutation/MCP/provider-wiring verification. |
| `components/sweet-onboarding/`, `electron/sweet-onboarding-main.js`, `electron/sweet-onboarding-main.test.js`, `components/product-nav/`, `components/chat/composer/useLiveVoiceRequest.ts` | W3I first-run Sweet Wallet onboarding (once-per-data-dir popup → Jarvis Live voice or auto-sent text chat, provider sign-in first, Sweet sign-in watcher that resumes the guide), Settings open/reset row, product sidebar launchers from `renderer.navigationEntries`, and the composer's one-shot start/append Live voice request. |
| `lib/dopamine-mobile-link/`, `app/api/dopamine-mobile-link/route.ts`, `components/dopamine-mobile-link/`, `electron/dopamine-mobile-link-main.js`, `electron/camera-capture-lease.js`, `electron/entitlements.w3i.mac.plist`, `scripts/verify-dopamine-mobile-link.ts`, `lib/dopamine-mobile-link/mcp.ts`, `app/api/dopamine-mobile-link/mcp/route.ts`, `scripts/cortex-mcp/dopamine-link-tools.mjs`, `scripts/verify-dopamine-mobile-link-mcp.ts` | W3I Dopamine Mobile link (the `mcp` files expose status, test-push check and acknowledged live signal tools through the `cortex` MCP, W3I only): decrypts the phone's pairing QR (`pairing-payload.ts`), posts test/live signals to the Dopamine community signal webhook (`client.ts`), stores the pairing secret (`store.ts`), serves the loopback route, scans the QR with the camera under a short lease (`useQrScanner.ts`, `jsqr`), and registers through the W3I product extensions only. |
| `electron/report-web-main.js`, `electron/report-web-main.test.js`, `lib/report-web-mcp.ts`, `scripts/report-web-mcp/server.mjs`, `scripts/verify-report-web-appstore.ts` | Fixed-origin hosted Web3 Accountant native lifecycle (backed by Dopamine Report Web), sender/subscription gates, isolated sandbox/no-preload/permissionless window, reviewed-commit provenance receipt (not remote-byte attestation), local cleanup, three-tool read-only public-wallet report MCP, strict network/address/date/size/output bounds, all-provider injection, and hermetic controller/catalog/MCP verification. |
| `lib/w3i-hedge-fund-mcp.ts`, `scripts/w3i-hedge-fund-mcp/server.mjs` | Installed-product-gated stdio capability for all seven local engines. Seven bounded public-data tools research and compare Hyperliquid vault/account state; no wallet, signing, IPC, persistence, or exchange mutation exists. |
| `scripts/verify-crucix-appstore.ts` | Path/origin/readiness/browser guards, Live News-only matching, baseline/replay dedup, same-sweep market-context rendering, trust-fenced headline handling, and isolated auto-conversation dispatch verifier. |
| External `thisiscortex/cortex-app-capforge` | Complete CapForge product owner: frozen source, Python runtime/CLI/daemon, native shell/preload/state, renderer, 15-tool session MCP, package/release builders and product verifiers. v2.4.4 is the current immutable signed package. |
| `lib/appstore/engine/{mcp,artifact-runtime,artifact-download,artifact-archive}.ts`, `lib/appstore/mcp-services.ts`, `lib/appstore/runtime-manager.ts` | Product-neutral CapForge host path: signed package/artifact resolution, session MCP discovery, required-MCP startup gate, selected on-demand service start, allocated port/environment projection and generic lifecycle. |
| `components/session-workspace/SessionCapabilityToggles.tsx`, `lib/session-settings.ts`, session new/existing/realtime routes | Backwards-compatible `capforge` preference and UI. Routes validate the installed session MCP and map it to generic `appMcps:["capforge"]`; there is no Core capability token, product prompt, MCP script or execution route. |
| `app/api/appstore/approvals/route.ts`, `lib/appstore/host-bridge/approvals.ts` | Generic per-call app approval boundary used by the app-owned MCP for every mutation. |

| `addons/cua-driver/`, `lib/cua-driver/` (including `provision.ts`), `instrumentation.ts`, session routes, `app/api/computer-use/driver/route.ts` | Provider-neutral Stage A cua-driver install lane: pinned per-platform descriptor and notices, validated/verified download, bounded extraction (`archive.ts` for tar.gz, `zip.ts` for the win32 targets, dispatched on the artifact's declared `archiveFormat`), sanitized subprocess probe, macOS identity/quarantine checks, serialized lifecycle state, HMAC receipt/active-pin installed evidence, doctor result (including the platform `permissions.model`), asynchronous Electron-startup auto-provision, Computer-turn readiness joins, explicit removal/cancel opt-out, and the dedicated non-App-Store GET/POST route. |
| `lib/cua/mcp-authorization.ts`, `scripts/computer-mcp/{launcher,cua-server,cua-capability,cua-schema,cua-policy,cua-response,cua-bridge}.mjs`, `lib/computer-control.ts` | Conditional `computer_use` MCP lane: short-lived host-signed session identity, synchronous disk-only receipt/pin/files probe, model image policy, authenticated Electron driver bridge, and fail-closed responses. The fixed launcher consumes owner-only one-use handoffs for durable session-MCP transports such as Meta Muse without persisting CUA credentials. HUD Computer turns use `cua-server.mjs`, which exposes only `computer_use` and never imports the legacy Nut.js input addon; click/type/key/scroll/drag mutation is stop-sentinel checked, rate-limited, audited, and provider/session-gated. AX/SOM capture keeps one exact pid/window semantic snapshot so public element indices for click/type/key/scroll resolve to stale-safe opaque driver tokens; drag remains grounded in fresh window-local coordinates. Eligible local providers and the realtime executor pass the same scoped child environment. |
| `scripts/verify-cua-driver-installer.ts`, `scripts/verify-cua-driver-provision.ts`, `scripts/verify-cua-driver-live.ts`, `scripts/verify-cua-driver-packaging.js` | Hermetic installer security and shared-provision policy fixtures, opt-in real current-platform install/doctor/uninstall qualification, and exact metadata-only packaging proof. They cover descriptor targets, verified cache/download rejection, archive limits/symlink allowlisting, receipt forgery, installed-state transitions, mutation serialization, provider-neutral startup/turn joins, explicit opt-out, and packaged byte/graph drift. |
| `scripts/verify-cua-driver-mcp.mjs` | Hermetic Stage B probe and policy fixture: authenticated receipt/pin eligibility, pin-tamper denial, exact read-only action surface, mutation rejection, and no foreground-capture fallback. |
| `scripts/verify-cua-driver-zip.ts` | Hostile-fixture proof of the win32 zip lane, built from hand-written store-method archives so every header field is controlled: path traversal, absolute/backslash/drive-qualified and non-ASCII member names, symlink and special-file entries, encrypted members, unsupported compression, duplicate and case-folding collisions, member/size limits, CRC-32 corruption, and artifact tampering — each asserted to be rejected with nothing written. |
| `scripts/verify-cua-driver-windows-e2e.mjs` | Windows live acceptance: drives the real `createCuaDriverController` against the real installed driver and proves a keystroke actually lands, using a disposable WinForms window matched on an exact unique title (never a fuzzy match, which once selected a user's open document). Covers capture downscaling, click, type with UIA read-back, plain keys in both delivery modes, and the focus prerequisite for modifier combos. Skips off Windows or without a verified install. |
| `scripts/verify-computer-use-preview.tsx` | Exact-tool producer identity, image validation, TTL/LRU/caps, allowlisted result projection, reducer attachment, latest-evidence selection, route bytes/headers and active-turn ownership for the optional live preview. |
| `electron/cua-driver-main.js`, `electron/cua-driver-service.mjs`, `electron/cua-driver-policy.js`, `scripts/verify-cua-driver-service.mjs` | Electron-owned CuaDriver runtime service. The daemon is hosted by `EmbeddedCuaDriverHost` (`@trycua/cua-driver`) as a child of the Electron main process, so it acts under Cortex's own macOS Accessibility/Screen Recording grants; the host owns readiness, restart generation and teardown, and reports the MCP invocation that session clients are launched with. `cua-driver-policy.js` mints the opt-in bounded-mode session policy (`session-policy.json` in the driver state root) that scopes the driver to named apps and exactly the tools Cortex can call. The service bounds file-backed, window-scoped captures before IPC, preserves semantic element tokens through the controller/service envelope for click/type/key/scroll, maps native window-local drag paths, and owns one opaque themed synthetic-cursor lifecycle/profile per provider session. Each mutation first verifies the exact target through `bring_to_front`, then reveals the cursor and sends foreground input; a focus failure stops before both. Verified by `verify:cua-driver-service` (fake host), `verify:cua-driver-tools` and `verify:cua-driver-embedded-live` (real driver). |

`app/api/conversation-projects/import/route.ts` is the Continue-in-CLI boundary.
`app/api/track/route.ts` resolves account emails and delegates hosted
registration to `lib/subscriber-manager.ts`; despite its generic historical
name, it is not a general telemetry/event route.

Install and release entry points are `setup.command`, `setup.ps1`, `install.sh`,
`install.ps1`, `release-macos-local.sh`, `release-windows-local.ps1`,
`scripts/configure-w3i-release-identity.ts`, `build-installer.sh`, `build-installer.ps1`,
`installer/CortexInstaller.swift`, `installer-win/CortexInstaller.cs`, and
`installer-win/Cortex.Installer.csproj`.
`installer/runtime-preflight.sh` owns the macOS DMG's initial Node/Bun
execution/version checks, verified runtime provisioning and user-managed-copy
warning status; `build-installer.sh` bundles it and the Swift front-end runs it
before the remote installer. The Swift front-end first checks `/Applications`
write access and shows an admin-required alert; `install.sh`
`require_app_dir_writable` does the same in its Preflight step.
`installer-win/InstallerPayload.cs` owns embedded resource/hash staging and
PowerShell child argv/product environment, including graphical latest-release
selection independent of inherited version/offline overrides.
`build-installer.ps1` rejects embedded version/offline pins and records the
runtime selection policy in the build receipt. `installer-win/InstallerLog.cs`
owns bounded, product-specific local installation logs. Installer verification lives in
`scripts/verify-windows-installer.ps1`,
`scripts/verify-windows-installer-native.ps1`,
`scripts/verify-windows-installer-mcp.ps1` and
`installer-win/tests/FixtureHarness.{cs,csproj}`. Local/offline checksum
declarations are generated by `scripts/write-installer-artifacts.ps1`.
Windows convenience launchers live in
`dev-win.ps1`, `start.cmd`, and `start-bot.cmd`; macOS launchers are
`start.command` and `start-bot.command`. `next.config.mjs`, `package.json`,
`tsconfig.json`, `types/svg.d.ts`, and `.github/workflows/` own build/tooling
configuration.

Product identity and merge-resistant extension seams are owned by
`products/*/profile.json`, `lib/product/` (including shared port policy), `electron/product-profile.js`,
`electron/product-extensions.js`, and the fixed product entry files under
`products/*/`. `electron-builder.config.cjs` projects the selected profile into
packaging; `electron/after-pack.js` bakes it into packaged resources.
W3I native App Store presentation mappings live in
`components/appstore/w3iNativeAppAdapters.ts`, not the shared panel's operation
branches. `scripts/verify-main-merge-readiness.mjs` and
`.github/workflows/w3i-main-boundary.yml` own the merge rehearsal gate.

The Cortex Builder release studio is an in-app add-on, not a separate
application. `lib/builder/` owns the compiled Cortex/CallBot target registry,
per-target release state, GitHub auth, repository selection, the Develop source
push, the target-pinned confirmation-gated source clean in
`lib/builder/source-clean.ts` and `app/api/builder/source-clean/route.ts`, the
manifest-declared development process owner in `lib/builder/develop-run.ts` and
its MCP-only `app/api/builder/develop-run/route.ts`, the
release candidate, preflight, the job runner,
and the human-in-the-loop confirmation and short-lived MCP-to-renderer overlay request;
`app/api/builder/*` is its install-gated HTTP boundary; `BuilderApp.tsx` and the
Builder ChatView status bubble are its UI. A release
runs Cortex's own repository-root `cortex-release-driver.sh`, shipped next to the
standalone server by `electron/copy-assets.mjs`, never the build workspace's
copy. `scripts/verify-cortex-builder-appstore.ts` covers the listing, MCP
gating, secret handling, confirmation invariants, the curated source-clean targets,
dependency preparation, the manifest-declared development runs,
source-sync refusals, and renderer wiring.

`lib/installed-apps/local-runtime/windows-rust.ts` owns checksum-pinned,
private-home Windows Rust setup, shared by native dependencies and
`app/api/builder/rust-toolchain/route.ts`. Builder's
`components/cortex-builder/mini-app/WindowsRustSetup.tsx` and colocated
`windows-rust-setup.module.css` own Install/Cancel/Retry, bounded logs and active
progress. `useMiniAppRelease.ts` carries server-owned runtime identity so this
panel appears only on Windows new-app/Tauri paths.
`lib/installed-apps/local-runtime/windows-rust.test.ts` covers host-check
compatibility, credential exclusion and public log redaction.
`lib/installed-apps/detectors/windows-tauri-authoring.test.ts` covers the real
Codex literal file-map/Set-Content writer and rejects dynamic/escaping variants;
the Windows-only decoder lives in `detectors/exec-command-file-map.ts`.

## Styling and UI assets

`app/globals.css` contains theme tokens first and component-specific sections afterward. `THEMING.md` owns the semantic token contract. Icons come primarily from `lucide-react`; static art and app icons live under `public/` and `assets/`.

Before adding more CSS to an already large section, search for the owning selector and light-theme override. Prefer a semantic token over another literal color.

## Verification scripts

| Script | Coverage |
|---|---|
| `bun run verify:dopamine-mobile-link` | QR parsing (mobile-made vector, expiry, foreign webhook, key/nonce rules, tampering), 2xx stores the pairing 0600 and 401/network/timeout store nothing, status never contains the key, invalid signals never reach the network, logs never contain a key, plus the camera lease, media-permission and IPC controller tests, and the agent tools (`verify-dopamine-mobile-link-mcp.ts`: live signals need the acknowledgement and valid fields before any request, `check_push` posts one test signal, no tool result contains the saved key, route authorizes and gates by product before parsing). |
| `bun run verify:product-platform` | Product resolver precedence, packaged profile baking contract, isolated state/userData/browser identity, active-product registry validation, preload collisions, and Electron extension lifecycle. |
| `bun run verify:main-merge-readiness` | Read-only `origin/main` merge-tree rehearsal plus the exact list of files modified on both branches. |
| `scripts/verify-system-prompt-routing.ts` | Provider/system-prompt construction and routing. |
| `scripts/verify-turn-model-disclosure.ts` | Engine-result, NDJSON goal semantics, model normalization, usage fallback, and provider transcript attribution. |
| `scripts/verify-session-sidebar-activity.ts`, `scripts/session-transcripts/renderer-harness.tsx` | Gate snapshot/activity-route privacy and retention verification plus mounted single-request/focus refresh, provider-safe keying, in-place Working transition, row virtualization, and click identity coverage. |
| `electron/chat-popup-{url,main}.test.js` | Durable popup URL bounds and fake-Electron sender, ready, same-identity reuse, multi-window, navigation, close, and disposal coverage. |
| `scripts/verify-session-completion-feed.ts`, `scripts/verify-{display-names,session-renames,sidebar-rename-policy,folder-delete,post-mutation-reconciliation,notification-settings}.ts`, `scripts/verify-notification-sounds.mjs`, focused `verify-session-transcript-renderer.mjs --notification-ui-only`, `electron/task-notification-{main,permission-main,preferences-main}.test.js` | Notification feed/privacy/event-sink route coverage, cached display-name validation/pruning/recovery, native/reset/activity guard coverage, read-only rename policy, best-effort mutation reconciliation, mounted outside-release volume and safe toast-label rendering, generated sound bytes, and fake-Electron preference ownership/permission/surface/per-event delivery/custom-lifecycle coverage. |
| `scripts/verify-external-codex-live.ts` | Progressive Codex rollout lifecycle, freshness, reasoning, commentary/tool, and revision verification. |
| `scripts/verify-conversation-project.ts` | Conversation project behavior. |
| `scripts/verify-conversation-steering.ts` | Steering lifecycle and protocol. |
| `scripts/verify-context-compaction.ts` | Provider capability/lock checks plus Codex app-server and Grok/Kimi ACP compression fixtures. |
| `scripts/verify-cortex-skills.ts`, `scripts/verify-cortex-capability-context.ts`, `scripts/verify-cortex-mcp.ts` | Compactness/surface-parity checks, Cortex App Store intent routing, packaged-guide anchors, live read-only guide verification, grouped browser/action mapping, screenshot image output, provider injection, and realtime audio safety. |
| `scripts/verify-skill-catalog-apps.ts` | Real package-only installs for the Anthropic and Matt Pocock skill catalogs: adapter qualification, app-source slash discovery, MCP search/load/resource reads, traversal rejection, exact counts, and immediate uninstall withdrawal. |
| `scripts/verify-web-conversation-sources.ts` | Gemini/Grok.com fixtures, parsing, chronological ordering, text sends, canonical reconciliation, locking, credential containment, request allowlist, batching, and desktop boundary. |
| `scripts/verify-web-artifacts.ts` | Complete-document parsing across collapsed assistant rows, user/cwd isolation, registration bounds, LRU eviction, same-origin checks, CSP serving and Internal Browser routing. `lib/web-artifacts/chatgpt-widgets.test.ts` covers metadata binding and reply hydration; `scripts/markdown/chatgpt-widget-harness.tsx` covers minified inline order, sandbox execution, sizing, drag cleanup, clipboard scope and theme/viewport scope; `chatgpt-carousel-harness.tsx` covers six variant choices, both scroll containers, local arrows and rejected foreign navigation. |
| `scripts/fixtures/web-conversations/` | Credential-free representative Gemini/Grok.com list and transcript payloads for the focused verifier. |
| `scripts/verify-error-fix-e2e.mjs` | Fixable-error end-to-end behavior. |
| `scripts/verify-macro-hud-smoke.mjs` | Development macro recorder/HUD; default mode owns a temporary state/recordings root, random-port computer-control bridge, and Next server, while `CORTEX_APP_URL` deliberately selects an external/manual target. |
| `scripts/verify-macro-hud-packaged.mjs` | Packaged macro HUD. |
| `scripts/verify-chat-hud.ts`, `scripts/verify-live-turn-broker.ts`, `scripts/fixtures/chat-hud/*.ndjson`, `electron/chat-hud-*.test.js`, `electron/attached-view-coordinator.test.js` | Chat HUD (`CORTEX_CHAT_HUD`, plans/cortex-chat-hud): event reducer fixture replay, live-turn broker (spine/body eviction, cursor gap semantics, multi-observer), and fake-Electron controller/URL/cursor/coordinator tests. Run via `bun run verify:chat-hud`. Does not cover the real screen-capture-exclusion or click-through gates, which need a live display. |
| `scripts/verify-node-pty-smoke.mjs` | Native terminal dependency. |
| `scripts/verify-native-automations.mjs` | Recurrence boundaries, missed-run recovery, interrupted-run reconciliation, and IPC creation validation. |
| `scripts/verify-codex-app-automations.ts` | App-server dynamic-tool registration/callback and persisted fresh-session automation validation. |
| `scripts/verify-claude-automations.mjs` | Claude scheduling MCP discovery plus create/update/delete store validation. |
| `scripts/verify-cortex-builder-mcp.ts`, `scripts/verify-antigravity-readiness.ts` | Builder MCP tool surface and provider injection against a stub loopback bridge, and Antigravity advisory-catalog readiness boundaries. |

See `DEVELOPMENT.md` for which checks to run after a change.

App API 1.5 confirmation is owned by
`lib/appstore/host-bridge/approvals.ts`,
`lib/appstore/host-bridge/private-env.ts` and
`electron/app-approval-main.js`, with additive desktop/dev-launcher wiring.
`lib/appstore/engine/run-command.ts`, `process-supervisor.ts` and the provider
environment scrubber keep the desktop token out of children. Tests are
`scripts/verify-appstore-approvals.ts` and
`scripts/run-appstore-approvals-verifier.mjs`. Fincept app-specific code stays in
the sibling `cortex-app-fincept-terminal` repository; see
`APPSTORE_FINANCE_APPS.md` for its runtime/state and release contract.

The isolated `scripts/verify-sweet-auth-renderer.mjs` fixture mounts the real
Dashboard from `scripts/sweet-auth-renderer.tsx` to measure callback-to-dashboard
latency for Google/Apple external launches, stalled reads, focus, and late replies.
It stubs API data and images and never reads the user session.
| Feature | Owner |
| --- | --- |
| Messenger Core compatibility | `lib/messengers/runtime.ts` resolves installed entries/env and legacy PID identity; `lifecycle.ts` fences Start and drains groups before engine replacement/removal; `session-map.ts` owns atomic keyed mapping writes. |
| Messenger extraction verification | `scripts/verify-messenger-runtime.ts` delegates to app-owned `scripts/verify-appstore.ts` for artifact install/repair/rollback, browser and managed-worker qualification; `scripts/messenger-runtime-source.mjs` locates the external owner checkout for verification only. |

| Feature | Owner |
| --- | --- |
| AI Trader payload compatibility | `electron/ai-trader-package.js` verifies installed receipts/inventory; `electron/ai-trader-install-state.js` owns the retained native marker; `lib/ai-trader-package.ts` and `app/api/ai-trader/package/route.ts` install fixed-id payloads privately. |
| Native AI Trader App Store helper | `components/appstore/nativeAiTraderLifecycle.ts` owns the extracted native lifecycle action logic; existing panel supplies progress/state callbacks. |
| AI Trader payload verification source | `scripts/ai-trader-payload-source.mjs` locates the external owner checkout for verification only. The app-owned harness imports the real installer and runs isolated Electron smoke. |

`lib/trading-skill-activation.ts` owns the visible-user-message matcher and
Claude's per-turn Dopamine plugin override; `scripts/verify-trading-skill-activation.ts`
exercises new/resumed Claude turns, all permission modes, hidden context,
explicit activation and subsequent deactivation with the real runner.

`scripts/verify-ai-trader-native-login.mjs` and
`scripts/ai-trader-native-login-fixture.cjs` mount the reviewed AI Trader payload
with its actual Electron preload/IPC and isolated empty storage; they verify
Login renders and Exchange/API input labels do not overwrite one another.

`lib/trading-skill-activation.ts` also owns Codex-harness plugin overrides and
active-product runtime-root routing. `lib/ai-trader-mcp.ts` applies its named-user
prompt gate to every local provider. `scripts/verify-trading-engine-activation.ts`
exercises the actual seven provider adapters with isolated auth/transports,
legacy Antigravity/Grok config entries and exact configuration restoration.

`addons/dopamine-trading/plugins-claude/dopamine-hyperliquid/.mcp.json` explicitly
forwards the active product runtime root to its stdio launcher; the launcher
suite asserts this alongside side-effect-free discovery/health behavior.

| Path | Responsibility |
| --- | --- |
| `lib/claude-cli-login-browser.ts` | Server-owned Claude CLI login browser selection (Codex always signs in through the system browser): Apple Silicon/Linux internal, Windows/Intel Mac external; bounded Apple Silicon hardware probe preserves internal login under Rosetta; `CORTEX_LOGIN_BROWSER=internal|external` forces a mode for debugging. |
| `scripts/verify-claude-cli-login-route.mjs` | Real Claude login route contracts with fake CLI processes and isolated state for internal/external session browser modes. |
| `components/provider-onboarding/ClaudeCliAuthorizationCodeForm.tsx` | Pasted-code form for the Windows/Intel Mac external Claude CLI login flow; reuses shared onboarding styles. |
| `scripts/claude-cli-login-fixture.tsx`, `scripts/verify-claude-cli-login-ui.mjs` | Production host-policy and mounted login-card checks: Apple Silicon/Rosetta/Linux internal callbacks and popup recovery, Windows/Intel external reopen/pasted codes/CLI completion, and hardware-probe fallback. |
| `scripts/verify-claude-cli-login-electron.cjs` | Native Electron identity/popup/session/opener compatibility fixture; optional public Google form and reserved invalid-identifier lookup probes. |
| `scripts/bench/ui-request-render-bench.mjs` | Read-only UI network/React commit benchmark (`bench:ui-requests`): production standalone or `--url`, fixed idle/open/switch scenarios, and external append against an owned temporary provider root; raw JSON under `docs/audits/ui-perf/`. |

| Path | Responsibility |
| --- | --- |
| `lib/session-transcripts/page-http.ts`, `page-parser-revision.ts` | Bounded page validators, strong ETag/304 before worker reads, stat-guarded parser revision and worker rotation. |
| `scripts/verify-session-page-etag.ts` | Owned-fixture page 200/304, append, selector, parser and settings invalidation proof. |
| `scripts/session-transcripts/page-etag-regression.tsx` | Mounted Bridge/Panel validator publication and navigation/send epoch proof. |

| `components/session-workspace/sessionRuntimePoller.ts`, `lib/http/conditional-json.ts` | Shared runtime read/poll ownership, explicit no-store validators, per-observer stream race guards and cancellation. Consumer cadences are focused-window rates, stretched through `lib/poll-attention.ts`. |
| `lib/poll-attention.ts` | Attention-aware renderer poll cadence: base interval while focused, 3x (at least 3 s) while visible but unfocused, 30 s (or a caller value) while hidden. Used by the runtime poller, the open-transcript reload in `SessionsApp.tsx`, the sidebar activity poll, the side-chat feed, the background-task list, the sub-agent registry, the settled Claude Remote Control session status and the App Store program indicator (hidden-window stretch only); each also polls at once on focus/visibility. The session catalog deliberately keeps its 9.5 s visible cadence (its 10 s new-session freshness contract), and Local Concierge call discovery keeps its fixed cadence because a turn-evidence call can dial right after staging. |
| `scripts/verify-session-runtime-etag.ts`, `scripts/session-transcripts/{runtime-polling,runtime-lifecycle}-regression.tsx` | Runtime 200/304/approval invalidation; mounted approval deadline, opening coalescing, actual reattach/usage owners, navigation/stream races, five-second usage cadence and cancellation. |

| `scripts/verify-session-catalog-etag.ts` | Catalog 200/304, stable generations, missing-root discovery, source mutation, forced refresh and leased cursor proof. |
| `scripts/session-transcripts/catalog-conditional-regression.tsx`, `scripts/verify-session-catalog-freshness.mjs` | Mounted no-change zero sidebar/ChevronDown commits, row identity/provider/paging checks, and real temporary-home new-session ≤10 s proof. |

- `components/session-workspace/subscriberPoller.ts`: shared subscriber GET/cadence/manual refresh owner.
- `components/session-workspace/hooks/useRemoteResumeSync.ts`: extracted coordinator external resume observation and transcript reload.
- `components/session-workspace/uiReadCache.ts`: opening handler/program request cache and explicit invalidation.
- `scripts/session-transcripts/ui-read-regression.tsx`: mounted request sharing, writer invalidation and Cortex Reflex lifecycle proof.

- `components/session-workspace/hooks/useSubscriberStatus.ts`: BotControl resume status state, notification baseline and unchanged-value dispatch guards.
- `components/session-workspace/LocalProjectGroup.tsx`: stable per-project callbacks and memo boundary under LocalPanel.
- `components/session-workspace/localSessionReadOnly.ts`: stable canonical provider read-only predicates.
- `scripts/session-transcripts/sidebar-hygiene-regression.tsx`: unchanged state/row render proof, sidebar callback behavior, and exact delete cleanup that fences late pin/custom-placement resolver responses without disturbing unrelated ordering.

## CLI-Anything integration

| Path | Responsibility |
|---|---|
| `lib/cli-anything/types.ts`, `trust-manifest.ts` | Public DTOs and compiled exact-source qualification manifest. |
| `lib/cli-anything/catalog.ts`, `request-security.ts` | Bounded fixed-origin registry projection/cache and loopback/Origin/body guards. |
| `lib/cli-anything/paths.ts`, `store.ts` | Contained managed paths, atomic receipts, active pointers and job snapshots. |
| `lib/cli-anything/lifecycle.ts`, `runtime.ts` | Plan/job state machine, isolated Python installs, verification, cancellation, activation, shims and uninstall. |
| `lib/cli-anything/skills.ts` | Receipted packaged-skill discovery and safe source lookup. |
| `app/api/cli-anything/{catalog,tools,operations}/route.ts` | Renderer lifecycle/readback HTTP surface. |
| `components/cli-anything/` | About-page catalog, explicit plan confirmation, progress, Stop and lifecycle controls. |
| `scripts/cortex-mcp/cli-anything-tools.mjs` | Active-turn read-only catalog/status tools. |
| `cortex-skills/cli-anything-builder/SKILL.md` | Safe builder/refine/test/validate guidance; no auto-publish/import authority. |
| `scripts/verify-cli-anything-integration.ts` | Static security/state verifier and optional live pinned install/use/uninstall proof. |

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

## Core File viewer ownership

| Files | Ownership |
| --- | --- |
| `components/file-viewer/`, `components/media-preview/{useImageZoom,useImagePan}.ts` | Shared file affordance, per-window viewer/menu host, reader lifecycle, highlighted source lines/find, Markdown/media/PDF views, HTML source-first or explicitly nominated UI/Code switch, opaque `HtmlFilePreview` with preview-local storage, real responsive viewport, pointer-anchored direct CSS gesture zoom and expanded-window action, image fitted zoom/pinch/drag behavior, native-PDF percentage zoom, preview parity, worker and co-located styles. |
| `lib/file-viewer/{types,client,targets,resolve-missing-target}.ts`, `lib/stores/slices/file-viewer-slice.ts` | Bridge/target contracts, trusted native client, cwd/URI/location resolution, unique bare-basename recovery through the bounded project-file index, and ephemeral selection/menu state. |
| `electron/file-viewer-main.js`, `electron/file-viewer-main.test.js` | Trusted top-frame read/picker/external-open IPC, canonical regular-file policy, byte bounds, descriptor verification, per-sender grants, Escape forwarding and exact native-PDF child-frame zoom. |
| `packages/chat-markdown/src/highlightCode.ts`, `packages/chat-markdown/src/renderCodeTokens.tsx`, `packages/chat-markdown/src/highlightCode.test.tsx` | Shared lexical grammars and safe React/HAST rendering, including C/C++/Go/Rust/Java and JSX/TSX expression treatment. |
| `scripts/file-viewer/` | Isolated mounted Electron verifier using the production viewer, native reader and synthetic language/image/PDF/race fixtures, including fitted image zoom, native PDF zoom parameters and a missing root-level `SessionsApp.tsx` recovered uniquely as `components/SessionsApp.tsx`. |
| `electron/html-preview-main.js`, `lib/file-preview/client.ts` | Isolated HTML snapshot window plus workspace client actions. Run/Reload reuse one canonical snapshot window; Debug attaches detached Chromium DevTools to that same sandboxed webContents after the trusted-sender/path checks. |
| `plans/file-viewer/baseline-2026-10-27/` | Immutable before-state manifest, source hashes, highlighting fixtures/replay and regression logs; later proof is kept separately. |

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

## Inline visualization ownership

- `components/visualize/`: registration lifecycle, streaming skeleton, sandboxed
  frame, private host bridge and source-file controls.
- `components/markdown/markdownPlugins.ts`, `markdownComponents.tsx` and
  `MarkdownMessage.tsx`: assistant directive parsing and finalized render context.
- `lib/visualize/`: pure directive parser, canonical path/fragment validation,
  immutable snapshots, installed-kit verification/fallback and widget state.
- `app/api/visualize/route.ts`, `app/api/visualize/[id]/route.ts`: registration
  and sandboxed document serving.
- `scripts/verify-visualize.ts`: parser, policy, snapshots, state and kit checks.

## Installed HTML app ownership

- `lib/installed-apps/`: schema, product-userData paths, atomic store,
  provider detector registry, provenance service, content-addressed snapshots,
  outside-Project/Home classification and immutable managed Project copies,
  external-asset vendoring, grants, private route auth, version-lineage
  suggestion, direct-LLM integration inspection, bounded AI icon generation,
  authoring guidance, the installed-app adapter/cache for the shared AG-UI
  gateway, and Cortex-owned runtime conversations. `conversation-id.ts` defines
  the client-safe read-only identity; `conversations.ts` persists app/provider/
  thread transcripts beneath the source Project's `llmInvoke` child plus bounded
  Electron-userData references. `miniapp-manifest.ts` validates the optional
  exact-field, command-free project manifest; `project-detector.ts` derives a
  simple/web/Electron/Tauri/ambiguous project and path-free public summary from
  the verified HTML/cwd; `runtime-decision.ts` keeps hosted default, existing
  native detection, Cortex suggestion and explicit message-bound user request
  as distinct pure states without starting native code.
  `hosted-project-graph.ts` owns bounded recursive HTML/CSS/ESM/Worker/static-
  asset discovery, exact include resolution, stable non-symlink reads and
  `/project/` reference rewriting while preserving the legacy flat snapshot hash.
- `lib/installed-apps/local-runtime/{project-source,package-contract,electron,
  inspect,types,service,workspace,dependencies,adapter-runtime,artifact}.ts`:
  deterministic bounded native-source manifest, generated/dependency/credential
  exclusions, shared Bun 1.3.14/root-entry/`cortex:build`/`cortex:run` contract,
  compiled Electron 45 recipe preflight and path-free Inspect
  summary; exact-hash trust/status and stable-read atomic managed workspace copy;
  exact-lock, script-free frozen Bun install; official checksum-bound Electron
  runtime/consent receipts; private isolated dev launch plan; local `.app`
  receipt/plan validation; native install receipt/status and two-phase runtime
  record completion. Only the hash-bound standard project build/run entries may
  execute after their native consent; no DMG, publish or Builder command runs.
- `lib/installed-apps/local-runtime/{tauri,tauri-dependencies,tauri-artifact,
  tauri-runtime}.ts`: Tauri v2
  config/Cargo/CLI/lock/capability/plugin/sidecar preflight, shared exact-runtime
  workspace trust, pinned Rust 1.92.0, isolated fixed Bun/Cargo fetch commands,
  owner-only dependency receipt, frontend snapshot/default window/icon policy,
  artifact/install receipt and exact native-run consent/launch plan.
- `electron/installed-app-tauri-artifact.js`: pinned Cargo-locked, app-only Tauri
  build owner with project-hook suppression, standard bounded `dist/` input,
  adapter icon/window inputs,
  identity/architecture/hash/signature readback and atomic rollback.
- `electron/installed-app-build-output.js`: shared `bun run cortex:build` owner;
  removes stale managed output, bounds regular `dist/index.html` and copies it
  without following symlinks.
- `electron/installed-app-icon.js`: the shared app icon drawing (SVG motifs and
  initials, rendered by AppKit on macOS);
  `lib/installed-apps/local-runtime/artifact-identity.ts` binds built bundles to
  name and icon, and `lib/builder/miniapps/icon.ts` writes the release icon.
- `electron/installed-app-local-artifact.js`: fixed macOS/Windows x64 local packager,
  source/build-output/dependency bounds, derived app/helper identity, icon,
  ad-hoc signing,
  architecture/hash inspection and atomic last-known-good rollback.
- `electron/installed-app-windows-files.js`: bounded link-free Windows runtime
  copying, x64 PE inspection and temporary short Bun build paths.
- `electron/installed-app-filesystem.js`: raw external disk I/O on packaged
  Windows, separate from ASAR-aware reads of Cortex's bundled bridge assets.
- `electron/installed-app-windows-processes.js`: executable-owner/PID/creation-time
  bound Windows process detection, activation and tree teardown.
- `electron/installed-app-native-runtime.js`: exact-owner native bundle
  verification, running-app detection and activation, process-tree stop,
  LaunchServices/Spotlight registration,
  bundle-identity launch, atomic install/update, receipt promotion,
  last-known-good rollback, self-repairing verified Open and uninstall.
- `electron/installed-app-native-broker.js`,
  `electron/installed-app-native-bridge.js` and
  `electron/installed-app-native-bootstrap.js`: exact source/artifact-bound
  private socket capability for host-only actions, fixed packaged-main bootstrap,
  UUID-owned Electron profile, local-first portable storage/top-frame IPC,
  Cortex focus and offline `host_unavailable` only for host actions. The bridge,
  bootstrap and storage runtime are copied into the verified artifact; no token,
  owner path or credential is persisted or exposed to renderer JavaScript.
- `electron/installed-app-dev-runner.js`: one app-ID-owned detached Electron or
  Tauri development process group, exact-run reuse, restart, tree Stop, run/PID/exit
  diagnostics, bounded redacted live plus owner-only file output and
  uninstall/controller cleanup. Renderer status/log tails are path-free.
- `@cortex/miniapp-cli-sdk` (source of truth: the standalone repository
  `github.com/thisiscortex/cortex-miniapp-sdk`, consumed here as the exact git tag
  pinned in `package.json` and installed at
  `node_modules/@cortex/miniapp-cli-sdk`; move the pin with
  `node scripts/bump-miniapp-cli-sdk.mjs vX.Y.Z`, never edit the installed copy):
  dependency-free standalone Mini App SDK. The
  process core and adapter registry own direct Codex/Claude/Muse Code/
  Antigravity/Grok/Kimi CLI discovery (Local LLM excluded), stdin/NDJSON or
  private prompt-file normalization, fixed authority, provider-native persistence/
  resume and process-tree policy;
  `sidecar.mjs` provides fixed Tauri/Electron stdio RPC; `browser.mjs` is the
  Node-free transport facade; `docs.html` is the self-contained human + coding-
  agent contract with embedded machine-readable JSON. It imports no Cortex runtime and calls no Cortex
  API; Codex resume can use the owner-only local held-writer handoff protocol.
  `electron/copy-assets.mjs` packages the manifest allowlist for registry-free
  project vendoring.
- `components/installed-apps/inspectSessionCandidates.ts` and
  `useMiniAppSession.ts`: bounded session-candidate inspection/retry and stable
  same-session project-bar selection across transcript refreshes;
  `lib/installed-apps/session-artifact.ts` invalidates candidate discovery when
  the transcript worker prepends older history.
- `lib/installed-apps/project-associations.ts`, `inspection-payload.ts` and
  `app/api/installed-apps/project/route.ts`: private atomic Project-to-entry
  persistence, cross-session cwd resolution, original-source reinspection and
  the shared path-free inspection projection. `native-setup-action.ts` drives
  the toolbar's actionable Install → Prepare → Dependencies → Build → Install
  sequence without bypassing Electron confirmations and maps detected runtime
  to the visible Web app / Electron app / Tauri app identity.
- `electron/installed-app-native-setup.js`: localized default-Cancel native
  setup confirmations, renderer option sanitizing, source-hash-bound chained
  consent, in-flight step joining, the cancellable build step tracker and
  failure-with-log messages. `lib/installed-apps/local-runtime/progress.ts`,
  `host-environment.ts` and `app/api/installed-apps/[id]/runtime/progress/`
  are the host side: dependency progress/cancel and Bun/Rust host checks
  folded into Inspect's `buildEligible`.
- `components/installed-apps/NativeStepProgressView.tsx` and
  `InstallAppError.tsx`: running-step output and failed-step log/Copy/Ask
  agent actions shared by the install dialog, project bar and apps popover.
- `app/api/miniapp-cli-sdk/docs/route.ts`: serves the bundled SDK's authoritative
  self-contained HTML reference from the Cortex Next.js origin; Browser Home
  pins this stable route ahead of ordinary top-site history.
- `scripts/verify-miniapp-cli-sdk.ts` (Cortex integration: exact-tag pin, docs
  route, copy-assets, held-thread marker agreement with
  `lib/engines/codex-held-thread-peers.ts`; it also runs the SDK's own tests) and
  the SDK repository's `scripts/verify-live.mjs`: package/boundary anchors plus
  explicit real provider-CLI probes (the default command exercises Codex and
  any of the six IDs can be selected after its own CLI login is current;
  `verify:miniapp-cli-sdk:session-live` additionally proves provider transcript,
  Cortex catalog visibility for Codex/Claude and same-ID resume).
- `electron/installed-app-portable-storage.js`: app-UUID-scoped JSON store,
  revision conflict/bounds/tamper policy, atomic persistence and exact uninstall
  cleanup. `installed-app-preload.js` turns callback transactions into one
  sender-bound batch IPC without exposing Node or a storage path.
- `electron/installed-app-main.js`, `electron/installed-app-store.js` and
  `electron/installed-app-preload.js`: sender-bound hosted multi-window registry,
  v2-manifest HTML document resolution, stable-name reuse, main/child focus,
  bounded close/list and the Node-free `window.cortexApp.windows` bridge.
- `electron/installed-app-background-preload.js`: restricted hidden-page bridge
  containing only callback/batch portable storage, app identity and self-stop.
  `installed-app-main.js` owns one captured-HTML background page/app, exact-path
  reuse/replacement and final-visible-window cleanup.
- `lib/engines/installed-app-conversations.ts`: projects `appconv:` sessions into
  ordinary provider project/read APIs while refusing Cortex-side turns.
- `components/session-workspace/sessionPageUrls.ts`: keeps `appconv:` sessions
  on the ordinary Cortex-owned reader instead of provider rollout workers.
- `app/api/installed-apps/`: authenticated inspect/list/install/update/grant/
  uninstall, `[id]/runtime` trust/workspace preparation, icon-generation and
  shared-AG-UI adapter routes. The renderer never
  supplies storage roots or grants itself authority.
- `components/installed-apps/`: transcript/visualize install action, inspection
  dialog, fixed-motif icon preview, version target selection, native bridge
  adapter and Settings management panel; source identity comes from `ChatShell`
  context. `components/session-workspace/installedAppSource.ts` resolves the
  adopted or provider-identified canonical session candidate independently of
  voice, while `providerPersistence.ts` rejects HTTP-level settings failures and
  gates Meta default reconciliation on readiness. The Settings row exposes
  **Open conversation** only after a runtime conversation was persisted.
- `electron/installed-app-main.js`: custom-protocol windows, sender-bound IPC,
  unforgeable native **Save & Install** confirmation, deep links,
  partition lifecycle and native cleanup.
- `electron/installed-app-store.js`, `installed-app-launchers.js`,
  `installed-app-privileges.js`, `installed-app-preload.js`: snapshot serving /
  CSP, platform launchers/icons plus macOS LaunchServices/Spotlight readback,
  level-2/3 capabilities and the grant-shaped
  artifact bridge.
- `lib/installed-apps/detectors/powershell-authoring.ts`,
  `exec-command-literal.ts` and `exec-command-file-map.ts`: bounded static literal
  PowerShell authoring, path normalization and observed Codex constant-command /
  literal file-map template evidence; no evaluation or renderer trust.
- `scripts/test-cli-executable.mjs`: verifier-only native Windows executable
  launcher for CLI fixtures, retaining stdin/stdout/stderr and exact argv;
  POSIX fixtures keep their existing shebang scripts.
- `scripts/verify-installed-apps.ts`, `electron/installed-app-icon.test.js` and
  `electron/installed-app-notification.test.js`:
  seven-provider detector fixtures, legacy and recursive-project snapshot/path/
  hash/grant/vendor/CSP, portable-storage persistence/revision/bounds/symlink/
  preload callback transactions, captured-document multi-window reuse/focus/
  close/limit and main-name/path refusal, hidden-background start/reuse/status/
  stop/path refusal and final-visible-window cleanup,
  same-session versioning, direct-key rejection, AI-icon rendering,
  preload/deep-link/cleanup, native notification acknowledgement and Unicode
  launcher-name regression gates.
- `scripts/verify-installed-miniapp-foundation.ts`: simple-first/no-manifest,
  web/Electron/Tauri/ambiguous detection, bounded monorepo roots, manifest
  schema/path/adapter refusal, and the two runtime expansion triggers.
- `scripts/verify-installed-miniapp-native-source.ts`: native source hash and
  exclusion stability, authored/lock/version/main readiness, credential-file
  exclusion plus downloaded/symlink/size fail-closed fixtures.
- `scripts/verify-installed-miniapp-workspace.ts`: exact private copy, no-script
  execution, idempotent reuse, stale trust, source-race cleanup, symlinked-root
  refusal and Electron-main-owned default-Cancel confirmation.
- `scripts/verify-installed-miniapp-native-install.ts` and
  `electron/installed-app-native-runtime.test.js`: renderer-ID-only/default-
  Cancel authority, LaunchServices environment/Spotlight identity, atomic swap,
  promoted-receipt/record rollback, verified Open/repair and exact-owner
  unregister/uninstall.
- `scripts/verify-installed-miniapp-native-bridge.ts` and
  `electron/installed-app-native-broker.test.js`: memory-only token/socket
  ownership, unsafe endpoint refusal, exact runtime binding, fixed bootstrap,
  UUID profile, local-first same-store portable transactions, dead-lock recovery,
  same-title isolation, pending storage, sandbox top-frame IPC, LLM/app/focus
  calls, no raw renderer transport and offline fallback.
- `scripts/verify-installed-miniapp-native-storage-live.cjs`: explicit macOS
  build/sign/install/cold-launch proof that hosted seed 7 becomes offline native
  8 then 9 under one UUID store/profile, followed by unregister/full cleanup.
- `scripts/verify-installed-miniapp-tauri-source.ts`: eligible Tauri v2 source,
  exact workspace copy, frozen Bun/Cargo dependency preparation, toolchain/env/
  receipt/coalescing boundaries and downloaded/missing-lock/v1/malformed/
  escaping-sidecar refusal.
- `scripts/verify-installed-app-windows-electron.cjs`: real Windows shell
  shortcut write/readback, AUMID/icon/argv, title/path edge cases and cleanup.

## Brain Editor ownership

- `components/perspectives/editor/BrainEditor.tsx`: feature dialog, profile actions,
  file navigation and unsaved-change choices; Manager launches the editor.
- `components/perspectives/editor/useBrainEditor.ts`: paged reads, revision-aware
  mutations, dirty buffer, conflicts and stale-load protection.
- `components/perspectives/editor/BrainEditorFilePane.tsx`: bounded source editing
  and existing safe Markdown preview.
- `components/perspectives/editor/BrainEditorRebuild.tsx`: explicit saved-source
  selection,20-source/180k budget and separate-artifact rebuild.
- `components/perspectives/editor/brain-editor.module.css`: scoped responsive
  editor styles using existing semantic theme tokens.
- `lib/perspectives/editor.ts`: logical file descriptors/read/save, with no
  client-controlled disk paths; `store.ts` owns source snapshots and mutation claims.
- `lib/perspectives/rebuild.ts`: exact-revision selected-source preparation shared
  by UI/MCP; `jobs.ts` owns the existing lifecycle and attributed prepared input.
- `app/api/perspectives/[id]/editor/route.ts`: trusted editor API. Brain MCP
  contracts/adapters remain in `lib/cortex-tools/` and `core-tools.mjs`.
- `tests/perspectives/brain-editor-{store,api-mcp,retrieval}-baseline.test.ts`,
  `brain-editor-ui-baseline.fixture.tsx`: stable regression/acceptance cases.
- `scripts/verify-brain-editor-ui-baseline.cjs`, `run-brain-editor-baseline.cjs`:
  mounted unit harness and immutable before/after snapshots under `plans/brain-editor/`.

### Realtime voice history ownership

- `lib/voice/history-{types,store,service,merge}.ts`: text DTO, private storage,
  protected routing and provenance-safe timeline/context projection.
- `app/api/voice/history/route.ts`: exact-session bounded history reads.
- `components/voice-history/{useSavedVoiceHistory,VoiceHistoryNotice,VoiceAvatar}.tsx`
  (hook is `.ts`) and `voice-avatar.module.css`: request fencing, notices and
  localized speaker badges. `VoiceTurnBubbles.tsx` and chat `MessageRow.tsx`
  reuse the badge for live/restored/provider-matched speech.
- `scripts/voice-tests/history-navigation{,-fixture}.ts` (fixture is `.tsx`):
  navigation, delayed response, lock and renderer-remount acceptance.
