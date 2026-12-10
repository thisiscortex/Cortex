## Add-ons and application lifecycle

| File | Role |
|---|---|
| `lib/appstore.ts` | Built-in Store listing and install coordination. |
| `app/api/appstore/mcp/route.ts`, `lib/appstore/lifecycle-{contract,catalog,jobs,service,backend}.ts` | Turn-capability App Store MCP boundary, exact request schemas, catalog and supported actions, bounded operation tracking, mandatory approval and fixed-route reuse of manifest/script, flag, Builder and native AI Trader lifecycle. |
| `scripts/cortex-mcp/mini-app-tools.mjs`, `app/api/mini-apps/agent/route.ts`, `lib/mini-app-agent/{contract,service,operations,desktop}.ts` | `mini_app_*` chat tools: turn-capability boundary, exact fields, approval cards, background operations, and the desktop bridge client. |
| `electron/installed-app-agent.js`, `components/installed-apps/{miniAppAgentEvents,useMiniAppAgentWorkspace}.ts` | Runs agent desktop actions through the click handlers (allowlisted) and tells the window to reread or show Builder. |
| `scripts/verify-mini-app-mcp.ts` | `bun run verify:mini-app-mcp`: real MCP stdio → route → approval registry → agent bridge with fake desktop handlers. |
| `scripts/cortex-mcp/appstore-tools.mjs`, `cortex-skills/appstore/SKILL.md`, `scripts/verify-appstore-lifecycle-mcp.ts` | Six Store tools loaded by the existing Cortex MCP, compact capability guide, and isolated stdio→HTTP→real fixture installer verification including update/repair data retention and uninstall. |
| `electron/ai-trader-lifecycle.js`, `electron/ai-trader-lifecycle.test.js` | Shared native AI Trader install/uninstall dialogs, entitlement, serialization, rollback and shutdown/erase sequence, called from UI IPC and the private host bridge. |
| `scripts/verify-appstore-lifecycle-electron.cjs` | Real Electron loopback lifecycle boundary with temporary userData and inert product effects; proves missing/product/foreign token rejection, exact arguments and native cancellation readback. |
| `lib/appstore/engine/removal.ts`, `scripts/verify-appstore-lifecycle.ts` | Optional API 1.4 before-removal Node hook; validates contained executable, bounds execution, preserves retry state on failure. Native Impeccable installer/receipt/cleanup code lives in the sibling `cortex-app-impeccable` repo. |
| `lib/appstore/{registry.ts,trusted-registry-keys.ts,package-source.ts,state.ts,port-leases.ts}`, `lib/appstore/engine/`, `app/api/appstore/install/route.ts`, `scripts/verify-appstore-engine.ts`, `scripts/verify-appstore-routes.ts`, `scripts/verify-appstore-on-demand.ts` | Signed registry verification, bounded content-addressed package cache, local/bundled source policy, provenance receipts, product-owned API 1.17 port blocks, and generic manifest install/status/uninstall orchestration. API 1.13 permits a native launch service to stay dormant through install and start on Open. Replacement uses an atomic install journal, retained package tree, materialized-data backup, and Compose partial-failure cleanup to recover interrupted or failed qualification before retry. A pre-stop `service_busy` refusal preserves the old installed service for Settings/Open and retry; rollback only cleans a target service after replacement begins. |
| `scripts/sign-appstore-registry.ts`, `scripts/verify-appstore-registry.ts` | Offline Ed25519 publisher utility and hermetic adversarial registry-to-route full-flow proof. Private keys are external state and never repository inputs. |
| `lib/appstore-subscription.ts` | Owner-only Whop software license persistence, receipt redemption client, hosted subscription-service client, definitive invalid/wrong-product license handling, explicit local expiry normalization, short status cache, and fail-closed Store-open/install/Open gates. |
| `components/settings/license/` (`LicenseSection`, `PassCard`, `useLicenseState`, `license.module.css`) | Settings › License: remove or add the Cortex and Builder pass licenses and broadcast the change. Shared entry: `components/appstore/{LicenseKeyForm,GateLicenseEntry,redeemPassLicense}.ts*` (access gate, Restore dialog, Settings). |
| `lib/openbot-ag-ui/{contract,prompt,handler,runtime}.ts`, `app/api/openbot/ag-ui/route.ts` | OpenBot-specific authenticated AG-UI boundary: byte/count/schema limits, supported text/tool history normalization, surface-tool reply classification, chronological SSE, stable redacted failures, sandboxed current-engine execution, and private bounded lifecycle diagnostics. It is not the internal session stream or a general AG-UI registry. |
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
| `electron/html-preview-main.js`, `electron/html-preview-snapshot.js`, `electron/html-preview-main.test.js` | Sender-checked any-location HTML capture, stable descriptor/symlink and size checks, same-folder asset snapshotting, cwd-scoped `.archmap/map.html` discovery, and preload-free sandboxed product-protocol preview lifecycle; same-source opens replace the memory snapshot, focus and reload. The focused test covers detection, validation, protocol isolation, asset confinement, reuse, navigation and external-link routing. |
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
| `scripts/verify-windows-app-release.ts` | Windows release selection fixtures for mixed platforms, x64/ARM64, partial uploads, pagination, and API failures; runs the PowerShell selector verification on Windows. |
| `scripts/verify-windows-release-selection.ps1` | Isolated Windows PowerShell installer selection fixtures; does not execute installation. |
| `release-windows-local.ps1`, `release/windows-local-common.ps1` | Windows local build/publication owner: qualified runtimes, isolated build environment, exact source identity, restoration, packaged gates, guarded GitHub uploads and publication resume. Helpers stay in source and are not packaged runtime assets. |
| `scripts/release-candidate.mjs`, `scripts/release-candidate.test.mjs` | Draft release candidate shared by the macOS and Windows release scripts: open/join before building, shared `support.tar.gz` checksum reconciliation, and publication (as Latest) only once every required platform has uploaded. Release-only; bundled for Cortex Builder beside `release-macos-local.sh`, never in the standalone runtime. |
| `scripts/verify-windows-local-release.ps1`, `scripts/verify-windows-release-artifacts.mjs`, `scripts/verify-windows-release-artifacts.test.mjs` | Actual release entrypoint fixtures, packaged ZIP/support/version/architecture/checksum gate, and real archive mutation regression. Release-only verifiers are excluded from the standalone runtime. |
| `scripts/verify-app-update.ts` | Focused in-app update staging, short-downtime relaunch, exit-failsafe, and provider-CLI separation verifier. |
| `scripts/app-updater-launch.test.cjs` | Isolated launcher spawn/exit/retry reconciliation and physical Windows hidden-worker execution, parent-exit survival, space-containing paths, and installer-failure readback; no downloads or app installation. |
| `scripts/verify-cli-updates.ts` | Focused CLI lifecycle, route-validation, active-turn, and override-safety verifier. |
| `scripts/verify-dopamine-appstore.ts` | Isolated safe-default, address/key validation, credential/token containment, and catalog verifier. |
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
`install.ps1`, `build-installer.sh`, `build-installer.ps1`,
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

