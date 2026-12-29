# W3I agent guide

## User-mandated Git branch policy

The user explicitly requires this policy for every future session and agent:

- Stay on the branch/HEAD already checked out. Never create, check out, switch,
  rename, or detach onto another branch/ref unless the user explicitly requests
  that branch operation.
- Do not create/switch worktrees, use another clone, or delegate a branch change
  to bypass this restriction. Pass the policy to every subagent.
- Do not change the repository's default branch without an explicit request.
  For an empty repo, do not invent/push a separate work branch that becomes its
  default on the first push.
- Requests to implement, fix, review, commit, push, or open a PR are not implicit
  authorization to create/switch branches. Naming a push target does not authorize
  checking it out.
- Branch naming conventions, skill instructions, isolation preferences, dirty
  worktrees and convenience are not exceptions. Preserve unrelated changes and
  work on the current branch. If a branch change is truly required, explain why
  and wait for the user's explicit request. Do not weaken this standing rule.

## Releases: read docs/RELEASE.md first

Before any release, build-for-distribution, tag or publish task (Cortex or
W3I, macOS or Windows), read `docs/RELEASE.md` in full and follow it step by
step: run `bun run release:preflight <tag>` and stop and ask the owner on any
FAIL (missing Sentry token, signing, `gh` auth, used tag) before a long build.
Never fall back to build-only unless the owner asked.

Release notes always describe the upcoming version, never the current Latest
release. Before editing `release-notes.json`, fetch tags and set its version to
the highest pushed `cortex-vX.Y.Z` tag plus one patch (`X.Y.(Z+1)`); do not infer
the version from `package.json` or reuse the highest pushed tag itself.

This file is the routing table for humans and coding agents working in this
repository. The code is the runtime source of truth. `docv2/` is the maintained,
feature-sized explanation of that code. The large files under `docs/` are a
legacy compatibility reference whose original bytes are losslessly split under
`docv2/reference/legacy/`; specialized release and new-app playbooks remain
active until they receive an equally focused replacement. Implementation plans
under `plans/` are historical/design context and may describe work that is
incomplete or has since changed.

## Branch identity invariant

`w3i-main` is the source branch for the separate W3I desktop application.
Its selected profile and packaged package name, Electron product name, bundle ID, browser state,
Crucix state, installers, artifacts, and updater channel must remain W3I-owned.
`main` is the Cortex application. A merge from `main` must never restore the
Cortex package identity or make either app read or migrate the other's state.
Historical `CORTEX_*` environment-variable and protocol names remain compatibility
interfaces; they are not product identity or permission to share state.
The source package retains the shared Cortex bootstrap baseline; the W3I
profile and release gates own the distribution identity.

## Start here

Before making a change:

1. Read `docv2/README.md` for the documentation map and product vocabulary.
2. Use the task table below to load the smallest relevant document set.
3. Read the named implementation files before editing. Large coordinator files
   such as `components/SessionsApp.tsx` and
   `electron/internal-browser-main.js` have many unrelated responsibilities;
   search for the feature's symbols instead of assuming the whole file is one
   subsystem. Before writing any new UI, read “Component structure and file
   budgets” below — new components do not go into those files.
4. Check `git status --short` and preserve user-owned changes and generated
   runtime state.
5. Update the relevant maintained docs in the same change as the code. See
   “Documentation is part of done” below.

## Acceptance order: real Cortex before verifier fixtures

For user-facing UI, provider-turn, Mini App, Builder, Electron or native-runtime
changes, test scripts are not the source of truth. After implementation and
before adding or changing a regression fixture:

1. launch the real Cortex development or packaged app through its normal entry;
2. use Computer Use to drive the actual visible UI;
3. for agent behavior, create/resume a real local Cortex chat with a real
   provider in a disposable project and send the natural-language user case;
4. verify the visible transcript/tool/artifact behavior and the resulting disk,
   process and persisted state directly;
5. fix every discrepancy found by that live run;
6. only then encode the observed real tool/event/UI shape in the automated
   verifier and rerun the broader regression matrix.

A fixture-only pass cannot qualify a feature or regression. If the real
provider/UI/native path is unavailable, report that acceptance gate as blocked
or unproven instead of substituting mocks. Never use the user's unfinished work
as the fixture; create an isolated disposable project/session.

## Task-to-document routing

