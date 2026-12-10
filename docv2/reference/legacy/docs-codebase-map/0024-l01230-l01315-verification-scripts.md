## Verification scripts

| Script | Coverage |
|---|---|
| `bun run verify:product-platform` | Product resolver precedence, packaged profile baking contract, isolated state/userData/browser identity, active-product registry validation, preload collisions, and Electron extension lifecycle. |
| `scripts/verify-system-prompt-routing.ts` | Provider/system-prompt construction and routing. |
| `scripts/verify-openbot-ag-ui.ts`, `scripts/verify-openbot-appstore.ts` | Direct OpenBot AG-UI handler contract tests (auth-before-body, malformed/oversized input, text/tool chronology, cancellation, provider-error redaction) plus App Store/installer/dashboard/MCP structural coverage. |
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

| Feature | Owner |
| --- | --- |
| Messenger Core compatibility | `lib/messengers/runtime.ts` resolves installed entries/env and legacy PID identity; `lifecycle.ts` fences Start and drains groups before engine replacement/removal; `session-map.ts` owns atomic keyed mapping writes. |
| Messenger extraction verification | `scripts/verify-messenger-runtime.ts` delegates to app-owned `scripts/verify-appstore.ts` for artifact install/repair/rollback, browser and managed-worker qualification; `scripts/messenger-runtime-source.mjs` locates the external owner checkout for verification only. |

| Feature | Owner |
| --- | --- |
| AI Trader payload compatibility | `electron/ai-trader-package.js` verifies installed receipts/inventory; `electron/ai-trader-install-state.js` owns the retained native marker; `lib/ai-trader-package.ts` and `app/api/ai-trader/package/route.ts` install fixed-id payloads privately. |
| Native AI Trader App Store helper | `components/appstore/nativeAiTraderLifecycle.ts` owns the extracted native lifecycle action logic; existing panel supplies progress/state callbacks. |
| AI Trader payload verification source | `scripts/ai-trader-payload-source.mjs` locates the external owner checkout for verification only. The app-owned harness imports the real installer and runs isolated Electron smoke. |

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

