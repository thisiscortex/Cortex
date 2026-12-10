# Generated verification matrix

Source: `768008cafb120814cb1c2af9bd3af285a997b20c`. Generated: 2026-12-10T10:19:41.525Z.

Package verifiers tracked: 474. Passed: 384. Failed: 84. Timed out: 6. Not run after merge: 0.

Isolated arm64 app build: **passed** at `6505ebef7477b01ce8e9b4e3a89b34e33321b553`; local ad-hoc signature verification, launch, Mach-O, bundle budget and packaged realtime voice passed. Not notarized.

## Non-passing groups

### assertion-or-contract-drift (59)

- `verify:accountant-session-ui` — AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
- `verify:ai-trader-page-bridge` — error: script "verify:ai-trader-page-bridge" exited with code 1
- `verify:android-emulator` — AssertionError: View menu and header must retain explicit Mobile Emulator toggles
- `verify:app-update` — AssertionError: missing updater invariant: Remove-Item -LiteralPath $resolvedInstallDir -Recurse -Force
- `verify:appstore-installed-evidence` — AssertionError: capforge reports a size
- `verify:appstore-lifecycle-mcp:electron` — AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
- `verify:appstore-platform-isolation` — AssertionError [ERR_ASSERTION]: idle: macOS shutdown must match HEAD
- `verify:builder-appstore` — actual: "'use client';\n\n// The Cortex Builder add-on's only UI: a full-screen overlay inside the Cortex\n// window. It replaces the standalone Builder app's guided Release flow; the\n// Develop tab is gone because Cortex itself is the development surface — the\n// workspace card on the rail hands the checkout to Cortex's own conversations\n// and terminal. Inside each step, icons and values lead and explanations sit\n// behind ⓘ tips.\n//\n// The wording is deliberately plain (\"Small update\"
- `verify:chat-popup` — TypeError: Cannot read properties of null (reading 'querySelectorAll')
- `verify:cli-anything:live` — "message": "CLI-Anything operation failed.",
- `verify:codex-session-paths` — AssertionError [ERR_ASSERTION]: {"error":"ENOENT: no such file or directory, lstat '<repo>/scripts/session-transcripts/generated/codex-parser.manifest.json'","code":"page_worker_unavailable"}
- `verify:cortex-builder-fullflow` — error: script "verify:cortex-builder-fullflow" exited with code 1
- `verify:electron-dev-fast-smoke` — Error: electron:dev exited before http://127.0.0.1:63331/api/subscriber was ready: [electron:dev:fast] Reusing the existing production renderer; run electron:dev:fast:rebuild after source changes.
- `verify:electron-dev-smoke` — Error: electron:dev exited before http://127.0.0.1:63354/api/subscriber was ready: Built parser artifact 67fb8a2ed63444ceafa1cc4e16c634a0aa7b826ebd0486dd44bd28ac755c4d35 and page contract 9a15ed26a71f745fcc8161f64a8981b45f075e9726951b536a1ee68968eff19f.
- `verify:gitnexus-package` — GitNexus 1.8 must require Cortex App API 1.3.
- `verify:intel-mac` — AssertionError: strict lifecycle schema still precedes platform restrictions
- `verify:jarvis-session-read:live` — error: Usage: bun scripts/verify-jarvis-session-read-live.ts <codex-session-id>
- `verify:local-concierge` — AssertionError: the global renderer feed discovers only the process-local connected automatic call with its exact owner
- `verify:local-concierge-call-audio` — AssertionError: destroy must mute input before peer teardown
- `verify:local-concierge-call-audio-packaged` — AssertionError [ERR_ASSERTION]: generic dist must remain unchanged
- `verify:local-concierge-mcp` — AssertionError: lib/codex-harness-capabilities.ts is missing Local Concierge provider/packaging anchor: localConciergeMcpSpawnSpec(input.concierge)
- `verify:macro-hud:packaged` — Error: Missing packaged standalone file: <repo>/.cortex-run/isolated-builds/cortex-isolated-test-20261209T094343Z-arm64/Cortex Isolated Test.app/Contents/Resources/standalone/scripts/verify-macro-hud-smoke.mjs
- `verify:messenger-runtime` — error: WhatsApp auto-reply files are missing. Update or reinstall Cortex.
- `verify:meta-engine` — AssertionError: Meta must receive the turn-bound CRM MCP bridge
- `verify:meta-model-api-proxy` — AssertionError: Expected values to be strictly equal:
- `verify:miniapp-native-storage:live` — Error: Local Electron artifact build plan is invalid.
- `verify:muse-code-subscription` — SessionTranscriptPageServiceError: ENOENT: no such file or directory, lstat '<repo>/scripts/session-transcripts/generated/codex-parser.manifest.json'
- `verify:openbot-appstore` — error: the OpenBot card must offer the Docker panel, not just Postiz
- `verify:openbot-live` — error: OpenBot is not installed. Install it from the App Store first.
- `verify:perspectives:defaults:distinctiveness` — AiTraderInferenceError: Failed to authenticate: OAuth session expired and could not be refreshed
- `verify:perspectives:defaults:live` — "error": "Failed to authenticate: OAuth session expired and could not be refreshed"
- `verify:perspectives:identity` — AiTraderInferenceError: Failed to authenticate: OAuth session expired and could not be refreshed
- `verify:perspectives:live-calibration` — AssertionError: Build the Neil Patel Perspective before running live calibration.
- `verify:pets` — AssertionError: desktop pet settings is missing: <DesktopPetSection />
- `verify:postiz-appstore` — error: renderer must show Grab values only for explicitly supported provider groups
- `verify:product-platform` — actual: '#!/usr/bin/env node\n\nimport fs from \'node:fs\';\nimport os from \'node:os\';\nimport path from \'node:path\';\nimport { execFileSync, spawnSync } from \'node:child_process\';\nimport { createRequire } from \'node:module\';\n\nconst require = createRequire(import.meta.url);\nconst plist = require(\'plist\');\nconst { signAsync } = require(\'@electron/osx-sign\');\nconst { MAC_STATIC_RESOURCE_SIGN_IGNORE } = require(\'../electron/native-arch-policy.js\');\nconst { resolveProductProfile
- `verify:read-aloud:live` — error: script "verify:read-aloud:live" exited with code 1
- `verify:realtime-voice` — AssertionError: app/api/internal-browser/route.ts is missing "Automatic voice API-key setup requires the Cortex desktop browser."
- `verify:session-catalog-electron-mount` — AssertionError: Electron catalog verification requires Node 22; set CORTEX_NODE22_BIN when it is not first on PATH.
- `verify:session-catalog-electron-mount:matrix` — AssertionError: Electron catalog verification requires Node 22; set CORTEX_NODE22_BIN when it is not first on PATH.
- `verify:session-catalog-electron-mount:no-cache` — stderr: "85 | })}\\n`, { mode: 0o600 });\n86 | \n87 | const port = 3237;\n88 | const node22 = process.env.CORTEX_NODE22_BIN\n89 |   || execFileSync('node', ['-p', 'process.execPath'], { encoding: 'utf8' }).trim();\n90 | assert.equal(execFileSync(node22, ['-p', 'process.versions.node.split(\".\")[0]'], { encoding: 'utf8' }).trim(), '22',\n            ^\nAssertionError: Electron catalog verification requires Node 22; set CORTEX_NODE22_BIN when it is not first on PATH.\n\n'24' !== '22'\n\n generate
- `verify:session-catalog-freshness` — Error: spawn <home>/.local/bin/node ENOENT
- `verify:session-catalog-relaunch` — AssertionError [ERR_ASSERTION]: Standalone server is missing at <repo>/.next/standalone/server.js
- `verify:session-fork-live-meta` — AssertionError: Enable Meta only for this test process.
- `verify:session-handoff` — error: Could not read inherited history.
- `verify:session-http-matrix` — error: Rollout trace positive control did not observe the cold parser path
- `verify:session-http-matrix:full` — error: Rollout trace positive control did not observe the cold parser path
- `verify:session-reattach-live` — error: Electron renderer verifier process timed out.
- `verify:session-runtime-approval` — Error: approval deadline exceeded: 1510
- `verify:session-sidebar-activity` — TypeError: Cannot read properties of null (reading 'querySelectorAll')
- `verify:session-transcript-parser` — AssertionError: the current legacy reader no longer reproduces the frozen S05.A0 output
- `verify:session-transcript-renderer:visible` — TypeError: Cannot read properties of null (reading 'querySelectorAll')
- `verify:session-turn-gate` — actual: "You are a relay. Do not use file, shell, or network capabilities and do not\nperform work yourself in this conversation.\nStart the requested work directly. Do not repeat, paraphrase, or restate the user's request as an acknowledgement or announce what you intend to do.\nFor an actionable request, invoke the task or tool silently before producing any speech. Do not give a spoken acknowledgement, preview, or progress preamble before delegation.\nDo not say generic filler such as \"On it\
- `verify:session-two-codex-live` — [Error: Could not find a production build in the '.next' directory. Try building your app with 'next build' before starting the production server. https://nextjs.org/docs/messages/production-start-no-build-id]
- `verify:sidebar-folders-and-notifications` — AssertionError: app/api/session/[slug]/[sessionId]/route.ts must report reconciliation status
- `verify:subagent-transcripts` — actual: "'use client';\n\nimport NotificationSettingsSection from './task-notifications/NotificationSettingsSection';\nimport KeepAwakeSettingsSection from './keep-awake/KeepAwakeSettingsSection';\nimport PromptSuggestionsSettingsSection from './prompt-suggestions/PromptSuggestionsSettingsSection';\nimport ErrorReportingSettings from './observability/ErrorReportingSettings';\nimport RemoteControlSettingsSection from './claude-remote-control/RemoteControlSettingsSection';\nimport CodexRemoteContr
- `verify:support-bundle` — AssertionError [ERR_ASSERTION]: Required support asset missing: scripts/session-transcripts/generated/verify-worker-host.mjs
- `verify:voice-live-release` — AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
- `verify:voice-windows-install:live` — AssertionError [ERR_ASSERTION]: This live installer gate requires Windows