| Working on | Read first | Main implementation locations | Minimum verification |
| --- | --- | --- | --- |
| New manifest App Store app, app AG-UI/provider bridge, or external app release | `docs/NEW_APP_PLAYBOOK.md`, `docs/NEW_APP_WALKTHROUGH.md`, `docs/NEW_APP_ICON.md`, `docv2/architecture/README.md`; finance apps also `docs/APPSTORE_FINANCE_APPS.md` | App-owned sibling repositories and hosted signed registry; shared contracts in `lib/appstore/ag-ui/`, `lib/appstore/host-bridge/`, `packages/app-sdk/` | App-owned real-engine checkout/archive/registry ladder, MCP and live provider/native proof, uninstall; `verify:appstore-ag-ui`, `verify:appstore-mcp-services` and `verify:appstore-install-log` for shared changes; live registry readback after publication |
| REA reverse-engineering App Store add-on or session MCP activation | `docv2/features/apps/rea.md`, `docv2/providers/context-contract.md`, `docv2/features/apps/manifest-runtime.md`, `docs/NEW_APP_PLAYBOOK.md` | Sibling `cortex-app-rea`, `lib/appstore/{manifest,engine/mcp}.ts`, `lib/rea.ts`, session settings/routes and `components/session-workspace/ReaToggle.tsx` | App-owned `verify:mcp` and `verify:appstore`; `bun run verify:appstore-session-mcp`; session settings/system prompts; typecheck/build; Computer Use toggle proof; real provider/native and packaged Electron proof remain separate |
| God's Eye View App Store app | `plans/gods-eye-view-appstore/README.md`, then the generic new-app documents above; load `ponytail` (full) and `i-have-adhd` for implementation/handoffs | Private app repo `thisiscortex/cortex-app-gods-eye-view`, pinned upstream `bilawalsidhu/gods-eye-view`, and hosted signed registry/listing | Windows is a required release platform; preserve the complete selected-pin MCP inventory and panel; any embedded agent must use the Cortex `llm:invoke`/AG-UI bridge rather than direct LLM credentials; run the app-owned checkout/archive/registry ladder and physical Windows Electron proof |
| Product behavior or feature discovery | `docv2/features/README.md`, `docv2/source/README.md` | Feature-specific files from the map | Reconcile docs with the actual call path |
| App architecture, runtime boundaries, packaged-vs-dev behavior | `docv2/architecture/README.md`, `docv2/architecture/state-ownership.md` | `app/`, `electron/main.js`, `lib/paths.ts`, `next.config.mjs` | `bunx tsc --noEmit`; build if bundling changes |
| Product identity, Cortex/W3I variants, extension seams, cross-branch integration, or release artifacts | `docv2/features/system/product-variants.md`, `docv2/architecture/README.md`, `docv2/architecture/state-ownership.md`, `docv2/verification/README.md` | `products/`, `lib/product/`, `electron/product-{profile,extensions}.js`, `electron-builder.config.cjs`, product workflows | `bun run verify:product-platform`; typecheck; build; packaged profile/artifact inspection |
| Messenger auto-reply sidecars (WhatsApp, Telegram) or their orphan protection | `docv2/features/apps/messenger-autoreply.md`, `docv2/architecture/trust-boundaries.md` | `thisiscortex/cortex-messenger-runtime` (worker source), `lib/messengers/`, `lib/bot-manager.ts`, `lib/telegram-bot-manager.ts`, `lib/telegram-config.ts`, `lib/sidecar-process.ts`, `app/api/bot/`, `app/api/telegram-bot/`, `components/messengers/`, `components/telegram/` | `bun run verify:telegram-autoreply`; `bun run verify:autoreply-guards`; `bun run verify:sidecar-lifecycle`; typecheck; `node --check` every touched sidecar file. Never treat a sidecar as stopped without checking for an orphaned process group; a secret must never reach a log, a release, or a support archive |
| Local agent sessions (Claude, Codex, Local, Antigravity, Grok, Kimi) | `docv2/providers/README.md`, `docv2/features/system/api-routes.md` | `lib/engines/`, provider runners/stores, `app/api/session/` | Typecheck, provider-specific verifier/smoke test, transcript reread |
| Encrypted chat lock, PIN/Touch ID unlock, project/session auto-lock or crash recovery | `plans/chat-lock/README.md`, `docv2/features/README.md`, `docv2/architecture/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md`, `docv2/providers/README.md`, `docv2/features/system/theme-and-layout.md` | `lib/chat-lock/`, `app/api/chat-lock/`, `electron/chat-lock-main.js`, `components/chat-lock/`, engine/catalog/session gates | `bun run verify:chat-lock`; typecheck; build; real seven-provider resume/reseal; signed packaged Touch ID and physical Windows recovery proof. Never mutate provider-global stores in v1. |
| Local Claude Desktop permission hook, controls, native observation or external Stop | `docv2/features/system/claude-desktop-bridge.md`, `docv2/providers/README.md`, `docv2/features/system/api-routes.md` | `lib/external-session/`, `app/api/external-session/`, `components/external-session/`, `electron/claude-desktop-hook-installer.js`, `electron/claude-desktop-bridge-*.js`, `native/claude-desktop-bridge/` | `verify:claude-desktop-bridge`; approvals/steering/runtime regressions; typecheck/build; physical proof of a hook-answered permission and Stop on a disposable `default`-mode Desktop session, and packaged native/hook-install context. Never use the user's unfinished task as an action fixture. |
| Session directory metadata, create/fork/continue/resume capture, or project Open with path resolution | `docv2/features/sessions/session-metadata.md`, `docv2/architecture/state-ownership.md`, `docv2/providers/README.md`, `docv2/features/system/api-routes.md` | `lib/session-metadata/`, `lib/engines/`, `app/api/projects/[slug]/route.ts`, `app/api/session/new/route.ts`, native Codex Realtime adoption/resume | `bun run verify:session-metadata`; fork source/service/stream regressions; Electron Open with and standalone-state-policy tests; typecheck; build. Windows path fixtures do not substitute for physical Explorer proof. |
| Provider CLI install, version checks, or updates | `docv2/providers/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md` | `lib/cli-update-manager.ts`, `app/api/cli-updates/`, `install.sh`, `install.ps1`, `components/CliUpdatesSection.tsx` | `bun run verify:cli-updates`; typecheck; shell/PowerShell syntax checks; managed and override smoke tests |
| Streaming, live transcript, chat composer, work/tool rendering | `docv2/providers/README.md`, `docv2/features/system/api-routes.md`, `HANDOFF.md` | `components/chat/`, `components/session-workspace/hooks/useLocalTurnRenderer.ts`, `components/SessionsApp.tsx`, session routes, transcript readers | `bunx tsc --noEmit`; `bun run verify:system-prompts`; relevant manual stream test |
| Inline visualize directives or frame bridge | `plans/codex-visualize-inline/README.md`, `docv2/features/system/theme-and-layout.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md` | `components/visualize/`, `lib/visualize/`, `app/api/visualize/` | `bun run verify:visualize`; chat Markdown regressions; typecheck/build; real sandbox/theme/carousel proof |
| Install as app for provider-authored HTML, installed artifact windows, grants, launchers, deep links or privileged app actions | `plans/install-as-app/README.md`, `docv2/features/README.md`, `docv2/architecture/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md`, `docv2/features/system/product-variants.md`, `docv2/features/system/theme-and-layout.md` | `lib/installed-apps/`, `app/api/installed-apps/`, `components/installed-apps/`, `electron/installed-app-*`, transcript HTML chips and `electron/main.js` composition | `bun run verify:installed-apps`; `verify:visualize`; `verify:file-preview`; Markdown tests; typecheck; `node --check` touched Electron; build; real macOS launcher/cold-open/permission/revoke/uninstall proof and physical Windows x64 shortcut/AUMID/process-cleanup proof before release. Never infer authored provenance from the renderer, grant level 3 to downloaded code, mix npm/pnpm/Yarn lockfiles into a native Mini App, or expose the host bearer to a preload. |
| Chat Markdown, tables/code, streaming text formatting, or transcript file links | `docv2/features/README.md`, `docv2/features/system/theme-and-layout.md`, `docv2/features/system/api-routes.md`, `docv2/source/README.md` | `packages/chat-markdown/` (pipeline; monorepo source of truth, subtree-split releases via `scripts/release-chat-markdown.sh`), `components/markdown/` (Cortex adapter), `components/format.tsx`, `components/chat/` | `bun run verify:chat-markdown`; `bun run verify:chat-markdown:surfaces` for popup/reasoning/sub-agent changes; `bun run verify:file-preview`; `bun run verify:session-transcript-renderer`; typecheck; build; use the mounted Electron benchmark for streaming performance changes |
| Live voice (local STT/TTS pipeline) | `docv2/features/README.md`, `plans/live-voice-v2/README.md`; offline TTS/model download/prompt also `plans/shared-voice-and-runtime-store/README.md`, `docv2/architecture/state-ownership.md`, `docv2/features/system/theme-and-layout.md` | `lib/voice/`, `lib/voice/model-gate.ts`, `lib/voice/pocket/`, `lib/voice/tts-lock.ts`, `components/voice-model-gate/`, `electron/voice-main.js`, `scripts/stt_daemon.py`, `scripts/tts_pocket.py`, `app/api/voice/`, `JarvisVoice*` in `ChatView.tsx` | `bun run verify:realtime-voice`; `bun run verify:voice-response-policy`; `bun run verify:voice-model-gate`; `bun run verify:voice-single-instance`; `bun run verify:voice-migration`; `bun run verify:voice-tts-idle`; typecheck; real microphone turn. Pocket is the only local TTS (Qwen3-TTS was measured and rejected: do not reintroduce it); never bundle the 219 MB Pocket model, never keep an installer archive after install, keep exactly one model copy, one Pocket daemon, one download and one prompt; `bun run verify:voice-migration` for the legacy cleanup. |
| Claude native voice on Jarvis calls, voice-provider default and fallback | `docv2/features/chat/realtime-voice.md` (Claude native voice) | `lib/voice/claude-native/`, `app/api/voice/claude/`, `components/chat/composer/useClaudeVoiceCall.ts`, `VoiceProviderPicker.tsx` | `bun run verify:claude-native-voice`; typecheck; real call on a Claude and a Codex chat |
| Codex realtime voice (speech-to-speech via app-server) | `plans/codex-realtime-voice/README.md`, `docv2/providers/README.md` | `lib/voice/codex-realtime-*.ts`, `app/api/voice/realtime/`, `lib/engines/codex-app-server.ts` | `bun run verify:codex-realtime-voice`; typecheck; manual matrix in that plan's `08-verification.md` |
| Local Business or Direct-number Call Concierge campaign, Places discovery, direct-target staging, authority, MCP route, Electron host/native protocol, Call Audio driver/release/packaging/doctor, or business-call Realtime guard | `plans/local-business-call-concierge/README.md`, `docv2/features/README.md`, `docv2/architecture/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md`, `docv2/providers/README.md` | `lib/local-concierge/`, `app/api/local-concierge/`, session routes, provider runners, `electron/local-concierge-*.js`, `native/macos-call-audio-{driver,doctor,helper}/`, `scripts/local-concierge-mcp/`, `lib/voice/codex-realtime-client.ts`, `app/api/voice/realtime/start/route.ts` | `bun run verify:local-concierge`; `bun run verify:local-concierge-mcp`; `bun run verify:local-concierge-native`; `bun run verify:local-concierge-call-audio`; typecheck; never treat a staged number, flag, fake adapter, BlackHole profile, source/release-policy pass, unsigned package, visible device, or matching receipt as proof of a signed production artifact or physical call |
| Session side chat (read-only fork panel, selection "Start a side chat") | `docv2/features/sessions/side-chat.md` | `lib/session-side-chat/`, `scripts/side-chat-guard/`, `app/api/session/[slug]/[sessionId]/side-chat/`, `components/session-side-chat/`, `lib/stores/slices/session-side-chat-slice.ts` | `bun run verify:session-side-chat`; `verify:selection-reply`; typecheck; real fork check that no transcript/rollout is written |
| Cross-provider session delegation (fan-out/wait/read/cancel) | `plans/session-delegation/README.md`, `docv2/features/README.md`, `docv2/providers/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md` | `lib/session-delegation/`, `app/api/session-delegation/mcp/`, `scripts/cortex-mcp/session-delegation-tools.mjs`, active-turn/approval/session-turn gates | `bun run verify:session-delegation`; `verify:cortex-mcp`; `verify:system-prompts`; typecheck; build; live Codex parent → Claude + Antigravity synthesis |
| Council / delegation shared child turns (lease, Stop, CLI-update guard, `council_run` idempotency, durable receipts, subagent Cortex access and its limits) | `plans/session-delegation/README.md`, `docv2/features/README.md`, `docv2/providers/README.md` | `lib/child-turn/`, `lib/council/`, `lib/cortex-tools/council.ts`, `lib/session-delegation/`, `lib/session-metadata/store.ts` | `bun run verify:child-turn`; `verify:council`; `verify:session-delegation`; `verify:cortex-core-tools`; `verify:cortex-mcp`; `verify:session-metadata`; typecheck |
| Conversation steering or Stop | `docv2/features/README.md`, `docv2/features/system/api-routes.md`, `plans/conversation-steering/README.md` | `lib/turn-control-registry.ts`, `lib/controlled-turn-runner.ts`, `lib/steering-api.ts`, provider runners, session routes, composer state | `bun run verify:steering`; typecheck |
| Approvals or Default/Plan/Full permission modes | `docv2/features/README.md`, `docv2/providers/README.md` | `lib/approval-registry.ts`, `lib/approvals.ts`, `scripts/permission-hook/`, provider runners, session routes, `ChatView.tsx` | Typecheck plus new/existing-session approval smoke test |
| Cortex self-debug context, session/App Install/Browser Use request tracking or independent error diagnosis | `docv2/features/system/self-debug.md` | `lib/self-debug/`, `lib/api-client.ts`, catalog/worker-page/install/browser routes and consumers, engine/MCP lifecycle jobs, `components/error-recovery/`, `components/appstore/AppStoreErrorBlock.tsx`, `components/FixableErrorBlock.tsx`, error-fix routes | `bun run verify:self-debug`; catalog/page, App Store engine/routes/lifecycle MCP, browser DOM/agent bridge/native and renderer regressions; system-prompts; typecheck/build. Fixtures do not qualify a paid provider diagnosis or physical Windows reproduction. |
| `/goal` behavior or automatic continuation | `docv2/features/README.md`, `docv2/providers/README.md` | `lib/goals.ts`, `lib/goal-loop.ts`, `lib/goal-evaluator.ts`, `lib/engines/codex-app-server.ts`, session routes | Typecheck; exercise set/status/pause/resume/clear and stop |
| Adding an LLM provider or conversation source | `docv2/providers/README.md`, `plans/conversation-import-all-sources/03-cross-provider-contract.md` | `lib/engines/types.ts`, `lib/ui-conversation-sources.ts`, `lib/conversation-project.ts`, `components/SessionsApp.tsx` | `bunx tsc --noEmit`; `bun run verify:conversation-project`; import round-trip for the new source |
| ChatGPT Web models for Codex (GPT x Codex App Store app) | `docv2/features/apps/gpt-x-codex.md`, `docv2/providers/codex.md`, `plans/chatgpt-web-app/README.md` | `lib/chatgpt-web-app/`, `runCodexTurn`/`compactContext` in `lib/engines/codex.ts`, `getSelectableAgentModelCatalog` in `lib/agent-models.ts`, sibling repo `thisiscortex/cortex-app-gpt-x-codex` | `bun run verify:chatgpt-web-app`; `bun run verify:appstore-artifact-source-auth`; typecheck; never expose `chatgpt-web/*` outside Cortex chats (AG-UI, App Store apps, AI Trader, CRM, council, voice) |
| Web conversations (Claude.ai, ChatGPT/Codex web, Gemini, Grok.com, Cowork) | `docv2/providers/README.md`, `docv2/features/system/api-routes.md`; ChatGPT **Lock chat** also `plans/web-chat-lock/README.md` | `lib/claude.ts`, `lib/codex-web.ts`, `lib/codex-locked-chats.ts`, `lib/gemini-web.ts`, `lib/grok-web-history.ts`, `lib/web-conversation-bridge.ts`, `lib/cowork.ts`, matching `app/api/` routes, `components/web-conversations/locked/`, `electron/web-conversation-main.js` | Typecheck; `bun run verify:web-conversations` for Gemini/Grok; `bun run verify:chatgpt-locked-chats` (+ `verify:chatgpt-locked-chats-e2e` with `CORTEX_E2E_URL`) for ChatGPT Lock chat (server-side account PIN, unrelated to the local `chat-lock`; the PIN must never be logged, stored or put in a URL); auth-required and relevant read/send smoke tests |
| Continue-in-CLI conversation import/archive | `docv2/features/README.md`, `docv2/providers/README.md`, `docv2/architecture/state-ownership.md`, `docv2/features/system/api-routes.md` | `lib/conversation-project.ts`, `lib/web-conversation-project.ts`, `lib/ui-conversation-sources.ts`, `app/api/conversation-projects/import/route.ts`, `components/session-workspace/conversationImport.ts`, `components/WebConversationPopup.tsx`, `ContinueInCliButton` in `SessionsApp.tsx` | `bun run verify:conversation-project`; test full/partial assets, redaction, unsafe target, generated project handoff |
| Internal browser navigation, context, diagnostics, recording, OAuth | `docv2/features/README.md`, `docv2/features/system/api-routes.md`, `HANDOFF.md` | `components/InternalBrowser.tsx`, `electron/internal-browser-main.js`, `electron/browser-preload.js`, `lib/internal-browser.ts`, `app/api/internal-browser/route.ts` | `node --check electron/internal-browser-main.js`; packaged bridge smoke test when native behavior changes |
| Mobile Emulator pane, iOS/Android selection, CoreSimulator or Android AVD lifecycle, frames, agent tools, Xcode/Gradle build/run, or emulator packaging | `plans/mobile-emulator/README.md`, `plans/ios-simulator/README.md`, `docv2/features/README.md`, `docv2/architecture/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md`, `docv2/features/system/theme-and-layout.md`, `docv2/providers/README.md` | `components/{mobile,ios,android}-emulator/`, `lib/{mobile,ios,android}-emulator/`, matching API routes and Cortex MCP tools, `electron/{ios-simulator,android-emulator}-*.js`, `electron/preload.js`, `electron/main.js` | iOS verifiers plus `bun run verify:android-emulator`; `verify:cortex-mcp`; typecheck/build; real macOS backend switching; physical Windows x64 WHPX/AVD/build/package proof. Never claim Android support from macOS fixtures or Windows ARM64. |
| Browser extensions or extension developer APIs | `docv2/features/README.md`, `docv2/features/system/api-routes.md`, relevant `plans/extension-v2/` note | `electron/internal-browser-main.js`, `electron/preload.js`, extension shims/preloads, `lib/browser-extensions.ts`, `InternalBrowser.tsx` | Node syntax check; install/reload/runtime/popup smoke test |
| Agent wallet or MetaMask flows | `docv2/features/README.md`, `docv2/features/system/api-routes.md`, `plans/agent-wallet/` | Wallet section of `electron/internal-browser-main.js`, extension runtime | Node syntax check; wallet harness and explicit approval/policy tests |
| DeskDive bundled computer-control backend (pin, build staging, runtime lookup) | `docv2/features/system/deskdive.md`, `docv2/features/README.md`, `docv2/architecture/state-ownership.md` | `addons/deskdive/`, `scripts/prepare-deskdive.mjs`, `scripts/deskdive-prepare-lib.mjs`, `electron/deskdive-{resolve,rpc,host,bridge}.js`, `fixtures/deskdive/`, `electron/computer-control-main.js` (routes), `electron/main.js` (host wiring), `electron/deskdive-{ipc,doctor}.js`, `components/computer-backend/`, `scripts/computer-mcp/deskdive-*.mjs`, `lib/computer-control.ts`, `lib/computer-backend.ts`, `electron-builder.config.cjs`, `scripts/build-macos-architectures.mjs`, `electron/copy-assets.mjs` | `bun run verify:deskdive`; `node scripts/verify-deskdive.mjs --live`; `node scripts/verify-deskdive-live.mjs` (real binary, hands off); `node --test electron/copy-assets-policy.test.js`; signed macOS build + `codesign --verify` + packaged `resolveDeskDive`; physical Windows proof before wiring `win-x64`. Never download it on use. |
| Computer control or action macros | `docv2/features/README.md`, `docv2/architecture/state-ownership.md`, `scripts/computer-mcp/README.md` | `lib/computer-control*.ts`, `lib/action-macro.ts`, `electron/computer-control-main.js`, `scripts/computer-mcp/`, macro HUD files | Computer MCP self-test; macro HUD smoke test; platform permission check |
| Chat HUD (`CORTEX_CHAT_HUD`, behind a flag) | `plans/cortex-chat-hud/README.md` (status line first — most of this feature's gates are not yet proven), `docv2/features/system/api-routes.md`, `docv2/features/README.md` | `lib/live-turn-broker.ts`, `lib/session-stream-events.ts`, `lib/session-stream-reducer.ts`, `lib/session-event-sink.ts`, `app/api/session/live-turn/route.ts`, `electron/chat-hud-*.js`, `components/chat-hud/`, `lib/chat-hud.ts` | `bun run verify:chat-hud`; `bun run verify:steering`; `bun run verify:system-prompts`; typecheck; `bun run build`. Screen-capture-exclusion and click-through changes additionally need a real display — this subsystem does not yet have independent, stable ownership, so re-check the plan's status line before treating a change as fully verified. |
| Desktop pet, floating companion, or global always-on-top pet behavior | `docv2/features/README.md`, `docv2/architecture/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md`, `docv2/features/system/theme-and-layout.md` | `electron/pet-main.js`, `electron/pet-preload.js`, `electron/desktop-overlay-arbitration.js`, `components/pets/`, `lib/pets/`, `public/pets/` | `bun run verify:pets`; typecheck; build; real-display multi-monitor/all-workspaces/click-through/capture smoke test |
| Git changes, baselines, diffs, undo, branch controls | `docv2/features/README.md`, `docv2/architecture/state-ownership.md` | `lib/git-review.ts`, `lib/chat-change-summary.ts`, `components/git-review/`, `app/api/git/` | Typecheck; dirty/untracked/rename/binary repo cases |
| Knowledge Graph, global search, or Obsidian | `docv2/features/README.md`, `docv2/architecture/state-ownership.md` | `lib/knowledge-graph/`, graph/search components, `app/api/knowledge-graph/`, `lib/obsidian-skills.ts`, `scripts/obsidian-skills/` | Typecheck; `bun run verify:obsidian-skills`; bootstrap/build/search/sync smoke test; verify vault notes |
| Settings › Storage (usage panel, Claude and Codex session cleanup, temp-folder cleanup, clear web cache) | `docv2/features/system/storage.md`, `plans/storage-management/README.md` | `lib/storage/`, `lib/session-delete.ts`, `app/api/storage/`, `components/settings/storage/`, `electron/storage-main.js` | `bun run verify:storage`; typecheck; `node --check` touched electron files; dev app with both themes. Cleanup deletes only Claude and Codex sessions (each provider's own token) and, for the Other group, temp entries matching `TEMP_NAME_PREFIXES` that the user owns; it takes no path from the request and re-checks activity/mtime at delete time |
| Low disk space warning, ENOSPC send failure message, or `/api/disk-space` | `docv2/features/system/runtime-warnings.md` | `lib/disk-space/`, `app/api/disk-space/`, `components/disk-warning/`, `disk-space:open-storage` in `electron/main.js`/`preload.js`, `lib/fixable-error.ts`, the catch in `components/chat/composer/ChatComposer.tsx` | `bun run verify:disk-warning`; `verify:composer-quota`; typecheck; `node --check` touched electron files; live dev app with `CORTEX_DISK_FREE_BYTES_OVERRIDE` (3 GiB, 500 MB) in both themes. Warning only: never block sending; never expose a path; override must stay dev-only |
| Offline banner, `network_unavailable` provider errors, or the chat's No internet connection card | `docv2/features/system/runtime-warnings.md` | `lib/network/network-unavailable.ts`, `codexProtocolError` in `lib/engines/codex-app-server.ts`, `components/network-status/`, the offline branch in `components/chat/ChatBody.tsx`, `lib/fixable-error.ts` | `bun run verify:network-status`; `verify:disk-warning`; typecheck; dev app with `navigator.onLine` overridden + `offline` event, in both themes. Never offer AI repair for it; keep 401/cancelled routing failures out of the classifier |
| macOS session folder access (Desktop/Documents/Downloads/iCloud/volumes), `folder_access_denied`, or `/api/folder-access` | `docv2/features/system/runtime-warnings.md` | `lib/folder-access/`, `app/api/folder-access/`, `components/folder-access/`, send preflight in both session routes, `open-files-and-folders-settings` in `electron/main.js`/`preload.js` | `bun run verify:folder-access`; typecheck; live dev app with `CORTEX_FOLDER_ACCESS_DENY_FILE`. Grants are per app (Cortex ≠ W3I): never cache or persist an access answer, and never offer AI repair for it |
| Usage, token cost, or quota dashboard | `docv2/features/README.md`, `docv2/architecture/state-ownership.md`, `plans/token-burn/README.md` | `lib/usage/`, `components/UsageView.tsx`, `app/api/usage/` | Typecheck; scanner spot-check and aggregation math audit |
| Brains, Brain Editor/clone, Brain MCP, library preferences or source builds | `plans/brain-mcp/README.md`, `plans/brain-editor/README.md` for editor/clone, `docv2/features/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md`, `docv2/providers/README.md` | `lib/perspectives/`, `lib/cortex-tools/brains.ts`, `components/perspectives/`, Brain API routes and `scripts/cortex-mcp/core-tools.mjs` | `verify:brain-mcp`; `verify:brain-mcp:ui`; perspectives/core-MCP/skills verifiers; typecheck/build; opt-in `verify:brain-mcp:live`. Keep exact session revisions and default immutability; fixture checks do not prove packaged/provider execution. |
| MCP servers, plugins, apps, or skills | `docv2/features/README.md`, `docv2/providers/README.md`, `docv2/features/system/api-routes.md` | `lib/mcp.ts`, `lib/skills.ts`, `lib/command-skills.ts`, `McpManagerModal.tsx`, `app/api/mcp/`, `app/api/skills/` | Typecheck; provider CLI list/add/remove/manage smoke test |
| Google Account, Gmail MCP or Auto-Reply | `plans/gmail-auto-reply/plan-v6-appstore-addon.md`, `plans/gmail-auto-reply/plan-v4-google-connect.md`, `docv2/features/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md` | `scripts/google-cloud-mcp/`, `components/google-account/`, `app/api/google-account/`, `lib/google-account/`, `lib/gmail-auto-reply/`, `components/gmail-auto-reply/`, `lib/appstore/host-bridge/gmail-auto-reply.ts`, add-on repo `thisiscortex/cortex-app-gmail-auto-reply`, Electron setup and credential host | `bun run verify:google-cloud-mcp`; `bun scripts/verify-google-cloud-relay.ts`; worker and vault tests; typecheck; use dedicated accounts for consent, send, revocation and seven-day qualification |
| CLI-Anything catalog, harness lifecycle, dynamic harness guides, or builder workflow | `plans/cli-anything-integration/README.md`, `docv2/features/README.md`, `docv2/architecture/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md`, `docv2/providers/README.md` | `lib/cli-anything/`, `app/api/cli-anything/`, `components/cli-anything/`, `scripts/cortex-mcp/cli-anything-tools.mjs`, `cortex-skills/cli-anything-builder/` | `bun run verify:cli-anything`; typecheck; `verify:cortex-skills`; `verify:cortex-mcp`; build; live pinned install only when network is intentional |
| Sites Hosting capability routing, static JSON source/archive workflow, or tool-call latency analysis | `docv2/features/apps/sites-hosting.md`, `docv2/providers/context-contract.md` | `lib/cortex-skills/`, `cortex-skills/sites-hosting/`, `scripts/sites/`, `scripts/analyze-tool-call-latency.mjs` | `bun run verify:sites-hosting`; `verify:cortex-skills`; `verify:cortex-capability-context`; `verify:system-prompts`; typecheck; build/copy inspection for packaged assets. Live Sites latency/publication requires a separate real connector run. |
| ChatGPT Dots (always-on ChatGPT agent: bubble, messenger panel, `dot_message` notifications) | `docv2/features/apps/chatgpt-dots.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md`, `plans/dots-codex-findings.md` | `lib/dots/`, `app/api/dots/`, `components/dots/`, `dot_message` in `lib/session-completion-feed.ts`, `electron/task-notification-main.js`, `electron/task-notification-preferences-main.js`, `dots:open` in `electron/main.js`/`preload.js` | `bun run verify:dots`; `bun run verify:session-system-notifications`; typecheck; a live dot reply raising a notification in the dev app. Never send to a dot on the user's behalf without their words; the API is private, so failures must hide the bubble rather than break the workspace. |
| Codex Remote Control (Codex CLI daemon paired with the ChatGPT app) | `docv2/features/system/remote-control.md`, `docv2/providers/codex.md` | `lib/codex-remote-control/`, `daemonClientForThread` in `lib/engines/codex-app-server.ts`, `app/api/codex-remote-control/`, `components/codex-remote-control/` | `bun run verify:codex-remote-control`; typecheck; live pairing with the ChatGPT app. Never log or persist pairing codes. |
| Claude Remote Control (`claude remote-control` sidecar for claude.ai/code) | `docv2/features/system/remote-control.md`, `docv2/providers/claude.md` | `lib/claude-remote-control/` (`session-manager.ts` per-session switch, `manager.ts` folder server), `lib/node-pty-runtime.ts`, `app/api/claude-remote-control/`, the Remote Control branch in `app/api/session/[slug]/[sessionId]/route.ts`, `components/claude-remote-control/`, `SessionHeader.tsx`, `instrumentation.ts` | `bun run verify:claude-remote-control`; typecheck; live check that the status reaches Connected and the machine is listed on claude.ai/code. Never answer the CLI's consent/trust questions on the user's behalf. |
| WhatsApp bot or Cortex Reflex | `docv2/features/README.md`, `docv2/architecture/state-ownership.md` | external messenger worker source, `subscriber/`, managers and API routes, `components/BotControl.tsx` | `node --check` changed JS; provider and disabled-state tests |
| Account email discovery, `/api/track`, hosted registration, or privacy/egress | `docv2/architecture/state-ownership.md`, `docv2/features/system/api-routes.md`, `docv2/features/README.md` | `app/api/track/route.ts`, `lib/subscriber-manager.ts`, account refresh effects in `SessionsApp.tsx` | Verify logged-in/logged-out providers, destination/fields, startup failure isolation, and user-facing disclosure |
| CallBot MCP (Cortex chats operating the CallBot app) | `docv2/features/apps/callbot-mcp.md` | `lib/callbot-mcp.ts`, `scripts/callbot-mcp/`, `installedAppMcpSpecs` in `lib/appstore/engine/mcp.ts`; `desktop/control-server.js` in the CallBot repository | typecheck; `node --check scripts/callbot-mcp/server.mjs`; live status/settings calls against a CallBot dev run with a disposable `--user-data-dir`; never place a call as a test |
| CallBot sidebar tab (call history and transcripts) | `docv2/features/apps/callbot-sessions.md` | `lib/callbot-sessions.ts`, `app/api/callbot/sessions/route.ts`, `components/callbot/` | Typecheck; real call logs in the running app |
| App Store, AI Trader payload, Callbot, OpenMontage, Crucix, Cortex Builder, bundled add-ons, or updater | `docv2/features/README.md`, `docv2/architecture/README.md` | `lib/appstore.ts`, installers, `app/api/appstore/`, `lib/crucix-*`, `lib/cortex-builder-installer.ts`, `electron/crucix-main.js`, `addons/`, update files, store UI; AI Trader owner repo `thisiscortex/cortex-app-ai-trader` and `electron/ai-trader-package.js` | Typecheck; focused product verifier; install state/error/progress polling tests; packaged asset check for bundled products |
| Comp AI CRM App Store product, dedicated window, OAuth onboarding, LLM bridge, overlay, runtime, or MCP | `docv2/features/README.md`, `docv2/architecture/README.md`, `docv2/providers/README.md`, `docv2/features/system/api-routes.md`, `docv2/architecture/state-ownership.md` | `lib/comp-crm/`, `app/api/appstore/crm*/`, `scripts/comp-crm/`, `scripts/crm-mcp/`, `electron/comp-crm-main.js`, `electron/crm-oauth-capture.js`, provider runners, CRM controls in `SessionsApp.tsx` | `bun run verify:comp-crm`; `bun run verify:comp-crm-window`; production overlay build when changed; Internal Browser/Postiz/extension and AI Trader inference regressions; typecheck; packaged asset check; macOS lifecycle/product-login/OAuth auto-create and capture-existing smoke test |
| Adding or restructuring any React component | “Component structure and file budgets” below, `docv2/source/README.md` | New file under `components/<feature>/`, co-located `<feature>.module.css` | `bunx tsc --noEmit`; feature verifier; real-runtime check for any extracted effect |
| UI colors, light/dark mode, typography, spacing, or responsive behavior | `docv2/features/system/theme-and-layout.md` | `app/globals.css`, `app/layout.tsx`, theme state in `SessionsApp.tsx`, `QuickTerminal.tsx`, graph colors | Check both themes, all font scales, reduced motion, narrow window |
| Electron shell, menus, terminal, IPC, or native overlays | `docv2/architecture/README.md`, `docv2/features/system/api-routes.md` | `electron/main.js`, `electron/preload.js`, `electron/terminal-main.js`, `components/NativeViewOcclusion.tsx` | Node syntax check; dev and packaged smoke test |
| Installers, packaging, signing, or release workflows | `docs/RELEASE.md`, `docv2/verification/README.md`, `docv2/architecture/README.md`; install footprint/uninstall also `docv2/architecture/state-ownership.md` | `install.*`, `uninstall.*`, `setup.*`, `release-macos-local.sh`, `release-windows-local.ps1`, `release/`, `scripts/release-candidate.mjs`, `scripts/build-macos-architectures.mjs`, `electron/copy-assets.mjs`, `electron/after-pack.js`, `package.json`, `.github/workflows/` | `bun run verify:release-candidate`; `bun run verify:uninstall` for installer/uninstall changes; `bun run verify:windows-local-release` on Windows; build target, packaged launch, artifact/content verification |
| W3I Dopamine Mobile link (pair with the Dopamine phone app by QR, send test/live signals to the community signal webhook, camera lease) | `docs/FEATURES.md` (W3I Dopamine Mobile link), `docs/DATA_AND_STATE.md`, `docs/INTERFACES.md`, `docs/PRODUCT_VARIANTS.md`; mobile contract in the Dopamine app repo plan `plans/w3i-dopamine-automation.md` | `lib/dopamine-mobile-link/` (incl. `mcp.ts`), `app/api/dopamine-mobile-link/` (incl. `mcp/`), `scripts/cortex-mcp/dopamine-link-tools.mjs`, `components/dopamine-mobile-link/`, `electron/dopamine-mobile-link-main.js`, `electron/camera-capture-lease.js`, `electron/main-media-permission-policy.js`, `products/w3i/` | `bun run verify:dopamine-mobile-link`; `bun run verify:product-platform`; typecheck; the secret pairing file must stay 0600 and never reach a log or an API response. A real-camera scan against a physical phone is separate proof |
| W3I AutoHedge App Store app (Solana spot trading, wallet signer, mandate gates, Jupiter/RPC, its AG-UI gateway) | `docs/APPSTORE_FINANCE_APPS.md`, `docs/NEW_APP_PLAYBOOK.md`, `plans/w3i-autohedge/README.md` | The sibling `w3i-autohedge` repository; core is unchanged apart from these docs. Shared contracts in `lib/appstore/ag-ui/`, `packages/app-sdk/` | App-owned `bun run verify:appstore` (imports core's real manifest validator/install engine), `verify:broker`, `verify:session`. Never treat a paper fill, a passing harness, or a screenshot as evidence of a real trade — the live gate is a user-authorized funded mainnet trade reconciled against Jupiter and Solana RPC |
| Releasing a Cortex or W3I version (tag, build, publish, recover) | `docs/RELEASE.md` | `release-macos-local.sh`, `release-windows-local.ps1`, `release/windows-local-common.ps1`, `scripts/release-candidate.mjs`, `scripts/release-preflight.mjs` | `bun run release:preflight <tag>` passes (§1); Latest shows all nine assets (§7) and the `releases/latest/download/` links resolve (§8) |
| Pointer context (what the mouse pointed at when a message was sent; `pointer_context` tool) | `docv2/features/browser/pointer-context.md`, `plans/pointer-context/README.md`, `plans/pointer-context/01-implementation-plan.md` | `native/pointer-context/`, `electron/pointer-context-{main,policy}.js`, `/api/pointer-context` on the computer-control bridge, `lib/pointer-context/`, `app/api/pointer-context/route.ts`, `app/api/builder/pointer-context/route.ts`, `scripts/cortex-mcp/pointer-context-tools.mjs` (also served by `cortex_builder`), `components/pointer-context/`, `developRunOwnsPid` in `lib/builder/develop-run.ts` | `bun run verify:pointer-context`; `verify:cortex-mcp`; `verify:cortex-builder-mcp`; `verify:session-settings`; typecheck; build; real macOS Builder dev-run E2E. Never capture without a tool call, never more than the one window, never open System Settings for it. |
| Cortex Builder add-on, its release flow, or its MCP | `docv2/architecture/README.md`, `docv2/architecture/state-ownership.md`, `docv2/features/system/api-routes.md`, `docv2/verification/README.md` | `lib/builder/`, `app/api/builder/`, `components/cortex-builder/`, `lib/cortex-builder-mcp.ts`, `scripts/cortex-builder-mcp/server.mjs`, `lib/cortex-develop-source.ts` | `bun run verify:builder-appstore`; `bun run verify:builder-release-recovery`; `bun run verify:cortex-builder-mcp`; `bun run verify:builder-windows-cloud`; `bun run verify:builder-macos-cloud`; `bun run verify:builder-actions-usage`; `bun run verify:builder-app-submission`; `bun run verify:builder-app-branding`; `bun run verify:electron-dev-branded-app`; `bun run verify:builder-develop-run`; typecheck; App Store install + overlay publish smoke test on Apple Silicon |
| API route addition/change | `docv2/features/system/api-routes.md`, `docv2/source/README.md` | Matching `app/api/**/route.ts` and backing `lib/` module | Typecheck; status/error/method/stream contract test |
| Sentry/error reporting, capture policy, consent/queue, health observation or source maps | `docv2/features/system/observability.md`, `docv2/architecture/README.md`, `docv2/architecture/state-ownership.md`, `docv2/verification/README.md` | `electron/observability/`, `lib/observability/`, `components/observability/`, instrumentation entrypoints, `scripts/observability/` | `verify:observability`; `verify:observability:electron`; `verify:appstore-app-reporting` for App Store app reporting; typecheck/build; privacy envelope and opt-out/relaunch proof; physical packaged/platform and live symbolication evidence separately |
| Persistent state, filesystem paths, secrets, or caches | `docv2/architecture/state-ownership.md` | `lib/paths.ts`, owning subsystem, `.gitignore`, installer state setup | Migration/backward-compatibility and clean-install check |

## Build a task context packet

Before editing, be able to state these six facts. They are the minimum context
another agent needs to continue the task safely:

1. **Runtime:** web-only Next, Electron development, packaged Electron, sidecar,
   or external provider process.
2. **Source/provider:** local `EngineKind`, Claude.ai, ChatGPT, Cowork, or a
   feature with no conversation source.
3. **Call path:** renderer action -> route/IPC -> domain module -> external
   process/store -> readback/reconciliation.
4. **State owner:** provider-owned files, Cortex state root, Electron `userData`,
   extension root, imported user project, or renderer `localStorage`.
5. **Trust boundary:** user input, page/extension data, filesystem path, hosted
   service, CLI output, credential, wallet, or approval-gated operation.
6. **Proof:** focused verifier plus the real runtime path and the maintained docs
   that must change.

If any fact is unknown, search the owning symbol/route before changing a large
coordinator file. A passing typecheck cannot substitute for missing runtime or
state-owner evidence.

## Cross-cutting invariants

- `EngineKind` is the canonical seven-provider union: `claude`, `codex`,
  `meta`, `local`, `antigravity`, `grok`, and `kimi`. Meta is feature-gated and
  has an isolated Codex harness home; do not introduce a separate provider
  string union without a strong reason.
- “Local providers” and “web sources” are different concepts. Claude.ai,
  ChatGPT/Codex web, and Cowork do not implement the `Engine` interface.
- Every UI conversation source must declare its `continueInCli` decision in
  `lib/ui-conversation-sources.ts`. Archiving a conversation into a local
  project and handing it to a CLI agent is a baseline source capability; a
  source that cannot support it must record an explicit reason instead of being
  silently omitted.
- New and existing local sessions share one NDJSON event protocol. Changes to
  an event normally require coordinated updates to both session routes and the
  stream consumer in `SessionsApp.tsx` and the chat feature hooks.
- A client disconnect is not automatically a user Stop. Stop, steering, and
  provider process cleanup have separate semantics.
- Browser runtime memory is hidden context, not user-visible transcript text.
  Preserve the strip/wrap boundary in `lib/browser-memory.ts`.
- Provider-specific behavior belongs in a total `Record<...>` or a named
  predicate, never an inline `provider === 'x' || provider === 'y'` chain.
- Computer control and Obsidian are per-session opt-ins. Do not silently turn
  them into global provider configuration.
- The Knowledge Graph's Obsidian vault is its persisted source of truth.
- Upstream code keeps its author's license: never delete or edit the license
  file of a copied, adapted or pinned source. Register new vendored sources in
  the separate private `thisiscortex/license-guard` repo, which checks this on a
  schedule.
- Generated/runtime directories and credentials must remain untracked. Consult
  `docv2/architecture/state-ownership.md` and `.gitignore` before adding files.
- The internal browser has two implementations: the Electron native controller
  in packaged/desktop use and the Next/lib fallback. Native-only behavior must
  fail clearly or degrade intentionally outside Electron.
- Preserve chronological event order in completed assistant turns. Commentary,
  thinking, tool calls, changes, and final answers must not be regrouped in a
  way that changes the work sequence.

## Component structure and file budgets

The renderer has drifted into a small number of very large coordinator files.
`components/SessionsApp.tsx` is currently ~8,000 lines and still holds several top-level
component definitions plus a large root hook graph — down from
~21,900 lines / 56 components / 405 `useState` / 161 `useEffect` after a Phase 1
extraction pass moved 27 self-contained components into
`components/provider-onboarding/`, `components/local-llm/`,
`components/git-review/`, `components/appstore/modals/`, and
`components/web-conversations/`, and a Phase 2 ownership-only pass moved
`AppStorePanel` and `BotControl` into their own files. Phase 1 also moved the
`installedProducts` slice of root state into the shared Zustand store below.
Later mechanical passes moved workspace leaf components and pure renderer
helpers into `components/session-workspace/`.
`ChatView.tsx` is now a four-line compatibility export for `components/chat/`.
The chat split moved its runtime into `ChatShell.tsx` (~620 lines), `ChatBody.tsx`
and feature parts; `chat/composer/ChatComposer.tsx` still holds ~3,350 lines.
Treat those owning files as the implementation, and keep new UI in separate
feature files rather than growing the wrapper or the remaining coordinators.

**Still deferred** (each its own task): internal decomposition of
`components/appstore/AppStorePanel.tsx` (~2,300 lines) and
`components/BotControl.tsx` (~1,100 lines), `components/chat/composer/ChatComposer.tsx`
(~3,350 lines), plus `ProjectGroup`, the remaining
top-level components, and the root `SessionsApp()` function itself — its remaining
`useState`/`useEffect` are mostly single-consumer and belong with the
coordinator until a future pass finds real multi-site fan-out worth its own
store slice (see below), not a mass migration.

### Rules for new code

- **One component per file, named after the file.** Do not add a new top-level
  `function SomePanel()` inside `SessionsApp.tsx`, `ChatView.tsx`, or
  `InternalBrowser.tsx`. New UI goes in its own file.
- **Size budget.** A new component file should be under ~300 lines. If it passes
  ~500, split it in the same change — that is the signal, not a later cleanup.
- **Feature folder, not a flat file.** A feature with more than one component
  gets `components/<feature>/`: a shell/entry component, its parts, and its
  hooks. Follow `components/chat-hud/` as the reference layout
  (`ChatHudShell.tsx` plus `useChatHudBandState.ts`, `useLiveTurnObserver.ts`,
  and siblings). `components/local-concierge/`, `components/cortex-builder/`,
  `components/accountant/`, and `components/pets/` use the same shape.
- **Hooks own state and effects.** A component holding more than ~8 `useState`
  or ~5 `useEffect` is a container that has absorbed logic: extract
  `use<Feature>State.ts` / `use<Feature>Sync.ts` next to it. `useSessionStream.ts`
  and `useConversationSearch.ts` are the existing precedent.
- **Layer the component tree.** Keep four distinct levels and do not skip them:
  1. *Primitive* — presentational, no fetching, no session/global state, props in
     and callbacks out. Reusable across features.
  2. *Composite* — arranges primitives, owns only local UI state (open, hovered,
     selected tab).
  3. *Feature panel* — owns the feature's data fetching, API routes, and NDJSON
     stream subscription for one subsystem.
  4. *Coordinator* — routing, layout, and cross-feature wiring only.
  Data fetching and `app/api/` calls belong at level 3. A primitive that calls
  `fetch` is misplaced.
- **Styles are co-located.** New feature styles go in a
  `<feature>.module.css` next to the component, as
  `app/sweet-wallet-dashboard/sweet-wallet-dashboard.module.css` does. Do not
  append to `app/globals.css` (~20,900 lines) for feature-local styles; reserve
  it for shared tokens and cross-cutting theme rules. Both themes and the font
  scales still apply — see `docv2/features/system/theme-and-layout.md`.
- **Registries over positional lists.** When a feature must be registered with
  shared code, add it to a named record or array keyed by id, never as another
  positional parameter in a growing argument list. Positional registration
  makes every new sibling feature conflict with every other one.

### Rules when touching existing large files

- Do not open a drive-by rewrite of `SessionsApp.tsx`. A refactor of the whole
  coordinator is its own task with its own verification.
- Apply the boy-scout rule at section granularity instead: when your change
  needs substantive edits to one self-contained block inside a coordinator file
  (a panel, a modal, a chunk of related effects), move that block into its own
  file or hook as part of the change, then edit it there. Report the extraction
  in the change summary so reviewers can separate the move from the edit.
- Keep the extraction mechanical and behavior-preserving: move the symbol, fix
  imports, do not rename or restructure it in the same commit. Use `rename` from
  the GitNexus tooling rather than find-and-replace, and run `impact` on the
  symbol before moving it.
- Purely additive glue in a coordinator (one import, one element, one entry in a
  registry) is fine and does not require an extraction.

### State: shared store vs local state vs props

`lib/stores/app-store.ts` is the one shared Zustand store for the whole app,
composed of slices under `lib/stores/slices/`. `installed-products-slice.ts`
is the first slice, replacing a piece of root state that ~20 unrelated call
sites across `SessionsApp.tsx` and `AppStorePanel` all read.

- State read or written from **three or more unrelated places** (not just
  "passed to one child component") belongs in a slice added to the shared
  `useAppStore`. Add a slice file under `lib/stores/slices/` and spread it
  into `AppStore`/`useAppStore` in `lib/stores/app-store.ts` — never call
  Zustand's `create()` a second time. One store, many slices, so every future
  migration is a file addition, not a new pattern to review.
- Everything else — a modal's open/closed flag, a hovered index, anything one
  component and its direct children care about — stays local `useState`.
  Reaching for the store by default is the over-engineering trap; the bar is
  demonstrated fan-out, not "might be reused later."
- A component extracted out of `SessionsApp.tsx` that still needs a
  root-owned value with real fan-out reads it from the store directly
  (`useAppStore((s) => s.x)`) instead of receiving it as a prop threaded
  through the coordinator — that prop-threading is exactly the coupling the
  store exists to remove.

### Verification

`bunx tsc --noEmit` plus the feature's own verifier. An extraction additionally
needs the moved surface exercised in the real runtime — a typecheck does not
prove that a moved effect still subscribes, cleans up, or fires in the same
order.

## Documentation is part of done

Every code change must include a documentation impact check. Before declaring a
task complete:

1. Identify the affected maintained docs using this table.
2. Update them in the same patch when behavior, architecture, interfaces,
   persisted state, supported providers, theme tokens, setup, verification, or
   ownership changed.
3. If no prose update is needed, verify that existing statements are still
   true. “No doc impact” is acceptable only for an internal refactor that does
   not change any documented contract or file ownership.
4. Add new feature routes/files to `docv2/source/README.md`; add or change API/IPC
   contracts in `docv2/features/system/api-routes.md`; add user-visible capability changes to
   `docv2/features/README.md`; update `docv2/features/system/theme-and-layout.md` for visual-system changes; update
   this file when the best reading route changes.
5. Do not use a `plans/` document as the only update for shipped behavior.
   Promote stable facts into the owning `docv2/` feature/provider file.

Pull requests and agent handoffs should state which docs changed, or why the
change had no documentation impact. See `CONTRIBUTING.md` for the full checklist.

## Running the development app as an agent

Launch and shutdown semantics are documented in `docv2/verification/README.md` (“Full
desktop mode”). These rules come from real incidents with agent-run sessions.

- **Never run `scripts/electron-dev.js` inside a tool call's terminal.** A tool
  session's terminal goes away when the call or session ends. Start the launcher
  in its own session, output to a file, stdin closed, with an installed Node
  22.12+ (do not change the global Node default):

  ```bash
  PATH="<node-22-bin>:$PATH" python3 -c 'import os,sys; os.setsid(); os.execvp(sys.argv[1], sys.argv[1:])' \
    node scripts/electron-dev.js > "<scratch>/cortex-dev.log" 2>&1 < /dev/null &
  ```

  `nohup` is **not** enough: the launcher handles `SIGHUP` (it shuts the tree
  down instead of orphaning it), and a Node signal listener overrides `nohup`'s
  ignore. Without its own session, the app stops when the launching terminal
  closes.
- **Why this matters:** an app launched from a tool call once lost its terminal.
  The launcher exited, Next and Electron kept running orphaned (parent PID 1)
  with a dead stdout/stderr, and Next looped EPIPE → `uncaughtException` →
  `console.error`, source-mapping every error. The server pinned a CPU, grew its
  heap past 7 GB and stopped answering. Both halves are guarded now, but a
  launcher tied to a dying terminal still takes the app down with it.
- **Stopping:** `kill -TERM <launcher pid>` and wait. Shutdown currently takes
  the full 150 s grace because Electron main does not exit on `SIGTERM`; the
  launcher then force-kills the group. Stop only Cortex's own tree — processes
  under `claude-sessions/node_modules/electron/dist` and the `next-server` under
  that launcher — never the Codex or Claude desktop apps. Afterwards confirm no
  orphans (parent PID 1) remain and the launch's development port is free (the first
  free port in the product's range: Cortex 31000, W3I 33000; or your explicit `PORT`).
- **Do not stop or restart a dev app another agent or the user started** without
  the user's go-ahead.
- **Diagnosing a slow or hung dev server:**
  - Read `.next/cortex-dev-errors.jsonl` first. `EPIPE` records mean the
    server's stdout/stderr lost their reader.
  - `lsof -a -p <next-server pid> -d 1,2` shows where its output goes; a pipe
    whose launcher is gone means an orphaned tree.
  - For a CPU profile, `kill -USR1 <pid>` opens the inspector on
    `127.0.0.1:9229`; use CDP `Profiler.start`/`stop`. Do this only when the
    process writes to a file — the inspector announces itself on stderr. Close it
    afterwards (`require('inspector').close()` via `Runtime.evaluate`).
  - Development RSS is not a leak signal: V8 collects lazily and RSS swings by
    gigabytes. Force a collection (`HeapProfiler.collectGarbage`) and compare
    `heapUsed` over time before calling anything a leak.

## Releasing Cortex (macOS + Windows)

Before any release step, read `docs/RELEASE.md` in full; it is the runbook
(pre-flight, commands, build-only vs full, traps, W3I, recovery, reporting).
Invariants: finish the pre-flight and ask the owner about anything missing
(Sentry token, signing, Windows access) before a long build; never fall back to
build-only (`CORTEX_BUILD_ONLY=1`, `-BuildOnly`) unless the owner asked; push the
tag first, then run macOS and Windows at the same time; never move, reuse or
retry a released tag (take the next version); never publish or edit the draft
release candidate by hand; a release is done only when Latest has both
platforms and both installers.

## Working in a checkout shared with other agents

Other agents, including Codex sessions, work in this same checkout and leave
uncommitted work behind.

- Never stash, reset, discard, or commit another agent's uncommitted work.
  Commit only your own hunks. When a file mixes both, stage an index blob made of
  `HEAD` plus your hunks (`git hash-object -w`, then
  `git update-index --cacheinfo`), leaving the working tree untouched.
- Run the relevant tests against exactly what will be committed — export the
  index with `git checkout-index -a --prefix=<tmp>/` — so the commit does not
  silently depend on someone else's uncommitted code.

## Non-obvious traps

- `lib/session-transcripts/codex-parser.ts` and `page-contract.ts` are bundled
  into `scripts/session-transcripts/generated/` behind a source-SHA manifest, and
  the transcript worker imports the generated copies. After editing either, run
  `bun run build:session-transcript-parser`; otherwise the worker keeps running
  the old code and the host rejects the stale manifest.
- The full-parser cross-check is opt-in through
  `CORTEX_TRANSCRIPT_PARSER_ORACLE=1`. The parser-correctness verifiers set it;
  the interactive app deliberately does not.
- `verify:session-fork-parity` and `verify:session-fork-source-adapters` fork
  the user's real sessions and fail with `source_active` whenever one of them has
  an active turn. That is not a regression signal while a session is running.
- Module-level state is duplicated per Next route bundle — fifteen copies of the
  Codex parsed-rollout cache were observed in one dev server. Anything that must
  be a single process-wide instance belongs on `globalThis.__cortex…`, as the
  existing registries do.

## Verification baseline

Use the smallest checks that cover the risk, then expand for cross-cutting or
packaging changes:

```bash
bunx tsc --noEmit
git diff --check
bun run build
```

Available focused checks are listed in `docv2/verification/README.md`. `npm run lint`
currently maps to `next lint`, which is not a reliable baseline for this Next.js
version; do not cite it as verification unless the script is repaired.

<!-- GENERATED: archmap instructions; DO NOT EDIT MANUALLY -->

## Architecture maps (archmap)

Build an interactive architecture map of this codebase with `archmap`.

When asked to map, diagram or explain the structure of this repo, or to show
which modules a change touched, read `archmap/PROMPT.md` and follow it. Do not
improvise a diagram: `archmap/cli.mjs verify` is what makes the map trustworthy,
and it rejects any file, symbol or relationship that is not in the parsed index.

<!-- END GENERATED: archmap instructions -->

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **Cortex-AI** (70102 symbols, 169169 relationships, 926 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact analysis before editing.** Use `impact({target: "symbolName", direction: "upstream"})` (MCP) or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .` (CLI fallback); report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- **MUST warn the user** if impact analysis returns HIGH or CRITICAL risk before proceeding with edits.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- When exploring unfamiliar code, use `query({search_query: "concept"})` to find execution flows instead of grepping. It returns process-grouped results ranked by relevance.
- When you need full context on a specific symbol — callers, callees, which execution flows it participates in — use `context({name: "symbolName"})`.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/Cortex-AI/context` | Codebase overview, check index freshness |
| `gitnexus://repo/Cortex-AI/clusters` | All functional areas |
| `gitnexus://repo/Cortex-AI/processes` | All execution flows |
| `gitnexus://repo/Cortex-AI/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->