### ui-or-process-timeout (10)

- `verify:antigravity-mcp-menu` — TimeoutError: waitForFunction: Timeout 10000ms exceeded.
- `verify:browser-e2e` — error: script "verify:browser-e2e" exited with code 1
- `verify:claude-auth-ui` — error: script "verify:claude-auth-ui" exited with code 1
- `verify:composer-quota` — TimeoutError: waitForFunction: Timeout 30000ms exceeded.
- `verify:git-review:last-turn` — TimeoutError: waitForFunction: Timeout 20000ms exceeded.
- `verify:self-debug` — error: script "verify:self-debug" exited with code 1
- `verify:session-transcript-renderer` — AssertionError: Timed out waiting for the mounted renderer harness. Logs: Electron Security Warning (Insecure Content-Security-Policy) This renderer process has either no Content Security
- `verify:session-ux-electron` — actual: "Error: Timed out waiting for composer textarea\n    at waitFor (<repo>/scripts/session-ux-electron-main.cjs:22:9)\n    at async mount (<repo>/scripts/session-ux-electron-main.cjs:119:3)\n    at async <repo>/scripts/session-ux-electron-main.cjs:247:16",
- `verify:voice-input-ownership` — TimeoutError: waitForFunction: Timeout 30000ms exceeded.
- `verify:voice-unclipped-playback` — TimeoutError: waitForFunction: Timeout 30000ms exceeded.

### timeout (6)

- `verify:appstore-app-approval` — error: script "verify:appstore-app-approval" was terminated by signal SIGTERM (Polite quit request)
- `verify:appstore-dev-install` — Error: uninstall failed: Cannot verify whether "control" is active.
- `verify:appstore-registry` — Error: Registry uninstall removes the managed app root.
- `verify:integrated-titlebar` — error: script "verify:integrated-titlebar" exited with code 1
- `verify:session-fork-recovery:soak` — error: script "verify:session-fork-recovery:soak" was terminated by signal SIGTERM (Polite quit request)
- `verify:session-interaction-performance` — error: script "verify:session-interaction-performance" was terminated by signal SIGTERM (Polite quit request)

### missing-external-checkout (4)

- `verify:fast-mode` — actual: "import fs from 'fs';\nimport os from 'os';\nimport path from 'path';\nimport { spawn, execFile, execFileSync } from 'child_process';\nimport {\n  cwdToSlug,\n  cwdForClaudeProject,\n  findSlugForSession,\n  invalidateProjectsCache,\n  listProjects,\n  readCliSession,\n  resolveSessionPath,\n  slugToCwd,\n} from '@/lib/sessions';\nimport { AI_TRADER_PRODUCT_ID, OPENBOT_PRODUCT_ID, OPENMONTAGE_PRODUCT_ID, POSTIZ_PRODUCT_ID, SKOOL_PRODUCT_ID } from '@/lib/appstore';\nimport { aiTraderMcpSp
- `verify:gitnexus-fullflow-live` — FULL FLOW FAILED: Set CORTEX_APP_SOURCE_GITNEXUS to the app checkout.
- `verify:openbot-fullflow-live` — FULL FLOW FAILED: Set CORTEX_APP_SOURCE_OPENBOT to the app checkout.
- `verify:openbot-package` — error: script "verify:openbot-package" exited with code 1

### missing-platform-tool (4)

- `verify:python-qualification` — /bin/bash: powershell: command not found
- `verify:windows-installer` — /bin/bash: pwsh: command not found
- `verify:windows-installer-native` — /bin/bash: pwsh: command not found
- `verify:windows-local-release` — /bin/bash: pwsh: command not found

### requires-running-dev-server (3)

- `verify:chatgpt-locked-chats-e2e` — error: script "verify:chatgpt-locked-chats-e2e" exited with code 1
- `verify:error-fix` — error: script "verify:error-fix" exited with code 1
- `verify:web-conversation-popups` — error: script "verify:web-conversation-popups" exited with code 1

### missing-script (2)

- `verify:appstore-stage-runtime-deps` — error: Module not found "scripts/verify-appstore-stage-runtime-deps.ts"
- `verify:main-merge-readiness` — Error: Cannot find module '<repo>/scripts/verify-main-merge-readiness.mjs'

### live-prerequisite (1)

- `verify:session-fork-live-secondary` — error: Grok Build is not signed in. Sign in with your Grok account, then try again.

### external-catalog-drift (1)

- `verify:skill-catalog-apps` — Error: anthropic-skills: manifest is missing

## Complete script ledger

| Script | Status | Category |
| --- | --- | --- |
| `verify:accountant` | passed | hermetic |
| `verify:accountant-multi-account` | passed | hermetic |
| `verify:accountant-session-ui` | failed | hermetic |
| `verify:agent-model-discovery` | passed | hermetic |
| `verify:ai-trader` | passed | hermetic |
| `verify:ai-trader-inference` | passed | hermetic |
| `verify:ai-trader-page-bridge` | failed | hermetic |
| `verify:ai-trader-platform-isolation` | passed | hermetic |
| `verify:android-emulator` | failed | hermetic |
| `verify:antigravity-mcp-menu` | failed | hermetic |
| `verify:antigravity-quota` | passed | hermetic |
| `verify:antigravity-readiness` | passed | hermetic |
| `verify:app-uninstall` | passed | hermetic |
| `verify:app-update` | failed | hermetic |
| `verify:approvals` | passed | hermetic |
| `verify:appstore-adapter-error` | passed | hermetic |
| `verify:appstore-ag-ui` | passed | hermetic |
| `verify:appstore-api-version` | passed | hermetic |
| `verify:appstore-app-approval` | timeout | hermetic |
| `verify:appstore-app-reporting` | passed | hermetic |
| `verify:appstore-app-size` | passed | hermetic |
| `verify:appstore-approvals` | passed | hermetic |
| `verify:appstore-artifact-source-auth` | passed | hermetic |
| `verify:appstore-artifact-strategy` | passed | hermetic |
| `verify:appstore-core` | passed | hermetic |
| `verify:appstore-dev-install` | timeout | hermetic |
| `verify:appstore-docker-autostart` | passed | hermetic |
| `verify:appstore-docker-start` | passed | hermetic |
| `verify:appstore-engine` | passed | hermetic |
| `verify:appstore-ffmpeg-runtime` | passed | hermetic |
| `verify:appstore-git-strategy` | passed | hermetic |
| `verify:appstore-host-bridge` | passed | hermetic |
| `verify:appstore-host-socket-path` | passed | hermetic |
| `verify:appstore-install-log` | passed | hermetic |
| `verify:appstore-installed-evidence` | failed | hermetic |
| `verify:appstore-legacy-uninstall-noop` | passed | hermetic |
| `verify:appstore-license` | passed | hermetic |
| `verify:appstore-lifecycle` | passed | hermetic |
| `verify:appstore-lifecycle-mcp` | passed | hermetic |
| `verify:appstore-lifecycle-mcp:electron` | failed | artifact |
| `verify:appstore-mcp-reporting-runtime` | passed | hermetic |
| `verify:appstore-mcp-runtime` | passed | hermetic |
| `verify:appstore-mcp-services` | passed | hermetic |
| `verify:appstore-node-runtime` | passed | hermetic |
| `verify:appstore-npm-strategy` | passed | hermetic |
| `verify:appstore-on-demand` | passed | hermetic |
| `verify:appstore-platform-isolation` | failed | hermetic |
| `verify:appstore-purchase-restore` | passed | hermetic |
| `verify:appstore-python-runtime` | passed | hermetic |
| `verify:appstore-registry` | timeout | hermetic |
| `verify:appstore-registry-mcp` | passed | hermetic |
| `verify:appstore-release-track` | passed | hermetic |
| `verify:appstore-routes` | passed | hermetic |
| `verify:appstore-runtime-singleflight` | passed | hermetic |
| `verify:appstore-sdk-package` | passed | hermetic |
| `verify:appstore-session-binding` | passed | hermetic |
| `verify:appstore-session-mcp` | passed | hermetic |
| `verify:appstore-site-bridge` | passed | hermetic |
| `verify:appstore-stage-runtime-deps` | failed | hermetic |
| `verify:appstore-uv-runtime` | passed | hermetic |
| `verify:archive-cleanup` | passed | hermetic |
| `verify:artifact-download` | passed | hermetic |
| `verify:audit-shared-libs` | passed | hermetic |
| `verify:autoreply-guards` | passed | hermetic |
| `verify:background-tasks` | passed | hermetic |
| `verify:brain-history` | passed | hermetic |
| `verify:brain-history:ui` | passed | hermetic |
| `verify:brain-mcp` | passed | hermetic |
| `verify:brain-mcp:live` | passed | live |
| `verify:brain-mcp:ui` | passed | hermetic |
| `verify:browser-e2e` | failed | live |
| `verify:browser-extensions` | passed | hermetic |
| `verify:build-isolated-test` | passed | hermetic |
| `verify:builder-actions-usage` | passed | hermetic |
| `verify:builder-app-branding` | passed | hermetic |
| `verify:builder-app-submission` | passed | hermetic |
| `verify:builder-appstore` | failed | hermetic |
| `verify:builder-develop-run` | passed | hermetic |
| `verify:builder-fork-flow` | passed | hermetic |
| `verify:builder-gh` | passed | hermetic |
| `verify:builder-macos-cloud` | passed | hermetic |
| `verify:builder-miniapp-package` | passed | hermetic |
| `verify:builder-miniapp-store` | passed | hermetic |
| `verify:builder-product-channel` | passed | hermetic |
| `verify:builder-release-driver` | passed | hermetic |
| `verify:builder-release-recovery` | passed | hermetic |
| `verify:builder-windows-cloud` | passed | hermetic |
| `verify:bundle-budget` | passed | artifact-explicit |
| `verify:call-assistant` | passed | hermetic |
| `verify:callbot-release` | passed | artifact |
| `verify:callbot-updates` | passed | hermetic |
| `verify:caveman-appstore` | passed | hermetic |
| `verify:chat-hud` | passed | hermetic |
| `verify:chat-lock` | passed | hermetic |
| `verify:chat-markdown` | passed | hermetic |
| `verify:chat-markdown:surfaces` | passed | hermetic |
| `verify:chat-popup` | failed | hermetic |
| `verify:chat-work-ui` | passed | hermetic |
| `verify:chatgpt-locked-chats` | passed | hermetic |
| `verify:chatgpt-locked-chats-e2e` | failed | live |
| `verify:chatgpt-web-app` | passed | hermetic |
| `verify:child-turn` | passed | hermetic |
| `verify:chrome-devtools-mcp` | passed | hermetic |
| `verify:cinematic-filter` | passed | hermetic |
| `verify:claude-auth-diagnostics` | passed | hermetic |
| `verify:claude-auth-ui` | failed | hermetic |
| `verify:claude-automations` | passed | hermetic |
| `verify:claude-cli-login` | passed | hermetic |
| `verify:claude-cli-login:native` | passed | hermetic |
| `verify:claude-cli-login:ui` | passed | hermetic |
| `verify:claude-desktop-bridge` | passed | hermetic |
| `verify:claude-held-sessions` | passed | hermetic |
| `verify:claude-login-refresh` | passed | hermetic |
| `verify:claude-oauth` | passed | hermetic |
| `verify:claude-remote-control` | passed | hermetic |
| `verify:claude-session-leases` | passed | hermetic |
| `verify:claude-thinking-stream` | passed | hermetic |
| `verify:claude-turn-auth-gate` | passed | hermetic |
| `verify:cli-anything` | passed | hermetic |
| `verify:cli-anything:live` | failed | live |
| `verify:cli-auth-status` | passed | hermetic |
| `verify:cli-updates` | passed | hermetic |
| `verify:clipboard` | passed | hermetic |
| `verify:codex-app-automations` | passed | hermetic |
| `verify:codex-app-server-lifecycle` | passed | hermetic |
| `verify:codex-app-server-retries` | passed | hermetic |
| `verify:codex-async-question` | passed | hermetic |
| `verify:codex-held-thread-peers` | passed | hermetic |
| `verify:codex-history-segments` | passed | hermetic |
| `verify:codex-realtime-voice` | passed | hermetic |
| `verify:codex-remote-control` | passed | hermetic |
| `verify:codex-rollout-cache` | passed | hermetic |
| `verify:codex-session-leases` | passed | hermetic |
| `verify:codex-session-paths` | failed | hermetic |
| `verify:codex-title` | passed | hermetic |
| `verify:comp-crm` | passed | hermetic |
| `verify:comp-crm-window` | passed | hermetic |
| `verify:comp-crm:build` | passed | hermetic |
| `verify:composer-drafts` | passed | hermetic |
| `verify:composer-quota` | failed | hermetic |
| `verify:computer-use-contract` | passed | hermetic |
| `verify:computer-use-preview` | passed | hermetic |
| `verify:context-compaction` | passed | hermetic |
| `verify:conversation-graph-cache` | passed | hermetic |
| `verify:conversation-mcp` | passed | hermetic |
| `verify:conversation-project` | passed | hermetic |
| `verify:cortex-builder-fullflow` | failed | live |
| `verify:cortex-builder-mcp` | passed | hermetic |
| `verify:cortex-builder-source-clean-live` | passed | live |
| `verify:cortex-capability-context` | passed | hermetic |
| `verify:cortex-core-tools` | passed | hermetic |
| `verify:cortex-mcp` | passed | hermetic |
| `verify:cortex-skills` | passed | hermetic |
| `verify:cortex-skills-e2e` | passed | live |
| `verify:council` | passed | hermetic |
| `verify:crucix-appstore` | passed | hermetic |
| `verify:cua-driver-embedded-live` | passed | live |
| `verify:cua-driver-installer` | passed | hermetic |
| `verify:cua-driver-live` | passed | live |
| `verify:cua-driver-mcp` | passed | hermetic |
| `verify:cua-driver-packaging` | passed | artifact |
| `verify:cua-driver-service` | passed | hermetic |
| `verify:cua-driver-tools` | passed | hermetic |
| `verify:cua-driver-windows-e2e` | passed | live |
| `verify:cua-driver-zip` | passed | hermetic |
| `verify:dependency-locks` | passed | hermetic |
| `verify:disk-warning` | passed | hermetic |
| `verify:docs-v2` | passed | hermetic |
| `verify:dopamine-appstore` | passed | hermetic |
| `verify:dots` | passed | hermetic |
| `verify:electron-dev-branded-app` | passed | hermetic |
| `verify:electron-dev-fast-smoke` | failed | hermetic |
| `verify:electron-dev-smoke` | failed | hermetic |
| `verify:electron-launcher` | passed | hermetic |
| `verify:error-fix` | failed | hermetic |
| `verify:external-codex-live` | passed | live |
| `verify:fast-mode` | failed | hermetic |
| `verify:file-preview` | passed | hermetic |
| `verify:file-viewer` | passed | hermetic |
| `verify:folder-access` | passed | hermetic |
| `verify:folder-delete` | passed | hermetic |
| `verify:git-review` | passed | hermetic |
| `verify:git-review:last-turn` | failed | hermetic |
| `verify:git-review:layout` | passed | hermetic |
| `verify:gitnexus-fullflow-live` | failed | live |
| `verify:gitnexus-package` | failed | hermetic |
| `verify:global-search-folder` | passed | hermetic |
| `verify:global-search-highlight` | passed | hermetic |
| `verify:google-cloud-mcp` | passed | hermetic |
| `verify:header-tools-menu` | passed | hermetic |
| `verify:heuristic-extraction` | passed | hermetic |
| `verify:injected-messages` | passed | hermetic |
| `verify:installed-apps` | passed | hermetic |
| `verify:installed-apps:electron` | passed | artifact |
| `verify:installed-apps:windows` | passed | hermetic |
| `verify:integrated-titlebar` | timeout | interactive |
| `verify:intel-mac` | failed | hermetic |
| `verify:internal-browser-agent-bridge` | passed | hermetic |
| `verify:internal-browser-agent-bridge:electron` | passed | artifact |
| `verify:internal-browser-devtools` | passed | hermetic |
| `verify:internal-browser-dom-targeting` | passed | hermetic |
| `verify:internal-browser-injection` | passed | hermetic |
| `verify:internal-browser-intent` | passed | hermetic |
| `verify:internal-browser-native` | passed | hermetic |
| `verify:internal-browser-page-window` | passed | hermetic |
| `verify:internal-browser-view-bounds` | passed | hermetic |
| `verify:ios-simulator` | passed | hermetic |
| `verify:ios-simulator-packaged` | passed | artifact-explicit |
| `verify:ios-simulator-packaging` | passed | artifact |
| `verify:jarvis-context` | passed | hermetic |
| `verify:jarvis-memory-parity` | passed | hermetic |
| `verify:jarvis-session-read:live` | failed | live |
| `verify:keep-awake` | passed | hermetic |
| `verify:keyboard-shortcuts` | passed | hermetic |
| `verify:knowledge-graph-bootstrap` | passed | hermetic |
| `verify:legacy-travel-flights-migration` | passed | hermetic |
| `verify:local-concierge` | failed | hermetic |
| `verify:local-concierge-business-realtime` | passed | hermetic |
| `verify:local-concierge-call-audio` | failed | hermetic |
| `verify:local-concierge-call-audio-packaged` | failed | artifact |
| `verify:local-concierge-call-audio-release` | passed | artifact |
| `verify:local-concierge-mcp` | failed | hermetic |
| `verify:local-concierge-native` | passed | hermetic |
| `verify:local-concierge-realtime-supervisor` | passed | hermetic |
| `verify:local-concierge-renderer` | passed | hermetic |
| `verify:local-concierge-windows-phone-automation` | passed | hermetic |
| `verify:local-concierge-windows-voicemeeter-engine` | passed | hermetic |
| `verify:local-llm-adapter` | passed | hermetic |
| `verify:local-llm-agent` | passed | hermetic |
| `verify:macho-arch` | passed | artifact-explicit |
| `verify:macro-hud` | passed | hermetic |
| `verify:macro-hud:packaged` | failed | hermetic |
| `verify:main-merge-readiness` | failed | hermetic |
| `verify:mcp-creator-skill` | passed | hermetic |
| `verify:mcp-management` | passed | hermetic |
| `verify:mcp-provider-list` | passed | hermetic |
| `verify:mcp-ui` | passed | hermetic |
| `verify:memory` | passed | hermetic |
| `verify:message-reveal` | passed | hermetic |
| `verify:messenger-runtime` | failed | hermetic |
| `verify:messenger-tools` | passed | hermetic |
| `verify:meta-engine` | failed | hermetic |
| `verify:meta-model-api-proxy` | failed | hermetic |
| `verify:meta-usage` | passed | hermetic |
| `verify:mini-app-mcp` | passed | hermetic |
| `verify:miniapp-cli-sdk` | passed | hermetic |
| `verify:miniapp-cli-sdk:live` | passed | live |
| `verify:miniapp-cli-sdk:session-live` | passed | live |
| `verify:miniapp-dependencies` | passed | hermetic |
| `verify:miniapp-dev-runtime` | passed | hermetic |
| `verify:miniapp-foundation` | passed | hermetic |
| `verify:miniapp-local-artifact` | passed | hermetic |
| `verify:miniapp-native-bridge` | passed | hermetic |
| `verify:miniapp-native-install` | passed | hermetic |
| `verify:miniapp-native-storage:live` | failed | hermetic |
| `verify:miniapp-project-source` | passed | hermetic |
| `verify:miniapp-tauri-local` | passed | hermetic |
| `verify:miniapp-tauri-source` | passed | hermetic |
| `verify:miniapp-workspace` | passed | hermetic |
| `verify:models` | passed | hermetic |
| `verify:muse-code-subscription` | failed | hermetic |
| `verify:native-automations` | passed | hermetic |
| `verify:network-status` | passed | hermetic |
| `verify:new-session-view-isolation` | passed | hermetic |
| `verify:next-output-isolation` | passed | hermetic |
| `verify:node-pty` | passed | hermetic |
| `verify:notification-permission-electron` | passed | hermetic |
| `verify:observability` | passed | hermetic |
| `verify:observability:electron` | passed | artifact |
| `verify:obsidian-skills` | passed | hermetic |
| `verify:openbot-ag-ui` | passed | hermetic |
| `verify:openbot-appstore` | failed | hermetic |
| `verify:openbot-fullflow-live` | failed | live |
| `verify:openbot-live` | failed | live |
| `verify:openbot-package` | failed | hermetic |
| `verify:pending-session-rows` | passed | hermetic |
| `verify:perspectives` | passed | hermetic |
| `verify:perspectives:defaults` | passed | hermetic |
| `verify:perspectives:defaults:distinctiveness` | failed | hermetic |
| `verify:perspectives:defaults:live` | failed | live |
| `verify:perspectives:identity` | failed | hermetic |
| `verify:perspectives:live-calibration` | failed | live |
| `verify:pets` | failed | hermetic |
| `verify:pointer-context` | passed | hermetic |
| `verify:ponytail` | passed | hermetic |
| `verify:postiz-appstore` | failed | hermetic |
| `verify:postiz-windows` | passed | hermetic |
| `verify:private-state` | passed | hermetic |
| `verify:product-platform` | failed | hermetic |
| `verify:project-file-mentions` | passed | hermetic |
| `verify:project-labels` | passed | hermetic |
| `verify:project-pins` | passed | hermetic |
| `verify:project-tags` | passed | hermetic |
| `verify:prompt-suggestions` | passed | hermetic |
| `verify:provider-api-keys` | passed | hermetic |
| `verify:python-qualification` | failed | hermetic |
| `verify:read-aloud` | passed | hermetic |
| `verify:read-aloud:live` | failed | live |
| `verify:realtime-browser-context` | passed | hermetic |
| `verify:realtime-chat-ui` | passed | hermetic |
| `verify:realtime-continuity` | passed | hermetic |
| `verify:realtime-draft-adoption` | passed | hermetic |
| `verify:realtime-relay` | passed | live |
| `verify:realtime-voice` | failed | hermetic |
| `verify:realtime-voice:packaged` | passed | artifact-explicit |
| `verify:reflex-workspace` | passed | hermetic |
| `verify:release-candidate` | passed | artifact |
| `verify:release-notes` | passed | hermetic |
| `verify:remote-resume` | passed | hermetic |
| `verify:response-styles` | passed | hermetic |
| `verify:selection-reply` | passed | hermetic |
| `verify:self-debug` | failed | hermetic |
| `verify:session-apps` | passed | hermetic |
| `verify:session-catalog` | passed | hermetic |
| `verify:session-catalog-adapters` | passed | hermetic |
| `verify:session-catalog-client` | passed | hermetic |
| `verify:session-catalog-conditional` | passed | hermetic |
| `verify:session-catalog-electron-mount` | failed | hermetic |
| `verify:session-catalog-electron-mount:matrix` | failed | hermetic |
| `verify:session-catalog-electron-mount:no-cache` | failed | hermetic |
| `verify:session-catalog-etag` | passed | hermetic |
| `verify:session-catalog-freshness` | failed | hermetic |
| `verify:session-catalog-page` | passed | hermetic |
| `verify:session-catalog-relaunch` | failed | hermetic |
| `verify:session-catalog-route` | passed | hermetic |
| `verify:session-catalog-snapshot` | passed | hermetic |
| `verify:session-catalog-watch` | passed | hermetic |
| `verify:session-completion-notifications` | passed | hermetic |
| `verify:session-delegation` | passed | hermetic |
| `verify:session-delete-idempotency` | passed | hermetic |
| `verify:session-export` | passed | hermetic |
| `verify:session-feedback` | passed | hermetic |
| `verify:session-fork` | passed | hermetic |
| `verify:session-fork-archive-check` | passed | hermetic |
| `verify:session-fork-live-meta` | failed | live |
| `verify:session-fork-live-secondary` | failed | live |
| `verify:session-fork-merge` | passed | hermetic |
| `verify:session-fork-parity` | passed | hermetic |
| `verify:session-fork-recovery` | passed | hermetic |
| `verify:session-fork-recovery:soak` | timeout | soak |
| `verify:session-fork-route` | passed | hermetic |
| `verify:session-fork-service` | passed | hermetic |
| `verify:session-fork-snapshot-equivalence` | passed | hermetic |
| `verify:session-fork-source-adapters` | passed | hermetic |
| `verify:session-fork-stream` | passed | hermetic |
| `verify:session-fork-tree` | passed | hermetic |
| `verify:session-handoff` | failed | hermetic |
| `verify:session-http-matrix` | failed | hermetic |
| `verify:session-http-matrix:full` | failed | hermetic |
| `verify:session-interaction-performance` | timeout | hermetic |
| `verify:session-memory-streaming` | passed | hermetic |
| `verify:session-metadata` | passed | hermetic |
| `verify:session-navigation-scroll` | passed | hermetic |
| `verify:session-page-etag` | passed | hermetic |
| `verify:session-perf-baseline` | passed | hermetic |
| `verify:session-pins` | passed | hermetic |
| `verify:session-reattach-live` | failed | live |
| `verify:session-reconnect-ownership` | passed | hermetic |
| `verify:session-rendering` | passed | hermetic |
| `verify:session-representation` | passed | hermetic |
| `verify:session-response-cache` | passed | hermetic |
| `verify:session-rewind` | passed | hermetic |
| `verify:session-runtime-approval` | failed | hermetic |
| `verify:session-runtime-etag` | passed | hermetic |
| `verify:session-settings` | passed | hermetic |
| `verify:session-side-chat` | passed | hermetic |
| `verify:session-sidebar-activity` | failed | hermetic |
| `verify:session-system-notifications` | passed | hermetic |
| `verify:session-title` | passed | hermetic |
| `verify:session-transcript-control-under-parse` | passed | hermetic |
| `verify:session-transcript-file-identity` | passed | hermetic |
| `verify:session-transcript-incremental` | passed | hermetic |
| `verify:session-transcript-large-source` | passed | hermetic |
| `verify:session-transcript-line-reader` | passed | hermetic |
| `verify:session-transcript-load-more` | passed | hermetic |
| `verify:session-transcript-page-client` | passed | hermetic |
| `verify:session-transcript-page-contract` | passed | hermetic |
| `verify:session-transcript-page-entry-cache` | passed | hermetic |
| `verify:session-transcript-page-fragments` | passed | hermetic |
| `verify:session-transcript-page-route` | passed | hermetic |
| `verify:session-transcript-parser` | failed | hermetic |
| `verify:session-transcript-parser-artifact` | passed | hermetic |
| `verify:session-transcript-parser-artifact:standalone` | passed | hermetic |
| `verify:session-transcript-parser-resolver` | passed | hermetic |
| `verify:session-transcript-provenance` | passed | hermetic |
| `verify:session-transcript-renderer` | failed | hermetic |
| `verify:session-transcript-renderer:visible` | failed | hermetic |
| `verify:session-transcript-split-equivalence` | passed | hermetic |
| `verify:session-transcript-worker` | passed | hermetic |
| `verify:session-transcript-worker-control` | passed | hermetic |
| `verify:session-transcript-worker-cutover` | passed | hermetic |
| `verify:session-transcript-worker-page` | passed | hermetic |
| `verify:session-transcript-worker-resource` | passed | hermetic |
| `verify:session-transcript-worker:packaged` | passed | artifact-explicit |
| `verify:session-transcript-zstd-capability` | passed | hermetic |
| `verify:session-transcript-zstd-line-reader` | passed | hermetic |
| `verify:session-transcript-zstd-scratch` | passed | hermetic |
| `verify:session-transcripts` | passed | hermetic |
| `verify:session-transcripts:packaged` | passed | artifact-explicit |
| `verify:session-transcripts:standalone` | passed | hermetic |
| `verify:session-turn-gate` | failed | hermetic |
| `verify:session-two-codex-live` | failed | live |
| `verify:session-usage` | passed | hermetic |
| `verify:session-ux-electron` | failed | hermetic |
| `verify:session-workbench-shortcuts` | passed | hermetic |
| `verify:session-workbench-tabs` | passed | hermetic |
| `verify:settings-durability` | passed | hermetic |
| `verify:shared-libs` | passed | hermetic |
| `verify:sidebar-folders-and-notifications` | failed | hermetic |
| `verify:sidecar-lifecycle` | passed | hermetic |
| `verify:sites-hosting` | passed | hermetic |
| `verify:skill-bundles` | passed | hermetic |
| `verify:skill-catalog-apps` | failed | hermetic |
| `verify:skool-mcp` | passed | hermetic |
| `verify:steering` | passed | hermetic |
| `verify:storage` | passed | hermetic |
| `verify:subagent-cortex-access` | passed | hermetic |
| `verify:subagent-open-performance` | passed | hermetic |
| `verify:subagent-transcripts` | failed | hermetic |
| `verify:support-bundle` | failed | hermetic |
| `verify:system-prompts` | passed | hermetic |
| `verify:telegram-autoreply` | passed | hermetic |
| `verify:trading-safety` | passed | hermetic |
| `verify:turn-activity-shortcircuit` | passed | hermetic |
| `verify:turn-endings` | passed | hermetic |
| `verify:turn-limit` | passed | hermetic |
| `verify:turn-models` | passed | hermetic |
| `verify:turn-result-images` | passed | hermetic |
| `verify:ui-shared-reads` | passed | hermetic |
| `verify:ui-sidebar-hygiene` | passed | hermetic |
| `verify:uninstall` | passed | hermetic |
| `verify:usage` | passed | hermetic |
| `verify:usage-dashboard-loading` | passed | hermetic |
| `verify:usage-limit-continuation` | passed | hermetic |
| `verify:user-mcps` | passed | hermetic |
| `verify:visualize` | passed | hermetic |
| `verify:voice-conversion` | passed | hermetic |
| `verify:voice-conversion-protocol` | passed | hermetic |
| `verify:voice-executor` | passed | hermetic |
| `verify:voice-history-navigation` | passed | hermetic |
| `verify:voice-input-ownership` | failed | hermetic |
| `verify:voice-live-release` | failed | artifact |
| `verify:voice-migration` | passed | hermetic |
| `verify:voice-model-gate` | passed | hermetic |
| `verify:voice-passive-capability` | passed | hermetic |
| `verify:voice-relay-handoff` | passed | hermetic |
| `verify:voice-response-policy` | passed | hermetic |
| `verify:voice-session-opening` | passed | hermetic |
| `verify:voice-session-recall-baseline` | passed | hermetic |
| `verify:voice-single-instance` | passed | hermetic |
| `verify:voice-tts-idle` | passed | hermetic |
| `verify:voice-unclipped-playback` | failed | hermetic |
| `verify:voice-windows-install` | passed | hermetic |
| `verify:voice-windows-install:live` | failed | live |
| `verify:web-artifacts` | passed | hermetic |
| `verify:web-conversation-popups` | failed | hermetic |
| `verify:web-conversations` | passed | hermetic |
| `verify:whatsapp-antigravity:live` | passed | live |
| `verify:whatsapp-cross-provider` | passed | hermetic |
| `verify:whatsapp-grok:live` | passed | live |
| `verify:whatsapp-multi-account` | passed | hermetic |
| `verify:whatsapp-muse:live` | passed | live |
| `verify:whatsapp-two-account:live` | passed | live |
| `verify:whop-purchase-restore` | passed | hermetic |
| `verify:whop-purchase-restore:electron` | passed | artifact |
| `verify:windows` | passed | hermetic |
| `verify:windows-appstore-download` | passed | hermetic |
| `verify:windows-appstore-install` | passed | hermetic |
| `verify:windows-appstore-service-stop` | passed | hermetic |
| `verify:windows-installer` | failed | hermetic |
| `verify:windows-installer-native` | failed | hermetic |
| `verify:windows-local-release` | failed | artifact |
| `verify:windows-notification-registration` | passed | hermetic |
| `verify:windows-unpacked` | passed | artifact |
