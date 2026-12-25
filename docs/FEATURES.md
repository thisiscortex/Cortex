# Features (legacy omnibus)

> Use [`../docv2/features/README.md`](../docv2/features/README.md) for maintained,
> feature-sized documentation. This file remains a losslessly archived reference.

## Voice context and continued conversation qualification (2026-12-08)

Voice-active existing-session prewarm can prepare a bounded semantic orientation from
the same provider's visible completed conversation. A cold start keeps early task
orientation plus recent excerpts; a cached summary must match the transcript
revision. No provider history is rewritten. Summaries are process-only, exclude
encrypted chats and isolated phone calls, and do not establish current task state.
Exact older history still uses `read_session`; current files/live data use the
durable executor. Live summary injection remains disabled.

Ordinary voice playback preserves server result permits when WebRTC delegation
arrives later, allocates distinct user turns across interruptions, and prevents
an old executor-start event from muting a newer conversation. Interrupted
assistant suppression ends when the matching host result arrives, even if the
backend puts that result in the same assistant turn as its preamble. Keeping an
entire such turn muted can swallow the answer. Manual Deaf still wins. These changes require
the live overlapping-speech acceptance recorded in
`plans/voice-context-and-latency/VERIFICATION.md`; deterministic checks alone do
not qualify continuous audible replies or physical Windows behavior.

## Conversational four-provider skill installation

The mcp-creator guide's `references/install-all.md` handles one repository URL
for Claude, Codex, Antigravity and Muse. An agent inspects the repository and
prepares a portable recipe; the Cortex host installs missing prerequisites,
verifies the full payload and a read-only MCP smoke call, installs four native
skills and registers/readbacks four native MCP configurations. This is a chat
workflow, not an automatic URL-only parser or a new Store UI. Instruction-only
skills need no fabricated MCP. Existing conflicting installations are retained
and reported per provider. Antigravity installation queues until its active
turn releases the native config lease; Muse reloads user MCP configuration on
the next foreground session.

Bundle removal uses recorded ownership: unchanged owned skills/MCP entries and
the managed runtime (including downloaded libraries/apps) are removed together.
Pre-existing dependencies remain; shared external dependencies stay until their
last bundle owner is removed. Modified user content yields a partial result.
Antigravity and Muse subscription skill menus read their native user roots.
Inline video supports macOS `/tmp` aliases and HTTP suffix/clamped byte ranges.

## Tool-call descriptions

Tool groups and standalone tool cards share `lib/tool-descriptions.ts`. A bounded
provider description wins and is shown as the model wrote it. Otherwise exact
known tool names with valid input fields produce a plain-language line in the
user's language (`toolDescriptions` in `messages/{en,vi,fr}.json`): files,
searches, URLs, images, skills, Claude desktop client tools, Codex harness tools
and batches (`3 steps: Click, Type text, Press keys`). Shell commands are
described by what they do for someone who does not read shell
(`lib/tool-command-meanings.ts`): `git status` reads "Check which files
changed" / "Voir quels fichiers ont changé" (French), `bun run verify:x` reads "Run checks
(verify:x)"; a command outside the table reads "Run command: <command>". Codex
code-mode `exec` scripts are described by their first recognised
`tools.<name>(...)` call plus "(+N more)". Unknown tools and scripts keep their
existing card preview. Descriptions are computed during rendering; provider
transcripts are unchanged.

## Filtered error reporting

Configured Cortex desktop builds can report unexpected failures to Sentry, with
a Settings → Privacy → Error reporting opt-out. Reports retain app/version,
error type/code and code location, while free-form error text, conversation data,
credentials, private paths, media and native memory dumps are excluded. Capture
covers runtime exceptions and selected handled/API/IPC/worker/process-health
boundaries; it cannot infer every silent logical bug or a native crash's root
cause without native diagnostics. Development reporting is off unless explicitly
enabled; W3I does not inherit the Cortex destination. See
[OBSERVABILITY.md](OBSERVABILITY.md) for policy and verified coverage.
## macOS architecture support

The code supports distinct Apple Silicon and Intel release artifacts for
Cortex/W3I on macOS 12+. Public Intel rollout still requires CI and physical
Intel acceptance; see `plans/intel-mac-support/README.md` for current evidence.
An installer arch override is test-only and requires local artifacts.

| Capability | Intel behavior |
| --- | --- |
| Provider chat, sessions, terminal, internal browser, MCP, App Store and updater | Core x64 artifact; publish requires both architecture zips. Apps still need their own x64 package. |
| Cortex Builder / Cortex target | Builds both zips; recommends 16 GB RAM and 25 GB free disk. arm64 is static-only when built on Intel. |
| CapForge, CallBot and Call Audio | Apple Silicon reason on the card, install disabled and API install/update rejected before download. CallBot Builder target remains Apple Silicon-only. |
| Live voice STT | Managed Python/OpenAI Whisper fallback, with Intel torch 2.2.2, NumPy 1.x, Numba 0.60 and llvmlite 0.43 constraints; prebuilt arm64 voice artifacts are never selected. |
| Pocket TTS | Provisioning/model download skipped and install UI disabled; hosted TTS remains available. |
| LM Studio | Automatic installation disabled; llama.cpp remains available. |

`lib/platform-support.ts` owns the Intel feature policy. Renderer copy uses
`platformSupport` messages in English, Vietnamese and French.

This is the product capability inventory. It describes shipped behavior in the
current code, not the aspirations in `plans/`. File ownership is summarized here
and detailed in `CODEBASE_MAP.md`.

## Capability summary

The Windows graphical installer asks for Install consent before running its
bundled reviewed script. Consent allows local scripts for that install process
only, preserving saved Windows policy, organization policy and Defender. It
selects the newest complete stable Windows release each time Install is clicked,
ignoring inherited version pins, offline artifact paths and release-repository
overrides. The same downloaded installer therefore picks up future Windows
releases. Direct PowerShell script users can still request an exact version or
offline artifacts. It checks app/support download sizes and
SHA-256 before replacing an existing app. Signing remains optional; an unsigned
build can still receive Windows reputation or antivirus warnings. These checks
are integrity checks, not malware certification.

After consent, the Windows installer saves its output and exit code in
`%LOCALAPPDATA%/<Cortex|W3I>/Installer/Logs/` and displays the exact file path.
The log survives closing the installer.

Successful standalone Windows installations save their installed version and
completion time. About reconciles an older in-app failure with that later
successful installation, retaining the old log for diagnostics. For older
installers without a completion record, a failed/stale log predating the
current binary's build is treated as history. A new failure or active voice
repair remains visible even when the app version is already current.

An optional computer-control self-test
failure retains diagnostic output and warns that Computer tools need attention
while app installation continues; required app download/setup failures still stop
installation. Show logs / Copy remains available if saving the log fails.

| Area | What users can do | Primary owners |
| --- | --- | --- |
| Local agent workspace | Browse, start, resume, stream, steer, stop, and delete supported CLI agent sessions by project; load five recent durable sessions per project and request five more for one project at a time; pin a project above unpinned projects; rename project headers with provider-scoped display aliases; rename sessions through Claude/Codex/Meta native title stores or a Cortex alias for other providers; pin sessions into an ordered, drag-reorderable Pinned section; large loaded transcripts mount at most 400 messages with older/newer navigation and on-demand offscreen history find while preserving source turn actions; hover an ellipsized local-session title to scroll through its full text; download a standard agent-produced local CSV artifact directly from its transcript link | `SessionsApp.tsx`, `ChatView.tsx`, `components/chat/history/`, `components/session-workspace/`, `app/api/session/`, `app/api/projects/`, `app/api/artifact-download/`, `lib/session-rename.ts`, `lib/engines/` |
| Providers | Use Claude, Codex, feature-gated Meta Model API, Local LLM, Antigravity, Grok, or Kimi with per-provider model selection | `lib/engines/`, `lib/agent-*.ts` |
| Council | Fan one question to all installed local providers in parallel, have them blind-rank each other's answers, and get a chairman-synthesized final answer with an aggregate leaderboard; sessionless, local-only, no cloud/OpenRouter. Any normal chat can run the same Council through approval-gated receipt tools (`council_run`; a message that names the council gets a per-turn routing hint): with no members it seats every connected provider that has a model, and the asking chat's provider always sits on it and chairs it unless `chairman` names another. A succeeded `council_operation_status` also returns a `ui://cortex/council/<id>` MCP-UI page laid out like the Council page — member answers as tabs, the peer-ranking leaderboard with folded critiques, and a collapsed Mermaid flow drawn with the host's own Mermaid copy (`/api/mcp-ui/vendor/mermaid`, the one non-inline script the MCP-UI CSP allows); the chairman's synthesis is the chat reply below the page, not part of it. While a turn is live, a page renders right after the tool call that returned it, so the reply stays below it before and after the turn ends; an optional `clientRequestId` makes `council_run` idempotent (same id and arguments return the existing run, different arguments are refused with 409). Every member, reviewer and chairman turn runs through the shared child-turn runner, so it is listed as a running turn, can be stopped, blocks a provider CLI update while it runs, and cannot collide with another turn's session id. | `components/CouncilView.tsx`, `app/api/council/`, `lib/council/` (`ui.ts` for the chat page), `lib/cortex-skills/council-intent.ts`, `lib/child-turn/`, `lib/cortex-tools/council.ts`, `app/api/mcp-ui/vendor/mermaid/` |
| Web/desktop history | Browse/send Claude.ai and ChatGPT conversations; browse and send text in existing Gemini/Grok.com threads; browse Cowork history | Provider routes/libraries, Electron browser-session bridge, and source panels |
| Agent controls | Choose model/reasoning, permissions, native per-session Ponytail guidance, Computer, Obsidian, skills, goals, Stop, and steering | Session routes, chat/composer, control registries |
| Codex, Claude and Muse subscription sub-agent transcripts | Use the compact **Team** count/status entry inside Session tools; opening it shows exactly one friendly status row per spawned helper, including its available task text, and selecting a row opens the read-only activity drawer. Lifecycle/coordination events stay out of the parent transcript. While any child is running or waiting, an ephemeral live strip below the active turn shows the working count and one chip per child with its task and elapsed time (each chip opens that child's drawer); neither is written to the transcript. Muse keeps its original coordination tools inside collapsed work and opens only parent-listed children. Codex child rollouts are hidden from the sidebar and grandchildren remain reachable through an explicit Back control in the child drawer. Drawer reopen paints its bounded cached page immediately and revalidates; search waits 250 ms without blanking the current page, nested discovery starts after first transcript paint, and only the visible nested drawer keeps polling. If Codex delivers a child `FINAL_ANSWER` into the parent transcript but persists no separate parent final, that delivered result becomes the visible answer; a child-only preview is never attributed to the parent. An aborted parent gets an explicit interrupted notice instead of a blank ending. | `lib/subagents.ts`, `lib/meta-model-api/muse-code-subagents.ts`, `components/subagents/` (`SubagentRunningStrip.tsx` for live status), session transcript readers and routes |
| Background tasks | See and manage what a Claude or Codex session runs in the background from the Session tools entry: Running/Finished groups, each task's command, live output tail and duration, Stop for a running shell, and a per-viewer clear of finished rows. Rebuilt from the Claude transcript or Codex rollout, so terminal and Claude Desktop sessions are covered too. | `lib/background-tasks/`, `app/api/session/[slug]/[sessionId]/background-tasks/`, `components/background-tasks/` |
| Local Business and Direct-number Call Concierge foundation | Keep a disabled-by-default, fail-closed campaign/authority/MCP foundation. A direct call begins in a typed turn: the host parses one exact E.164 target and bounded purpose from the real user message, then a host-minted no-argument MCP action schedules the private lifecycle. There is no visible Concierge panel or form. A normally nonvisual app-level supervisor attaches isolated GPT Realtime during the authorized dial with both directions muted and enables capture only after WebRTC and native call gates are live. macOS retains the established listen-only/first-callee gate and nonvisual failure behavior. The separately gated Windows Phone Link/VoiceMeeter path uses the connected-opening supervisor, output-energy diagnostics, and an accessible permission/setup recovery popup with a Windows settings shortcut. Windows automation and bidirectional physical audio remain uncertified until real consenting-call and clean-machine installer evidence closes the plan's exit gate. The existing packaged macOS route still uses its normal production adapter/doctor and per-call evidence gates. The fixed server policy requires disclosure and consent, records one bounded result, hangs up, restores prior defaults, and reports it through the ordinary turn. The older `tel:` handoff remains an internal compatibility boundary. | `lib/local-concierge/`, `app/api/local-concierge/`, `components/local-concierge/`, `lib/voice/codex-realtime-*.ts`, `native/macos-call-audio-{driver,helper}/`, `native/windows-call-audio-driver/`, `electron/local-concierge-*.js` |
| Windows incoming Call Assistant | Explicitly turn incoming answering on or off from the Windows sidebar, desktop Settings, or tray. The persisted toggle defaults off and first enable from either renderer control requires the same disclosure. While on, Electron watches the exact reviewed Phone Link incoming-call notification across the fixed Windows notification-host set and the supported `UserNotificationListener` stream for the Phone Link package in a separate read-only child, prepares VoiceMeeter and a hidden muted Realtime renderer, then accepts exactly one `Incoming` call through the default Bluetooth `PhoneLine` Windows Calls contract. Caller/call/device identifiers remain inside the fixed child. Caller capture stays muted through the AI disclosure; one structured local message note is stored with no PCM or verbatim transcript. The sidebar can list, safely render, and reveal those bounded Windows Markdown reports, and the assistant remains available in the tray after the workspace closes. | `electron/local-concierge-windows-inbound-*.js`, `app/api/local-concierge/inbound/windows/`, `lib/local-concierge/inbound/windows/`, `components/local-concierge/WindowsInbound*.tsx` |
| Call Assistant App Store add-on | Report and provision the reviewed macOS dependencies (BlackHole 2ch/16ch, SwitchAudioSource, read-only contention guard) or Windows dependencies (pinned official VoiceMeeter Banana and VB-CABLE archives, verified before elevation), reusing registered dependencies and accepting a vendor nonzero exit only when fresh readback proves the expected dependency. VB-CABLE requires its exact device/binding and signed service binary; leftover files never qualify. Then apply a narrow platform-specific Local Concierge grant and return an explicit restart-required notice for the user and agent. The Windows outbound campaign route remains development-only; the separately integrated incoming assistant uses the same installed VoiceMeeter dependency under its explicit persisted user toggle. The normal macOS packaged route still requires its Realtime, Phone, and audio readiness checks. Unattended outbound campaigns and Places discovery are never granted. | `lib/call-assistant/`, `lib/call-assistant-installer.ts`, `scripts/install-local-concierge-windows-call-audio.ps1`, `electron/call-assistant-grant.js` |
| Scheduled turns | Manage all native desktop tasks from the sidebar, edit/pause/delete individual tasks, view ChatGPT-owned automations, and schedule prompts into local sessions | `ScheduledTasksManager.tsx`, `ChatView.tsx`, `lib/codex-web.ts`, `electron/native-automation-main.js` |
| Native task and attention notifications | Receive a fixed-contract notification for a successful interactive local task, pending command/file/tool/plan approval, or a shared question approval from `cortex_context.ask_user_question` (valid legacy `AskUserQuestion` edges remain observed). A completion uses the session name as its title and the bounded first paragraph of the final assistant reply as its body; Chat Lock targets fall back to provider-only copy. Approval notifications expose a one-use **Allow once** action, while questions still open the exact session for structured answers. Localized Settings control focused delivery (`off`, other sessions, or all), in-app versus system presentation, event kinds, three generated 44.1-kHz sounds, volume, or one copied/removable custom sound. Native delivery still requires explicit OS permission; only a visible focused workspace uses an in-app toast, while popup/HUD focus falls back to native copy. One failing feed event is dropped without replaying earlier delivered toasts. Clicks restore the exact provider/slug/session identity and actionable pending UI. A durable completion click also opens that provider's Local sidebar surface, expands only the matching project, and scrolls the exact active history row into view without moving keyboard focus; approval, question, draft, and Allow once branches retain their existing focus behavior. Copy never includes prompt, question, command, cwd, tool input, or credentials; scheduled/Cortex Reflex/messenger/call owners remain separate. | `lib/session-completion-feed.ts`, `lib/session-notification-presentation.ts`, session routes, `electron/task-notification-*.js`, `components/task-notifications/` |
| Session sidebar working and unread indicators | Show a static-or-spinning **Working** state on any local-session row whose durable provider/session lease is active, including work continued after navigation. A collapsed project/folder header shows a small spinner (`data-project-working`) while any of its sessions is working or still a pending first-turn row, so hidden work stays visible; expanding the folder hands the state back to the rows. When another session completes or needs permission/a structured answer, its ordinary and pinned rows show a green unread dot plus the bounded final-reply excerpt or privacy-safe attention copy; selecting that session clears the renderer-local marker. A consecutive activity snapshot also provides a dot-only fallback when a turn ends outside a focused window, cleared when the session is viewed; all unread state is renderer-only and does not survive reload. A new session is listed from the moment its first message is sent: a renderer-local pending row (`usePendingSessionRows`) sits above the groups, moves into its provider-canonical project when the route publishes the slug (including Codex's shared `Documents/Codex` Chat group), becomes openable on `session_identified`, and remains first in that project until its first turn settles, even after the catalog recognizes it. Concurrent drafts keep newest-first order; pinned projects remain above every unpinned project. After settlement the row yields to ordinary catalog `updatedAt` order. From the moment a first message is sent, the row and the header show a shimmering title skeleton instead of the message; when the route generates a title (Codex and Claude) the skeleton stays until that title arrives and is replaced by it directly, otherwise it gives way to the first-message title as soon as the turn starts. | `lib/session-turn-gate.ts`, `app/api/session/activity/`, `components/session-workspace/` |
| Open chat in popup | Open an existing local session in a regular, independent desktop window; one window per durable identity, shared live-turn observation, and no duplicate workspace/sidebar. An active Cortex turn can also use `session_open` to open an exact local identity in the workspace or, when requested, this popup. | `electron/chat-popup-main.js`, `electron/session-open-main.js`, `components/chat-popup/`, `lib/chat-popup.ts`, `lib/session-open/` |

System-notification onboarding checks native authorization on first launch and
after updates. Any explicit choice — **Not now** or **Allow** — ends automatic
onboarding for that app version, so an Allow the OS cannot confirm is reported
where it was made rather than reopening onboarding; **Settings →
Notifications** always offers enable/recovery. macOS requests
authorization under Cortex's own app identity. Windows repairs missing product
registration on packaged startup; Allow initializes a first-use desktop
notification silently and removes it before reading Windows' actual setting.
Windows blocks still require recovery in system Settings. Linux requires Cortex
consent while the desktop controls delivery.
Alerts for approval/questions focus the owning chat or a live observer popup;
they do not disconnect the running task. Signed packaged permission/delivery
qualification remains separate from automated tests.

The focused-delivery default is **Other sessions** with an in-app toast. The
historical same-session suppression remains the default, while **All sessions**
also surfaces the chat currently being viewed and **Off** suppresses every
focused notification. Native notifications are silent because the main-window
renderer plays the selected sound once for both native and in-app delivery.
Custom audio is copied into Cortex-owned storage and addressed by opaque id;
re-import/removal/startup cleanup keeps at most one managed custom file, and
the renderer never receives or reopens the selected source path. Native
permission is read at most once per feed batch and not at all for an in-app-only
batch.
| Internal browser | Browse native tabs, query redacted DOM elements, act by ephemeral ref/selector/coordinate, wait for page state, collect context, diagnose network/console, save/replay actions | `InternalBrowser.tsx`, native/fallback browser controllers |
| Extensions and wallet | Install/manage Chrome extensions, run extension popups/workers, and use guarded MetaMask wallet operations | `electron/internal-browser-main.js` and bridge UI |
| Desktop automation | Opt a session into screen/mouse/keyboard tools; record/replay action macros with HUD | computer-control and action-macro modules |
| Desktop pet | Keep Cortex Orbit floating above every application, drag/snap it across displays, resize or disable it, see it react to active Cortex turns, and glance at a provider-marked Running list | `electron/pet-main.js`, `components/pets/`, `lib/pets/`, `app/api/session/running/` |
| Keep computer awake | Opt-in Settings switch that stops the computer from sleeping while any Cortex turn is running; the display may still turn off | `electron/keep-awake-main.js`, `components/keep-awake/`, `app/api/session/running/` |
| Change review | Capture per-turn Git baselines, inspect diffs, switch/create branches, undo a turn | `lib/git-review.ts`, change panels |
| Knowledge Graph | Build/search an Obsidian-backed entity graph from conversations, code, docs, and Git; active agents can read entity context, neighbors, and graph status | `lib/knowledge-graph/`, graph/search UI, `app/api/cortex-tools/` |
| Usage | View token/cost/quota totals, charts, breakdowns, and session drill-down; active agents can read bounded account summaries, session rows, and provider quota | `lib/usage/`, `UsageView.tsx`, `app/api/cortex-tools/` |
| Tool ecosystem | Discover skills; list/add/remove MCP servers; install/manage provider plugins/apps; agents can read a credential-free provider inventory and, in typed Claude/Codex/Antigravity/Meta-Muse turns, perform approval-gated user-global MCP add/remove | `lib/mcp.ts`, `lib/mcp-agent-management.ts`, `lib/skills.ts`, manager modal, `tooling_inventory`, `mcp_*` Cortex tools |
| Chrome DevTools MCP add-on | Install Google's locked Chrome debugging MCP from the App Store and give local providers isolated headless Chrome tools for Lighthouse, performance traces, console/network inspection, emulation, snapshots, and page automation without sharing Cortex Browser or personal Chrome profile state | `addons/chrome-devtools-mcp/`, `lib/chrome-devtools-mcp*.ts`, shared App Store MCP registry |
| Travel Flights add-on | Install the read-only flight-search MCP from the App Store: itineraries ranked by cost, rest, layover quality, risk and fatigue, layover hotel/food cost, flexible-date calendar, MCP-UI route pages. Never books. An install of the old bundled add-on is migrated to the package automatically on launch | `thisiscortex/cortex-app-travel-flights`; `lib/appstore/legacy-travel-flights.ts` |
| OpenBot coworker bridge | Let the installed OpenBot app use Cortex's currently selected local engine through an authenticated, bounded AG-UI text/frontend-tool stream without receiving provider credentials or host-side browser authority | `app/api/openbot/ag-ui/`, `lib/openbot-ag-ui/`, OpenBot installer/config |
| AI Trader | Run the established AI Trader UI and trading rules in Electron, choose reviewed API-key inference or a live Claude/Codex/Grok CLI, view its separate read-only Hyperliquid account monitor in the internal browser, show live socket health with a reconnect control in the top-right badge, opt into raw OHLCV bars from Hyperliquid or TradingView MCP, manage native control-plane config/prompt/provider state through MCP, control TradingView Desktop through MCP with existing tab reuse before new opens, and use a separate confirmation-gated Cortex-session order path | `app/ai-trader/`, `app/ai-trader-monitor/`, `components/ai-trader/`, `lib/ai-trader-inference/`, `electron/ai-trader-*.js` |
| W3I Hedge Fund | Install the audited private hedge-fund app, connect directly to Cortex Browser MetaMask from its host-served loopback origin without a QR flow, visibly open or reopen the MetaMask approval popup while connection is pending, and disconnect by revoking only this W3I origin's account permission. See separately labeled wallet USDC/ETH, Hyperliquid account value, withdrawable funds, selected-vault equity, and official vault performance/TVL. Fund Hyperliquid with native Arbitrum USDC, and deposit to or withdraw from a verified vault with exact-amount validation, in-app review, MetaMask approval, and public-state readback. Open guides installation, enablement, or reload when MetaMask is unavailable. Once installed, every local provider also receives a read-only vault research MCP; it cannot sign or move funds. | `addons/w3i-hedge-fund/`, `electron/app-plugins/w3i-hedge-fund/`, `electron/w3i-hedge-fund-main.js`, `electron/w3i-hedge-fund-preload.js`, `lib/w3i-hedge-fund-mcp.ts`, `scripts/w3i-hedge-fund-mcp/` |
| W3I Auction | The private manifest package can be installed through its signed release track or a development source override and supports browsing, creating, fee-aware bidding, exact-price buy-now, settlement, withdrawable refunds/proceeds/fees, public seller delivery/rating, and factory-owner controls on Robinhood Testnet (chain 46630; test ETH has no monetary value) or Robinhood Mainnet (chain 4663), scoped explicitly per request with testnet as the default. Version 0.5 contributes a seven-tool, installation-gated `w3i-auction` MCP to every local provider: pinned-factory status, paged auctions, auction detail, seller detail, bounded local bid history, read-only eligibility for every create/bid/buy/end/delivery/rating/withdraw/freeze/fee/stream write shape, and `prepare_auction_action`, which re-checks eligibility, encodes the product's own calldata, simulates it against the same RPC, and returns the exact unsigned `from`/`to`/`value`/`data` with a plain-English summary and gas estimate. The MCP holds no key and cannot sign, approve, or submit: a prepared transaction reaches the chain only if the user approves that exact payload in MetaMask on the same network, and auction writes are never eligible for the bounded wallet auto-approval policy. The package also ships the `auction-metamask` skill, which is the approval workflow that governs those prepared writes. The factory address and bytecode are pinned, writes are restricted to factory-created auctions, every write reaches the chain only through MetaMask approval on the matching network — in the app window, or from W3I Browser with the prepared transaction — and the product preload can only display MetaMask. Pressing the factory address or another explorer link opens only the selected network's fixed Robinhood explorer host in the operating-system browser; retired Sonic and arbitrary hosts remain blocked. A first-run MetaMask popup that hands off to onboarding opens that full-page wallet UI visibly above Auction. Firebase analytics, ImgBB, Robinhood explorer history, CoinMarketCap, RPC reads, image hosts, and YouTube are disclosed external boundaries. Opening reuses only a recent server-verified active Store entitlement, so a redundant hosted refresh cannot lock out an installed app during a brief outage; cold, expired, negative, and unverifiable gates still fail closed. The product-owned persistent log distinguishes a verified registry archive from a copied local checkout, records repository/hash and source/target paths, explicitly states whether any Git checkout runs, and retains real installer stdout/stderr, App Surface results, and bounded nested subscription transport failures. The hosted signed release track is active; private GitHub checks/downloads require a real source-token entitlement, while explicit development-source installs use the local checkout. | private `thisiscortex/w3i-auction`, `electron/w3i-auction-main.js`, manifest App Store engine |
| W3I One Tap Sell | Install the private manifest package and open its managed loopback Next.js runtime in a sandboxed W3I window. Version 0.3 pins MetaMask, Phantom, Slush, and UniSat to their exact Chrome Web Store ids and contributes a six-tool, installation-gated `w3i-one-tap-sell` MCP to every local provider for status, verified assets, public-wallet scans, sell-plan summaries, BuyBack quote summaries, and transaction readback. MCP withholds plan ids and executable transaction bytes and has no wallet/signing/broadcast authority. EVM/Solana/Bitcoin use reviewed Relay routes; Sui uses same-chain Cetus Aggregator V3 with current Sui gRPC readback and visibly fails when a requested verified target is unavailable. Sell and BuyBack submit nothing until the user reviews exact accounts, recipients, amounts, destinations, slippage, native reserve, fee recipients/basis points, signers, and wallet-request count, then types `SELL` or `BUYBACK` inside the SHA-256-bound 60-second window. Execution stops on the first rejection or on-chain failure. Optional Alchemy/Relay credentials stay in the app-owned mode-`0600` store. There is no agent transaction authority, private-key custody, or automatic wallet approval. Production discovery remains gated on credential rotation, license authorization, immutable release publication, and the hosted signed listing/registry/source-token mapping. | private `thisiscortex/w3i-one-tap-sell`, `electron/w3i-one-tap-sell-main.js`, manifest App Store engine |
| Web3Intelligence Earning Dashboard | Free W3I core feature (sidebar launcher, Settings, first-run Jarvis/text onboarding; no App Store install or subscription): a dedicated funds-read-only referral dashboard for Sweet earnings/referrals/ad metrics, fee allocation and swap history, Relay, ParaSwap, Jupiter, deBridge, and Hyperliquid rewards. A top tab bar uses four mobile branch icons and switches the app-scoped session among Sweet, Donut, Dopamine, and Make; signed-in switches refresh and validate the target-app token without another Google prompt. Protected renderer editors read and update that active app's public EVM, Solana, and SUI profit-wallet destinations plus its ordered Wallet Ads and Explorer Ads collections; every tab retains its own Sweet-side settings. Ads management follows the mobile fields and supports add, edit, delete, and reorder before an explicit category save. Sign in with Google through the system browser and a Sweet-owned HTTPS relay that reuses Sweet's existing Web OAuth client; after a browser timeout, pressing Google refreshes the sign-in status so an expired attempt can be retried without reloading the page. Apple sign-in is available from the Sweet tab through the deployed Sweet HTTPS relay; unsupported tabs explain how to start from Sweet. Pending state, cancellation, hidden-email rejection, and retry messages identify the active provider. Service endpoint and tokens remain host-owned; optional network RPC overrides remain separate. Empty overrides use the mobile app's managed Alchemy networks without exposing their credential to the renderer. Every local provider receives six active-app analytics reads plus `sweet_dashboard_list_ads`, acknowledgement-gated `sweet_dashboard_add_ad`, and acknowledgement-gated `sweet_dashboard_edit_ad`. Invite Friend shows a deeplink and locally generated QR for the signed-in account's existing referral code. MCP cannot switch apps, delete/reorder ads, change profit wallets, claim, sign, create referral codes, or submit transactions. | `app/sweet-wallet-dashboard/`, `app/api/appstore/sweet-wallet-dashboard/`, `lib/sweet-wallet-dashboard/`, `electron/sweet-wallet-dashboard-main.js`, `scripts/sweet-wallet-dashboard-mcp/` |
| Product analytics (W3I) | Firebase Analytics events for launch and funnel steps: first launch and session start (claimed once per process by Electron main), App Store open, gated app click with pass state, app open, pass checkout/restore/refresh clicks, paywall dismiss, subscription management, app update/uninstall, first-run onboarding choice, Sweet sign-in start (dashboard or agent) and onboarding sign-in success, Web3Intelligence Earning Dashboard open, dashboard app switch, invite link shown/copied (`referral_link_generated`), confirmed Sweet reset, and a successful profit-wallet save. Enabled by the product's `renderer.analytics` declaration; a no-op in Cortex. See the egress row in `DATA_AND_STATE.md`. | `lib/analytics/`, `components/analytics/useDesktopAnalytics.ts`, `electron/w3i-analytics-main.js`, `products/w3i/` |
| Skool Social | Install an App Store add-on that opens Skool's fixed Internal Browser login when a session is stale; harvest active members from the paginated group feed (authors, poll voters, likers, commenters, and contributors), hydrate thin profiles, collect every published social channel/bio URL, and create a fixed per-group, email-redacted CSV that downloads directly from the Cortex transcript. The next harvest automatically restarts a completed feed scan from page 1 without deleting or duplicating prior member records; an explicit refresh can also restart a partial scan. The roster export is supplementary and stops before saving repeated or mostly overlapping pages. When an encountered poll is unanswered, harvesting submits only its first option through an exact allowlist and daily cap before collecting voters; it never likes a post, changes/cancels a vote, or sends a message. Typed and delegated Realtime executor turns on Claude/Codex/Meta/Local receive the product MCP. | `lib/skool-mcp.ts`, `scripts/skool-mcp/`, `cortex-skills/skool-social/`, `app/api/skool-social/export/`, Internal Browser bridge |
| Google Account | Connect once in Settings for Gmail, Drive, Sheets, Docs and Calendar. Cortex prepares a project owned by the user, opens Google consent in Cortex Internal Browser and encrypts the local credential. Every local provider receives first-party `google_cloud` tools for bounded Gmail read/labels/drafts/send, whole-Drive search/read/export/upload/share/trash, Docs edits and Sheets reads/writes; send/share/trash always uses a Cortex approval card. Accountant shares the connection. | `components/google-account/`, `lib/google-account/`, `scripts/google-cloud-mcp/` |
| Messaging automation | Operate WhatsApp auto-reply and remote session resume | `bot/`, `subscriber/`, managers, BotControl |
| Gmail and Auto-Reply | Uses the Google Account connection directly. Auto-Reply is the `gmail-auto-reply` App Store add-on: once installed, a Gmail row joins WhatsApp and Telegram in the sidebar Auto-reply card with on/off, provider buttons (Claude, Codex, Grok; none selected follows Cortex's default) and a gear that opens the connection, the free-form rules (autosaved) and recent replies with the time each was handled. Connect opens a chooser: create a Google app (the Google Account connection below) or use the Gmail connector already on the user's Claude or Codex account. The connector source asks both providers whose mailbox they reach and links one (a picker appears when they differ); it is polled every 3 minutes, replies are sent through the connector's `reply` tool, and Claude turns are limited to named read tools plus that one tool. While Cortex runs, enabled Auto-Reply reads Gmail History every 60 seconds and sends clear matches as replies in the original thread. Ambiguous matches appear for review. The add-on's MCP lets any provider read status, read the handled threads and mark held mail handled, and change rules/provider/on-off; changes that can send mail need the permission card. Reading or sending arbitrary mail stays with Cortex's own `google_cloud` gmail tools. Uninstalling stops replies and keeps the ledger. Chat-driven sends display a Cortex approval card. | `lib/gmail-auto-reply/` (`connector-mailbox.ts`, `connector-agent.ts` for the connector source), `components/gmail-auto-reply/`, `lib/appstore/host-bridge/gmail-auto-reply.ts`, external `cortex-app-gmail-auto-reply` |
| Add-ons and lifecycle | Install Store products, OpenMontage/Callbot, see install failures on the affected product card, update Cortex, package/release on macOS/Windows | store/updater/install/release modules |
| Appearance and shell | Dark/light themes, three font scales, resizable browser/terminal, Settings via `Cmd/Ctrl+,`, native menu shortcuts, Help → Keyboard Shortcuts list in the viewer's OS notation | `app/globals.css`, shell components, Electron |

## 1. Workspace and navigation

W3I displays **Web3Intelligence** in the workspace, Live voice control, About
page, update copy, and native dialogs; the installed bundle and release artifacts
retain the W3I name and the existing state paths.

The main window is a multi-pane workbench:

- Left sidebar: provider selector and source-specific project/conversation lists.
  It can be resized from 220–480px, hidden from its header, and reopened from
  the chat header. Project context menus can rename a display label inline or
  reset it to the provider-derived name. Session context menus and title-row
  double-click use the same inline editor; clicking the title in the chat
  header opens it too (same save path, `requestSessionRename`; hidden for read-only sessions). An empty name resets Claude and
  Cortex-store providers; Codex/Meta keep their native source of truth and
  reject reset because their app-server rejects empty names.
  Claude session names append the provider's `custom-title` record, Codex and
  Meta use `thread/name/set`, and Local/Grok/Kimi/Antigravity use the Cortex
  display-name store. Writable Grok/Kimi/Antigravity sessions expose Rename;
  read-only Antigravity imports and the contact-keyed Auto-reply panel do not.
  Active sessions refuse rename until stopped. Local CLI session context
  menus also Pin/Unpin a session, modelled on the Codex desktop app's
  `pinned-thread-ids` list: pinned sessions show in a collapsible **Pinned**
  section above the project groups (with their project name), stay listed in
  their project with a pin glyph, reorder by drag, unpin from a hover button
  or the context menu, and are per provider. Pins live in Cortex's
  `session-pins.json`; nothing is written to provider transcripts or to the
  Codex app's own state. Deleting a session or folder prunes its pins. A
  metadata-only exact resolver keeps an older pinned session visible even when
  it is outside its project's loaded five-row page, without adding that row to
  the project cursor. Project context menus also Pin/Unpin a project: the
  owner-only `project-pins.json` preference keeps visible pinned projects above
  every unpinned project for that provider, while Chat Lock and missing-project
  filtering still hide the row. A New Folder row shares the pin of its
  directory's project, and offers Pin once that project has a session. Its
  Delete all conversations also removes the folder, unless a delete failed, and
  keeps rows the user moved to another sidebar group. Deleting a project, or
  its last session, also removes the project's pin. Pin/session-pin mutations are sequenced so rapid
  actions or provider switching cannot publish an older response. The Auto-reply panel has no pin controls.

  Folder names can carry a color, and folders one tag, from **Color and tag…** in
  the project context menu. The Recents heading's **Categories** dropdown ticks tags
  to narrow the folder list (any ticked tag matches; Uncategorized is one of the
  choices) and opens tag management (add, rename, recolor, delete). The same
  tag management opens from **Manage tags** at the bottom of the **Color and tag…**
  popover, with a back arrow to the folder's own settings. In tag management each
  tag's color chip carries a chevron that opens the color picker in place, and the
  **New tag** row has the same chip, so a tag can get its color when it is created
  (left alone, the next unused palette color is used). Colors come
  from swatches led by the app's primary color, the system color picker or a hex field. A folder's own color wins
  over its tag's. The filter also applies to pinned folders, leaves the Pinned
  sessions section alone, and keeps showing the folder of the open or requested
  conversation. Hovering or focusing a folder header names its tag. Tags are shared across providers; a folder's tag and color are per
  provider. This is Local CLI only and changes nothing about the conversations.

  Local CLI session rows (including pinned rows) can also be dragged onto another
  sidebar folder, including a collapsed or
  empty folder. While dragging, the list scrolls whenever the cursor nears
  its top or bottom edge or moves past it, faster with distance, so a folder out
  of view stays reachable. This changes only the sidebar grouping: the session keeps its
  provider, original slug, transcript, working directory and resume URL. Moves
  are remembered per provider in renderer `cortex.sidebar-folders` preferences.
  A move onto a native project also remembers that project's name and directory,
  so deleting its last own session keeps the header and the moved rows there.
  Pinned project headers reorder by dragging within the pinned group; other
  folders keep their activity order and refuse the drop. A divider separates the
  pinned group from the other folders.
  A custom folder owns its directory's native project from the moment it is
  registered, so a first turn still in progress never shows a second header.
  An exact metadata overlay keeps moved sessions visible after reload even when
  they lie outside the source folder's initial five-row page, without changing
  native page cursors or project pin order. Older pinned rows use their resolved
  canonical identities for drag/drop even before their first sidebar move.
  `Cmd/Ctrl+N` starts a fresh draft in the current working folder, preserving
  the current sidebar placement; `Cmd/Ctrl+Shift+N` opens the native New Folder
  dialog, registers the selected folder immediately (even empty), and opens a
  draft there. Each Local project header also exposes a compact accessible `+`
  action that opens the same blank draft scoped to that project without sending
  a message or expanding/collapsing the group. The native File menu exposes both actions. The sidebar **Folder** button beside
  **New session** runs the same folder-creation action, and right-clicking **New session**
  also offers **Create new folder**. Every provider names a project after its
  directory's last segment (`lib/project-label.ts`); projects with the same name in
  one provider gain only the parent folders that tell them apart (`a/app`, `b/app`),
  and a user rename wins. The session catalog owns the name, and engine lists read
  it from there so the sidebar, routes and agent folder tools agree. The control in the **Recents** heading collapses
  every visible folder, or expands them once all are collapsed. Each folder's open
  or collapsed state is remembered per provider across restarts.
  Shift+F10 or the keyboard Menu key opens that context menu. Cancel does nothing.
  Agents can use the existing turn-scoped Cortex MCP to list/create/rename/remove
  sidebar folders and move sessions using the same stored grouping as drag/drop.
  `session_draft_open` accepts a folder ID to open a new blank session in that
  group; first-send adoption retains it. Folder creation creates a directory or
  registers an existing one, while move preserves cwd and provider history.
  Receipts come from the desktop workspace after persistence; unavailable desktop
  or unknown outcomes are explicit errors. No first message is sent automatically.
  Custom sidebar folders can be renamed or removed from the sidebar; removal
  returns their members to their original groups and leaves filesystem folders
  and transcripts intact. Deleting conversations in a regrouped folder targets
  exactly its visible canonical members, reporting partial failures. Project-wide
  chat locking remains available on original groups; regrouped members retain
  their individual session-lock action. Claude
  derives a project's default label from the
  newest transcript's recorded cwd when available, so hyphens in a directory
  name are not mistaken for path separators. Claude Desktop chats created with
  **No folder** show `Claude / No folder` for their generated scratch project;
  separate scratch projects retain their own identities and native session titles.
  Deleting a session or whole
  project forces a post-mutation catalog reconciliation before the API returns,
  so focus/poll reads cannot restore the deleted row from an older snapshot.
  An already-missing provider artifact is an idempotent success that still
  prunes Cortex state. Codex child-agent JSONL rollouts are excluded from root
  listings and all child-agent rollouts are deleted transitively with their root
  session, so an orphaned active child cannot resurrect a manually removed parent row.
  Once Call Assistant is installed and its runtime is enabled,
  the inbound-call assistant appears below the WhatsApp controls with an Arm
  toggle and a **Call history** disclosure that
  opens saved private Markdown notes in a read-only Markdown viewer or
  reveals them in Finder.
- Center: transcript, composer, setup/auth states, Git review, or App Store.
- Right workbench: a resizable, session-keyed tab strip for Browser, Terminal,
  File preview, Side chat and Mobile Emulator. `+` opens or focuses Browser
  **New page**; its Search and History sections are followed by the existing
  Workbench tool menu. Switching
  conversations hides the previous owner's tabs and returning restores them.
  `Cmd/Ctrl+1` through `Cmd/Ctrl+9` activate the corresponding ordered tab.
  `Cmd/Ctrl+W` closes the active tab only while Workbench or its native Browser
  page has focus; elsewhere it asks before closing the Cortex window.
  Every surface fills the complete active workbench panel. Terminal tabs start
  a shell when none is running and remove ended sessions. Each local send adds
  bounded hidden workbench metadata (active/open tabs, terminal shell/cwd and
  file-preview path/line) so the provider can resolve “this terminal/file”. It
  never adds terminal output or file contents without an explicit read.
- Session header actions are consolidated behind one anchored **Session tools**
  trigger. Passive App Program and Goal status remain visible; Workbench tools,
  contextual actions, Background Tasks/Subagents and the former overflow items
  keep their existing handlers and nested panels inside the mounted hub.

The Electron View menu mirrors the active session's Terminal and Browser tabs,
plus Git Changes, WhatsApp, and Cortex Reflex visibility. Renderer state is
authoritative and reports checkbox state back to the main process. Terminal uses `Cmd/Ctrl+J`, Browser uses
`Cmd/Ctrl+Shift+B`, and Git Changes uses `Cmd/Ctrl+Shift+G`. Panel visibility
is process-local per session; shared sizes remain in browser local storage and
app-wide settings use `settings.json`.

On macOS, the packaged View menu uses the system-provided Toggle Full Screen
item; the unpackaged development app and Windows/Linux use Electron's fullscreen
menu role.

HTML overlays register with the native-view occlusion provider so the embedded
browser does not cover modals.

### Storage (Settings › Storage)

Laid out like Claude Desktop's Storage panel: total, stacked bar and legend, then
Claude sessions, Codex sessions (when Codex has history), one "<provider> sessions" row for each of Meta, Local, Grok, Kimi and Antigravity that has data on this computer (`lib/storage/provider-homes.ts`; Meta and Local live in Cortex's state folder and are counted there, not again under Runtime), Local models (the shared Hugging Face, Ollama, Whisper and GGUF stores, with the Models panel's per-model delete inside Details), Runtime (App Store apps,
voice models, Claude Code versions, every other folder in the state folder) and
App caches and logs (including Electron's databases and browser profile) and Other
(what Cortex and the agents it runs leave in the system temp folder; measured and
cleanable, but outside the total and the stacked bar, and labelled as such — it is
the system's scratch space, not Cortex's own footprint), each with
Details; Open folder (Cortex, state, Claude, Claude Desktop, Codex, Codex Desktop, temporary files), Refresh and Clear cache and restart. Folders are measured by a
bounded async walker (symlinks not followed, hard links counted once). While a scan runs the header shows a spinner and a sweeping bar. The only
deletion of conversations is cleaning up sessions with no activity for 30/60/90 days (Claude, Codex, Meta, Local, Grok, Kimi; the last four go through their engine's own list, artifact paths and `deleteSession` in `lib/storage/engine-cleanup.ts`; Muse Code logs and Antigravity are display-only because Cortex cannot delete them),
after a preview and confirmation, each provider on its own; Codex's databases,
plugins and packages are display-only; Runtime lists each installed (or half-installed) App Store app with its size and an Uninstall that first states what is lost (the app and everything it saved, irreversibly; downloaded local models stay) and then runs the Store's own uninstall lifecycle (`components/settings/storage/RuntimeAppsPanel.tsx` over `components/app-uninstall/storeAppUninstall.ts`), while other Runtime folders stay display-only; models are deleted only through the Models panel (a model an app still uses asks for a second confirmation).
Other is the one group outside Cortex's own folders, and the only one that does not
count towards "Space you can free": the scratch folders Cortex, the
agent CLIs it runs and their uploads/transcodes leave in `/tmp` (and `os.tmpdir()`, a
different folder on macOS), which nothing else removes. Only a top-level entry whose
name starts with one of `TEMP_NAME_PREFIXES` (`cortex-`, `claude-`, `codex-`, `cc-socks`,
`local-whisper-`, `cua-`, …) and that the current user owns is ever counted, so another
program's temp files are neither listed nor deleted. Its cleanup takes a shorter window
than sessions — untouched for at least 1, 7 or 30 days — and after the preview each entry
is re-checked, so a folder a running task has written to since is skipped (that is also
why the live `claude-<uid>` scratch root is never taken while sessions are running).
See `plans/storage-management/`.

### Keep computer awake

Settings → Desktop has a **Keep computer awake** switch, off by default, that
mirrors Claude Desktop's option. When on, Electron main polls the metadata-only
`/api/session/running` feed every five seconds and holds one
`powerSaveBlocker('prevent-app-suspension')` only while at least one turn is
not already stopping. The system may still turn the display off; it just does
not idle-sleep. With no running turn the blocker is released, so an idle Cortex
never keeps the machine awake. Turning the switch off, or quitting, releases it
immediately. The section shows whether it is currently holding the computer
awake. It is Electron-only and hidden in web-only Next.

### Desktop pet

The Electron app starts Cortex Orbit as a dedicated frameless transparent window,
enabled by default. Orbit is a pearl-white robot kitten with a charcoal visor,
mint eyes, and Cortex's overlapping-circle chest emblem. It is always on top,
visible across macOS spaces and
full-screen apps, omitted from the taskbar, and independent of the main Cortex
window; therefore it floats above other applications rather than living in the
composer. On macOS it remains available after the workspace window closes and
until Cortex quits. On Windows and Linux it closes with the workspace so the
usual application-exit behavior is preserved.

The pet is normally click-through. A short press on its visible sprite or
Running card asks Electron to restore and focus the Cortex workspace; if the
macOS workspace was closed while the pet remained alive, Electron recreates it
once instead. A press-drag moves the pet without opening Cortex; release settles
it into the current display work area, snaps near edges, and persists the safe
position. Missing or disconnected monitors recover to a live work area. The
View menu toggles the feature. Right-click the pet or Running card (Control-click
on macOS) and choose **Close Pet** to disable it. This choice persists across
relaunches; View → Desktop Pet or Settings turns it back on. Closing the pet
does not stop active turns or quit Cortex. Settings controls enabled state,
small/medium/large size, pointer-following look directions, and position reset.

The active main-window session maps waiting approvals, working, streaming
review, completion, and failures onto the bundled v2 animation atlas. A normal
completion waves briefly; explicit Stop returns directly to idle. While one or
more Cortex turns are live, a compact Running panel grows below the pet. It
shows up to four workspace/voice labels, current lifecycle state, and the
provider mark for Claude, Codex, Meta, Local, Antigravity, Grok, or Kimi; an
overflow count represents additional turns. The list follows the server-side
active-turn registry, so it remains correct across conversation switches and
concurrent tasks, then collapses completely when the registry is empty. This is
display-only process state: no prompt, transcript, approval payload, provider
credential, filesystem path, control id, or session identity enters the pet
window or its persisted file.
Computer-control capture brackets hide both the Chat HUD and pet, while
coordinate actions move every overlapping Cortex overlay clear and restore it
afterward. Native all-workspaces, click-through, and real capture behavior still
require a physical-display smoke test on every release platform.

## 2. Local agent sessions

Users can select one of seven providers, view projects grouped by cwd, open a
session, start a new session in a chosen/default directory, send attachments
whose inline image previews remain inside their message bubble at narrow widths,
and continue the persisted conversation. Internal `.goal-eval` projects are
excluded from these lists, including evaluator sessions left by an older
development or packaged state root.

The local-session sidebar publishes one metadata-only project-head response:
every visible project contains at most its five newest durable sessions and an
opaque cursor for that project. **Load more** reads at most five additional rows
for only that project; the renderer never drains every catalog cursor in the
background. Exact provider/home/project/session
duplicates are collapsed at scan, persisted-read, and renderer boundaries; the
newest metadata wins without deleting provider history. Warm snapshots receive one
watcher fallback grace interval, while real filesystem changes refresh
immediately. Every project list participates in viewport observation—even small
projects—so the aggregate sidebar stays DOM-bounded rather than applying the
limit independently to each project.

For every cwd-backed local turn, Cortex supplies the server-resolved working
directory as authoritative project context. A request that can reasonably be
fulfilled by inspecting or editing that project proceeds there without asking
the user to repeat which project, website, design file, or codebase they mean.
The agent may still ask when project inspection cannot resolve a materially
important ambiguity, such as multiple plausible in-project targets.

During a turn the UI streams:

- text deltas;
- assistant message boundaries;
- thinking blocks;
- tool calls with parsed inputs;
- approval cards;
- goal and steering status; and
- auth/setup errors.

After completion the app shows the effective model at the end of the assistant
turn, rereads the provider transcript, preserves live-only metadata where
appropriate, and refreshes Git/Knowledge Graph state. Model attribution comes
from the completed provider invocation and provider-owned transcript, so it
survives a session reload without becoming assistant-authored text.

Opening a fresh local-agent session claims a renderer-only conversation owner
and replaces its visible chat atomically. The previous session may keep running
in the background, but its history, live tail and late callbacks cannot appear
beside the new draft Welcome surface. The draft keeps that owner generation
when its first turn adopts the provider's canonical session ID, so its prompt
and composer survive without borrowing rows from the previous conversation.

Open local Codex and Claude sessions follow provider-owned transcripts even
when the writer is another app or CLI. This includes the Codex app/CLI and local
Claude Desktop Code sessions whose `cliSessionId` resolves into the configured
Claude projects store. Persisted text, reasoning/work and tools update without
reopening. Cortex labels read-only observation **Following external session**;
an observed busy turn disables Send/voice without borrowing Cortex Stop/steer
ownership. Local macOS Claude Desktop sessions automatically connect recognized
native controls when opened. Stop uses the ordinary composer button and needs
Accessibility and a qualified Desktop version. Tool permissions use the same
approval card as Cortex-owned turns and are answered through Claude Code's
`PermissionRequest` hook, without Accessibility or selecting Desktop's session.
**Always allow this action** returns only Claude Code's suggested allow rules,
which Claude Code saves; independent file checks can still prompt for shell
redirections. Pending input is shown as waiting for approval instead of a
trailing thinking bubble. Website consent, other Desktop-only dialogs and MCP
requiring explicit user interaction still need Desktop approval. Native dialogs
stay read-only with an "Open Claude Desktop" link to the exact session. The
About page switch installs or removes the Desktop-only global hook.
See [Desktop session controls](CLAUDE_DESKTOP_BRIDGE.md) for qualification status.
Updates follow the producer's persistence cadence (not guaranteed
per-token streaming). Each native source still needs separate live qualification;
Claude Desktop cloud/remote sessions without local JSONL are not implied.

Session context menus can copy the session ID, reveal the provider transcript,
export a redacted normalized transcript, or delete the session when the provider
exposes deletion. A project-group context menu can start a
new session in that project's unambiguous working directory; it reports an
error instead of guessing when that directory cannot be resolved. It can also
delete all conversations in the group, one at a time, after a single
confirmation; the group then disappears because it has no sessions left, and
the emptied provider store directory is removed on a best-effort basis. The
project's own working directory is never touched, so a group whose directory is
protected, ambiguous, or already gone deletes exactly like any other.
Conversations that fail to delete are reported and the rest still go.

Writable local session and project menus can also create an encrypted chat
lock with a fresh four- or six-digit PIN. The canonical provider-owned session
bundle is encrypted with chunked AES-256-GCM; project scope applies one policy
to the project's current sessions. Its dialog warns that an external provider
tool can create a new plaintext session that must be locked separately.
Unlock-to-read keeps provider files sealed
and serves a decrypted in-memory normalized snapshot. A resumed turn restores
the canonical bundle only for the provider write, then reseals it immediately.
Leaving every Cortex surface focused on that policy starts its selected
5/15/30/60-minute timeout (15 minutes by default); OS/app lifecycle also revokes
the in-memory lease. Packaged macOS can optionally use Touch ID, while PIN stays
available. Locked chats move to a generic **Protected chats** section and hide
their title/cwd/session metadata until authenticated.

This v1 protection level is explicitly **canonical**: Cortex also removes or
filters its own caches, Memory, Knowledge Graph, export/fork/rewind derivatives
and every Cortex reader of vendor-global indexes, but it never rewrites shared
Claude/Codex/Meta/Antigravity/Grok/Kimi history/search/log/memory databases.
Knowledge Graph cleanup removes exact per-session contribution ledgers under
the graph writer lock; legacy or edited notes whose ownership cannot be proven
fall back to the full privacy rebuild. PIN key derivation and RSA key generation
run asynchronously in Electron main, and lock-status events coalesce redundant
renderer refreshes so cryptographic work and catalog reconciliation do not
freeze the desktop UI.
The lock dialog discloses those provider-global residuals. Strict global-store
redaction remains provider-specific future work; only an isolated Local Codex
home may advertise it after proving no external writer and full recovery.

In desktop mode, the project context menu also has **Open with ▸**. Hover,
click, or press Right to open its submenu. On macOS it lists installed Visual
Studio Code, iTerm2, and Finder from the system/user Applications directories;
other platforms offer the system file manager. A sidebar folder opens its own
directory; a provider project resolves to its canonical directory. Opening
rechecks that directory and app, and reports an error if either is unavailable.
The submenu stays inside the window at all font scales. Opening an app does not change the project's files or Git branch.

Cortex captures private session directory metadata by default for creation,
fork first-send, continuation and resume, keeping an existing record unchanged.
Open with resolves each session through Cortex metadata/existing fork receipts,
then provider metadata, then complete JSONL cwd records without a first-64-KiB
cutoff. A renamed or moved folder is followed by its file identity (macOS and
Windows), a folder copied elsewhere and then deleted is found by its
`.config.cortex.json` project marker, a resumed Claude session's transcript follows it, a project spanning
several existing directories offers them as a one-click choice, and projects
left in deleted temp folders are hidden from the sidebar.
Windows drive/UNC paths normalize slash spelling before comparison. See
[Session metadata](SESSION_METADATA.md) for the provider inventory and state contract.

Local chat popups use the shared composer: attachments and dictation, model and
reasoning, permission/reset, Ponytail, response style, Computer, Obsidian,
CapForge, installed Chrome DevTools controls, Action macro, and supported
skills/MCP/plugin menus. Settings use the ordinary session/provider stores;
opening a popup does not enable tools. Live voice remains absent. The desktop
bridge supports dictation permission, macro permission help, file reveal and
HTML/Archmap preview without duplicating the workspace.

Session context menus also expose **Continue conversation…**
(`components/session-continue/ContinueSessionDialog.tsx`). The dialog picks any
of the seven local providers, downloads the session as JSONL
(`/export?format=jsonl`: the provider's raw transcript, or normalized lines when
there is no raw JSONL or it exceeds the 25 MB attachment cap), and opens a new
draft for that provider in the source project's directory. The transcript is
attached to the composer and the prompt asking the agent to read the attached JSONL
transcript and continue from where it left off is prefilled; nothing is sent until the user presses Send. Unlike a
fork, there is no lineage, capability or hidden history: the new session reads
the attached file like any other upload.

In a local Cortex window chat, the agent can call `cortex.session_handoff` to
queue the same fork or JSONL continuation for another local provider. Cortex
asks for one approval even in Full mode, then waits until the current turn
finishes before preparing the target draft. The default sends the first prompt
automatically; `autoStart: false` leaves it in the composer. A later handoff
call in the same turn replaces the earlier one, and Stop cancels it. A portable
fork carries completed visible text only, so the agent must put needed tool or
attachment context into the target prompt. Background and realtime voice turns
cannot queue this window-owned action.
After the tool reports a queued handoff, the agent gives a brief final reply;
the target opens after that reply ends the source turn.

Writable local-session context menus also expose **Fork conversation…**. The
dialog chooses any of the seven local target providers and prepares an immutable
completed-history draft without creating a child or sending a prompt. It opens
with a bounded inherited text window and an empty composer. The first new user
message carries a short-lived archive/cwd-bound capability; the server injects
whole-turn inherited history only as untrusted hidden context, claims exactly
one provider dispatch, proves provider readback, persists one canonical target,
and emits a nonterminal adoption event. The renderer consumes that event once
and subsequent sends use the ordinary target-session route. Inherited rows stay
as one display-only prefix outside the normalized child transcript. Antigravity
still sends the bootstrap inline because `agy -p` has no separate hidden-context
channel, but its normalized reader removes the host-owned runtime wrapper from
the user row, title, later portable forks, and normalized exports without
rewriting raw provider history or its token cost. The automatic upward-scroll
loader finishes child paging first, then reads older
inherited rows from the immutable archive in bounded 100-row pages, preserving
the scroll anchor. A header action opens the exact parent, including across a
provider switch; fork-of-fork links traverse one exact parent at a time. Old tools,
approvals, schedules, goals, attachments, usage and private reasoning are not in
the portable archive. New archives retain content-free category counts for all
such omissions; the child lineage tooltip and first hidden bootstrap disclose
those counts without exposing omitted content, paths, model IDs or credentials.
Preparation resolves the exact provider-owned source file and asks the engine
for its full history rather than the sidebar/UI slice. This includes writable
Antigravity CLI history and read-only imported Antigravity history as parent
sources; imported history does not become a resumable Antigravity target. A
parent with a turn owned or shutdown-quarantined by this Cortex process is
rejected even when its persisted transcript has not yet recorded the active turn.
The Antigravity runner independently rejects every `import:*` resume with a
stable read-only error before checking authentication or spawning `agy`, so a
direct API/engine caller cannot bypass the disabled composer.
Native provider fork modes remain disabled until separate
binary/cutoff/persistence certificates exist.

The sidebar shows forks as a tree. A fork sits directly under its parent with a
branch line, oldest first, and the family takes the position of its most recent
member. The parent row has a chevron that hides or shows its forks (not
remembered across reloads; the open session's path always stays visible). An
unrenamed fork is titled `<parent> (fork)`, then `(fork 2)`, numbered among the
siblings currently listed, and a fork of a fork carries one suffix. This is
display only: provider transcripts and stored names do not change, and a user
rename or a contact name wins. The open chat's header uses the same title. A fork whose parent is in another project,
another provider, not loaded yet or deleted stays a normal row with a small fork
icon. The Pinned section keeps its own flat rows and titles.

An explicit Cortex rename of an adopted fork also writes a tiny fork-owned
`display.json` marker. This preserves the user's intent when a native provider's
catalog readback reports the renamed title as both `title` and `derivedTitle`;
without the marker the display-only `<parent> (fork)` projection could otherwise
replace the new name. Resetting a provider that supports reset removes the marker.

Opening a fork reads its inherited prefix beside the transcript. A session
already known to be a fork (this renderer's target link or the sidebar's links)
holds its messages behind the loading state until both are ready, at most 3 s
after the transcript settles, so inherited and new messages appear together; a later lineage is still
prepended. Any other session never waits. The prefix is immutable, so up to 32
are cached in renderer memory: a reopen renders at once and only re-checks that
the host still has the fork. Locking a chat clears this cache.

Completed assistant turns in a writable local session also expose an icon-only
**Fork from here** action beside the download action, with a hover tooltip and
accessible name but no visible text label. It defaults to the same provider in
the existing dialog; choosing another provider remains available. The server
matches a content/timestamp digest against its full authoritative transcript,
resolves the end of that completed turn and archives only the prefix through it;
later turns stay exclusively in the parent. Visible row numbers and paged message
indices are not accepted as cutoff authority. Missing/changed/ambiguous selections
fail closed. No fork action is offered for inherited read-only rows or while the
parent is running/externally observed; existing server busy/race checks remain.
Choosing the icon only opens the dialog; preparation still does not call a model.

User messages in writable Claude, Codex and Meta sessions expose an icon-only **Rewind to here**
action (`components/session-rewind/`, `lib/session-rewind/`). Clicking it only
previews the rewind: the selected message and every later turn are hidden, the
message's visible text goes back into the composer, and **Cancel rewind** (above
Send) shows the turns again; nothing changes on the server. Sending from that
preview rewinds the session itself first, then reloads the chat and sends the
message: `POST /api/session/<slug>/<id>/rewind` resolves the selected user message by the same content/timestamp digest as Fork
from here against the full provider transcript, cuts the Claude JSONL before that
user record (and its queue records), keeps rename records, writes atomically and
fails closed if the file changed or a turn is running. Removed records are kept
in `<state root>/session-rewinds/` (0600) for manual recovery. While a
single-message restart request runs, the action stays visible as a disabled
"Rewinding…" pill with a spinner (static under reduced motion).
Attachments are not restored and project files are not rewound (use the turn's
change card Undo for that). A provider cannot resume a session with no message
records, so the first message of a longer session, inherited fork rows, the
first row after them, rows whose previous turn is not loaded, and empty-text rows
show no action. When the selected message is the session's only user message,
Rewind changes nothing on the server and opens a fresh draft for the same
provider in the same folder with that message prefilled. The draft shows
**Cancel draft**, which returns to the untouched original. The original is
deleted (through the sidebar's DELETE route) only after the draft's first turn
is persisted; a failed first turn or leaving the draft keeps it. Codex and Meta (the Codex harness) rewind through the
provider's own app-server `thread/revert` instead of editing a file: the
selected message is matched to the provider turn it opened by visible text,
with its occurrence ordinal breaking ties; a count mismatch, a steering message
inside a turn, or the first turn fails closed. Cortex resumes the thread on the
same client path it uses for that thread (the Codex Remote Control daemon when
it owns the thread, else a dedicated app-server), lists turns, then reverts, so
the model, `codex exec resume` and the ChatGPT app all keep only the earlier
turns. Codex records the revert as a new history segment that the rollout
reader resolves (see PROVIDERS.md, Storage and parsing); nothing is backed up
because nothing is deleted. The whole rewind holds the session's turn lease.
Other providers show no action (`SESSION_REWIND_IN_PLACE`). Verify with
`bun run verify:session-rewind` and `bun run verify:codex-history-segments`.

**Background tasks** (`components/background-tasks/`, `lib/background-tasks/`)
lists what a Claude session started in the background — shell commands run with
`run_in_background`, and background sub-agents — in a header control next to
**Sub-agents**, like Claude Desktop's Background tasks panel. A new session shows it as soon as Claude identifies the session (`session_identified`), not only after its first turn ends — in print mode that first turn lasts until its background tasks finish. The control shows
the running count (with a spinner) or the finished count, and opens a panel with
a **Running** group and a collapsible **Finished N** group (ten rows at a time,
**Show more**), most recent activity first (running by start, finished by
finish time). Each row shows its description and elapsed time, or
Failed/Stopped/Ended; one row opens at a time and shows the command, the last
16 KB of its output (a skeleton while loading, refreshed while it runs, cached
and prefetched on hover once finished), a note only when it failed, ended or
was stopped by you, and **Stop** for a running shell. The trash
button hides finished rows for this viewer only (browser storage); nothing is
removed from the transcript. The list is rebuilt from the Claude transcript
(`backgroundTaskId` / `async_launched` launches and `<task-notification>`
completions), so it also covers sessions run from a terminal or Claude Desktop
and survives restarts. A shell with no completion record is **Running** while a
process still writes its output file and **Ended** otherwise; other unfinished
tasks are Running only while a Claude Code process holds the session. A turn on a
held stream-json process (`CORTEX_CLAUDE_HELD_SESSIONS=1`) stops the task with the
CLI's own `stop_task`. A one-shot print-mode turn has no such control channel, so
Stop signals the task's own process group: the shell Claude Code started as a
group leader with stdout on `tasks/<id>.output`, child of the Claude CLI. The turn
keeps running; Claude Code records the exit and the row shows **Stopped**. Stop
is macOS/Linux only (needs `lsof`); other providers show no control
(`BACKGROUND_TASK_SUPPORT`). Encrypted chats are read only while unlocked.

For **Codex** the same control lists the thread's background terminals: unified
exec commands that outlived their first yield (`lib/background-tasks/codex-*.ts`).
History comes from the rollout — a launch is an exec tool result that still names
a running process (`session_id`, or `Process running with session ID` from the
classic tool), the finish is the `CommandExecution` item with that process id,
whose `aggregated_output` is the finished row's output. Whether an unfinished
terminal still runs, its streamed output and **Stop** come from the Codex
app-server that holds the thread, through the experimental
`thread/backgroundTerminals/list` and `…/terminate` methods and
`item/commandExecution/outputDelta` (`lib/engines/codex-live-threads.ts`
records which Cortex-owned connection runs each thread). Codex's terminals live
and die with that app-server process. As in the Codex desktop app, Cortex
keeps that process after a turn ends normally (up to four chats): while its
background terminals run, so a terminal stays **Running** with live output and
Stop after the turn, and warm for up to 3 hours of inactivity (10 minutes while
Codex Remote Control is on), so the next message in the chat skips startup and
starts in about the model's own latency. Opening the chat counts as activity.
Stopping the turn itself still ends its terminals. While a chat is held this
way, opening it in the Codex CLI or the ChatGPT app reports that it is open
elsewhere. A terminal
killed with its process (Stop of the turn, release, quitting Cortex), or one in
a thread run by the Codex CLI or the Codex Remote Control daemon, shows
**Ended** with neither an explanation nor its partial output.
Stop is not limited to macOS/Linux for Codex. Verify with
`bun run verify:background-tasks`.

**Side chat** (`components/session-side-chat/`, `lib/session-side-chat/`) asks a
quick question about the current Claude, Codex or Meta session in a panel docked
on the right, next to the main chat, without adding anything to the main
transcript and without waiting for or interrupting a running main turn. Open it
from the header **More** menu ("Side chat"), Cmd/Ctrl+Shift+K, or by selecting
transcript text and choosing **Start a side chat** in the selection toolbar
(beside **Reply**), which pastes the selection as a `> quote` into the side
chat's own composer. The side chat is a read-only, ephemeral fork of the
session: Claude runs one long-lived `claude -p --resume <id> --fork-session
--no-session-persistence` process with stream-json input, only Read/Grep/Glob
and a PreToolUse guard (`scripts/side-chat-guard/`) that refuses any path
resolving outside the session folder; Codex/Meta use `thread/fork` with
`ephemeral: true`, a read-only sandbox and `approvalPolicy: never`. Nothing is
written to provider history, the sidebar or usage files. One side chat per
session; its panel visibility and selection prefill are keyed by the exact
provider/slug/session target, so switching conversations hides it instead of
retargeting the open panel and returning restores that session's UI state. It
survives switching sessions, follows the composer's Claude
model/effort (respawning the fork with a replay of its own history), and ends
when closed (with confirmation), after 30 idle minutes, when the session is
deleted, or when the server restarts. A refused start ("Send a message in the
main chat first…") or an ended side chat is shown in the panel with Retry/Start
new. A message sent while the fork is still starting (a large Codex thread can
take ~10 s) is held and sent once it is ready. It shares the right dock with the
browser and mobile emulator as sibling tabs; only the active tab is visible. In a narrow window
the side chat dock may shrink below the browser's 280px floor so it never
overflows the window. Other providers show no entry (`SESSION_SIDE_CHAT`).
Agents and Jarvis voice control the side chat through the Cortex MCP tools
`side_chat_status`, `side_chat_open`, `side_chat_ask`, `side_chat_interrupt`
and `side_chat_stop` (`scripts/cortex-mcp/side-chat-tools.mjs` →
`POST /api/session-side-chat/mcp`, active authorized turn only). They target
the session shown in the workspace (reported with `PUT /api/session-side-chat`)
unless a provider/slug/conversationId is named, reuse the panel's fork, and are
mirrored into the panel through a per-window queue the window polls with
`GET /api/session-side-chat` (`lib/session-side-chat/{agent,feed}.ts`,
`useSessionSideChatFeed`). Verified live: a typed turn and a Jarvis voice call
both asked the side chat and closed it, with the panel following.
Verify with `bun run verify:session-side-chat`.
An unsent fork draft shows a **Cancel draft** button right-aligned on
the composer's top edge, above Send (`DiscardForkDraftButton`, rendered through
the `composerNotice` slot). It removes the draft's relaunch-recovery hint and
reopens the parent, so the abandoned draft is not reopened on the next launch.
Once the first message is sent the action disappears; delete or archive the
child session instead. The host-side prepared archive is left as is.

Every finished message row also has an icon-only **Copy** action in the same
meta strip (`CopyMessageButton`). On assistant rows the action icons stay
visible (dimmed until hover) and lead the strip, with the timestamp trailing;
user rows reveal them on hover. User rows copy the visible text (injected
browser/runtime context stripped); assistant turns copy only the final answer
text, not tool or reasoning activity. It is hidden while a row is still
streaming and briefly swaps to a check icon after a successful write.

Every completed assistant turn with a final text answer also exposes an
icon-only **Speak** action in that strip. It reads only the visible final answer,
after the shared speech sanitizer has removed URLs/Markdown and summarized
large code blocks; it never reads thinking, tools, progress, or change details.
The active action becomes **Stop**, a different turn replaces the current
playback, and Live voice blocks/cancels one-shot playback so two assistant audio
paths cannot overlap. An explicit click first uses Codex app-server's ephemeral,
output-only WebRTC realtime `appendSpeech` path and the signed-in Codex account;
the peer uses a generated zero-gain input track only to negotiate Codex's
bidirectional audio transport and never opens or touches a microphone. The
speech process is retained for up to 60 seconds while the answer's bounded
speech chunks finish. If that experimental surface is unavailable or produces
no audio, Cortex falls back to the existing configured
OpenAI/ElevenLabs/Pocket PCM ladder. Thus a Speak click may send the
sanitized answer chunk to OpenAI through Codex, or to the hosted TTS provider the
user configured; Pocket remains the local fallback. No read-aloud transcript or
audio is persisted by Cortex. A failed Codex/peer/playback/fallback attempt stays
visible beside Speak with **Ask Cortex to solve the issue**, **Self-fix**, and **Retry**.
Self-fix tears down the failed speech owner and starts a fresh bounded attempt;
it never replays after inbound Codex audio has begun. Filtered Sentry reporting
keeps only route/status/trusted frames, never answer text, SDP, or audio.

A prepared-but-unsent fork also survives renderer relaunch through a bounded
content-free hint, for 24 hours; older hints are dropped at launch so an
abandoned draft does not reopen on every start. Cortex revalidates its durable status and history, mints a
new capability only for a still-clean `ready_draft`, opens an already-adopted
canonical target, and never retries a `reconciliation_required` dispatch.

Provider differences are intentional and documented in `PROVIDERS.md`.

### Claude and Codex API-key access

Settings → Accounts → **Model access** lets local Claude and Codex chats use either
the provider subscription login or a usage-billed API key. Keys are input-only,
stored in Cortex's per-app private state, and never returned to the renderer.
Switching modes keeps the inactive key and applies on the next provider turn;
removing it leaves the provider-owned OAuth login untouched. Environment-owned
credentials are shown read-only. Claude receives a fixed `apiKeyHelper` command,
so the key is not placed in argv or the provider environment. Codex app-servers
activate the key through `account/login/start` with an ephemeral credential
store; the shared `~/.codex/auth.json` used by Codex and ChatGPT web is not
modified. A key rejection opens a replace-key composer gate rather than the
subscription login card. Subscription quota controls are unavailable while a
managed API key is active because those turns use API billing.
In API-key mode the model picker is account-scoped: Claude reads the active
models from Anthropic's fixed `/v1/models` endpoint with that exact key, and
Codex reads `model/list` from the key-authenticated ephemeral app-server.
Subscription aliases, ChatGPT Web rows and bundled/fallback models are not
merged into these lists. A catalog failure leaves the picker empty with an
error instead of advertising a model the key may not be authorized to call.

### Meta Model API (feature-gated)

Meta offers API-key and Muse Code subscription modes in its setup panel.
Existing installs stay on API key. API-key mode uses Muse models through the
installed Codex app-server. It remains unavailable until the Cortex host sets
`CORTEX_META_MODEL_API=1` and the user configures a key in the Meta setup panel
or provides one through the supported host environment. The real key is held by
a fixed-destination loopback proxy; its isolated `CODEX_HOME` owns Meta
rollouts, MCP/plugin configuration, and native skills. Meta turns receive the
same host-owned per-turn capability predicates as Codex, including CapForge,
Comp AI CRM, Builder, Browser/context, Computer, Obsidian, OpenMontage, AI
Trader, and Postiz. WhatsApp and Cortex Reflex deliberately remain unavailable
for Meta; their unattended-execution review is separate. The host-persisted
Meta model selection wins over a stale renderer payload, and Meta-specific
developer instructions prevent Muse responses from identifying the Codex
app-server transport as their model/provider.
Subscription mode runs the official Muse Code CLI with the user's Meta Account
sign-in. Cortex keeps the API key when the user switches modes and projects
Cortex-started Muse sessions into the Meta sidebar; Muse Code remains the
session authority. This backend supports typed chat, streaming, approvals,
Stop, and steering with Muse Code's own tools. Cortex's Codex-harness tools,
goal/compact/rename/delete actions, and direct import of external Muse Code
sessions are not yet available there. The setup panel shows installation and
recently observed subscription usage. **Install Muse Code** downloads and
verifies the official CLI in the app, shows estimated progress and retryable
errors, then enables **Sign in with Meta**. The setup dialog and connection gate
use the active app name (Cortex or Web3Intelligence). Muse tools that finish
late retain their start order and stay in the completed turn's work disclosure.
Post-answer tool activity also stays in that disclosure, with the final answer
kept intact after completion and transcript repair.
The composer shows Muse's last-observed 5-hour and weekly remaining quota,
marks an unchanged observation stale after 90 seconds, and hides the control
when no subscription windows are available (including API-key mode). Muse
sub-agent cards show status and result previews, with read-only child history
in the drawer. The parent keeps the original tool rows in chronological order.
Warm hosts are shared across workspaces; quota polling does not keep them
alive. Incomplete turns can rebuild Cortex's projection from Muse's retained
log, without adding a full-history read to successful turns.
The **Sign in with Meta** button starts the official Muse login inside Cortex,
opens its device page in Internal Browser, and shows the confirmation code and
Cancel control while waiting. After the CLI completes, Cortex closes the login
browser and refreshes Meta readiness and models automatically. The setup modal
is dismissed while the browser is open so it cannot hide the native view.
Meta is offered in the compact Chat HUD only after the main window confirms it
is enabled and connected; otherwise the HUD points the user back to the main
window instead of opening a draft that cannot send.
When a Muse Spark Contributor model is selected, the model picker shows its
data-use tradeoff: prompts, attachments, relevant tool results, and replies
from that lower-priced, rate-limited model are used to train and improve
Meta's AI; availability is limited to select countries and accounts. Standard
Muse models do not add descriptive or pricing text to the composer; pricing
remains available in the Usage view.

## 3. Chat transcript and composer

### Transcript

Writable local sessions offer **Reply** when mouse/keyboard text selection stays
inside one transcript row. Touch/pen, composer/editor selections, inherited fork
history and disabled composers do not offer it. The anchored reply box shows up
to 1,500 UTF-16 characters of quoted text (without splitting surrogate pairs).
Enter sends through the composer's ordinary send/steer callback; Shift+Enter
adds a line, Escape or an outside click dismisses, and Cmd/Ctrl+Enter **Add to
prompt** stages a reply chip. Up to 99 staged replies precede the next composer
message and can be removed individually. Direct Reply leaves the composer text
and staged chips untouched. Composer locks and the active Local LLM steering
restriction also apply to Reply.

Reply drafts and staged chips live in renderer memory per full conversation key;
navigation/remount restores them, while relaunch clears them. Failed sends keep
the reply comment for retry. The box follows provider entry identity/timestamp
through streaming and history prepends; ambiguous/missing anchors hide it until
the entry is available again. Rows without provider identity/timestamp retain
only their mounted history-key anchor. User messages render quote snippets above
the comment. Copy and exports retain Markdown quotes without reply markers;
rewind and fork archives preserve the original provider text. Rewind refills
restore quote/comment chips in the composer before resubmission. Derived titles
prefer reply comments; Knowledge Graph/search snippets use the display form.

The renderer supports:

- user and assistant bubbles with provider branding;
- formatted text, inline/fenced code, and local-file affordances;
- images and generated-image placeholders;
- thinking disclosures;
- tool cards;
- per-message usage/cost metadata when available;
- visible model attribution in the completed local CLI turn summary (or at the
  end of an uncollapsed turn);
- change summary cards;
- interactive legacy `AskUserQuestion` modals plus in-turn shared question forms
  whose selected answers resume the waiting agent, and the same modal for Codex
  `request_user_input_async`, whose answer is steered into the running turn or
  sent as the next message once it has finished;
- fixable local error blocks; and
- live goal/approval/steering states, including read-only external Codex
  activity.

Local file links and explicit file paths in chat Markdown, inline code and
attachment chips open a read-only **File viewer** inside Cortex. The resizable
panel supports highlighted C/C++, JavaScript/JSX, TypeScript/TSX, Python, Go,
Rust, Java, shell, JSON/YAML, HTML/XML, CSS and SQL; plain TXT/logs; rendered
Markdown with highlighted fences and Source mode; images; and native PDF pages
without an installed document app. Image/video/audio use bounded local bytes.
HTML and HTM paths in assistant Markdown expose one file action rather than a
second `Open HTML` chip. That action opens the File viewer in **UI** mode for a
complete single-page file, with an **UI / Code** toggle and an expand action
that reuses the isolated preload-free HTML preview window. Explicit line
locations and ordinary file/review entry points remain source-first. HTML over
the bounded text-page limit remains available as paged source and through the
separate preview window instead of rendering a truncated document.
UI mode renders the current bounded page in an opaque script sandbox with
preview-local in-memory `localStorage`/`sessionStorage`; it has no Cortex/Node
bridge, does not share the W3I origin and resets that preview-only storage when
the iframe reloads.
Both the embedded UI and expanded window accept trackpad pinch/Ctrl+wheel
gesture zoom from 50–300%. Embedded zoom remains inside the sandboxed document
and preserves the content point under the gesture; it never scales the Cortex
workspace around the panel. Both surfaces first lay out against their real
viewport so the HTML's own media queries choose the responsive structure. The
expanded window then applies one measured visual fit transform on mount/resize,
after responsive CSS has resolved against the real viewport, so bounded desktop
mockups fill the canvas without changing their chosen layout.
Gesture zoom is a separate camera operation: the embedded document applies
crisp CSS zoom directly per animation frame, while the expanded window uses
Chromium's native visual pinch zoom. Neither changes the layout viewport,
re-runs responsive breakpoints or recalculates fit during the gesture. The full
window disables origin-shared page zoom, so a previous `file://` preview cannot
leak its scale into a later mockup.
Image pages expose the same bounded zoom, double-click, trackpad-pinch and
drag-to-pan behavior as the chat lightbox. Image and PDF pages share visible
50–300% zoom controls with a 100% reset; PDF zoom stays inside Chromium's native
plugin through a host-validated native zoom command rather than replacing the
PDF renderer. Initial native zoom discovery is best-effort: a slow PDF toolbar
keeps the readable document mounted while Cortex leaves its outer zoom controls
disabled until synchronization succeeds. Clicking the owned backdrop outside
the File viewer panel closes the preview; pointer interaction inside the panel
keeps it open.
A local file's context menu offers Open in Cortex, Reveal in Finder / Show in
Explorer and Copy path, including Shift+F10. HTTP(S) links retain navigation;
remote/library files retain their provider-owned fetch path. Main-workspace
previews can additionally be assigned an exact conversation owner. Their target
is kept in a renderer-memory owner map, supports atomic draft-to-durable
adoption, and is hidden rather than leaked when another conversation becomes
active. Popup/legacy callers retain the unowned overlay.

Implicit inline-code detection stays conservative: Git revision ranges such as
`main..feature`, `hash..hash`, and `hash...hash` remain ordinary code and never
become dummy local-file buttons. Explicit Markdown file links remain permissive,
including deliberate filenames containing consecutive dots.

The viewer uses a document-first header: filename, friendly type/size/modified
metadata, and a collapsed exact path. Reload stays visible; choose-file, Reveal,
Copy path, and Open in default app remain available in the **More** disclosure.
It includes line numbers/location targets, Find, wrap, copy, and translated
friendly error/unsupported states. Text reads are paged at 200,000
bytes and at most 1,999 newline boundaries. Retained lexical context is bounded
to 2 MiB; worker highlighting avoids parsing that prefix on the renderer thread.
Media/PDF previews have a 64 MiB source-file limit. Larger/unsupported files get
an explicit page number and plain-language notice, while raw byte/context diagnostics stay
under **Details**. Opening an external application remains explicit. Content and
selection are window-local and are never appended to the conversation.

Native reads require the exact trusted workspace or registered chat-popup top
frame, canonical regular files under home, the process temp directory or the
POSIX system `/tmp` root, or an exact file selected with the native picker.
Web-only mode reports that local reading needs desktop.

Invisible sub-agent coordination events never split one parent turn into
multiple `Worked for…` rows. While active, the parent owns one live work
disclosure; after its final answer, the same work becomes one collapsed
disclosure. A delivered child result used as the parent fallback remains visible
once and in chronological position.

Chat screenshots and tool-result images are actionable: clicking or pressing
Enter opens the existing full-image lightbox, while right-click retains Download
and Open actions. In the lightbox, double-click toggles the image between 100%
and 200%; the clicked image point becomes the viewport center as far as the image
bounds allow, with panning clamped so the image cannot be lost outside the
viewport. Trackpad pinch zooms continuously around the gesture point, keeping the
image content beneath the gesture stable while applying the same zoom limits and
viewport clamping. While zoomed, pointer drag pans the image with `grab`/`grabbing`
feedback and the same bounds clamp, so the image cannot be dragged out of reach.
The lightbox participates in the shared native-view occlusion boundary, so an open
Internal Browser cannot paint above the preview. Blob/data previews use the same
accessible interaction as remote images without persisting bytes into transcript
state.
Main and popup both mount preview handler/error support. Existing HTML and
installed document-app preview buttons remain available: HTML uses an isolated
window and document apps keep their existing per-app live preview window.
An explicit **Open HTML** click accepts a canonical regular `.html`/`.htm` file
at any absolute location. Cortex reads it through a bounded stable descriptor,
captures only same-folder referenced assets, and serves the resulting
process-memory snapshot from a product-scoped custom protocol. The page never
receives the original filesystem path, a `file://` origin, a preload, Node, or
Cortex loopback authority. A dedicated in-memory Chromium partition shares no
workspace/browser cookies or permissions; closing the preview drops the snapshot.

HTML paths created or presented by a local provider also show **Install as
app**. Cortex rereads that provider's transcript before accepting the path, so
the renderer cannot claim that an arbitrary local file was agent-authored.
Claude, Codex, Muse, Local LLM, Antigravity, Grok and Kimi use provider-specific
detectors over their normalized tool calls. Direct Write/Edit/patch evidence is
`authored`; Codex's normalized `exec` wrapper is inspected for both nested
`exec_command` writes and the current escaped JavaScript
`tools.apply_patch(patch)` shape just like its direct patch calls. A download command or
link without write evidence is `downloaded`.
Literal PowerShell `[IO.File]::WriteAllText` and named `Set-Content` writes are
also authored evidence, including bounded same-command literal variables,
`Join-Path (Get-Location)` and literal `[IO.Path]::GetFullPath` normalization.
Codex constant-command wrappers and the observed literal file-map/PowerShell
template are decoded statically, without executing JavaScript.
The single-call Codex wrapper may carry an `@exec` metadata line and literal
execution metadata before or after `cmd`; alternate cwd/shell, duplicate command
properties, dynamic expressions and trailing executable code remain rejected.
The observed literal file-map `Set-Content` mapper with fixed directory/SDK-copy
steps is also recognized.
The mapper accepts only relative source paths outside the SDK-copy destination;
aliases/traversal cannot turn an SDK-overwritten HTML file into authored evidence.
A bounded `Promise.allSettled` wrapper may contain
one literal shell call alongside literal read-only web queries; multiple shell
calls are rejected because their writes can race. Literal positional HTML paths
in here-string `Set-Content` pipelines exclude wildcards and expansions.
Comments, interpolation, computed/user-controlled paths, unknown expressions and
download/read results never establish this evidence. No renderer assertion or
file-existence check can promote trust.
The transcript action receives its source candidate from the canonical local
session identity, never from voice state. Resumed chats use the adopted session
URL; fresh chats use the provider's `session_identified` event until that URL is
adopted. This keeps Install available for fresh Antigravity and Grok responses
without allowing assistant text or a renderer-supplied ID to establish
provenance; the inspect route still rereads the provider transcript.
Location is a separate install decision: a source inside either the provider's
canonical Project or the current user's Home installs directly. A source
outside both remains inspectable, but Install shows a native
**Save & Install** confirmation. Only Electron main can add that
confirmation to the private host request. Acceptance writes a bounded immutable
copy under `<Project>/.cortex/installed-app-sources/` before installation;
Cancel writes and installs nothing. The original path remains the update
lineage, while the stored record also names the confirmed Project copy.

Inspection also classifies the source project without asking the user for a
folder or runtime. Starting from the transcript-proven HTML path, Cortex walks
only canonical ancestors inside the provider session directory and recognizes
an adjacent exact-field `cortex-miniapp.json`, Tauri's config plus Cargo marker,
Electron's package dependency plus main entry, the nearest web package/lockfile,
or a simple HTML fallback. Monorepos keep a nearest app root and a separate
workspace root; conflicting or malformed native markers fail safe instead of
guessing. A simple request therefore stays a manifest-free hosted app regardless
of UI size. The install dialog reports that hosted detection and requires no
native toolchain or Cortex Builder. Runtime-decision metadata distinguishes an
accepted explicit user request from a Cortex suggestion; suggestions require a
later user acceptance and native trust remains a separate gate. An eligible
authored Electron project can now progress from its hosted fallback through
exact-source trust, frozen dependencies, a verified local `.app`, and an
app-ID-owned native install without leaving the ordinary chat. An eligible
Tauri v2 project now has its own read-only preflight, exact-source trust copy,
frozen Bun/Cargo dependency gate, verified local compile, atomic install/update/
open and attached native PID/log lifecycle. It cannot enter the Electron bridge
path, and no DMG, publication or Builder path is implied.
For an Electron target, Inspect now performs a read-only native source preflight
before any native trust or execution. It deterministically hashes regular files
inside the provider project while excluding dependency/build/cache roots and
credential-bearing `.env*`/`.npmrc` files; symlinks, special files, root escapes,
more than 20,000 files, files over 100 MiB or more than 1 GiB aggregate fail
closed. The dialog shows `cortex-electron-v1` version, source hash/file/byte and
exclusion counts, authored/downloaded trust, exact `bun.lock`, exact Electron
45.x.y dependency, exact `packageManager:"bun@1.3.14"`, root `index.html`,
`package.json#main:"electron/main.cjs"`, required `cortex:build`/`cortex:run`
scripts, lifecycle scripts and native-dependency inventory. A foreign
`package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`, `yarn.lock` or
`bun.lockb`, or a standard Cortex script that invokes npm/npx/pnpm/Yarn, blocks
native eligibility. This preflight executes no source code and persists
no receipt. The dialog keeps its existing hosted app action and never calls
Builder.
The dialog (`components/installed-apps/InstallAsAppButton.tsx` with its
`useInstallAsAppState` hook) leads with the app name and icon, shows runtime
and origin as header chips, and puts blocking problems first. For an
Electron/Tauri target it shows the source preflight as one summary line
("All N checks passed", opened automatically when a check needs review or is
blocked) with the full check list, hash, adapter, commands and dependency
inventory one click away, followed by a numbered five-step list: install the
web version (the footer's **Install web version** action), prepare workspace,
install dependencies, build, install the native app. Only the current step
offers its button, and only the running action shows a spinner. External
origins collapse into one line.
Above the list, **Run all N steps** (or **Run remaining N steps**) chains the
hosted install, workspace, dependencies, build and native install. Every
native step still opens its own Electron-native, default-Cancel confirmation;
in a chained run that dialog offers an unchecked "Don't ask again for this
source revision" box, and checking it lets the remaining steps of that run skip
their dialogs for the same app ID and source hash for up to 30 minutes. A
source change, a Cancel or a failed step drops the grant. A running dependency
or build step shows elapsed time, its usual duration and its last output lines
(home directory redacted) and has a **Cancel** that stops its whole process
tree; the dialog may be closed meanwhile, reopening it shows the same run, and
a second request for a running step joins it instead of starting another.
While steps run with the dialog hidden, the project bar's setup button reads
**Setting up…**; a step that fails while hidden turns it into **Setup failed**,
and opening it shows that failure, scrolled into view, instead of a fresh check.
A failed step shows its one-line reason with the log behind **Show log**,
**Copy log**, and, inside the app's own session, **Ask agent to fix**, which
sends the reason and log to the session's agent. The same actions appear on a
failed run in the project bar and in the apps popover. Inspect also checks the
host toolchain before any native step: Bun 1.3.14 for both runtimes and the
pinned Rust toolchain for Tauri. A missing tool blocks the native steps with
the command to install it and a **Check again** button. The dialog, Settings ›
Installed apps (which now shows each app's Web/Electron/Tauri runtime and
offers Update only when one is available) and the native confirmations follow
the display language (en, vi, fr). The New app dialog lets the user choose
Web, Electron or Tauri; a native choice adds that runtime to the authoring
prompt.
Reopening the dialog shows the name and icon the app was saved with. The built
native app is bound to them as well as to the source, so renaming or changing the
icon makes it build again. Initials keep their accented letters and chosen colors
(`electron/installed-app-icon.js`, drawn by AppKit on macOS). Editing either one
on an installed native app marks the build and install steps as still to do and
turns the footer into **Update web**; running a step saves the new name and icon
first.
For an already installed hosted fallback, **Prepare Electron workspace** asks
through an Electron-native, default-Cancel dialog bound to the full source hash,
adapter/version, file/byte counts and script inventory. Acceptance rehashes the
provider source, then atomically copies only manifest-approved files to an
app-ID/source-hash-owned workspace and writes owner-only trust/workspace receipts.
No dependency, lifecycle script, build, native child or Builder action runs.
Repeating the exact revision reuses its workspace; a source edit marks prior
trust stale and requires another exact-revision confirmation. Uninstall removes
only that app's native trust/workspace roots.
After workspace preparation, installing dependencies on its own opens a second
Electron-native, default-Cancel confirmation bound to the current source hash,
`bun.lock` hash and adapter. Acceptance revalidates all three and runs only
`bun install --frozen-lockfile --ignore-scripts` inside the managed copy. The
child receives app-owned HOME/temp/cache directories plus a narrow environment
allowlist; Cortex/provider/GitHub/signing/proxy credentials and `NODE_OPTIONS`/
`BUN_OPTIONS` are absent. Success requires `node_modules`, writes a `0600`
`dependencies.json` receipt and is reusable only for that exact source/lock.
Failure or timeout promotes no receipt. Build/dev scripts, lifecycle hooks,
native launch, signing, publish and Cortex Builder remain disabled.
For Tauri, the same workspace gate binds `cortex-tauri-v1@1.2.0`, valid Tauri
v2 config/Cargo metadata, exact `@tauri-apps/cli` 2.x.y, `Cargo.lock`, `bun.lock`,
the same Bun package/script contract, exact `build.frontendDist:"../dist"`,
capability JSON, plugins and normalized sidecars. Its dependency disclosure runs
only `bun install --frozen-lockfile --ignore-scripts` and `cargo fetch --locked`
under pinned cargo/rustc 1.92.0 with app-owned HOME/Cargo/Bun cache/target roots.
No build script, Rust build script, binary or sidecar executes, and failure or a
toolchain mismatch promotes no owner-only receipt.
After that receipt, **Compile verified local Tauri .app** removes stale managed
`dist/`, runs only `bun run cortex:build`, requires a bounded regular
`dist/index.html` tree, then runs the pinned Tauri CLI with Cargo `--locked`,
app-only bundling and signing disabled. The adapter suppresses Tauri-controlled
build/dev hooks, snapshots `dist/`, supplies an Installed App icon and a default
main window only when the source defines none, then verifies bundle ID,
architecture and bytes before an ad-hoc signature and atomic receipt promotion.
Local install/update reuses the
same exact-owner rollback protocol as Electron. Native Start/Restart/Stop and
Debug also reuse the owned process tree and bounded redacted PID/log receipt,
with `process=tauri`; Start/Restart invokes only `bun run cortex:run` in the
managed source. No DMG, publish or Builder path runs.

Standalone native Mini Apps may instead use `@cortex/miniapp-cli-sdk` without a
Cortex process, host token or App API grant. Version 0.4 qualifies Codex,
Claude, Muse Code (`meta`), Antigravity, Grok and Kimi behind one
process/browser/stdio contract; Local LLM is intentionally excluded. An
Electron main process or Node/Bun sidecar fixes provider, cwd and authority,
then sends prompts over stdin/NDJSON or an owner-only temporary prompt file to the user's installed and
authenticated CLI. The SDK normalizes bounded session/message-delta/tool/
lifecycle events, permits one owned run, and Stop terminates its process group.
Read-only is the default. Workspace-write uses provider-specific fixed policy:
Codex sandbox review, Claude restricted file-edit tools or Grok's strict
sandbox and explicit file-edit toolset; the other adapters reject it. The native app must
disclose and fix write authority outside renderer input. Its browser entrypoint
is Node-free and accepts only an app-owned native transport; renderer requests
cannot select provider, executable, cwd, argv, environment or authority. Tauri
can use the same package's bounded newline-delimited stdio sidecar. Codex,
Claude and Muse Code are ephemeral by default. Antigravity, Grok and Kimi lack
a qualified provider no-session mode, default to persistent and reject an
explicit ephemeral request. A native host may set `persistSession:true`; the
first turn then writes the provider's ordinary transcript, later `run()` calls
resume the captured ID, and a relaunch may pass the app-saved ID back as
process-side `sessionId`. Cortex indexes that same provider transcript under
the matching provider/cwd, so no import, mirrored chat or Cortex host call is needed.
This is direct CLI use, not a fallback through Cortex, and it creates no Cortex
session or app record of its own.
After the first provenance-verified inspection, Cortex persists the Project's
primary Mini App entry and its authoritative source-session identity in the
product-owned Installed Apps store. Every local-agent session whose verified
cwd resolves to that Project gets the same project toolbar, even when its own
transcript never mentions the HTML file. When the row does not exist yet, the
backend reads the current provider's full transcript to bootstrap it; renderer
history paging is not required. Later transcript discovery updates the row,
but it is no longer the display-time source of truth.
The bar also retries a bounded transient desktop-host inspection and rescans
when the transcript worker prepends older history. Native projects expose the
next setup action directly in the bar—**Install as app**, Prepare, install
dependencies, Build or final **Install native**—instead of ending at a passive “Native pending”
label; each action still enters the existing confirmation-gated flow. The
visible project kind follows the detected runtime—**Web app**, **Electron app**
or **Tauri app**—rather than retaining the generic Mini App authoring label.
Packaged Cortex includes the SDK's publish allowlist at
`standalone/miniapp-cli-sdk`. An authoring agent vendors that directory
into `vendor/miniapp-cli-sdk` and uses a project-relative `file:` dependency, so
the native app is self-contained and does not depend on an unpublished registry
package or the Cortex install path after dependency preparation.
Authoring intent treats an explicit “native app” or “desktop app” expansion as
`native_runtime_requested=auto`. For an existing HTML/JavaScript Mini App it
selects managed Electron by default, preserves the hosted HTML as
renderer/fallback, and carries existing AI/database behavior into SQLite plus
the bundled CLI SDK. It may select Tauri when the project clearly favors Rust
or a smaller runtime. It must not stop at hosted Install as app or replace the
project with an unmanaged SwiftUI build. A native desktop request that also
mentions AI plus database/query behavior automatically selects direct CLI;
conversational AI automatically requests a persistent provider session.
The same context has one action vocabulary for non-technical wording. “Install
on my computer”, “open separately” and “like a normal app” map to
`requested_action=install` and the visible **Install as app** action; those words
alone never authorize Electron/Tauri and never justify an unmanaged SwiftUI/Xcode
project. “Run it”, “open it”, “try it” and “show me” map to
`requested_action=preview` and the visible **Run** action. Preview guidance must
present the exact proven `index.html` so the Mini App bar can bind it and must
not start `http.server`, Vite/Next, `file://`, a package script or a native
process as an approximation. Native requests name the exact next visible gate
instead of bypassing it with a command.
Every managed Electron expansion vendors the CLI SDK, whether or not the message
mentions AI: “extend/expand this app to Electron”, “turn this app into a desktop app”
and a request naming a DMG all count. The app gets the
`window.miniAppCli` transport, existing `window.cortexApp.llm.invoke` calls move
to it, and no AI interface is invented. Asking for Cortex-hosted AI or a manual
API key keeps that path instead; Tauri adds the SDK only for AI/CLI requests.
AI/LLM authoring is standalone-SDK-first. Any generic AI/LLM app request
automatically expands to managed Electron/Tauri and uses the bundled
`@cortex/miniapp-cli-sdk`, even when the user does not mention native, a
database or a CLI. This keeps the finished app usable without Cortex running.
`window.cortexApp.llm.invoke`, manual API keys, direct provider APIs or another
SDK are selected only by an explicit user request. The paths are mutually
exclusive in generated guidance, so direct CLI work never retains
`llm.invoke` as a fallback.

**Computer control for standalone Mini Apps (SDK 0.5).** A native Electron or Tauri
Mini App can let Codex or Claude look at and operate the desktop apps its user
chose, without Cortex running. The kit's `electron/cortex-cli.cjs` adds a
"Computer control" menu: Set up (downloads the pinned, hash-verified
`cua-driver` into the app's own data folder, so macOS Accessibility and Screen
Recording belong to the Mini App, not to Cortex), Choose apps, Allow computer
control (a native consent that names the apps and optionally allows clicking
and typing, asked again after an app update or a list change), Check
permissions, and Stop. While the AI controls the computer an always-on-top
indicator with Stop, a dock badge and the global Cmd/Ctrl+Shift+Esc shortcut are
shown; a first click/type per task asks again. The page can only call
`stopComputer()`. Apps must already be running (`app_not_running` otherwise);
Linux and the other four providers are not supported. Declaring the
`computer:control` capability marks the app as needing a native runtime. Cortex's
own hosted HTML preview offers the same grant through a "Computer" pill drawn
outside the page, per window and temporary, reusing Cortex's own installed
driver (so the permissions are Cortex's).
Negated credential clauses such as “without asking me for an API key” and
“do not ask for an API key” preserve automatic native/CLI routing. An affirmative manual
fallback after “but” remains an explicit credential request.
Only one native provider process may write a session at a time. SDK resume maps
an active Codex writer to retryable `session_busy`. When Cortex continues a
session whose rollout originator is external `codex_exec`, it now releases its
idle app-server writer after the turn instead of holding it warm, so the Mini
App can resume the same ID again; a genuinely running turn still owns it.
Once frozen dependencies are ready, the floating dock exposes **Native**.
First run uses a separate default-Cancel disclosure: the app-owned main process
runs through the hash-bound `bun run cortex:run` entry with the user's OS
authority, Cortex cannot audit arbitrary Node actions,
and an exact official Electron runtime may be downloaded through the package's
bundled checksum table. Acceptance writes owner-only runtime and native-run
consent receipts bound to source, lock, adapter, platform/architecture and
binary hash. Electron main then owns one detached process group per Installed
App; Start reuses an exact live run, Restart replaces it, Stop terminates the
whole tree, and uninstall/controller disposal stop it before removing state.
The child uses an isolated profile/HOME/temp/cache without Cortex/provider/
GitHub/signing/proxy credentials. Builder, build scripts, signing and publish
remain outside this development-run path.
Native source authoring has one pre-trust package exception: the agent may run
only `bun install --lockfile-only --ignore-scripts` to create the required
`bun.lock`. It must leave no `node_modules`, execute no lifecycle script and run
neither `cortex:build` nor `cortex:run`; frozen dependency preparation remains a
later Cortex-owned confirmation gate.
For an Electron source with a ready local runtime, the dock's **Debug** action
opens Cortex-owned process diagnostics instead of the hosted preview DevTools.
It binds the exact app/source/run receipt, shows PID, source/runtime hashes,
start/exit/signal state, and tails live redacted stdout/stderr plus Electron
renderer console output. The bounded current-run log is also written mode
`0600` inside that source-hash managed workspace; stopping or a failed exit keeps
the diagnostic available until the next run. Cortex never accepts an arbitrary
PID, port, command, or log path from the renderer.
The Installed App dialog can also create a verified local macOS `.app` or
Windows x64 Electron app without Builder. Windows creates an unsigned `.exe`
with its runtime/resources, verifies the PE architecture, identity and complete
artifact hash, and creates an app-ID-owned Start Menu shortcut/AUMID on install.
It does not invoke macOS packaging tools. macOS keeps the signing flow below;
Tauri's local platform gates are unchanged.
A separate default-Cancel disclosure first runs the exact source's
`bun run cortex:build`, accepts only a bounded non-symlink `dist/index.html`
tree, then runs Cortex's fixed packager: it copies the checksum-verified Electron
runtime, exact managed source, generated `dist/` and frozen dependency tree,
derives the bundle ID from the stable Installed App
UUID, synchronizes title/icon, applies an ad-hoc local signature and reads back
bundle identity plus architecture before promoting an owner-only receipt. It
does not run dependency lifecycle scripts or create a DMG. Native dependency
projects fail closed until exact Electron ABI rebuild support is available.
A `bun` on PATH may be a symlink (Homebrew, npm): the builders launch the binary
it resolves to, and skip links to differently named version-manager shims. A
failed build or native install shows its last output lines (home path removed)
above the dialog's buttons, and a missing Bun says so.
Installing or updating the native app on its own adds another default-Cancel
native gate bound to the exact source/lock/runtime/artifact hashes. Electron
main verifies signature, bundle identity, architecture and whole-tree hash in a
private staging directory, stops only processes whose executable is under the
Installed App's owner directory, swaps by rename, force-registers the bundle
with LaunchServices, imports and reads back its Spotlight bundle metadata, then
launches the exact installed executable with the bounded native capability only
in its environment, never argv. Registration gives Spotlight and Dock the
installed bundle identity/icon while keeping the broker token process-private.
LaunchServices registration remains mandatory; `mdimport`/`mdls` is best-effort.
If macOS indexing is disabled, slow or excludes the location, installation still
commits and the dialog tells the user to open the app from Cortex or Finder.
The runtime record commits only after
that launch and receipt readback succeeds.
Copy, identity, signature, launch or record failure restores the prior owner and
receipt. Open then verifies and launches that native executable. A copy that is
already running is brought forward instead of started twice; an Electron copy
this Cortex session cannot serve (it was started before Cortex, or from the Dock)
is restarted so its AI works. Uninstall
stops the same exact owner before removing its bundle, receipt and app-owned
workspace. This local flow creates no DMG and never invokes Cortex Builder.
A lost completion response is reconciled against the authoritative runtime
record before rollback, preventing a committed new record from pointing at
restored old bytes.
Adapter `cortex-electron-v1@1.3.0` also injects a fixed Cortex native bridge,
portable-storage runtime and bootstrap into the verified artifact. The packaged
`main` points to that bootstrap, which pins Electron `userData` and `sessionData`
to `<product> Installed Apps/<uuid>/native-runtime`, installs the fixed top-frame
IPC handler, then loads the source project's original main. `storage.*` reads
and writes the same UUID-owned portable store directly, so it survives updates
and works while Cortex is closed. An owner-only cross-process lock serializes
native and hosted writers. Cortex main still owns one product/app-scoped Unix
socket or Windows named pipe and a memory-only per-build token for `llm.invoke`
and `openCortex`; launch passes that capability only to the native main process.
A sandboxed context-isolated preload may expose only typed `storage`,
`llm.invoke`, `app.info` and `openCortex` methods.
Tauri does not receive this Electron bridge; its UUID-derived bundle identifier
already isolates WebView/local app data, and Tauri source must use its own
localStorage/IndexedDB or an explicitly declared storage plugin.
Renderer JavaScript never receives the endpoint, token, environment, `require`,
`ipcRenderer`, Node primitives or a raw call method. Every call is rebound to
the exact Installed App/source/artifact tuple. Exact pending installs may use
portable storage before the runtime-record response commits, but LLM/app calls
remain blocked until the authoritative record matches. When Cortex exits, the
app stays open and `storage.*` plus local `app.info` continue; only
`llm.invoke`/`openCortex` fail as `host_unavailable`.
On a later Cortex start the dialog renders an explicit local-app readback state,
then exposes **Open app** as soon as the persisted native artifact/runtime tuple
matches—even when the optional hosted fallback snapshot is older—so it never
flashes a misleading rebuild action during receipt verification.
Hosted installation now has two compatible snapshot layouts. A one-file app or
an app with only direct local assets retains the legacy flat hash/layout. When
CSS imports another stylesheet, an ES module imports/exports another module,
inline/module code creates a Worker/SharedWorker or `new URL`, a dependency lies
elsewhere inside the detected project, or `cortex-miniapp.json#include` names a
runtime-discovered asset, Cortex captures the recursive graph. The install
dialog reports the captured project-file count. Files keep project-relative
paths under the immutable snapshot, while every local reference is rewritten to
the product protocol's bounded `/project/` namespace. Symlinks, special files,
root escapes, missing explicit includes and changed-during-read files fail
closed; 2,048 files, 20 MiB per file and 100 MiB aggregate are the initial caps.
Every installed hosted app also receives level-1 structured portable storage at
`window.cortexApp.storage`. `get`, `set`, `delete`, prefix `keys`, `info`, and
callback or batch `transaction` store JSON under the stable Installed App UUID,
not the snapshot hash or Chromium partition. Updating/relaunching therefore
keeps data while an uninstall removes only that app's portable root. Transactions
use optimistic revisions, an owner-only interprocess writer lock and one atomic
write; keys, values, operations,
key count and total bytes are bounded. This API is intended for non-secret app
state that must survive hosted → native runtime changes. `localStorage` and
IndexedDB remain runtime-local and are never silently migrated.
Hosted apps can also open up to three bounded same-app secondary windows through
`window.cortexApp.windows.open/list/focus/close`. A stable, validated window name
reuses/focuses the existing child; `main` is a focus target but cannot be opened
or closed as a child. Each page must be an HTML document already present in the
immutable v2 project snapshot, shares the app ID, partition, portable storage
and grant-shaped preload, and receives its exact name from `app.info()`.
Arbitrary URLs, uncaptured files, traversal, `window.open`, renderer-selected
preloads and extra native authority remain unavailable. Source update reloads
all live app windows; grant reset, uninstall and controller disposal close the
secondary registry.
One lifecycle-bound hidden page can run through
`window.cortexApp.background.start({path})`, with `status()` and `stop()` on the
visible app. The path must be captured HTML in the immutable v2 snapshot. It
shares the app partition and portable store but uses a dedicated preload that
exposes only `storage`, `app.info()` and self-stop—no LLM, child windows,
notifications, files, processes or Node. Repeating the same start reuses the
page; another path replaces it. The page is timer-unthrottled while a visible
app window exists, stops when the last visible main/child window closes, and is
also destroyed by grant change, uninstall or controller disposal. This is not a
scheduler, launch-at-login service or OS daemon; those remain native-expansion
features.
Local miniapp authoring does not route through Sites or another hosting
connector unless the user explicitly requests web hosting/publication. Preview,
local installation, native packaging and Cortex Store publication are separate
flows; the latter two do not change the simple hosted default.

After a provider final answer names an inspectable HTML artifact, the ordinary
chat shows one compact floating Mini App dock beneath the composer, alongside
the separate quota control. The newest assistant
artifact is only a candidate: `/api/installed-apps/inspect` still rereads the
provider transcript and file before the bar appears. If a later edit turn names
only a secondary HTML file that does not independently pass provenance/project
inspection, the bar tries older assistant candidates and retains the last valid
project entry instead of disappearing. Hosted actions are real
runtime operations—Run/Reload the isolated preview, open UI or Code in File
viewer, attach Chromium DevTools to the preview, and Install/Update/Open the
local app. A ready Electron runtime changes Debug to the exact Cortex-owned
native process/log panel. Project/runtime identity stays compact, Installed App is icon-only,
and a ready Electron source receives a separated Native control with a short
status dot/label. Build and Publish remain hidden until a future native-runtime receipt
and Builder distribution capability make those actions executable.

An installed artifact is an immutable, content-addressed HTML/local-asset or
recursive hosted-project
snapshot with a dedicated desktop window, custom product-scoped origin and
persistent partition. Settings › Installed apps opens, updates and changes
permissions; uninstalling is in the session toolbar's **Apps** list. A source hash change is reported as **Update
available**; updating resets permissions to level 1. A new HTML path in the
same provider session shows explicit **Update existing app** versus **Install as
new app** choices. An update keeps the app ID, launcher and partition, advances
its visible revision, and adopts the new source path; ambiguous siblings never
update silently. The install dialog can ask the provider currently selected in Cortex for a
bounded color/motif icon design, rendered locally without accepting model SVG,
script or remote image bytes. Codex icon/app inference resolves the live strict
model catalog first; if the saved model is unavailable to the current ChatGPT
account, it uses the catalog's active supported model and compatible reasoning
instead of sending a known-invalid request. Claude app/icon inference uses the
live `sonnet` entry (Sonnet 5.5) and similarly clamps reasoning to its catalog
capability. Grok likewise replaces a stale saved model with the live catalog's
active supported model. Level 1 offers isolated
model inference without MCP tools. Level 2 adds always-on-top, one validated
global shortcut, native notification and tray capabilities. An installed app
may request level 2 from an explicit user action; Cortex owns the native dialog,
and `notifications.show` resolves only after Electron reports that the desktop
notification was shown. Browser `Notification.requestPermission()` is always
denied in the isolated partition and `alert()` is not a notification fallback.
Level 3 is limited
to locally authored artifacts and adds bounded file/process IPC; native dialogs
still approve actions unless the user explicitly remembers that action for the
current snapshot. External executable assets are downloaded into a new snapshot
before level 3, while data fetches remain origin-allowlisted. Revocation takes
effect immediately and terminates app-spawned children.

macOS launchers are clone-on-write app bundles under
`~/Applications/<product> Apps/<id>/<title>.app`; Windows uses a cleanly named
shortcut inside an ID-owned Start Menu directory. Windows writes the shortcut
through Electron's native shell API, with a per-app AUMID and Windows-safe title;
development launchers include the Electron app entry path as well as the app ID.
Each launches a minimal
installed-app shell process with its own bundle/taskbar identity, icon, native
profile and loopback server. It works while Cortex is closed and never shows the
main workspace. A user close of the shell's final app window explicitly enters
the normal `app.quit()` lifecycle, so the private Next utility child exits too;
programmatic destroy/reopen paths do not trigger that callback, and closing an
artifact window hosted by Cortex never quits the Cortex workspace. There is no
App Store registration, subscription gate, sharing, export, or sync. Miniapps
and manifest App Store apps use the same AG-UI
`llm:invoke` gate and current Cortex provider/model/reasoning; install no longer
stores or asks for a separate miniapp provider. Legacy `llmProvider` records are
readable but ignored. Muse and Antigravity share the strict tool-disabled
headless adapters. Antigravity runs one sandboxed ACP session with empty MCP inventory,
denies every permission request, keeps CLI/app state under a private temporary
Gemini root and removes it after the call. Claude, Codex, Grok, Muse and
Antigravity are supported by shared AG-UI; Local LLM and Kimi fail explicitly
when selected because their runtimes do not yet expose an equivalent no-tools bridge.
Each successful `window.cortexApp.llm.invoke` is also written to a Cortex-owned,
read-only app conversation. The provider call itself remains tool-disabled and
one-shot; Cortex does not forge a Claude/Codex/Grok/etc. native transcript. The
normalized user/assistant turns live under the source Project's `llmInvoke`
child folder and are projected into the selected provider's Cortex sidebar. For
example, `~/Documents/RemindMeMiniApp` becomes the `RemindMeLLM` project backed
by `~/Documents/RemindMeMiniApp/llmInvoke`. Identity is stable per installed
app, selected provider and AG-UI thread, so later runs append, while a new thread
or provider creates a separate conversation.

After the first successful invoke, the installed window receives a host-owned
floating **Open conversation in Cortex** button. The HTML page receives no
project path, provider session ID or navigation method. Electron binds the click
to the installed app sender and resolves the latest persisted app conversation.
If Cortex is closed, a product-scoped link containing only the installed app
UUID cold-starts Cortex; installed-app shells never register themselves as the
product protocol handler. Before a successful invoke, non-LLM apps and
manual-key-only apps have no conversation action. Bridge-looking text in page
content, comments, strings or regular expressions still does not grant LLM
authority; executable script or an inline event handler must actually call the
bridge.
Settings › Installed apps exposes **Open conversation** only after a persisted
runtime conversation exists and closes Settings after Cortex accepts navigation
to that new read-only session, never the earlier authoring session.
When a turn asks a provider to author an HTML app with LLM behavior, Cortex
adds native guidance explaining that a completed local HTML entry file can use
the artifact's **Install as app** action to become an independently launchable
desktop app. Install/update remains an explicit user/host action, so provider
output never claims it already succeeded. Authoring context explicitly marks
whether the request is an app, whether it asks for AI, and whether it explicitly
asks for manual credentials. It also separates an exact Electron/Tauri request
from native-capability phrases: the former is a message-bound user request,
while the latter produces a Cortex suggestion that must be accepted before
runtime mutation. Both remain separate from native trust. Simple requests
must stay one HTML entry plus local assets when that is sufficient: the agent is
forbidden to add a framework, package manager, manifest or native scaffold merely
for possible future growth, and it must not ask the user to choose a project root
or runtime. A native request keeps the same HTML anchor/session/project, but until
the native local-runtime phase ships the prompt explicitly forbids claiming that
Electron/Tauri was built or installed; the hosted preview/install limitation must
be stated when relevant. Non-AI apps must not grow invented model UI. AI
apps must prefer `window.cortexApp.llm.invoke`. Without explicit credential
intent, API key/provider/base-URL/model fields remain forbidden. When the user
explicitly requests their own key or endpoint, the agent may add an optional
manual fallback behind a clear user switch, while AG-UI remains the default;
the key stays page-memory-only and the UI discloses direct provider egress.
Inspection blocks direct credentials/endpoints without the bridge but accepts
AG-UI-first apps with that explicit fallback. Ordinary application storage
identifiers such as `storageKey` are not credentials, and a bounded alias such
as `const app = window.cortexApp` retains bridge provenance.
The same authoring/inspection contract requires desktop notifications to use
`window.cortexApp.permissions.request(2)` plus
`window.cortexApp.notifications.show`; browser Notification-only apps are
blocked before install.

Chat text uses CommonMark and GFM: headings, nested lists, task lists, tables,
quotes, emphasis, autolinks, fenced and indented code. Single newlines remain
visible line breaks. Tables scroll within the conversation and copy as Markdown
(with alignment) or TSV. Code has a language label and a top-right icon copy button (raw code, confirms
with a check icon),
a wrap/truncate toggle and expansion after 30 lines; a curated highlighter loads after a fence closes
or the turn finishes. Every code row carries a line-number gutter (CSS counters,
so copy and selection stay clean) and `diff` fences highlight unified hunks. Closed `mermaid` fences render as bounded SVG diagrams
after streaming settles. Incomplete, invalid or oversized diagrams stay in the
existing code-block surface, so their exact source remains readable and
copyable. Mermaid loads only when needed and uses strict rendering without
enabling raw Markdown HTML. Rendered diagrams have a full-screen viewer with
50–300% controls, cursor-anchored trackpad pinch zoom and drag panning while
zoomed. Large code blocks remain plain text with a notice that
highlighting is paused, mirroring Claude Code. A codespan that is exactly
one http(s) URL renders as a link, and images that cannot render keep
their alt/title text (else the bare URL). `owner/repo#123` refs link to
the GitHub issue, nested ordered lists use `1./a./i.` depth markers, and
table headers carry `scope="col"` for assistive tech.

Streaming uses Streamdown 2.6.0 with memoized blocks and incomplete-syntax
repair. Partial link targets and unfinished table rows are withheld, while
final/history rendering uses the original text without repair. In ChatGPT web
transcripts (main view and sidechat), assistant replies render ChatGPT markup
instead of raw tags: its 69 layout/text primitives (boxes, rows, grids, titles,
lists, tables, media) with their spacing, size, colour and radius attributes;
controls show as inert labels, except a button that only opens a page, which is a
link. Inline `<svg>` diagrams are drawn. `Chart` (bar, line, area, with a legend
and a data table), function graphs, `LinkCard`, `Link`, `ProductCard`, `Rating`,
`AsyncImageGroup`, `CodeBlock`, `WritingBlock`, file citations, the file list and
the "Sources" control also render. Other known ChatGPT components keep their own
wording plus a note to open them in ChatGPT, never the raw tag. Sections that are
small programs (sliders, quizzes, `{#each}` loops) show one "open in ChatGPT"
notice, because Cortex does not run reply code that needs state or input (data-only constants, loops and
conditions are expanded first by an interpreter that never uses eval). It also renders `Entity` names, `Cite`
source chips, a click-to-play `AsyncVideo` YouTube card, `AsyncImage` as the
found picture linking to its source page, `MapWidgetV2`/`MapWidgetV3` as a place list (grouped by day for V3) with map
links, and `:::writing` blocks as titled draft cards with a copy button.
Unresolved citations and videos are hidden rather than shown as ids; an
unresolved image shows its search text. Source attributes are never copied to the page; code examples
and user messages remain literal. CLI sessions and other providers are unchanged. Other raw HTML is escaped and unsupported link schemes remain labels. The same renderer serves
work/reasoning, approvals, council, voice and errors. User messages support a
Raw/Rendered toggle when formatting is relevant and expand past 25 lines; message
copy retains the source text and leading slash commands stay highlighted.
The main ChatGPT view and the sidechat render identically, through the shared
`ChatGptTranscript` wrapper: both display attached inline HTML widgets in their original
positions between prose sections, with separate frames for separate mockups.
Both visualize references and metadata-bound `AppBlock` envelopes are supported;
small widgets shrink to their content, while tall mockups remain scrollable.
Hover the ChatGPT sidechat’s top-left corner to reveal its resize handle. Drag
to resize the panel and its HTML mockups while its bottom-right
corner stays anchored; double-click the handle to restore the default size.
Arrow keys also resize it. Dimensions stay within the workspace and are not
persisted; resizing does not reload the embedded HTML. Pointer release, cancel,
or focus loss restores iframe input, including when the drag ends outside the
handle. Carousel arrows remain visible without a CDN, and switching a variant
reveals the new slide’s beginning instead of the old footer. Message copy in
ChatGPT removes bound display markers; CLI and other providers copy unchanged.
Inline JavaScript works inside the existing sandbox without local files, native
APIs, or network access. This does not enable raw HTML in CLI Markdown or user
messages. A freshly completed sidechat reply re-reads its canonical widget
metadata; rendering support does not grant the sending model new tools.

Regular **Open in new window** chats use this same renderer, including live
reasoning and reopened completed work. Claude/Codex sub-agent conversations
apply streaming repair only to an active, unfiltered tail; search results render
as saved text. A provider `activeTurn: false` settles the child display even
while its parent registry still says running. The child stays read-only, and
its expandable result preview also renders Markdown. Parent chats keep one
compact **Team** control in the existing header; its popover contains one row
per child with localized status and available task text, and does not reserve
transcript height while closed. The drawer uses clear Back/Close navigation,
friendly empty states, and an explicit read-only label. Spawned/waiting/
message/completed lifecycle records do not become transcript cards. Only a child
result delivered into the parent transcript can fill a missing parent final; a
drawer-only preview is never presented as the parent's speech. An aborted parent
renders a small interrupted notice, and a real parent answer always takes precedence.
Relative file links resolve against the local conversation's project directory
when available. Once a Markdown document is open, explicit Markdown links are
document-relative while inline repository paths keep the original project root;
following Markdown into Markdown therefore cannot silently change `docs/x.md`
into `<document-directory>/docs/x.md`. Directory-looking inline targets remain
plain text. If an inline bare filename does not exist at the project root, the
viewer queries the bounded project-file index and recovers it only when one
exact basename match exists. Missing, duplicate, partial or truncated results
remain errors and never select an arbitrary file. `:line[:column]` selects a source location in File viewer and is
removed before a native reveal. Absolute
HTML/document/media and artifact-download behavior is retained.

Completed work is grouped between user messages. The final answer stays visible;
work detail is collapsed but chronological when expanded. Like Codex, the images shown with the
final answer are every image the turn generated (Codex `imageGeneration` /
rollout `image_gen.generation` items, read from `savedPath` before the base64
`result`; other engines' named image generation tools), plus images on the
final message itself, in a Codex-style gallery (large selected image plus a
thumbnail rail). Right-clicking any chat image (gallery, thumbnails, activity
images) opens a menu to download it or open it in a new tab. Images the model only inspected (`view_image`, tool
output, screenshots) stay in the collapsed activity, and a plain markdown link
to an image renders as a link chip — only `![alt](path)` embeds it inline.
Active typed work keeps every commentary/reasoning step visible in chronological
order under a live `Working for ...` status. Reasoning has no second disclosure,
preview truncation or inner scroll area. Consecutive tools, including shell
calls and their tool-owned descriptions, share one collapsed row showing the
number of calls. The latest tool description remains visible above that row as
progress (not labeled reasoning); older descriptions stay inside the group.
Opening it reveals the complete ordered descriptions and individual compact tool rows; each payload
can be opened separately. Real commentary/reasoning and image entries split
groups, preserving chronology. New calls update the existing group's count;
stream updates preserve explicitly opened groups/tools and do not open others.
Closed groups do not mount their individual tools or payloads. On completion
the entire process collapses behind `Worked for
...`, leaving the final result visible. Reopening that process shows reasoning
immediately while tool groups start collapsed again. Ordinary and goal-driven
typed sessions use the same policy. Questions, approvals and changes remain
reachable, and an MCP-UI page (`ui://`) a tool returned stays visible above the
final answer after completion rather than folding into `Worked for ...`. Codex/Local transcript normalization
hides the synthetic environment, recommended-plugin, and repository
`AGENTS.md` context turn, so the first visible user row and generated session
title come from the user's actual prompt.

The active-tail row retains exactly one accessible three-dot wait indicator
while the provider is still running, including quiet frames whose newest row is
a tool call or an accepted steering message. Approval, question and goal states
replace that generic indicator instead of duplicating it; completion, Stop,
error and navigation ownership loss remove it with the active tail. Reduced
motion keeps the same three visible accent dots without animation.

Claude reasoning streams as soon as a thinking block starts and each text chunk
arrives, rather than waiting for its block to finish. Chunks of the same block
update one visible reasoning row; new blocks, messages, tools and text retain
their boundaries. A tool-only turn shows its available progress description
without inventing reasoning absent from the provider stream.

For local CLI turns, the canonical transcript is committed only when the turn
ends. The active-tail boundary receives adjacent stream publications at most once
per animation frame and is scoped to the active conversation, so another open
conversation does not re-render for its deltas. A terminal clear wins over a
queued tail publication. The visible typewriter is bypassed and immediately
flushes while the document is hidden or reduced motion is requested.
Navigating away clears the prior conversation's tail; draft adoption moves its
active tail onto the canonical conversation identity. Opening another
conversation or starting a new session is never refused while a send is still
preparing (browser context, uploads): navigation detaches that send from the
view. The renderer's single-writer gate and its busy flags pass to the new view
at once, so it can send immediately, and the detached send is still delivered
to its own session. A local CLI send stops reading at the route's `turn` event,
as a switch mid-stream does, and reopening the session shows the turn through
its reader. A send the gate refuses throws a busy error so the composer keeps
the draft instead of dropping it. Stop survives the switch: pressed while the
send was preparing, the detached send is dropped before delivery. The route
publishes a turn's id before the provider accepts it, so a switch leaves a
local CLI stream open, rendering nothing, until the turn streams anything else
and only then lets it go: a Stop pressed before the id arrived is still posted
as an interrupt, and a rejection is still seen. A send that fails after the
user opened another chat (busy writer, preparation or delivery error) is not
dropped: its text and the reason go back to its own chat's composer, shown
with Send again the next time that chat is open. When the send was turned
away because another app holds the session (Codex app/CLI/ChatGPT writer
conflict, or a turn still running in another client), the composer shows a
Codex-style card instead — "This is open in another app" with Retry and Fork
chat (`components/chat/composer/ComposerHeldNotice.tsx`, classified by
`sessionHeldElsewhere` in `lib/codex-external-turn.ts`); Cortex's own
in-progress turn keeps the plain notice. Every live renderer also
owns the navigation epoch that created it: after an A → B → A switch, callbacks
from the first A visit cannot publish, commit, clear, or reconcile rows into the
new A view merely because the session key matches again. When the durable
session-activity registry still reports the open session as working after its
original stream was detached, the transcript keeps the assistant avatar and
three-dot waiting indicator visible and keeps the composer blocked until fresh
runtime/transcript state settles; this registry fallback does not mislabel a
Cortex-owned turn as an external session.

Reopening that Cortex-owned active Codex or Meta session also re-enables the
persisted worker-page reader for the exact session/navigation owner. Stop and
steering remain bound to the original server turn while commentary, reasoning,
tools and the final answer reconcile before completion. An ordinary attached
NDJSON send never runs the worker reader in parallel, and switching away mounts
no reader for the hidden session.

Qualified Codex and Meta histories open through a worker-backed bounded page
route. The page backend can parse Local transcripts, but the workspace does not
yet qualify Local for mounted worker polling; it retains completion-time legacy
reconciliation. The mounted workspace requests 24 records per worker page so
large sessions reach first paint without materializing the route's broader
200-record default; opaque cursors preserve complete upward history paging. The
display-only opening tail tolerates concurrent append-only growth only after
matching the resolved device/inode and minimum size, then re-reading and
byte-validating its exact bounded source range; session/cwd mismatch,
in-read rewrite, truncation and replacement still suppress that preview. A bodyless
preview caused by a write race gets two short renderer retries (75 ms, then
150 ms); navigation aborts them and canonical authority never waits on them. The
mounted Codex/Meta view keeps a last-good or optimistic transcript while a
new generation is fragmented, automatically follows the opaque cursor until
that window is complete, and automatically loads older messages on upward scroll without deriving
coverage from the number of visible rows. Navigation or a send/adoption epoch
aborts stale reads; an unavailable provider lifecycle stays conservative and
does not grant Send ownership. Stable rollout appends reuse worker-owned parser
state, while rewrites and rotations fall back to a full worker parse.
Once a validated worker snapshot takes paging ownership, it also clears any
overlapping legacy load-more state so a failed or superseded legacy request
cannot leave the history spinner visible after worker polling has recovered.
Cold worker startup defers its timeout verdict until the worker message port
has had one event-loop turn to publish an already-queued `ready`, then retries
one fresh worker within the original job deadline before returning a `503`.
If a hot provider appends through both bounded read attempts, an already-mounted
reader keeps its validated last-good page and waits for the next ordinary poll
instead of flashing a Live history error; a first open with no good page still
fails visibly.
Unchanged polls retain the active page and conversation identities and do not
republish the chat. Worker item identities exclude the changing file generation,
so a valid append keeps existing keyed rows, open disclosures, middle scroll
position, and composer drafts mounted while the new row is added. Loaded messages
remain in one continuous transcript, without the former renderer-side 200/400-row
pages, Load earlier/Load newer buttons, or Find history/Oldest/Newest toolbar.
New messages appear automatically; readers at the bottom follow the tail, while
readers above it retain their position. Scrolling up (wheel, ArrowUp/PageUp/
Home, scrollbar drag or touch) releases the tail immediately, even a few pixels
from the bottom, and a held pointer pauses following; moving back to the end
resumes it. A brief downward bounce near the tail does not resume following;
touch input releases the tail as soon as the gesture starts, before its first
scroll event.
`Cmd/Ctrl+F`, or the search button in the session header, opens a find bar over
the open session (hidden until requested; not in the Chat HUD). The button
toggles the bar, and its tooltip and the sidebar Global Search tooltip name the
shortcut for the viewer's OS (`⌘F`/`⇧⌘F` or `Ctrl+F`/`Ctrl+Shift+F`). It searches the rendered transcript — loaded history plus
the live tail, not collapsed disclosures or unloaded older pages —
case- and diacritic-insensitively (`tim` finds `Tìm`), paints matches with the
CSS Custom Highlight API without touching the DOM, re-scans as a reply streams,
and navigates with Enter/Shift+Enter or `Cmd/Ctrl+G`/`Cmd/Ctrl+Shift+G`; Escape
closes it. Global Search moved to `Cmd/Ctrl+Shift+F`; plain `Cmd/Ctrl+F` never
opens it.
Reopening a worker-backed session restores the loaded history, including older
pages and its oldest cursor, while fetching fresh data. The opening GET cannot
replace that window with only the latest page. Renderer memory retains up to
eight sessions under an estimated 32 MiB body budget; evicted windows retain a
small range hint for automatic backfill on return (up to 64 sessions). Source
changes revalidate that range before replacing it, without mixing generations.
These caches do not survive app reloads. Reopening still starts at the chat tail;
older loaded content remains available by scrolling, not exact scroll restoration.
It is display-only: lifecycle is unavailable (Send blocked) until fresh readback;
settings, lifecycle and permission authority are never restored from this cache.
The opening read and observer share an identical in-flight page GET, with
independent cancellation per reader; completed responses are not cached by this
transport. Optional context/token status, goal, Git status, response-style and
existing-session voice preflight start only after a complete canonical window
and fresh settings, two rendered frames and an idle opportunity. A preview does
not release that work. This readiness is latched per navigation so later live
reconciliation does not churn those subscriptions; Send authority remains a
separate fresh lifecycle/permission decision.
When no memory preview exists, Codex-family sessions may show a bounded recent-
turn preview directly from the file tail while the canonical worker read runs.
For a long active turn whose user boundary is outside that tail, it can instead
show one complete recent assistant text message, without orphan tool results.
Unsafe/incomplete tail windows fall back to full readback. This makes content
available earlier without replacing canonical history or enabling Send early.
Persistent worker-read failures surface a live-history warning and conservatively
block Send while retaining readable preview/last-good content. A successful
refresh clears the warning; a preview alone is not proof that live sync is healthy.
Older network reads remain cursor-bounded internally. Upward scrolling within
roughly 1.5 viewports of the top (320–1200px) starts a bounded read before the
reader exhausts visible content, never an eager whole-transcript download on
open. Because one turn can contain thousands of flattened fragments, updates
and tool calls, one scroll gesture follows bounded pages until it reaches an
earlier user-turn boundary. A compact live status reports same-turn progress;
after twelve pages or eight seconds it pauses with an explicit Continue action
instead of appearing stuck or retrying forever. An older read waits directly behind an in-flight realtime poll, uses its
fresh cursor and takes priority over the next poll; genuine failed/busy reads
still get at most two brief retries, then wait for another upward scroll.
When earlier messages prepend, the chat preserves the reader's scroll anchor
through the first frames and a bounded two-second variable-height settle window,
so a late image/work-row resize does not move the passage being read. Only rows
at/above the anchor are observed; real user scrolling cancels compensation
immediately instead of ignoring all scroll events during that window.
Resizing the chat viewport (dragging the side-panel divider, window resize)
re-wraps text without moving the reader: a transcript at the bottom stays
pinned to the bottom, otherwise the top visible row keeps its position.
While the reader is above the tail, a floating down-arrow button above the
composer scrolls back to the latest message and resumes following the tail.
Unchanged ordinary-message and collapsed-assistant bubbles reuse their formatted
content across prepends. Row indices and export/review actions remain current;
new or changed message objects invalidate the content cache. This is not DOM
virtualization: all loaded history remains mounted and accessible.

Large local-session project groups window their loaded session rows against the
actual sidebar viewport. Project headers remain mounted, while a deeply expanded
group keeps at most 96 visible/overscan rows plus active/context-menu/edit safety
targets; collapse and the existing click/context-menu actions retain their
semantics. The sidebar reads an additive persisted metadata catalog, paints five
durable rows per project from one head response, and keeps its last-good provider
and expanded-project rows during a failed refresh. Pending and exact retained
active/working rows may temporarily appear beyond the durable five without
advancing its cursor. Generation changes abort older project pages before they
can commit; expired/deep cursors rebase only their project to the prior depth.
A cached
snapshot can paint before its coalesced background refresh; legacy product and
project-mutation callers continue using `/api/projects`. Until each provider's
uncapped metadata adapter is qualified, catalog coverage is explicitly partial
instead of being reported complete.

The catalog client's deadline applies separately to each page, so a large
healthy list is not cut off merely because the entire walk exceeds 12 seconds.
Production pages keep a 12-second deadline; only the first page in development
allows 60 seconds for Next's on-demand route compilation/module loading. A
failed first read does not cache its empty error placeholder, so retry can still
paint the first successful page progressively. Later failures retain last-good
rows. Provider navigation/unmount aborts the request and clears page timers;
timeout messages use the selected locale and the actual page deadline.

Local session menus can export the complete normalized provider transcript,
independent of how many messages the UI has loaded, and each visible
user/final-answer row can export its owning turn. Turn exports retain the
user instruction and visible actions in chronological order, including
commentary, tool calls, image results, change summaries, and the final answer.
They omit provider-private reasoning, hidden runtime/browser memory, injected
system wrappers, embedded media bytes, and recognized credentials. An active
turn is explicitly marked as an incomplete snapshot; exporting never mutates or
copies the provider-owned transcript into Cortex state.

### Composer

Unsent composer text stays with its conversation across session and provider
switches, in renderer memory only (`lib/stores/slices/composer-draft-slice.ts`),
so it is gone after a restart. New chats share one slot per provider, and a tab
left on a new chat with text reopens that new chat rather than its older
session. Seeded and fork drafts keep their own text, and attachments are not kept.

The composer supports multiline text and multiple attachments from the file
picker, clipboard, or drag-and-drop. All three entry paths feed the same
attachment tray and upload pipeline, and a file-only turn is valid. Gemini and
Grok.com remain text-only and do not expose these attachment entry points. The
submitted user bubble previews local image attachments immediately, before
context collection or upload, in new and existing chats,
including the Claude.ai and ChatGPT side chats; non-image attachments retain
their filenames. The local preview remains visible while the persisted local
image or authenticated web image proxy loads and decodes, including when a
completed turn replaces the optimistic bubble. A partial transcript readback
that temporarily omits the latest user row or its images keeps the submitted
image visible until the complete row arrives. Its Blob URL is released after
the bubble is no longer mounted.

After a local Claude or Codex turn finishes, the empty composer can show a
**predicted next message** as its placeholder with a small **Tab** chip
(`useComposerSuggestion`, `ComposerSuggestionHint`). Tab (or the chip) puts it
in the input, Enter on the empty input sends it as is, and Esc or typing
dismisses it; it is not shown with attachments, staged replies, open menus or
while steering. It is on by default and switched in Settings → Permissions
("Suggest my next message", `promptSuggestionsEnabled`). Other providers show
nothing. See `docs/PROVIDERS.md` (Prompt suggestions).

The composer
also supports skill commands, permission mode, model/reasoning controls,
Computer/Obsidian toggles, voice transcription, context indicators, context compression, Stop, and steering. The
toolbar keeps **+**, Live voice (Cortex/Jarvis), model and reasoning on the left;
one-shot dictation and Send/Stop stay fixed on the right. The **+** panel groups
attachments, permissions, agent behavior, tools and project actions.
The redundant Model details/context-window block is absent. Ponytail, response style, Computer/Obsidian/CapForge, DevTools,
macros, Archmap and Local LLM settings live
there with their existing provider/install/permission gates. MCP and plugin
manager actions preserve the draft. New local-session drafts show a compact working-folder
button below the input shell, outside **+**. It starts with the last active local
session's folder (remembered across app restarts); an explicitly scoped project,
fork or import keeps its assigned folder. The folder menu offers another folder,
a new folder through the native dialog's **New Folder** action, or **Use default
folder**, which clears the cwd and lets the existing server default apply.
Canceling the native dialog preserves the current choice. Enabled tools add a small indicator on **+**.
Action macro recording and saved **Records** share one labelled block in the
Tools section. Closing the panel keeps feature controls mounted and retains
their state. Remaining quota stays visible in its own footer below the rounded
input shell; its polling follows composer visibility, independently of +. Model/reasoning choices retain
their existing save/error behavior, and models without reasoning omit that control.
The existing
**Mic** button remains a one-shot record-and-transcribe control: it sends the
recording to ChatGPT transcription through the Codex login first and falls back
to local Whisper when Codex is logged out or the request fails.
While recording, **Enter** performs the same action as the dictation **Send**
button: stop recording, transcribe, then submit through the normal composer.
This also applies when a button within the recording bar has keyboard focus.
**Shift+Enter** stops and places the transcript in the draft for review;
**Escape** cancels. Enter respects Send availability and cannot submit again
while transcription is pending.

Opening a different conversation clears the composer, but a draft becoming its
canonical session does not: a new chat only learns its real session key when
its first turn finishes, and the composer keeps whatever the user typed while
that turn was still running across the key swap. The same holds for a pending
web conversation and for a realtime-voice draft adopted in place.

Send is an upward-arrow button: neutral when the draft cannot be sent, solid
accent when ready. Stop remains a separate square while a turn is active.
The fixed Send/Stop group stays outside the scrolling toolbar and above its
edge fades, including when the interface font is enlarged.

CLI-backed composers with a working directory support caret-aware `@` file and
folder mentions. Typing `@` after whitespace opens a bounded names-only project
index; filtering, arrow keys, Tab/Enter, and Escape mirror the slash-command
menu. In a fresh draft that still uses **Default** rather than an explicit cwd,
the same menu offers the existing directory picker and performs no enumeration
until the user chooses a root. A selected file inserts `@relative/path `, while a selected folder inserts
`@relative/path/` and keeps the menu open for drilling. Enumeration prefers Git's
tracked plus non-ignored untracked names, falls back to a bounded non-symlink
walk, and never reads file contents. The feature stays off for web sources. IME
composition takes priority over menu acceptance and
send, so Vietnamese/Chinese Enter commits the active candidate instead of
submitting the draft.

For a cwd-backed local CLI conversation, the composer also shows an **Archmap**
chip. Electron checks the project-standard `.archmap/map.html` on project
change, window focus, and every five seconds. The chip becomes active when the
canonical regular non-symlink map exists inside that Project and opens it
through the same isolated snapshot preview window, even when the Project is
outside Home; otherwise it remains disabled with a missing-map explanation.

When an installed App Store app declares that it can display a document type,
absolute paths of that type in the transcript grow an **Open preview** chip
beside the existing reveal control — in inline code and in Markdown links
alike. Clicking it opens a separate window showing the rendered document, and
later edits to that file update the window with no click and no reload, because
the page stays on the app's own origin for the life of the document. Clicking a
second document retargets the same window rather than opening another; clicking
the document already shown just focuses it.

The extension list is not Cortex's. With no app installed that claims a type,
no chip appears — and uninstalling the last claimant makes existing chips
disappear once the handler list refreshes. Apps cannot claim types Cortex
already renders itself (`.html`/`.htm` and the inline image and video formats).
A path that is not a real regular file inside the home or temporary directory —
including one that is a symlink out of them — fails on click with a clear
error, and the app is never told about it.

For an existing local session, the Context indicator includes a compression
control when the selected engine exposes a verified native operation. Claude,
Codex, Local, Grok, and Kimi compress through their provider protocols; the
operation is serialized with turns and the transcript is reread afterward.
Antigravity shows its estimated context usage but no compression control because
`agy` does not expose a verified compaction command. Provider automatic
compaction remains provider-owned. Codex and Local show provider-reported
context tokens when their rollout contains them; other fallback values are
marked as estimates with `~` and remain advisory rather than billing truth.

When the Browser dock narrows the central chat, its utility controls stay in a
single horizontally scrollable row and Send/Stop remain visible. Auxiliary
controls compact to their icons while retaining their accessible names.

Desktop local agent sessions also expose **Live voice**: local VAD uses the
Electron-compatible ScriptProcessor adapter (rather than AudioWorklet) and sends bounded PCM speech to
an authenticated Electron-only persistent speech-recognition bridge, then the ordinary
session turn streams back through latency-aware speech output. Cortex lets a short
complete first sentence speak as soon as it is available, rather than applying the
usual first-chunk threshold. Pocket streams generated PCM while it continues
synthesizing, so Cortex keeps natural thoughts intact instead of splitting them
into artificial short clauses. Without a
ready PCM TTS provider, Cortex still arms Whisper and returns text replies; it
does not mark the input bridge unavailable and never substitutes the OS/browser
voice. Local Pocket Jarvis TTS is warmed when the user starts Live voice and is
used after it is ready. Live voice waits
briefly for a cold local Pocket daemon, then continues
text-only and refreshes capability in the background so later replies can begin
using PCM without restarting Live voice. A turn captured while the managed Pocket
daemon is still warming retains one bounded local PCM attempt, so a daemon that
becomes ready before the answer finishes is not silently skipped. The composer and Jarvis popup
distinguish **Speech warming** from **Text only** and show the safe Pocket
diagnostic instead of calling a silent output path fully ready.
While a Live voice call is active, **Mute** and **Deaf** remain on the voice
surface and are also available as labelled actions under **+ → Tools** in the
text composer. The Live voice Stop control stays on the right of the toolbar.
The separate one-shot dictation **Mic** button stays hidden after the user starts
Live voice, including on return to the text composer and connection errors.
It reappears when the call finishes through **Stop**, a spoken end-call request
or the host's terminal `closed` event; ending only an executor task does not
restore it while the voice call remains open. A permission-mode reconnect keeps
the voice composer selected through its temporary transport teardown. The Stop
control remains available after a connection failure. Opening a different
conversation resets this composer selection; in-place voice-session adoption
preserves it.
Mute pauses microphone capture without stopping the call or an executor turn;
Deaf silences realtime, cinematic-DSP, local answer, narration, and earcon
playback while work continues. Both controls are call-scoped, survive local VAD
re-arm/reconnects within that call, and reset when the call ends. Undeaf during
a streaming local answer resumes only newly arriving speech chunks; audio that
was intentionally discarded while Deaf is not replayed.
During an active realtime call, the durable executor also receives a scoped
`voice_audio` MCP action. A spoken request may mute the microphone or
deafen/undeafen output. Model-originated microphone control is deliberately
one-way: after Mute, only the user's manual Unmute control can restore input.
The tool is absent from typed turns, local STT/TTS turns, Builder turns, and
inactive calls; repeated actions set an explicit state rather than toggling it.
The speech relay exposes the same three actions directly, plus a dedicated
`end_call` tool. The model selects these tools from semantic intent in whatever
language the user speaks; Cortex does not inspect transcript text with regexes,
keyword lists, or per-language phrase tables. `control_task` remains reserved
for durable executor status, Stop, and steering, so ending a call never depends
on or collides with executor control.

Voice settings also expose an experimental **Jarvis voice conversion** request
for hosted/realtime output. Until a reviewed runtime manifest and measured
stage-04 evidence are installed, it remains visibly requested but resolves to
the existing original/cinematic output with a sanitized `unavailable-bypass`
status; Pocket is always reported as `pocket-skip`. Normal voice use never
downloads a conversion model. Settings includes a dedicated **Voice filter**
switch: Off persists `off` and moves an active realtime call to its raw audio
bypass; On persists the default `cinematic` filter and applies it immediately.

Existing local agent sessions additionally offer experimental **Realtime** voice
in Settings. Every directly resumable provider session stays the durable executor
and attaches speech to a fresh, non-persisted Codex relay thread. That
relay is configured `read-only`/`never`, runs in an empty process-owned
directory, removes inherited MCPs, receives an allowlisted process environment
and no approval callback, and exposes validated `execute_task`, `read_session`,
`control_task`, `end_call`, and `voice_audio` bridges to the shared provider turn-control and
call-state planes; retries are
de-duplicated within one relay turn. The call retains settled handoff keys for
ten minutes in a bounded 256-entry map and evicts only settled entries, so an
in-flight action is never forgotten or duplicated. Each returned result carries
its relay `callId` and `turnId`; the host also appends a silent, tagged latest-
result item after writing the tool response. The speech relay may repeat,
shorten, translate, or restate only information fully present in that latest
result. Older results cannot supply a direct recall answer. Questions about
files, code, live state, or missing external details delegate to the durable
executor. Questions about what happened earlier in the current session use the
read-only `read_session` bridge instead: it reads a bounded query-aware excerpt
of the already-validated provider transcript without resuming the provider turn,
so it also works while that chat is active in Codex/ChatGPT. The model cannot
select another session ID. The rule is supplied to both the speech prompt and
tool relay.
Opening voice binds to the exact provider session and its own working-directory
metadata. Old sidebar slugs, project groups spanning several folders and valid
large compressed histories do not require a new chat. Invalid/inaccessible
session identity is reported directly rather than opening local Whisper setup.
The first speech turn of an existing relay session, including Codex, is not context-blank:
startup provides a bounded read-only orientation excerpt containing up to four
recent visible user and four recent visible assistant/final rows from that exact
provider transcript. Historical context is capped at 8,000 JavaScript string units and explicitly marked as untrusted
historical data, so it can resolve “what are we working on?” and vague references
without resuming the provider or granting old requests new authority. Exact or
older history still goes through `read_session`; fresh drafts and native Codex
voice do not use this cross-provider seed.
If the speech model nevertheless chooses `execute_task` and the provider returns
an exact external-open/running conflict before work starts, the host returns a
structured `session_busy` result with `requestedWorkRan:false` and a bounded
read-only current-session packet. History-only questions can still be answered;
action requests must be reported as not run.
Voice starts the requested work without restating it or giving a generic
acknowledgement. Only real executor activity enters the speech thread as
progress context. Ordinary realtime playback preserves whole native speech;
delegation/result metadata cannot cut its beginning or reopen only its final
syllable. The generation policy discourages unsolicited prefaces, but any
preface actually emitted by the model is played whole. Manual Deaf remains
in control in both raw and Jarvis DSP modes. Idle stalled input or reply turns
can reconnect automatically with retained manual controls; running/queued work
blocks recovery and incomplete speech is never automatically executed again.
Healthy microphones survive unrelated device notifications. Phone media has
its own separate call gates.
Confirming or denying a pending approval, publish, release,
purchase, deletion, or other proposed action is always new work and crosses the
durable executor boundary. The
write sandbox prevents filesystem mutation, but it is not an OS read
boundary: Codex built-in reads still exist, so developer policy requires every
read/work request to cross the host bridge. The real provider owns tools,
approvals, cancellation, and durable work transcript.
The speech thread receives only a short, surface-aware capability brief so it
can delegate naturally without learning file paths, endpoints,
or tool mechanics. The durable provider turn receives a compact safety core and
capability index; it loads each detailed guide only when needed through the
read-only `cortex_context` MCP instead of carrying every guide in every turn.
Ordinary Cortex turns separately receive the action-only `cortex` MCP. Its
small grouped tool surface covers live Internal Browser status, text/element/screenshot
reads, page navigation, ref/selector/coordinate actions, explicit waits, selected context, and
diagnostics. Screenshots are returned as MCP image content instead of opaque
data URLs. Extension administration, wallet actions, credentials, recording,
and destructive browser-data clearing stay in their existing dedicated trust
paths rather than being widened into the generic tool.
When the **Skool Social** add-on is installed, eligible durable turns also
receive the separate `skool` MCP. Electron owns a fixed origin/path/body
allowlist for joined-group reads, feed engagement harvest, discovery, explicit
free joins, and the fixed first-option vote for an unanswered poll; it excludes
post likes, vote cancellation/changes, blocks, payments, payouts, deletes, and
messaging. Cookies and credentials never enter the MCP child, model prompt,
storage, or tool output. The native write counter limits first-option poll
votes and cannot be raised by a model. The speech relay remains unprivileged;
a spoken Skool request is delegated to the same durable executor. Direct
profile links are source-backed; a search candidate remains unconfirmed unless
reviewed.
The ordinary Cortex index includes one `cortex-app-development` routing entry
for ambiguous requests such as "custom Cortex" or "build a crypto app in the
App Store." Its on-demand guide distinguishes preferences, Store apps/add-ons,
and Cortex Builder, then sends implementation discovery through
`lib/appstore.ts` rather than guessing a frontend framework or promising a
self-service deployment path. Catalog, installer, entitlement, and runtime
state remain live owning-source reads rather than stable prompt context. A
product-discovery answer does not require the user to locate Cortex source;
the code entrypoint is required only when host integration is actually being
implemented.
Codex, Claude, Antigravity, Meta/Muse, and Grok can start realtime voice from a
fresh draft. A cwd-backed
draft keeps its canonical directory, while an unscoped draft uses the same
app-managed directory as its first typed turn. A supported fresh draft
stays on its temporary call id while the speech relay starts. Its first
`execute_task` omits the renderer-only draft id so the selected provider creates
the durable session. Cortex rebinds approval memory/settings at provider init
and emits the canonical identity once the transcript or rollout is resumable.
The renderer adopts that session in place,
without restarting WebRTC or moving the live bubbles to a new call. Fresh Local
and Kimi drafts still use local voice until a provider session exists; existing
sessions retain their relay path. For Antigravity, Meta/Muse, and Grok fresh
calls, the host dispatches the first finalized ordinary transcript directly to
the selected provider, including small talk. The speech model's matching tool
call coalesces onto the same job, and executor-start metadata seals any direct
speech until the provider result arrives. End call and voice-audio controls
remain call-local and do not mint a provider session.

Codex multi-agent v2 sub-agent rollouts are the narrow exception: app-server
rejects direct input to those thread ids. On their first actionable voice turn,
Cortex creates a normal standalone Codex continuation instead of retrying the
forbidden resume. The new turn receives at most four recent visible user rows
and four recent assistant/final rows from the old transcript as an at-most 8 KiB
hidden runtime-memory packet. That excerpt is explicitly untrusted data; the
current spoken request remains authoritative, and the packet is stripped from
the visible transcript. Once the new rollout is resumable, the renderer adopts
it in place and copies the old session's voice/tool settings. Ordinary Codex
sessions, user forks, and all other providers keep their existing execution path.

Realtime voice performs a surface-aware server-side browser preflight for
spoken browser requests, attaches the same runtime context used by typed turns,
and
keeps a persisted personality choice that also owns the audible treatment. The
per-session choice is **Cortex** or **Jarvis**. Cortex is the default natural,
collaborative voice personality and can use an app-wide user-authored speaking-
style prompt of up to 4,000 characters; Jarvis is a fixed composed/cinematic
preset and ignores that customization. Settings always shows this personality
control, even with no active local session or voice call. In that state it edits
the app-wide default inherited by fresh voice drafts; an existing session keeps
and edits its own selection. A fresh draft latches that default when its call
starts, so changing the app-wide default during the call affects the next call
without changing only the current call's audio filter. Each preset declares its
conversational name, so
the speech model naturally treats “Cortex” or “Jarvis” as direct address without
rewriting the transcript or adding an STT alias layer; delegated intent remains
the user's original text for the local LLM/Cortex executor. The custom text is bounded to speaking
style inside a fixed realtime operational prompt and cannot change browser,
tool, approval, permission, or relay authority. Jarvis asks the speech model
for a measured delivery at roughly 0.95× ordinary conversational pace.
Personality changes and saved
Cortex prompt edits are appended to an active realtime session without
reconnecting and apply from the next response. Codex
Browser Use, external-browser, in-app-browser, top-level Responses web search,
and standalone web-search
features are disabled on every realtime speech child, including when Codex is
the selected engine. Browser work therefore has one authority: Cortex's
Internal Browser. The bundled Codex Browser plugin/skill is disabled on those
speech children and on the durable Codex executor, closing the
separate `node_repl -> agent.browsers` path that feature flags alone do not
remove. Every actionable handoff, including Codex, reaches the durable executor
through the host relay before provider work begins. Browser-language matching
is only a navigation preflight optimization, not an authority gate; a
confidently inferred single URL is sufficient to pre-open Cortex Browser.
Requests naming multiple research sources preserve the current tab and let the
executor plan additional tabs instead of navigating to the first site and
discarding the user's page. An unexpected
provider-browser tool event closes the call instead of silently changing
browser authority. Speech normalization recognizes compact forms such as
`internalbrowser`, spoken `dot` domains, and common Vietnamese navigation
verbs plus English `come to`/`take me to`; split or misheard `coin/current
market cap dot com` resolves to `coinmarketcap.com` before generic hostname
extraction. Once navigation preflight succeeds, the durable user row remains
the original spoken request. One-turn navigation state is attached as hidden,
strip-on-read runtime memory, while durable developer guidance continues to
authorize reading and interacting through the Cortex Internal Browser API; it
does not carry speech-relay confirmation-only or blanket no-browser policy into
later turns. Realtime Claude executor turns separately deny Claude's `WebSearch`,
`WebFetch`, and Claude-in-Chrome tool namespace. If the voice stage is hidden with Type instead or Escape while
the call remains live, the composer still exposes a terminal Stop control.
Live prices, availability, status, schedules, and news must be reread during the
current executor turn; changing the asset/entity/source is new work, while only
a literal repeat/explanation/translation/confirmation may reuse the latest
tagged result. Multi-source research automatically uses the session-quality
executor model and requires per-claim source/URL/date attribution, explicit
source failures, and separation of facts, opinions, and inference.

The renderer sends microphone and returned audio directly to OpenAI over WebRTC;
Cortex's server never sees media, but it does broker SDP plus ordered
transcript/control/tool/executor events. Realtime owns barge-in. The call-level
Stop tears down speech and aborts delegated work; the Stop action on a live work
chip aborts only that provider turn and keeps the voice call available. A second
actionable utterance is serialized behind the active turn with one replaceable
pending slot, while explicit status/stop/steer utterances use the same control
plane as typed work. Control intent comes only from the speech model's structured
tool call; Cortex never uses a vi/en keyword table to trigger a destructive
action. Non-control and ambiguous follow-ups queue instead of aborting work.
Live user and assistant transcripts render as ordinary chat bubbles while the
call is active. Replayed event sequences update in place, and bounded FIFO
matching (including the relay's hidden rewritten-request alias) removes a live
overlay bubble once the provider transcript supplies its canonical row. Event
order anchors keep unmatched live rows interleaved when a provider poll lands
only part of a turn. Structured executor events first flush preceding text so
tools/thinking cannot overtake commentary; `message` boundaries then rotate the
streamed text key, so separate Claude commentary/final bubbles recover their
original event order instead of being concatenated and left at the bottom.
Voice-originated tool rows collapse behind the shared expandable work chip,
which shows elapsed time, the latest step, queued/stopping state, and a scoped
Stop action. Its Working label changes to the latest tool step without
interrupting the live transcript; change summaries and approvals remain visible
outside it. Typed turns
sent during or after a call keep explicit non-voice provenance (including
same-text speech collisions), and a delayed voice-completion reread cannot
replace a newer optimistic typed tail. While a relay
executor or context compaction owns the durable
provider session, the composer is disabled and a process-local server-side
provider/session gate rejects any racing Cortex turn. Existing Codex sessions
also receive a best-effort persisted-active-turn check for work begun by another
process; other provider CLIs have no equivalent cross-process CAS contract. The
spoken user handoff and provider commentary/tools/final rows
remain durable. A speech-only
assistant acknowledgement was not observed in the provider transcript and is
therefore an explicit active-view overlay: Stop finalizes and keeps it in the
current view, while the next call or navigation clears it because it is not in
the provider transcript.

Relay progress is tracked for every delegated turn. Changed, observed tool
activity enters the speech conversation as bounded `[BACKEND] PROGRESS`
context and short bilingual speech through a serialized host queue. There is
no generic acknowledgement, thinking narration, repeated status, or timed
"still working" speech. Tool discovery is reported as "finding a tool";
a requested action or relay selection is not evidence of discovery. The speech
model delegates silently and, in the default host-progress mode, speaks only
after a completed, failed or cancelled result; the host owns progress speech.
a tool start never implies a successful result. The speech model alone gives
the authoritative result once, without a separate host completion cue.
A rolling budget applies to all progress speech: a 20-second quiet period, at least 30 seconds between spoken observations, and at most two lines per two minutes.
For a live Cortex Builder release, 15/30/60-second observation ticks and explicit
`control_task.status` replies read the current token-free Builder phase and
elapsed time. Jarvis therefore announces stages such as dependency install,
build, packaging, and GitHub publish instead of generic “still processing”
filler. Observation ticks announce only a changed phase; elapsed time alone
does not repeat a phase. A retained completed job is never mistaken for current progress.
Transcript activity, host-speech occupancy, and a short acoustic tail suppress
overlap.
Only fixed phrase-bank text and sanitized activity can cross the speech boundary:
paths, URLs, command arguments, raw output, and approval titles stay visual.
`CORTEX_REALTIME_HANDOFF_MODE=commentary` is an experimental single-variable
switch that leaves the same progress context in place but delegates narration to
the app-server; the reviewed phrase bank remains the default until a live
audition proves that host-appended items are spoken.

Voice response discipline is built in and does not depend on installing or
loading Caveman. Cortex and Jarvis default to one or two natural sentences and
at most 40 words: act first, report the verified result once, and omit request
echoes, plans, filler and closing offers. The current user's explicit request
for detail or verbatim reading can expand the answer; necessary warnings,
approvals and clarifications retain their full meaning. The same policy is
present at realtime startup, after custom personality preferences, in hot
personality updates, in the relay instructions, and alongside each tagged
executor result. Custom speaking style cannot remove it.

The authoritative `handoff_request` also closes any still-streaming assistant
row before the new user turn is committed, covering protocol variants that omit
or reorder the raw speech-start marker. Result correlation events expose the
executor-ready, app-server-sent, context-appended, GPT-speech-started, and GPT-
speech-done boundaries without placing result text in telemetry.
Those bounded correlation stages are also persisted without result content so
a closed call can still be audited. An explicit spoken request to stop/end/close
the call or hang up uses call-level Stop even while no executor is running;
stopping only the current task remains a separate control action.

Realtime startup prewarms voice/model discovery when the visible control is idle
without opening the microphone, runs independent discovery and browser-preflight
legs in parallel, and defers auxiliary app-server teardown off the critical path
while retaining its CLI lease until process exit is proven. The renderer shows
local 3-second/6-second connection phases because server events are not readable
until the SDP response exists. Voice settings also expose an app-wide **voice
reply model** choice. New or unconfigured installs use **Balanced**: realtime
conversation stays on the speech model, while delegated work uses the
chat-selected model and raises low reasoning to medium when supported. The only
other choice is **Chat model**, which keeps the exact selected reasoning. Legacy
Fast values migrate to Balanced. Narrow multi-source research also uses the chat
model because source verification is more important than first-token latency.

Mode and voice changes take effect on the next call: changing transport while
Live voice is active stops the old connection and asks the user to start again.
Opening another conversation ends the call too, but a task the call already
handed to the session it left keeps running there and lands in its transcript;
**Stop live voice** still cancels that task.
The output treatment follows personality and changes click-free during a call:
**Cortex** is a true bypass with original provider audio, while **Jarvis** uses
the metallic robot DSP. The persisted filter field remains backward-compatible
and can still request experimental voice conversion for Jarvis, but it cannot
process Cortex or disable Jarvis's DSP. The preset uses the v1 `cove` base voice only when the
voice picker is Auto; an explicit voice selection remains authoritative. It
adds the existing original British delivery instruction and a native Web Audio
EQ/saturation/compressor, a dominant 96 Hz ring-modulated sideband branch, a
quieter 47 Hz electrical branch, 1.35/2.75 ms comb reflections, speech-shaped
quantized fizz, and a short low-level room tail. The EQ keeps extra low-mid body
and rolls off the upper band without claiming realtime pitch/formant conversion. It
holds the original `<audio>` element muted while the
graph attaches, so a short first reply cannot leak raw audio; it restores that
element only for an explicit failure, 1.5-second context-resume timeout, or
interruption fallback. Its measured
algorithmic latency is 7.792 ms, and the speech-like A/B verifier confirms a
true dry bypass plus a measurably distinct enabled signal after latency/level
alignment. This is a metallic DSP robot effect, **not RVC or a
voice-identity conversion**. If Chromium suspends or interrupts that AudioContext
after sleep/device churn, the client immediately restores the still-attached raw
`<audio>` path and only hands output back after the context is running again.
The inline voice state reports **Jarvis robot DSP**, **Preparing robot DSP**, or
**Original voice fallback**, so a raw fallback is no longer silent.
The real-speaker echo-cancellation matrix is still required before considering
speaker/AEC acceptance complete. New/unconfigured sessions use **Realtime
(fallback to local)** (`auto`):
they try realtime when eligible, then visibly fall back to local voice only if
discovery or connection startup fails. Transient negative discovery results are
not cached, so the next attempt can recover immediately. **Realtime (strict)**
still calls the authoritative start route and keeps its concrete startup error
on screen; **Local Whisper + TTS** remains an explicit override.
If ElevenLabs or OpenAI voice API keys are configured, hosted PCM providers
stream through `/api/voice/tts` with OpenAI preferred first, then ElevenLabs,
then the on-demand offline Pocket Jarvis voice unless `CORTEX_VOICE_TTS_PROVIDER` overrides the order; the
OpenAI voice is steered toward the original British persona. The About modal's
Voice TTS section can save Cortex-managed keys and provider preference into the
owner-only launch env file and apply them to the running server immediately. On
desktop, **Connect & create key** opens the fixed official OpenAI or ElevenLabs
key page in Cortex Browser; after the user completes the provider login, the
native browser creates a `Cortex Voice TTS` key, captures its one-time value,
and saves it through that same managed-key boundary. The OpenAI flow selects
the visible **Default project** (or the first available project) in its
create-secret dialog, so login is the only required user action. The ElevenLabs
flow keeps the key restricted and enables only its **Text to Speech** access
tab before creation. ElevenLabs'
Google/Firebase login route uses a dedicated native popup in the persistent
Cortex Browser partition. The popup retains `window.opener` for Firebase's
callback, so its provider-driven close does not close the initiating Cortex
window; the authenticated initiating tab then resumes the fixed key flow.
Manual key entry remains available. By default the microphone pauses while Jarvis responds
and is rebuilt afterward, keeping assistant playback out of later
transcriptions. Experimental full-duplex barge-in can be enabled with
`CORTEX_VOICE_DUPLEX=1`; speech start then stops playback plus the active local
turn through the normal Stop path.
When the bridge reaches **Voice ready**, Cortex opens the Jarvis voice popup.
Its particle orb follows ready, listening, transcribing, approval, and thinking
states without changing their existing motion. When PCM playback actually
starts, the base orb particles morph into a sculpted 3D point-cloud head while
additional speaking-only detail particles fade in. Its particle targets preserve
the brow, forward-facing eyes, frontal nose, cheeks, lips, chin, ears, and neck
proportions of the approved straight-on sculpted-head reference; luminance and a curved depth map retain
the face without drawing bright feature outlines. The head rests at a level,
face-to-face pitch. Separate narrow upper- and lower-lip particle bands move
while speech is audible without deforming the chin. Mouth, yaw, pitch, and
orb-to-face transitions use elapsed-time easing so motion stays smooth across
display refresh rates, then the face returns to the previous orb state. Closing the
popup leaves capture running, and the active composer button reopens it. Voice
can be stopped explicitly from inside the popup.
The local Live voice path automatically detects the spoken language independently for every
utterance across Whisper's complete language set. There is no language selector
or persisted language/model preference. Supported Apple Silicon always uses
MLX Whisper Small (`mlx-community/whisper-small-mlx`). Intel Macs, older macOS, and machines
whose MLX provisioning fails use managed OpenAI Whisper `small`; `CORTEX_STT_ENGINE`
can explicitly select either backend. Live voice waits for MicVAD's 250 ms base
window plus a 500 ms continuation grace before final transcription, so a brief
thinking pause and resumed phrase remain one buffered utterance. It disables
periodic partial recognition, so the final decode is not queued behind duplicate
work. The detected language and its probability travel as local bridge metadata,
and MLX output is bounded to the captured audio duration so padded tail audio
cannot append a hallucinated phrase.
separate from the conservative transcription confidence used by spoken approvals.
Set `CORTEX_STT_PARTIALS=1` to opt into the agreement-stabilized partial display.
A single utterance may run for up to 60 seconds; long-window decoding
does not condition later model windows on potentially incorrect earlier text.
Browser capture requests echo cancellation, noise suppression, and automatic
gain control; a stricter local VAD gate rejects short, low-confidence bursts
such as keyboard taps before they reach transcription. The compact one-shot
microphone and local `stt-tts` Live voice use only local transcription; neither
selects the private Codex/ChatGPT transcription route or sends microphone audio
to a cloud STT service. The compact fallback explicitly requests the same
OpenAI Whisper `small` checkpoint and Python-owned cache as Live voice, so it
cannot silently create a second `base` checkpoint. Codex realtime is the explicit documented exception:
its WebRTC media goes directly to OpenAI.

For a longer local tool-using turn, progress narration can be off, minimal,
normal or detailed. It waits 20 seconds, suppresses repeated activity and unknown
tools, and spaces updates by at least 30 seconds in normal mode or 10 seconds in
explicit detailed mode. The canonical final answer immediately preempts it;
paths, commands, URLs and raw tool arguments remain silent. Local voice sends
only the completed `done.reply` into TTS; provider commentary and partial text
remain visible in chat but cannot be read as a promise before execution. TTS
still streams PCM for the final answer. Waiting for provider completion can
increase local time-to-first-audio, while ensuring tool preambles never become
spoken answers.

The local `stt-tts` Live voice path is an input/output layer over the existing local-agent turn, not a
new provider. Voice-originated turns use the conversation's persisted permission
mode and add concise speech-safe system guidance. Realtime speech, both voice
personalities and custom personality updates share that same communication
policy: act directly, do not restate the request unless explicitly asked,
report only new observed actions/findings/results/blockers, and stay quiet
without new status. Local narration also suppresses thinking-only and repeated
tool activity, including in Detailed mode. When PCM speech
output is available, that guidance tells the agent its reply will be synthesized
and played aloud, so requests to say, read, repeat, or speak are answered
directly. If speech output is unavailable, the guidance accurately says the
reply will remain text on screen. Voice turns send the composer's model like
typed turns, and the app-wide **voice reply model** setting (`voiceExecutorModel`)
decides what answers them. With **Balanced** (the default for an unconfigured
setting), delegated work uses the chat-selected provider model and at least
medium reasoning when supported; realtime small talk remains on the speech
model. The server applies the same voice-only policy to both new and existing
sessions. Providers without separate reasoning retain their protocol behavior.
With **Chat's selected model**, every delegated voice turn keeps the composer's model and
reasoning, so the user can switch models between spoken turns with the normal
model picker. The policy is chosen in Voice settings or from the **Replies**
control in the live voice stage (`components/voice-model/`); a change applies
from the next spoken turn and never interrupts one in progress. ChatGPT Web
models never answer a voice turn under any policy; they fall back to a supported
provider model because ChatGPT Web is not available to voice executors.

Realtime Stop/Start continuity is keyed by the canonical product, provider
home, provider session and cwd rather than the fresh speech relay thread. Fresh
draft history moves once to the canonical provider identity after adoption;
identity conflicts fail closed. For delegated work the host binds the finalized
user transcript to the same spoken turn and persists that exact text as the
provider user row. A different request composed by the speech model is retained
only as hidden, untrusted reference-resolution data. The durable executor also
receives the same bounded Cortex Memory recall as typed turns, and successful
voice work feeds the normal knowledge/memory post-turn hooks.
Approval cards stay visual. For a non-destructive request, Cortex reads a
generic prompt that never includes the provider-supplied title, path, command,
or URL, waits for that prompt to finish, and then accepts only a
high-confidence committed
**confirm** or deny response for a one-time decision. **Approve
all** uses local Whisper confidence and an exact two-step phrase challenge with
a 15-second expiry; GPT Realtime transcript text is never authorization.
Destructive requests reject one-step voice confirmation but can be covered by
the explicit two-step conversation-wide grant. **Full access** cannot be enabled
by voice. A 20-second
spoken-approval timeout parks the visual request rather than making a default
decision. Cortex Builder's pinned release confirmation is a separate,
product-scoped release capability rather than an ordinary provider approval:
after it has been presented, a later explicit text or live-voice confirmation
can authorize only that one pending repository/tag/commit target. The standalone OpenAI Realtime endpoint is not selected for a local
agent session because it does not preserve Cortex's CLI tools, approval registry,
or persisted transcript contract. The app-server realtime surface is selected
because the write-confined speech relay policy-routes every provider through a
single host handoff; execution still crosses the ordinary
Engine, approval, tool, cancellation, and provider-transcript boundaries.

**Offline Pocket voice (on-demand; the only local TTS).**
Cortex keeps one local text-to-speech model: Pocket TTS (Kyutai, CC BY 4.0).
Qwen3-TTS-12Hz-0.6B-Base was measured on an Apple M4 and rejected for Live voice
(first audio 1.4-7.6 s, real-time factor 1.7-3.5, no streaming; Pocket: 0.03-0.06 s,
RTF 0.11-0.15, streams PCM). The app bundles only the daemon script, the 17 MB
cloned-voice state and the model YAML. The ~219 MB model + tokenizer are the
pinned `Pocket-English-model.tar.gz` release asset, downloaded once after one
consent, sha256-verified, extracted into the single
`~/.cortex-ai-sessions/voice-tts/pocket-model/` and the archive deleted (no
installer archive is kept); the clone state lives in `voice-tts/profiles/jarvis/`.
Pocket needs its own `pocket-tts==2.1.0` (PyTorch) venv, built by the voice gate
from the managed uv + Python 3.12 unless `voice-tts/.venv`, a valid
`CORTEX_VOICE_TTS_PYTHON` or an installed voice runtime already provides one.
Apple Silicon Macs, Windows and Linux are offered Pocket; Intel Macs are told
and fall back to Codex sign-in or an OpenAI/ElevenLabs key. `VoiceModelGate`
(`lib/voice/model-gate.ts`) owns the lifecycle: when Live voice is on, nothing can
speak and the voice is not on disk, the capability response reports `realtime:
ineligible`, `realtimeReason: codex_not_signed_in` (when applicable) and
`localVoice: missing`, and the renderer opens one prompt ("Voice for Cortex") with
two one-click choices: **Sign in with Codex** (the same `CodexCliLoginCard` the App
Store error block uses) or **Download offline voice (~219 MB, runs fully
offline)** with progress, cancel and resume. The click is the consent; "Not now"
is remembered for the session. Completion is read back from disk, never from a
flag; Pocket is a release asset rather than a Hugging Face model, so it has no
model-ledger claim. If the voice is already present the prompt is skipped.
Exactly one of each exists across processes: one Pocket daemon
(`voice-tts/.daemon.lock`), one download (lock + `.partial` resume), one model
copy, one prompt on screen. A one-time migration
(`lib/voice/migrate-legacy-voice.ts`) removes Qwen3-TTS leftovers and the
duplicate `scripts/voice-assets/pocket-model` weights that older releases
bundled into the data directory. The release support bundle compiles that same
logic into a dependency-free Node entrypoint. macOS and Windows installers run
it against the selected product data root before relaunching an updated app;
server startup retries an incomplete run without waiting for a voice surface.
Only a complete run writes `.legacy-voice-migrated-v1`.

Fresh text installs and ordinary Cortex updates do not provision local STT,
Pocket, FFmpeg, or a speech model (Pocket downloads on demand through the voice gate; the installer path below runs only for an explicit repair or with `CORTEX_INSTALL_EAGER_POCKET_TTS=1`). An explicit local voice setup on a qualified
Mac uses the separate prebuilt STT/TTS release; unsupported systems and an
unavailable artifact retain the fixed legacy repair action. That repair uses a
native Python 3.10-3.12 runtime, including Cortex's local TTS Python or a
managed `uv` Python 3.12 when needed. Supported Apple Silicon tries pinned MLX
and `large-v3-turbo` with bounded retries, then automatically falls back to
OpenAI Whisper `small` if MLX package, model, or readiness setup fails. Intel and older
Apple Silicon install Whisper directly. The selected backend must start
cache-only and emit `ready` before an owner-only marker records it. If both
backends fail, Cortex keeps text features and reports that Live voice can be
repaired later. Normal application startup and merely opening Live voice never
download a package or model.

If the recorded MLX/Whisper package or model later becomes unavailable, Cortex
reports a structured setup failure and offers the bounded **Install speech
model** action or a copyable manual command targeting the managed environment.
The in-app action follows the same MLX-to-Whisper fallback unless the user
explicitly set `CORTEX_STT_ENGINE`. No release or recovery path modifies a PEP
668-managed base interpreter, and the renderer never supplies an engine,
command, or model name. While the in-app action runs, Live voice shows an
accessible stage-based progress bar for runtime preparation, package setup,
model download, fallback, and readiness verification rather than leaving the
user with a static installing label. Selecting local voice when STT or Pocket
is missing opens a setup dialog with separate actions and live installation
stages. STT download displays its current step without presenting a made-up
byte percentage; the Pocket installer displays its own estimated progress.
For the qualified macOS 14, 15, and 26 arm64 prebuilt STT releases, the popup
additionally shows real archive bytes downloaded before extraction and model
setup. The selector pins a distinct archive size, SHA-256, and runtime target
for each supported OS major. macOS 13, Intel macOS, Windows, an unavailable
release, and a failed download retain the current managed installer.
Closing the dialog leaves an installation running and keeps its inline status
visible in the composer. Selecting voice from another conversation during that
installation reattaches to the same job and recovers its latest setup stage;
it does not start a second download.
Passive composer capability checks do not start the Pocket model. Selecting
local voice warms it only when needed. If STT and local Jarvis are both missing,
the same setup dialog shows both
**Install speech model** and **Install local Jarvis voice** actions; completing
the STT setup does not hide the Jarvis action or require another Live voice
attempt. The local Pocket process stays warm during an active voice session.
Stop, navigation, closing the composer or a failed STT startup releases that session; Pocket exits
60 seconds after the last session and speech request ends. A later voice start
loads it again. An abandoned browser session expires its warm lease after
three minutes without a heartbeat.

Normal platform installs and app updates provision `pocket-tts==2.1.0` in a
managed Python environment and record its interpreter in
`CORTEX_VOICE_TTS_PYTHON`. The setup/update pass installs the bundled reusable
Jarvis 3 Pocket `.safetensors` clone as an owner-only runtime copy, downloads
and verifies the checksummed Pocket English clone-capable model from its fixed
dedicated public GitHub Release, and synthesizes a short PCM sample before marking the
runtime ready. Users do not need a Hugging Face login, Git LFS, source audio,
reference WAV, or transcript. Normal startup is offline and never
downloads model assets. Pocket provisioning is safe to rerun and non-fatal: a
failure leaves speech recognition and text replies usable with the failure
visible in Live voice.
Jarvis 3 uses an optional 0.85× pitch-preserved playback path where AudioWorklet
is supported. The Electron renderer deliberately uses direct, normal-speed PCM
playback because some Electron document contexts advertise AudioWorklet but
cannot construct its nodes; speech remains audible rather than surfacing a
worklet error.
If the desktop app finds that the local Pocket runtime is missing, Live voice
offers an explicit **Install local Jarvis voice** button. On compatible macOS
14, 15, or 26 arm64, an available pinned public voice release supplies a
matching prebuilt Pocket runtime; Electron downloads the separately pinned model, checks the existing
bundled Jarvis profile and qualifies an offline PCM sample before activation.
The popup shows actual downloaded bytes for each archive. If that release is
absent or unsupported, the click uses the trusted app-updater repair path with
its persisted stages and relaunch behavior. There is no extra confirmation
dialog. A normal app launch remains offline and never begins either download
without the user's click.
After a recoverable setup error, the same **Live voice** button retries the
bridge and microphone preflight immediately; it does not require a first click
just to dismiss the previous error.
An unexpected recoverable bridge drop retries up to three times with a short
backoff while no voice turn is in flight; the visible transcript and pending
approval are retained.

Attachments for local sessions are saved under a session cwd `.uploads`
directory on a new turn or the Cortex uploads directory for existing composer
flows, then included as readable absolute paths. Per-file size is bounded at 25
MB by session/upload routes. On transcript reread, `parseAttachments`
(`lib/sessions.ts`) strips that path block from the visible user text: image
paths become inline images, and every other path becomes a `files` entry
rendered as a file chip (`components/chat/primitives/MessageFileChips.tsx`)
that reveals the file in Finder. File bytes are never served to the renderer.

Browser context and computer-macro context appear as removable chips. Their
full structured data is hidden runtime memory, not visible user text.

## 4. Models, reasoning, skills, and commands

Each provider has a model catalog and saved active model. Claude, Codex,
Antigravity, and Grok prefer live provider discovery with cached fallback
metadata. Claude Pro models funded through Extra Usage remain selectable only
when the local account cache confirms both Extra Usage and the model-family
entitlement; otherwise the picker keeps its existing upgrade gate. Local models
come from the configured endpoint.

**ChatGPT Web models (GPT x Codex app).** With the GPT x Codex App Store app
installed and signed in once, the Codex picker also lists the ChatGPT Web models the
signed-in ChatGPT account offers (for example ChatGPT Web — Medium or Pro). A Cortex
chat on one of them runs as a normal Codex session: the app starts hidden in the
background, the transcript, Stop and compaction work, and `~/.codex/config.toml` is
not modified. The model answers from the task context only and cannot use local
tools. These models are available only in Cortex chats; App Store apps, AG-UI app
inference, AI Trader, CRM, council and voice delegation never use them. When the
ChatGPT session expires the turn fails with a sign-in error and the user opens the
app from the App Store once more.

Each successful local provider invocation reports its effective model in the
session stream. Transcript readers also normalize model metadata independently
of usage, so turns without token accounting and historical turns with a model
change can still show the correct model. Synthetic local `/goal` status, pause,
or clear replies omit the attribution because they do not invoke a provider.

Reasoning options depend on the selected model. Antigravity expresses reasoning
in model names. Local endpoint behavior may not honor every Codex harness
setting.

**Fast mode (Claude and native Codex).** When the selected live model has a
verified provider capability, the main composer and regular chat popup show the
same compact **Fast** control after Reasoning. The preference is app-wide but
stored independently for Claude and Codex, defaults off, and is applied to the
next request only. After provider support has been verified, switching to an
unsupported model hides the control and explicitly requests Standard without
discarding the saved preference; Cortex never switches models to make Fast
available. An older or unverified CLI receives no new transport field. The server derives the effective
mode again after final typed/voice model selection, so a renderer cannot supply
its own tier. Fast may cost more, and provider policy may fall back to Standard;
Cortex does not replay the turn because admission may already have consumed work
or billing.

Fast mode does not change reasoning, permissions, tools, MCPs, prompts, or
transcripts. It is absent from Meta, Local, Antigravity, Grok, Kimi, ChatGPT Web,
side chat, compaction, realtime speech/relay threads, error-fix, AI Trader, CRM,
council, AG-UI/App Store inference, automations, messenger/Cortex Reflex work,
and other unattended/headless calls. Voice model routing is separate and exposes
only Balanced or the exact Chat model; legacy voice `fast` values migrate to
Balanced.

The `/skill` picker scans provider-native system, personal, user, project, and
installed-plugin skill locations. Command skill definitions under
`scripts/command-skills/registry.json` can be installed lazily when their slash
command is first used.

CLI-backed composers except Kimi expose a Cortex-native **Ponytail** selector
with `off`, `lite`, `full`, and `ultra` modes. It is off for every new session
unless the user explicitly enables it, then persists with that conversation and
applies to typed turns and durable realtime voice executor work. Cortex bundles
a compact, MIT-attributed adaptation of Ponytail v4.9.0; it does not install or
run the upstream plugin, hooks, MCP server, marketplace, or provider
configuration. The guidance explicitly leaves the user request, repository
instructions, trust-boundary controls, architecture, documentation, and
verification authoritative. Kimi remains excluded until its ACP continuation
path can replace developer instructions reliably on an existing session, and
isolated business-call speech never inherits Ponytail.

Installed response-style add-ons apply automatically to supported ordinary
typed local conversations. A successful installation selects its declared
style as Cortex’s default, so existing and new Claude or Codex chats inherit it
on their next provider turn without a slash command. The compact **Style**
control reads the effective state back from Cortex, offers **Use Cortex
default** or a conversation-specific **Normal** override, and lets the user
change the global default. A change made while a turn is active is marked for
the next provider turn. Unverified providers remain visibly unavailable with a
reason and receive no partial response-style activation. Native same-name
skills remain separate from the Cortex-managed style metadata, so a slash
command cannot invoke both owners.

Assistant avatars in ordinary typed Claude/Codex chats are also the entry point
for **Brains**. The picker, manager, accessibility labels, errors and agent
guidance all use the Brains name. Internal `perspective` API routes, storage
paths and preference keys remain stable so existing profiles, pins and session
selections continue to work. A Brain models evidence-backed problem framing,
decision heuristics, transfer limits and uncertainty, and uses the selected
persona as an explicit AI-simulated conversational identity without cloning the
person's voice. It answers identity, background, strength, belief and approach
questions in first person from the selected evidence instead of falling back to
the provider identity. It never invents private memories, current access,
endorsement or off-source actions. The Manage footer persistently discloses that
the identity is AI-simulated; ordinary identity answers do not add provider or
roleplay disclaimers. Persona labels are normalized to one line, reject
instruction-shaped content, and enter host guidance only as delimited data.
Users can paste a public YouTube channel or a single video URL (`watch?v=`,
`youtu.be`, or `/shorts/`). Channel input keeps its existing scan/review flow
and newest-ten default. Video input starts with only the pasted video;
**Choose more from this channel** explicitly discovers other candidates,
selecting none automatically and retaining the original even outside the latest
thirty. Users can select at most twenty total videos, choose a category and
confirm before building. A channel discovery failure leaves video-only creation
available. Metadata resolution does not promise public captions. Users can also provide a transcript/local
audio or video source; Cortex builds one bounded Markdown artifact and keeps its
source provenance under private local state. Manual creation keeps its
200-character minimum visible below the transcript field, shows the remaining
character count while incomplete, and confirms when the source is ready. The
selected Brain is scoped
to the exact provider/home/session, applies on the next turn, and can be cleared
with **Normal**. Domains describe evidence coverage rather than locking the
agent into a profession. Voice, Chat HUD, Builder, web conversations and
unqualified providers do not receive this layer. Cortex includes 68 alphabetical
default Brains derived from the pinned `VicPitic/the-brains` corpus. They
are read-only and clearly labelled **Default**; user-built Brains stay
deletable. The avatar picker shows pinned Brains in the user's saved order. If the current
Brain is not pinned, it appears once above those entries with **Current · Not
pinned**, including when no Brains are pinned. Selecting a Brain does not
automatically pin it; choosing Normal removes that temporary entry. The current
selection stays visible during loading, receives initial keyboard focus, and is
marked as selected. The 68-entry library never floods the chat surface.
The picker footer has a single **Manage** action that opens the Brain manager,
where Brain creation is available.
YouTube creation shows a labelled progress bar while resolving sources and building.
Transcript progress counts processed selected videos, including failures; compilation
and saving use an indeterminate bar rather than an estimated overall percentage.
Closing Brain Manager does not cancel an accepted build: a compact in-app popup
continues showing the same job progress and can reopen Manager. Terminal results
remain available until acknowledged. Progress sits in a fixed dock above Manager's
Build footer, outside the library scroll. A workspace-level observer retains
YouTube jobs discovered or started in this window and keeps their popup visible
across conversation switches. Open returns to the owning session's Manager;
background completion never selects a Brain into another chat. These process-memory jobs
do not survive a server/app restart. Transient status-read failures retain the last
known progress and mark it unavailable until polling recovers.
After the server accepts a Brain change, the ordinary Claude/Codex chat shows a
persistent **Changed to [Brain] · Applies from the next message** divider with a
24 px circular Brain avatar. It scrolls with conversation history, survives
reload, and includes changes made through Manage and MCP. Normal has its own
divider. Selecting the same reference again adds no duplicate. Changes during
a live answer appear after that turn, before the next user message; historical
and active-turn avatars remain unchanged. The divider is Cortex metadata, never
a provider message or model instruction. Missing portraits fall back to the
Brain initial; deleted Brains retain their recorded name rather than becoming
Normal. Existing retained selection timestamps migrate once; an old selection
without a trustworthy timestamp is a baseline, not a fabricated switch event.
Manage provides search, pin/unpin and drag ordering (with keyboard-arrow
fallback); a newly created Brain is pinned automatically. The complete
sanitized Markdown corpus ships with the app for runtime reference, but only a
bounded structured profile and at most four task-relevant cited passages can
enter the provider context. Retrieved corpus text is explicitly untrusted,
cannot grant authority, and is never treated as a user or host instruction.
User-created Brains retrieve through the same boundary from their saved
normalized transcripts, so source-specific facts are available without putting
the complete transcript set into context.
For YouTube-created Brains, Cortex downloads and stores the public channel
avatar with the persona. Selecting that persona replaces assistant provider
marks in later chat turns with the channel avatar; selecting Normal restores the
provider mark for later turns. Completed and active turns keep the Brain
that was selected when their user message started, so changing Brain while
an answer is running applies only to the next turn and never rewrites historical
avatars. A missing or invalid avatar fails back to the provider mark.
The 68 bundled defaults include locally stored, SHA-256-recorded avatars sourced
from The Brains' own deployed media endpoint, so rendering does not depend on a
social network or live image URL. In Manage, clicking any persona avatar
replaces it with a validated JPEG, PNG or WebP file up to 1 MiB. A default's
packaged portrait remains immutable; Cortex stores the user's replacement as a
separate local override that survives application updates.
The library has two persisted views: the existing flat list and a category
stack. Category view groups the same Brains into the eight source-backed
The Brains categories (Marketing, Indie Hackers, AI Builders, Operators, CEOs,
Investors, Thinkers, and Health & Performance); a Brain may appear in
multiple groups, while older custom entries without metadata remain under
Uncategorized. After a YouTube scan, the user must review the selected videos,
choose one category and explicitly confirm both before Build is enabled. Any
video or category change revokes that confirmation. Manual creation also
requires a category.
The first-party Cortex MCP exposes the Brain library and management flow through
20 `brain_*` tools: list/search/filter, read, revision-checked update, delete,
duplicate, avatar read/replace, exact-session selection read/set, shared pin/order
and view preferences, public YouTube scan, asynchronous build/rebuild/status/cancel,
and local media transcription. Duplicating a default creates an editable custom
Brain with bounded copies of its sanitized reference corpus. Rebuilding saved
sources creates a new Brain and preserves the original. Updating a custom Brain
archives its prior manifest and Markdown, so existing selected revisions and
selection history continue to resolve until the Brain is deleted.
Brain rows open a dedicated **Brain Editor**. Users can inspect defaults and clone
them into custom Brains, or edit an existing custom Brain. Clone opens the new
copy and pins it without selecting it for a conversation. The editor exposes the
actual compiled Markdown, saved transcript files and read-only metadata/provenance;
default reference Markdown is read-only. Rename and avatar replacement reuse the
existing boundaries. Markdown supports source and safe preview; **Save file** saves
one dirty buffer, with Save/Discard/Stay before switching or closing. Revision
conflicts retain edits and offer an explicit reload. Transcript saves create a new
source revision and mark reasoning for rebuild; existing sessions keep their exact
selected profile and evidence. Rebuild explicitly selects at most20 saved sources
within180,000 characters, keeps their attribution, and creates a separate Brain.
Large default clones require source selection instead of silently dropping chunks.
Editor read/save is also exposed through MCP; it never provides arbitrary filesystem
access or editing of the bundled registry.

Pins, ordering and library view now have a host-owned preference file shared by
MCP and UI. The UI seeds it from legacy localStorage only when absent, then
refreshes library, selection and preferences every three seconds.
UI and MCP builds share provider/home/session-owned job receipts. Manage polls
phase/status, shows errors, and offers Cancel and completed-job Use Brain controls.
Closing Manage or reloading the window does not cancel a UI job; reopening discovers
it within the server-process lifetime and ten-minute deadline. Only builds started
in the current UI hook auto-select on completion. Recovered and MCP-started jobs
require explicit selection. MCP jobs still require agents to keep their originating
turn active and poll until terminal; ending that turn cancels unfinished work.
Receipts are process-memory state: after a server restart,
an unknown job is not evidence of success and must not be blindly resubmitted.
The source/contract checks do not establish live YouTube, paid compilation,
media backend or packaged Electron qualification; those runtime proofs remain
separate from implementation verification.

Brain media transcription also returns a cancellable job, so a long local audio/video
source does not occupy one MCP request. A user-authorized absolute source path
with a supported transcript/media extension can be outside the project directory;
symlinks and unsupported files are refused. Capability indexes keep their total byte
budgets when the Brain guide or installed-app guides are added; optional app names
are elided when necessary and remain discoverable by the executor.

Brain Manage participates in the shared native-view occlusion system: an
open Electron BrowserView is temporarily hidden while the modal is visible and
restored on close, so native web content cannot cover the renderer dialog.

`/mcp` and plugin-related commands can open the MCP manager rather than being
sent as ordinary conversation text.

## 5. Permission modes and approvals

Permission mode has four states. A session row owns the effective mode; the
global setting is only the default captured by a new or first-opened legacy
conversation:

- Default: protected operations request approval.
- Plan: provider operates in a read-only planning phase until the plan is
  approved.
- Approve all: all approval requests in this conversation are accepted while
  the provider's normal sandbox remains enabled.
- Full access: approvals are skipped and the provider's highest supported
  filesystem/network sandbox is selected.

Pending approvals and questions appear inline in both the selected main chat
and its popup, including when a turn started in another window or the user
reopens the session. Both read the live approval registry; a decision or Stop
clears the card in the other window on its next successful readback, polled every second while that
window is focused (every 3 s when it is only visible, 30 s when hidden, with an immediate read on focus
or when it becomes visible again).
Readback never grants approval and does not replace the Live voice approval owner.

Approvals display the operation type, title, command/path/reason, and plan body
when present. The user can deny, allow once, allow the stable action signature,
or approve every request in the conversation. Stable signatures exclude
provider request IDs, turn IDs, timestamps, display titles, and transient MCP
metadata. Command signatures (`lib/approval-signature.ts`) unwrap provider
shell wrappers (`zsh -lc`, `powershell -Command`, `cmd /c`) and key a simple
command by its normalized working directory plus program, adding the subcommand
for multi-action tools (`git status`, `npm run test`); compound, redirected,
substituted, interpreter, destructive, network-transfer, and path-relative
commands stay keyed by exact text. Path keys and the Claude hook's
inside-workspace check treat Windows paths case-insensitively with either
separator. Permission mode persists through restart and follows draft-to-canonical
session adoption. A new session's first turn keys its grants by turn ID until the
provider reports a resumable session ID; the route then rebinds the turn, so a
grant remembered in that first turn applies to the session's later turns.

The permission menu exposes **Reset remembered approvals** in Default and an
explicit **Reset to Default** from elevated modes. Reset clears action-scoped
grants, updates active approval ownership, and makes future protected requests
prompt again; it never rolls back work that was already approved.

Internal Browser actions are trusted after action-schema, caller-exposure, and
product-specific credential validation. The host-injected Cortex MCP uses a
process-local, origin/session-bound capability and a fixed
`/api/internal-browser` endpoint; ordinary browser work (navigate, read, act)
emits no approval cards. Actions that run code or change page state on the
user's behalf always raise a mandatory card, even in Full mode: script
injection (`inject-run`, `inject-register`, `inject-register-css`),
`devtools-evaluate`, `devtools-emulate`, `fill-form`, `upload-file`,
`handle-dialog`, and `devtools-profile` other than `metrics`. This
trust does not extend to arbitrary shell, localhost network, filesystem, or
external-network operations. The exact session-injected
`computer_control.computer_use` tool also skips the duplicate provider MCP
approval card after the user has enabled Computer for that session; its calls
remain subject to CuaDriver target scoping, action policy, destructive-operation
blocks, and OS accessibility/screen-recording permissions. No other
computer-control tool inherits that exception.

Changing Default and Approve all updates an active Realtime executor in place.
Changing to or from Full access persists immediately but requires restarting
the active voice call because its sandbox is fixed when the provider thread is
started.

The same approval experience works on the first message because the new-session
route also streams NDJSON and gives the in-progress session a turn-scoped
approval identity.

Stop, steering, disconnect cleanup, or turn failure denies outstanding
approvals. Direct provider capability differs; Full mode is high trust and may
combine with computer control or shell access.

A card raised for a waiting HTTP requester (the Cortex Browser approval-gated
actions, `/api/appstore/approvals`, and the Claude permission hook) is bound to
that request: when the requester stops waiting, for example when the Cortex MCP
gives up after 55 seconds, the card is withdrawn with `approval_resolved` and
the request resolves as deny, so a late click can never look accepted. The MCP
then tells the agent that the card timed out and nothing ran. In the main
window, a steering message typed while a command, file, or tool permission card
is open waits for that card to be answered before it is sent (the composer says
so), instead of silently denying the card. Questions and plan reviews keep the
steer-dismisses behavior. Each new card is scrolled into view even when the
transcript is no longer following the tail.

Cortex contains a separate `cua-driver` background computer-use lane, outside
the App Store: installed state is derived only from a verified on-disk receipt
and active version pin, never a subscription or `installedProducts` setting.
Normal Electron startup asynchronously provisions or repairs that one shared
driver from the bundled pinned descriptor. The app remains responsive while it
downloads; a Computer-enabled new or existing turn waits for the same
single-flight operation before provider dispatch. All local providers therefore
reuse one install and Electron daemon rather than provisioning per provider.
An explicit completed Uninstall or Cancel suppresses later startup provisioning;
enabling Computer is the explicit retry. Web-only startup and packaged release
smokes do not auto-download.
The host conditionally registers one consolidated `computer_use` MCP tool for an
opted-in session only when the current driver receipt, pin, and expected files
all validate synchronously. Its base actions are `status`, `doctor`,
`list_apps`, `list_windows`, `capture`, and `wait`; an eligible opted-in HUD
turn additionally receives `click`, `type`, `key`, `scroll`, and native
window-local `drag`. `type`, `key`, and `scroll` can target a semantic element
from the latest capture directly; a text field does not need a preceding AX
click. Bounded capture results prioritize actionable browser tab controls over
passive page text, and AX frames are normalized to the delivered window-local
PNG coordinates. If Cortex downsizes a Retina capture, it retains and applies
the inverse scale before a later pixel action, so the selected pixel still maps
to the same point in the driver's original image. The provider receives a short-lived,
host-minted session capability rather than a reusable host secret. Until the
authenticated Electron driver service is reachable, capture/list/action calls
fail closed — they never fall back to foreground desktop control. Non-image
providers are constrained to AX mode.

Meta Muse subscription chats use the same explicit per-session Computer toggle.
On the first turn after session load, Cortex supplies `computer_control` through
Muse Session Protocol alongside the management-only Cortex MCP. The provider
config contains only a fixed launcher and one-use handoff path; the scoped CUA
session key and bridge token are consumed from that owner-only temporary file
and are never retained in Muse's session configuration. Changing the toggle
retires the warm Muse host so the next turn reconstructs the exact tool set.

With `CORTEX_COMPUTER_USE_PREVIEW=1`, a running `computer_use` call also shows
one compact live preview in the shared active-turn row used by the workspace and
Chat HUD. It displays only the latest `vision`/`som` image block already
returned to the provider; Cortex never starts a second capture for presentation.
Later click/type/key/scroll/drag calls retain that evidence while showing their
current status, and a fresh capture replaces it. AX-only calls show status
without an image. The frame is held only in a bounded six-minute process-memory
cache and the NDJSON/live-turn broker carry an opaque reference, never screenshot
base64. The preview disappears with the active turn; completed transcript image
rendering remains provider-owned and unchanged. A failed visual capture or
pre-expiry image-load failure exposes the existing compact read-only Diagnose
flow with metadata-only capture/cache stages; it never replays capture. Invalid
image/cache exceptions independently enter filtered Sentry reporting when
enabled, while normal expiry/eviction remains an expected local outcome.

Computer use installs and runs on macOS (arm64, x64), Linux (x64) and Windows
(x64, arm64). The Windows targets install from the upstream `.zip` artifact
through the same pinned-descriptor lane as the other platforms, and the daemon
listens on a per-launch named pipe rather than a filesystem socket.

When the authenticated CuaDriver service is available, the Chat HUD's Computer
popover also shows Cortex's own macOS Accessibility and Screen Recording
grants — the driver runs as a child of Cortex and acts under them, so there is
no separate driver grant. The check is read-only and never opens a system
prompt; an unavailable probe is displayed as unknown rather than denied. This
row appears only where the OS actually has grants to give: the doctor result
reports `permissions.model`, which is `macos-tcc` on macOS and `none`
elsewhere, and the popover omits the controls entirely for `none` rather than
offering buttons that cannot do anything. Windows has no TCC equivalent — the
driver reports process integrity level and UIA availability there, which
describe privilege rather than a grant a user can give.

One input nuance is platform-specific rather than Cortex-specific: on Windows a
modifier combination (`ctrl+a`) only takes effect when the target *control*
holds keyboard focus. Raising the window is not sufficient, and a combo sent
after only background-delivered input is accepted and reported delivered while
having no effect. Plain keys and typed text apply in either delivery mode.

The daemon can additionally be confined to a reviewed set of applications by
placing a `session-policy.json` in the cua-driver state root
(`<data>/apps/cua-driver/`), e.g. `{"apps":[{"bundleId":"com.apple.finder"}]}`.
Cortex then starts the driver in its `bounded` authorization mode, and the
driver itself refuses any window outside those apps and any tool outside the
native tools `computer_use` maps to. Without that file the driver runs in its default
`standard` mode. Adding or removing an app takes effect on the next driver
start, because bounded scopes are pinned to live process ids. Application
identity resolves per platform: an `executable` identity works everywhere,
while `bundleId` is macOS-only and contributes no process ids on Windows —
which narrows the bounded scope rather than widening it.

## 6. Goals

`/goal` lets a session continue until a completion condition is satisfied.
Commands include:

- `/goal <condition>`;
- `/goal` for status;
- `/goal pause` and `/goal resume`; and
- `/goal clear` plus clear aliases.

Codex/Local can use app-server-native goal state. Claude preserves its native
CLI goal behavior. Other cases use Cortex state plus a separate evaluator.
Cortex-managed goals stream “checking/active/achieved/paused” feedback and can
auto-run another turn. A hard cap pauses after 30 unconfirmed continuation
turns to avoid an unbounded billable loop.

Steering redirects the current goal work without clearing the goal. Stop ends
the active invocation independently of the stored goal status.

## 7. Conversation steering and Stop

For Claude, Codex, Grok, and writable Antigravity sessions, the composer remains
available while a turn runs. Submitting text becomes a **Steer** operation:

- partial assistant output is finalized before the steering user row;
- the exact text is delivered to the same conversation;
- Codex applies native same-turn steering;
- Grok cancels/re-prompts the same ACP session;
- Claude/Antigravity safely interrupt then resume; and
- only one steering transition is accepted at a time.

New-session steering queues until a durable/resumable provider session exists.
Stop is a separate action and wins all races. Local LLM deliberately disables
steering and returns an explicit server error if called directly.

The full protocol and exclusions live in
`plans/conversation-steering/README.md`; the stable interface is summarized in
`INTERFACES.md`.

## 8. Local LLM setup

The setup card uses one component-level translation hook for model labels, so
runtime discovery and changes to the recommended model list preserve React's
hook order during startup and refresh.

The Local provider setup can:

- detect reachable Ollama, LM Studio, and llama.cpp OpenAI-compatible APIs;
- discover installed runtimes and model folders on macOS, Windows, and Linux;
- install/start supported runtimes where safe;
- install curated models for each runtime;
- accept a manual OpenAI-compatible base URL/API key;
- normalize URLs ending in `/models` or `/chat/completions`;
- refresh/cache models and choose chat-capable models; and
- probe whether a model can perform tool calls.

Runtime install and model-download progress are polled and displayed. A
llama.cpp model install first looks for the same GGUF already on the Mac — in
the Hugging Face cache, an Ollama `hf.co/<repo>:<quant>` pull, or LM Studio's
folder — and hard-links it into `~/models` instead of downloading it again;
otherwise it downloads once, verified, into the shared Hugging Face cache. All
of Cortex and App Store apps share the machine's standard Ollama
(`127.0.0.1:11434`): `lib/models/ollama-service.ts` starts the installed one on
demand, leases it to apps, and restarts it while a lease is held, but never
installs or stops it. llama.cpp
is auto-started only when both a server binary and GGUF model are found. A model
can pass text generation while remaining unreliable for agent tool use.

Ordinary Cortex text sessions can also understand a natural-language model
installation request through the first-party Local LLM capability. The agent
plans the runtime/model mapping first, asks for explicit confirmation before a
download, starts an authorized background job, reports progress, refreshes the
model catalog, and runs the existing tool-calling probe. Agent installs do not
change the active Local model unless the user explicitly requests activation.

The Local LLM setup card (and the settings modal that embeds it) also shows **Models on disk** (`components/models/`,
`/api/models`), a read-only inventory of every local model on the machine, not
only Local-provider models. It covers the shared Hugging Face hub cache, the
Ollama models dir, the openai-whisper cache, and loose GGUF/GGML files, plus
Hugging Face and Ollama stores found inside an App Store app's own `data/`.
The same model in several places is one row with its copies and duplicated
bytes. Each row shows who uses it: apps and features recorded in the model
ledger, built-in feature claims, and the app that owns a private copy. "No
registered user" does not mean unused, because apps that download models
themselves without an App API model declaration (currently video-use) do not
register yet. OpenShorts declares and ensures its optional Qwen models through
the shared Ollama service, Voicebox declares its optional Hugging Face models,
and pyVideoTrans maps only its Hugging Face Hub cache to the shared store while
leaving its other upstream caches private. Expanding a row shows
its copies and a two-click **Delete** for the shared copies; a model still
used by an app or feature asks once more, naming them. Copies private to an
app have no delete button, and nothing is ever deleted automatically. A
legacy OpenShorts private Ollama store can be moved once from that app's
Settings after explicit confirmation; migration refuses conflicting shared
files and uninstall never deletes shared weights
(`plans/shared-model-store/README.md`).
The capability is unavailable to Builder and realtime voice surfaces, does not
install arbitrary runtimes or remote binaries, and rejects ambiguous runtime or
model mappings instead of guessing.

The shared catalog maps the Hugging Face `Qwen/Qwen3.8-27B` request to
runtime-compatible artifacts: LM Studio `qwen/qwen3.8-27b`, Ollama's curated
`hf.co/lmstudio-community/Qwen3.8-27B-GGUF:Q4_K_M` reference, or an
allowlisted Hugging Face GGUF URL for llama.cpp. The original Transformers /
safetensors repository is treated as the source identity, not as a direct
Ollama or llama.cpp download target.

## 9. Claude/Codex/Antigravity/Grok/Kimi authentication

Each CLI provider has a status route and setup card. Login flows start a
tracked child/PTY process and expose bounded output/status; Claude and Codex
may route an auth URL/code through the internal browser. Kimi starts
`kimi login --json`, opens the extracted device-authorization URL, shows the
user code, and polls CLI auth status until the account is ready. Antigravity,
Grok, and Kimi also have install progress routes when the CLI is absent.
Kimi installation runs Moonshot's fixed official bootstrap script, which
installs `uv` before installing Kimi Code CLI; it never assumes a bare `uv`
command is present in the packaged app's PATH.

The About modal has a separate **CLI updates** section for Claude, Codex,
Antigravity, Grok, and Kimi. It performs vendor version checks only after the user
presses **Check for updates**, then shows the resolved executable, installed and
latest available versions, ownership, and an explicit Install/Update choice.
Updates use fixed vendor commands, preserve authentication/configuration, and
are blocked while any turn using that executable is active (including a Local
turn for Codex). Explicit `*_BIN` overrides and unrecognized
package-manager/custom paths are visible as externally managed and are never
overwritten. The provider setup cards remain the first-install/authentication
flow; version replacement belongs to this About-modal lifecycle. An older
Windows Codex standalone layout requires the vendor's one-time interactive
PowerShell migration and is shown as such instead of being modified from the
non-interactive app job. When the branded Windows installer has redirected
output, it opens a normal PowerShell window for that vendor confirmation.
Claude Code's native updater honors its configured update channel and minimum
version; its public-latest indicator can therefore remain newer after a
successful, verified channel-respecting update. Ordinary Claude and
Antigravity status/login/model/turn commands suppress those CLIs' native
self-updaters, so replacement happens only through this explicit flow or a
user-run platform installer.

The Cortex MCP exposes `provider_cli_status`, `provider_cli_update`,
`provider_cli_operation_status`, and `provider_cli_update_cancel`. Install or
update always receives a mandatory exact Allow card, then uses the existing
fixed-command manager and executable readback. Failed receipts contain only
bounded local diagnostic stages; Sentry reporting and local evidence finish
independently. `cortex_update_status` is read-only: applying a Cortex update
remains a human UI action because it restarts the app and current session.

Antigravity CLI authentication is separate from the Gemini/Grok Browser
partition: its **Sign in with Google** action completes the `agy` CLI OAuth
flow, while a page already open in Cortex Browser does not satisfy the CLI
credential check. A previously selected Grok page is not an Antigravity login
redirect; Gemini and Grok web-history login actions are source-bound to their
matching first-party hosts.

Provider runners translate logged-out errors into structured `auth_required`
stream events so the UI can replace a generic failure with the correct setup
card.

## 10. Claude.ai, ChatGPT, Gemini, Grok.com, and Cowork

### Sidebar Chat tab

The sidebar's **Chat** tab, left of Local CLI and present for every provider,
lists the first page (up to 50) of the web chat source currently selected for
that provider in the side-chat launcher (Claude.ai, ChatGPT, Gemini, or
Grok.com). Claude.ai and ChatGPT rows open directly in the main chat view;
Gemini and Grok.com rows open in their side-chat popup, which owns the
browser-bridge detail fetch. `components/web-conversations/ChatPanel.tsx`
loads the list lazily the first time the tab is shown for a source.

### Claude.ai

The source lists, reads, creates, and sends to Claude.ai conversations and
supports uploads/file proxying. Credentials are derived from local Claude
Desktop/browser state through helpers. Login-required and Claude Desktop-
required states have distinct recovery UI. Its side-chat **Plus** control can
select files directly; they are uploaded with the next sent message. Its
side-chat search uses Claude's account-wide conversation index and shows the
matching excerpt plus date when the backend supplies them, not merely the loaded
recent conversations.

### ChatGPT/Codex web

The source lists conversations with pagination, reconstructs the active branch,
streams sends, uploads attachments, proxies generated files, and transcribes
voice with the signed-in Codex/ChatGPT account. Its side-chat **Plus** control
can select files directly; they are uploaded with the next sent message.
Its side-chat search uses ChatGPT's account-wide index rather than only the
loaded recent-conversation page, and each result shows the matching excerpt plus
its conversation date when the backend supplies them. The search spans chats and
library files behind an **All / Chats / Images / Documents** filter row: chats
open in the side chat; library images show a thumbnail; and documents show a
file icon. Clicking
an image or document opens a reusable preview lightbox (`MediaPreviewModal`) —
images render inline, documents show a placeholder with a download action
(inline document rendering is deferred) — and every media/document row also has a
direct download action. Image thumbnails and file bytes are proxied through the
fast chatgpt.com path (`/api/codex/library-thumb`, `/api/codex/library-file/[id]`).
ChatGPT automation tool results render as scheduled-task chips. Their detail
sheet reads live run state and can pause, resume, or edit the recurrence through
ChatGPT; ChatGPT remains the execution and persistence owner.

**Lock chat.** Right-clicking a ChatGPT row in the sidebar Chat tab or the
side-chat popup offers **Lock chat**, the same account-level lock as the ChatGPT
desktop app (server-side, protected by the account's 4-digit PIN). It is not
Cortex's own encrypted local chat lock and shares no state with it. A locked
chat disappears from ChatGPT's recent list and search and cannot be read without
the PIN. A **Locked chats** group sits at the top of the list whenever the
account has a PIN (the server cannot say whether any chat is locked without the
PIN); it stays collapsed until the user
enters the PIN (**Show locked chats**); it then lists the locked chats' titles,
matches them against the popup's search box (ChatGPT's own search never returns
them). Clicking a locked row opens the chat in place and it stays locked: it can
be read and continued, and does not move to the recent list. **Remove lock** per
row (ChatGPT's "unlock permanently") is the only action that returns a chat to the
normal list. The PIN is typed per action, kept only in renderer memory
(`lib/locked-chats-session.ts`; about a minute of idle time, renewed by each
request of an opened locked chat), sent to Cortex's own conversation route in the
private `x-cortex-locked-chats-pin` header for those chats only, and never stored,
logged or put in a URL. Images inside a locked chat are not loaded (an `<img>`
request cannot carry the header). A wrong PIN, a PIN lockout (`pin_locked`), a missing account PIN or any
server refusal is reported inline as "Lock failed" / "Unlock failed"; there is no
fallback. Only ChatGPT rows get the menu (`serverChatLock` in
`lib/ui-conversation-sources.ts`). Opening or sending to a locked chat returns a
typed 423 "This ChatGPT chat is locked" instead of a generic error.

### Native scheduled local turns

The desktop sidebar contains a **Scheduled** entry whenever native scheduling is
available. It opens a manager for every native task across projects and
providers, with All/Active/Paused filters, search, next/last-run and error
status, the provider that set up each task, pause/resume, deletion, and the
same recurrence editor used by schedule chips in a conversation.

Existing local CLI sessions expose a calendar control in the chat header in the
macOS and Windows desktop app. A user can persist a prompt and recurrence, then
pause, resume, edit, or delete it. Electron main owns the timer and sends due
prompts through the ordinary existing-session NDJSON route, so provider auth,
turn locking, approvals, and transcript persistence keep their normal behavior.
A blank local-provider draft exposes the calendar as **Set up a scheduled task**.
Selecting it starts an ordinary CLI conversation titled **Set up scheduled
task**, sends a setup prompt, and has the agent interview the user one question
at a time. New Codex threads register Cortex's `codex_app` dynamic-tool
namespace; new Meta threads receive the equivalent provider-neutral
`cortex_app` namespace so Muse is never given Codex identity copy. Both expose
`list_projects` and `automation_update`. Claude local turns receive the scoped
`cortex_automations` MCP server and call its `create_scheduled_task` tool. Both
paths persist a task instead of leaving the user with only a proposed schedule.
Each task created during a new setup conversation starts a fresh provider
session when it fires, matching standalone cron behavior. Manually attached
schedules, or tasks created from an existing provider session, continue that
selected session.
Provider availability and setup instructions come from the shared capability
registry rather than UI provider-name branches. Claude, Codex, Meta, Local LLM,
Antigravity, and Grok are enabled conversational adapters today; future
providers can add their adapter without changing the setup action or draft
routing.
An unattended run never grants a new approval: Full mode and remembered
session allowances retain their normal semantics, while a newly requested
approval is denied so the headless turn cannot wait forever.
The scheduler re-arms after system wake and app relaunch. If Cortex was closed
at a due time, it runs one catch-up occurrence after relaunch; an occurrence
already dispatched before a crash is not submitted twice. Web-only Next mode
does not expose native scheduling, and Cortex must be relaunched before a missed
occurrence can run.

### Gemini and Grok.com web chat

The main chat stage exposes one floating side-chat selector for **ChatGPT**,
**Claude.ai**, **Gemini**, and **Grok.com**. The anchor shows the currently
selected side chat, a hover/focus fan switches brands, and the remembered
choice is scoped per local provider so each provider can keep its own pairing.
For a local session, running App Store watcher badges sit beside the floating
side-chat anchor. Stopped, errored, and stale watcher statuses are hidden.
Selecting a different local provider closes the current popup but does not wipe
that provider's stored side-chat choice. Only one side chat is visible at a
time.

Gemini and Grok.com remain the text-only, existing-thread side chats in that
selector. They list up to the provider's current 100-conversation window,
support explicit refresh/load-more, and open normalized, chronological text
transcripts without competing with the terminal or native Browser dock.
Their search loads that bounded 100-conversation recent window and matches
conversation titles plus bodies from conversations opened during the current
renderer session; it does not claim account-wide body search.
Selecting **Open as full chat** hands the canonical transcript to the main chat
view. Reopening a minimized transcript rereads it before enabling its composer,
so work completed elsewhere is not overwritten from a stale side-chat snapshot.
An unsent popup draft moves with that handoff and is consumed once by the main
composer; it is not replayed when the conversation is opened again later.

The side-chat composer can send a bounded text turn to an existing conversation,
but there is no web-conversation create, delete, rename, attachment proxy,
or polling action. Sending has no Stop action: the composer stays busy until
Electron confirms the provider-owned readback, then atomically replaces the
optimistic transcript. A bounded transcript warning identifies provider content
that Cortex could not render, including mixed text-plus-asset responses. While
that confirmation is pending, the popup keeps the transcript busy and shows
elapsed wait time instead of looking frozen.

Finalized assistant turns in any web-conversation popup can also surface a
complete HTML document returned inside an `html` code fence, even when that
message is an intermediate row collapsed into the turn's Work disclosure. The
popup registers the newest document in a bounded process-memory snapshot and
shows a compact card that expands a height-bounded, script-enabled but
origin-isolated/CSP-sandboxed iframe only on **Preview**. It also offers
**Open in Internal Browser** through the normal workspace-owned browser
navigation path. Each card belongs to the assistant turn that produced its HTML;
a later turn creates a new versioned card while the earlier card stays in chat
history. Remote popup Markdown explicitly has no local cwd, so a model's
`index.html` or `sandbox:/mnt/data/index.html` wording cannot become a false
project-file Open/Install action. User-authored HTML never registers.

Every open side-chat transcript has a shared Usage control. Gemini and Grok.com's
text-only composer keeps **Plus** as a handoff to full chat, and includes a
**Mic** control using the same record-and-transcribe flow as the full composer;
the resulting text is added to the current draft before it is sent.
Grok regenerated/threaded response trees render only the active or most-recent
root-to-leaf branch and disclose when alternate branches were omitted.

Authentication comes from the persistent Cortex Browser partition. Grok now
preflights that browser session before its first list read, so a definitively
signed-out popup shows the sign-in card immediately instead of waiting for a
failed history request. Grok readiness races on the hidden transport page are
retried automatically, and a successful Grok sign-in from the popup's CTA
silently resumes the failed list/read path without making **Retry** part of the
happy path. A hidden-page transport failure exposes **Reconnect**, which
rebuilds the background Grok page before rereading history; ambiguous send
failures still restore the draft and never auto-replay a message. Plain
`bun run dev` returns `WEB_HISTORY_DESKTOP_REQUIRED` because cookies remain
owned by Electron. Private-protocol shape changes fail visibly as
`WEB_HISTORY_PROTOCOL_CHANGED` instead of producing a misleading empty history;
upstream throttling is kept distinct as `WEB_HISTORY_RATE_LIMITED`. Grok may
also apply provider-side anti-bot protection to private writes; Cortex reports
that as `GROK_WEB_ANTIBOT` instead of treating a signed-in session as logged out.

The renderer sends through the normalized app POST API; cookies and transient
provider tokens remain in Electron. Gemini constructs the bounded text-only
request from its authenticated bootstrap values and the selected conversation's
canonical parent IDs, then posts it through Electron's session to the fixed
private endpoint. It does not create or drive a Gemini browser page. Grok uses
its fixed same-origin streaming response endpoint. Both paths reread the provider-owned
transcript and replace the optimistic row only after confirming the matching
user turn and a non-empty assistant reply. Sends are text-only, serialized per
conversation, and have no provider-cancel/Stop contract. After a failed or
timed-out send, Cortex rereads the canonical transcript. An exact new user turn
proves acceptance; every unconfirmed result keeps the composer gated behind
**Reconcile** because a provider turn can appear late or normalize visible text.
The canonical transcript stays visible, and the user can explicitly choose
**Use draft** or **Mark sent** when automatic matching cannot decide safely. The
same per-conversation gate also prevents its side chat from sending while a
full-chat recovery remains unresolved.

### Cowork

The source lists and reads local Claude Desktop agent-mode audit sessions. It is
read-only and depends on a working Claude Desktop installation/session store.

Web sources do not expose local cwd permissions, Git review, Computer/Obsidian,
or local goal/steering semantics.

### ChatGPT Dots

When the signed-in Codex/ChatGPT account has a dot (ChatGPT's always-on agent),
an item with the dot's own avatar joins the existing side-chat launcher list. It
shows an unread badge and a breathing light while the dot is working on a reply.
Clicking it opens a
messenger-style panel: grouped bubbles with day separators, Markdown replies,
a typing indicator, a "New messages" pill when scrolled up, older history on
scroll, and an auto-growing composer (Enter sends, Shift+Enter breaks the line).
A send shows at once; if it fails it stays in place with **Retry**, and a retry
reuses the same send id so ChatGPT never records it twice. Opening the side chat
or Builder minimizes the panel. Accounts without a dot see nothing.
Settings → Desktop groups the launcher-item visibility switch with the Cortex
Orbit pet controls. Right-clicking the dot item opens a **Hide GPT Dot** action that
uses the same persisted preference; hiding the bubble does not disable replies
or their notifications.

A reply the dot writes while its panel is not in view (closed, or open in a
window that is hidden or not focused) raises a **ChatGPT dot
messages** notification through the normal task-notification path (in-app
toast or native notification, sound and focus rules included, with its own
switch in Settings). Clicking it opens the workspace on that dot's panel.
Cortex reads and writes the dot's DM room only through ChatGPT; ChatGPT owns
the dot, its history and its work. A dot's timers and reminders are ChatGPT
automations that fire only while the ChatGPT desktop app is running (verified
2026-12-04: an overdue reminder ran 17 s after the app launched); Cortex shows
and notifies those messages as soon as the dot posts them.

### Continue a web conversation in a CLI project

Claude.ai, ChatGPT, Gemini, and Grok.com conversations expose **Continue in
CLI**. The user chooses Claude Code, Codex, Antigravity, Grok, or Kimi and
optionally an existing project folder. Cortex accepts the import immediately, shows
phase-by-phase progress plus file counts while it runs, and keeps a
minimized/background activity pill visible if the popover is closed or the user
navigates elsewhere.

Claude.ai and ChatGPT imports archive the complete provider conversation:

1. fetch the complete provider conversation rather than only the rendered
   active-page slice;
2. preserve the message graph and identify the active branch;
3. discover and download referenced assets with per-file/total size limits;
4. redact sensitive keys and signed query parameters from the raw snapshot;
5. write a versioned project containing `conversation.json`, `source/raw.json`,
   `assets/`, `CONTEXT.md`, `AGENTS.md`, and an import report; and
6. open or offer a new local draft using the selected provider and a generated
   bootstrap prompt pointing it at the archive.

Gemini and Grok.com use the desktop-only Electron bridge and archive an honest,
degraded text-only excerpt instead of pretending to have the full provider
state. Those imports preserve the visible chronological message list and the
minimized bridge payload, but mark raw conversation and message-graph fidelity
as partial, mark assets as unavailable, and state those gaps explicitly in
`CONTEXT.md`, the bootstrap prompt, and the import summary.

Without a folder choice, the default destination is
`~/Documents/Cortex/Imported Conversations` and each import becomes a new child
project. When the user chooses a folder, that exact path and name remain the
project cwd: Cortex does not create a title-derived project beneath it. Each
archive is atomically added under `.cortex/conversation-imports/`, so existing
project files and earlier imports remain untouched, and the continuation becomes
a new session alongside sessions already associated with that cwd. Missing or
unavailable fidelity is explicitly reported in `archive.completeness`.
Completion is distinctly surfaced as complete, partial, failed, or unconfirmed,
and the new agent draft shows a non-transcript import summary above its empty
transcript so the user can review the bootstrap prompt before pressing **Send**.
Importing never starts the first agent turn automatically.

## 11. Internal browser

The packaged app embeds a native, persistent, multi-tab browser. Its UI
supports:

- address/search entry, navigation, reload, back/forward, new/close/switch tab;
- automatic tab-list refresh if a popup or tab closes before a pending switch or
  close command reaches the browser controller;
- a native address-bar context menu with undo, redo, cut, copy, paste, and
  select all in the Electron desktop app;
- a Browser Tools pane that starts closed; its toggle beside the
  back/forward/reload controls opens or hides the pane and its resizer so the
  page reclaims the space when the tools are hidden;
- a draggable Browser Tools divider that stays above the native page surface;
  the Electron view is clipped to the visible preview panel while the divider
  changes the tools height;
- desktop/mobile device presets and viewport rotation;
- native trackpad pinch-to-zoom from 100% to 300%, with no persistent toolbar;
  the gesture stays available after **Open in new window** because the live
  `WebContentsView` moves with the page; native pointer automation maps DOM
  coordinates through the visual viewport scale and pan offset after zoom;
- page inspect and click modes with element selection overlays;
- bounded visible-page text and redacted DOM-element readback plus agent/API
  inspect, click, type, key press, scroll, hover, native-select, drag, focus, and
  explicit wait/settle actions;
- a context list of selected elements and recorded actions;
- persistent network and console diagnostics with filters, clear actions, and
  expandable request rows that refresh to show redacted payload and response
  previews;
- browser history and top sites;
- a pinned first History entry for the bundled Mini App CLI SDK reference,
  served by Cortex's own Next.js backend in both development and packaged apps;
- Clear Data for pages, selected context, diagnostics, cookies, sessions,
  storage, cache, auth/code caches, resolver data, and shared dictionaries;
- OAuth popup promotion/handoff and Google passkey recovery controls; and
- native popup chips with focus/close actions.

The browser uses persistent Electron partitions and `WebContentsView`. It is a
desktop-only capability; without the Electron bridge the route returns a clear
`503` and the UI must feature-detect the native preload bridge.

### iOS Simulator pane (beta)

Local agent chats in the macOS Electron app expose iOS through the **Mobile
Emulator** Workbench tab. The user chooses one of Xcode's available simulated
iPhones or iPads; Cortex attaches a booted device or boots a shut-down device,
then streams its screen without opening or controlling `Simulator.app`. With an
AXe helper from MobileBuildMCP the stream accepts tap, swipe, Home, Lock and
computer-keyboard input after the user clicks the device frame. Printable input
is serialized through AXe; control keys use fixed HID codes, while non-US text
uses the simulated device pasteboard plus a fixed Cmd-V chord. macOS builds pin MobileBuildMCP 2.7.1 / AXe 1.8.0,
verify the binary and framework-tree hashes, copy only those reviewed native
assets/notices, and thin every Mach-O to the package target before app signing.
Development can use that local package or an explicit
`CORTEX_IOS_SIMULATOR_AXE` override. Without a helper, the pane remains a
one-frame-per-second read-only `simctl` preview; packaged runtime never falls
back to a mutable global AXe installation.

Attachments are process-memory, session-keyed and device-exclusive, with at
most four retained across Cortex. Closing the pane stops streaming without
changing the device. **Detach** returns the pane to device selection and starts
a ten-minute idle shutdown only for a device Cortex booted; reopening the same
session cancels that timer. Normal Cortex quit shuts down only Cortex-booted
devices. A device that was already booted is preserved unless the user presses
the explicit **Shut down** action. Deleting a session or its project releases
the retained slot immediately; Cortex shuts down that device only when Cortex
was the process that booted it.

An attachment on a durable local session conditionally adds seven base tools to the
existing first-party `cortex` MCP: status, JPEG screenshot, bounded accessibility
projection, tap, swipe, stdin-only typing, and Home/Lock/side button. The session
route obtains a short-lived Electron capability for the current turn; detach,
device switch, adoption, expiry and turn completion revoke it. A model never
receives attach/switch/shutdown/erase authority or the host launch bearer. The
Mobile Emulator tab opens or becomes active when the attached session's agent begins a simulator action and
temporarily blocks human input so evidence is not corrupted by simultaneous
gestures. Draft attachments adopt to the durable identity after the first turn;
the first draft turn itself has no simulator tools because no provider session
exists when its MCP process starts.

Outside Plan mode, a session with a canonical workspace adds two more tools:
approval-gated build/run start and read-only job status. A build request reaches
the live turn approval registry first; Electron then grants that exact
capability/turn one 60-second, single-use build authorization. The host discovers
only Xcode containers and shared schemes below the canonical session cwd, builds
with a credential-free narrow child environment and isolated temporary HOME/TMP
into owned temporary DerivedData, installs and launches only on the attached
UDID, verifies the installed app container, deletes DerivedData and emits an
exact launch event. Stop, detach, session deletion, device switch, turn revoke
or app quit abort unfinished work. The pane does not auto-open when a build
merely starts or fails; it opens after the verified launch event. Plan mode does
not receive either build tool.

Rotation, display presets and user-owned screenshot/recording export remain
planned; see `plans/ios-simulator/README.md`. Current live proof covers the Electron host and
real Cortex MCP over stdio on an iPhone 18 Pro simulator. An Apple
Development-signed arm64 directory package also passed helper/framework/app
signature checks, packaged launch and physical packaged-helper
screenshot/accessibility/Home/cleanup. This is not Developer ID
notarization/stapling or a real turn from every provider. A disposable Xcode 27
SwiftUI project physically passed the new job on an iPhone 18 Pro simulator:
build, install, launch, app-container readback, exact launch event, 59,809-byte
JPEG, uninstall and owned-device shutdown. That run used the host's one-use
grant after hermetic approval tests; it is not yet a real provider/visible-card
acceptance run.

Real resumed-provider acceptance now also passes for Codex and Claude. Codex
called status and screenshot and reported a 596,136-byte JPEG; Claude loaded the
deferred schemas, called the same two tools and reported 596,579 bytes. Both
disposable provider sessions were deleted and the device returned to
`Shutdown`. Claude persists an MCP image as a normal provider-owned
`tool-results/<session>/` artifact while the session exists; Cortex session
deletion now removes that exact sidecar together with the JSONL transcript,
without touching sibling sessions or project memory.

### Mobile Emulator platform routing and Android backend (beta)

The Workbench exposes a first-class **Mobile Emulator** tab. macOS exposes an
iOS/Android selector. Switching suspends the prior backend: its frame/build work
stops, agent authority is revoked, and a ten-minute idle shutdown starts for a
Cortex-launched Android AVD. Returning before expiry cancels that timer and
resumes the same attachment; externally started AVDs are preserved. Windows exposes Android only. Windows
ARM64 reports an explicit unsupported state because Google's Windows Android
host tooling does not support ARM-based CPUs; web-only Next and other platforms
receive no bridge.

No Mobile Emulator tab is restored on Cortex launch; it opens only after an explicit
Browser New-page Workbench menu/View-menu/header action or an authorized launch reveal. Starting Cortex creates
the authenticated loopback bridge but never boots a device. A Cortex-started
Android AVD carries a private random process marker plus an owner-only receipt;
the next launch reaps only an exact recorded orphan after command-line proof.
Unrecorded or externally started emulators are never inferred to be Cortex-owned.

The Android backend uses an installed SDK at `ANDROID_SDK_ROOT`, `ANDROID_HOME`
or the platform-standard Android SDK directory. Cortex never resolves a bare
`adb`/`emulator` from `PATH`, bundles Android Studio/system images, accepts SDK
licenses, creates/wipes/deletes AVDs, or reparents the emulator's Qt HWND. The
user selects an existing AVD. Cortex attaches an already-running `emulator-*`
serial without claiming shutdown ownership, or starts the selected AVD
headlessly on one bounded even console port and waits for
`sys.boot_completed=1`. Up to two Android attachments are retained because each
AVD has a materially larger RAM budget than an iOS simulator attachment.

For Cortex-started AVDs the panel renders a token-authenticated emulator gRPC
PNG stream scaled to 540×1200. A renderer ACK leaves at most one frame in flight
and one newest pending frame; `createImageBitmap` decodes into a stable canvas.
Externally started AVDs and failed/unavailable gRPC setup retain the bounded
`adb exec-out screencap -p` fallback. The panel maps the canvas to the physical
display size and supports tap, swipe, Home, Back, Recent, Power and direct
computer-keyboard input after the user clicks the device frame. Printable
US-keyboard text crosses the host adb process through stdin, not argv or logs;
fixed Enter/Backspace/Tab/Escape, arrow and forward-delete keys use allowlisted
Android keycodes. On a Cortex-started AVD, non-ASCII input uses the authenticated
gRPC clipboard followed by a fixed Ctrl+V key combination. Agent UI readback
normalizes at most 250 UIAutomator nodes and omits `text` and `content-desc`
values. Closing the pane, switching backend, or explicitly detaching starts the
same ten-minute idle timer for a Cortex-launched AVD; reactivation cancels it.
Session deletion/device switch/turn completion revoke authority. Graceful quit
uses bounded TERM-then-KILL exit proof and retains the recovery receipt if exit
cannot be proved. A hard crash leaves that receipt for exact-marker cleanup on
next launch. Externally started AVDs remain untouched unless the user explicitly
chooses **Shut down**.

An attached durable Android session gets seven base `android_emulator_*` tools.
Outside Plan mode, a canonical workspace adds approval-gated asynchronous
build/run and read-only build status. Cortex discovers a Gradle wrapper below
the workspace, invokes `GradleWrapperMain` through a resolved Java binary rather
than a batch/shell command, redirects Gradle home/build output to owned temp,
selects one regular debug APK, derives package/activity through fixed SDK
`aapt`, installs and launches only on the attached serial, requires `pidof`
readback, then emits the exact launch event. Stop/revoke/backend suspension
aborts the job and deletes its temp output without shutting down the device.

Source, capability, UI and hermetic build proof pass on macOS. The local SDK
35.4.9 booted an Android 16/API 36 ARM64 Google APIs AVD headlessly; Cortex
attached it, rendered live frames, drove Home/Recent, and physically preserved
the same `emulator-5554` process across Android → iOS → Android switching.
A real provider turn against that AVD and a physical Windows x64 WHPX/package
run remain release gates.

The fallback ADB PNG loop deliberately yields 750 ms after each completed
capture; on the local 1344×2992 AVD it delivers roughly 0.67 FPS. The production
gRPC path delivered 221 acknowledged 540×1200 PNG frames over 9.95 seconds
(22.1 FPS, 45.2 ms mean and 88.1 ms p95 interval) against a disposable 60 Hz
animation APK. A 360×800 run reached 26.2 FPS, but 540×1200 was retained for the
sharper dock image. RGB888 over gRPC and shared-file transport were measured at
9.5 and 10.6 FPS respectively because the 1.94 MB raw frame still crossed Node
and renderer IPC; PNG streaming therefore remains faster in this architecture.
Emulator `sendKey` returned success without affecting guest Home/ASCII input on
SDK 35.4.9, so proven ADB key/text paths remain authoritative instead of
reporting false success.

### Browser context

Selected elements contain sanitized tag/text/attributes/selector/rectangle/page
metadata. The composer can attach a formatted context summary to the next agent
turn. Context and diagnostics are bounded and remain until removed/cleared.
Desktop workbench pages, selection, context, unsaved recordings and diagnostics
are scoped to the exact Browser owner, so switching sessions cannot attach or
paint another session's retained page state. Saved recordings and history stay
profile-wide by explicit design. Browser MCP authority uses the exact
provider-qualified workbench owner; equal session IDs from different providers
cannot share pages. Draft Browser pages and terminal PTYs adopt the durable
owner after the first successful turn.
Whole-page visible text is a separate bounded, redacted readback. Element
queries return at most 100 document-ordered descriptors with accessible-name,
role, geometry, state, and per-page ephemeral refs; they never return input
values. Refs are re-resolved against current layout immediately before real
input dispatch, invalidate on full and in-page navigation, and fail with 409
when stale, detached, hidden, or covered. Exactly one ref, CSS selector, or
coordinate mode is accepted per targeted action. Malformed target or scroll
payloads fail clearly rather than being coerced to a top-left click or
zero-distance scroll. Next validates the same contract before proxying, and the
native engine caps type input at 2,000 characters.

`wait-for` and optional click/navigate `settle` objects accept exactly one of a
selector, text, URL substring, load, or network-idle condition. Timeouts are
capped at 10 seconds and return `matched: false` as an observation rather than
an error. File upload remains manual: agent upload and file drag-and-drop are
not enabled until a separate host security gate is chosen.

Agents can inject JavaScript or CSS into the desktop browser with the Cortex MCP
`browser_inject` tool (`electron/internal-browser-injection.js`): a one-shot
`run` that returns a JSON value, or a persistent `register`/`register_css` that
keeps a script or stylesheet applied to every matching http(s) page — across
reloads, navigations and newly opened tabs or popups — until the agent removes
it, it expires (12 hours by default, 24 hours at most), or Cortex quits.
Background provider pages, extension/wallet pages and iframes never receive
agent code. Every run and registration shows the user the full script, its URL
pattern and lifetime in a mandatory Allow/Deny card, even in Full mode; this is
the boundary that keeps raw page scripting from silently bypassing the redacted
DOM tools. The tool does not need the Chrome DevTools add-on, and the web-only
fallback reports that it requires the desktop browser. Delegated voice executors
carry the same host approval authority as typed turns, so they also receive this
tool and approved workspace uploads; the speech-only relay receives neither.

A registered script can also call back into its chat through the session
bridge (`bridge` option): it asks with `cortex.ask(...)`, Cortex resumes that
same session with the user-approved prompt template plus the page's data (and an
optional host-taken screenshot), and the script receives the answer, which is
validated against an approved JSON schema when one is given, so it can act on it.
Typical uses are replying to new comments on a post, or taking a chart snapshot
every few minutes and asking whether to buy, sell or hold. Bridge turns queue
behind the user's own turns, run in Ask mode with every tool approval denied, and are rate-limited per
registration.

The `session-tools` guide handles “check session [session_id]” and Vietnamese
requests to inspect a local session. The agent may ask which provider or search
provider catalogs, then read the exact transcript through the conversation MCP.
Runtime-resolved roots cover all seven local engines; permitted filesystem reads
are a bounded fallback. Checking does not resume or modify a session, and
ambiguous IDs or incomplete coverage must be reported.

Before a local-agent send, Cortex supplies a compact capability index plus the
non-negotiable surface rules. Detailed browser/action-macro instructions are
read only when that capability is needed. If the user's text explicitly asks to
open,
navigate, visit, or access the internal browser and contains an identifiable URL
or target, the composer may clear stale selected context, navigate the browser
before starting the provider turn, and attach the resulting page/title as hidden
runtime memory. Failure to infer or navigate a target does not block the turn.
This automatic navigation is the Cortex side panel, not a browser owned by the
provider runtime. A successful realtime-voice navigation emits a renderer event
that opens the Browser dock immediately. If navigation began while the dock was
closed, Electron promotes the already-loaded native view when the dock becomes
visible so the page is not left running only in the background.
Current Cortex guidance explicitly supersedes conflicting instructions retained
inside older resumed transcripts: reaching or opening a page is setup, not task
completion. After typed or realtime pre-navigation, the durable executor must
continue reading, inspecting, or interacting through the Cortex browser until
every part of the current request is satisfied.
For model-driven work, the first-party `cortex` MCP is the preferred browser
transport across all seven local engines. HTTP calls remain a compatibility
fallback; Builder continues to use only its separate `cortex_builder` MCP.

### Action recording and replay

Browser Tools can record click, scroll, navigation, URL/title, viewport, and
device state. Scrolls are coalesced and the action list is bounded. Stopping
creates a temporary context item that appears immediately in both Context and
Actions. Actions includes unsaved recordings with a Save button and a reminder
that Save keeps them after restart; saved items appear only once in the list.
Save persists the recording in Electron user data. Clear in Actions clears saved
recordings; removing an individual Actions card removes its context copy too.
Replay navigates and scales recorded
coordinates from the recorded viewport to the current viewport.

Agent hover, native-select, and drag actions are intentionally not added to the
recording/replay contract.

Cancel discards the active recording. Browser recording is separate from the
global desktop Action Macro recorder.

### OAuth and passkeys

Cross-origin sign-in flows can move into native popup windows. Ordinary
ElevenLabs login keeps Firebase's same-origin intermediate handler in the
initiating Cortex Browser tab so its session storage survives; the later Google
window still uses the federated popup policy. The fixed Voice TTS setup retains
its narrower managed popup contract in the same persistent partition.
Protected popup
close behavior prevents premature provider-driven close during auth. When a
ChatGPT OAuth popup reaches a terminal authenticated URL, the native controller
flushes the shared session, navigates the docked browser, focuses it, and closes
the popup. Any other sign-in popup (a promoted redirect or a federated
`window.open`) is handed off the same way once it lands back on the origin that
opened it at a non-callback URL; a `window.open` popup first gets a short grace
period to post its result to the opener and close itself. A page's own `window.close()` closes only that page, never the Cortex
workspace: a popup, detached or extension window closes its own window (still
behind the OAuth close guard), and a docked tab closes only when a script opened
it or it has one history entry, as in Chrome. Otherwise the tab stays open and
records the Chrome console warning. This keeps an agent-opened OAuth
"you can close this window" page, such as the Google Cloud loopback page, from
closing Cortex. That page also tries to close itself only once. Google passkey challenge detection exposes focus/close/alternate-
sign-in recovery. Claude CLI login uses the same internal browser flow on
Apple Silicon macOS (including Rosetta) and Linux, and separately observes the
native popup list for automatic code submission. Windows and Intel Macs use the
default external browser, with a restart button and pasted authorization-code form;
CLI completion is also detected automatically. The login API selects the flow
from host hardware rather than the browser's `MacIntel` platform label. An x64
Mac whose Apple Silicon hardware probe fails uses the external flow. External
login leaves any open internal browser alone. Federated login windows match the docked opener's sandbox state (Electron 45
severs `window.opener` on a mismatch) and run without the browser
preload, automatic diagnostic debugger or registered page injections. They
retain their browser cookies and window opener for manual account approval.
Google may still refuse an embedded browser as insecure; retrying a nonblank
security-rejection page is not evidence of a renderer failure. Continue with
email on Claude remains an in-app alternative. Native browser views and
federated popups retain Electron's original runtime/app user-agent tokens and
actual OS/Chromium version. Rewriting that identity to look like stock Chrome
can trigger Google's insecure-browser rejection after submitting an identifier;
top-level Google OAuth responses relax only COOP in the Cortex partition so the
provider popup can return its result to the Claude.ai opener. A normal popup
close can precede the docked callback and is not treated as failure. If the
popup stays blank or loses its renderer, Cortex closes the browser surfaces,
cancels the stale CLI login process, and retries once instead of leaving a
black child window above the app.

Electron 45 adds a macOS-native platform-passkey path for the native Internal
Browser. Packaged macOS startup configures Electron's system credential-provider
sheet once, and the persistent browser session binds the WebAuthn authenticator
callbacks without exposing account or credential choices to the renderer or an
agent. Browser snapshots report only a bounded `passkeys` status: configured
runtime remains `qualification: "unverified"` until the signed app and a real
relying party pass physical verification; unsupported platform/runtime,
unpackaged development, missing API and configuration failure are explicit
unavailable states. Cortex never logs or persists WebAuthn challenges,
credential IDs, assertions, QR payloads, user handles or account names.
Web-only Next has no Cortex Browser or passkey path.

This source support is not a production claim. Fixed-domain native passkeys
still require an embedded provisioning profile, application identifier,
Associated Domains and matching relying-party AASA. Cross-device QR for
arbitrary relying parties additionally requires Apple's managed browser
public-key-credential entitlement. Cortex does not currently possess or ship
that approval/provisioning evidence, and signed packaged physical QR proof is
pending. Existing alternate-sign-in recovery stays available when native
authority is absent.

## 12. Browser extensions

The native browser includes a Chrome-extension compatibility layer. Users can:

- install unpacked extensions;
- import ZIP or CRX packages;
- import allowlisted/validated Chrome Web Store packages;
- enable, disable, reload, remove, and inspect extensions;
- pin/trigger toolbar actions and open extension popups/options;
- view runtime/service-worker state and bounded logs; and
- use developer bridge actions to inspect, probe/evaluate, sync a local source
  copy into the runtime copy, and reload.

The controller emulates parts of `chrome.tabs`, `chrome.windows`, navigation,
cookies, context menus, action badges, alarms, desktop notifications, offscreen
documents, permission-checked tab capture, and service-worker behavior that
Electron does not provide automatically for custom `WebContentsView` tabs.
The MV3 worker shim binds receiver-branded `fetch` before exposing its `window`
alias, so MetaMask and other worker bundles may safely pass the transport as a
callback without leaving custom networks stuck in a connecting state. Reload
and source replacement close extension offscreen/popup owners, stop the worker,
unload the runtime, and wait a bounded interval before reloading so an old
storage backend cannot retain LevelDB locks across versions.
Toolbar actions without `default_popup` retain Chrome semantics: Cortex dispatches
`chrome.action.onClicked` in the MV3 service worker, and extension-created tabs
open or focus as full-page Cortex Browser tabs. The worker bridge reuses the CDP
session supplied by auto-attach, resumes paused workers before runtime injection,
recovers once from a stale session instead of silently leaving the icon inert,
and returns asynchronous action results out-of-band so extension bridge calls
cannot deadlock the worker evaluation that initiated them.
On macOS, extension action popups opened while Cortex is full screen float above
the workspace without becoming child windows of it. This
keeps the workspace visible when an extension closes its popup or opens an
onboarding tab.
AI Trader receives its reviewed payload from a separate App Store package
(requires Cortex App API 1.16). Install/update/repair retain the native risk
disclosure and lifecycle. Update/repair preserve saved data and require active
trading to stop before replacing runtime files; uninstall keeps its existing
explicit account/settings/history erasure policy. Old native install markers
need Install/Repair and do not authorize a bundled runtime fallback.

AI Trader is not exposed as a browser extension. Its reviewed background bundle
runs in an Electron utility process and is excluded from extension loading,
toolbar, management, and developer APIs. A fixed Electron host shim supplies
storage, alarms, notifications, private screenshot persistence, and
TradingView-MCP chart transport without requesting `tabs`, `activeTab`, or
`tabCapture`. The separate native page uses
sender-bound preload IPC and reloads through the real `options.html` entry, so
settings and logout do not depend on Chromium extension storage or a service
worker. Start Trading no longer opens a directory picker or asks for browser
file permission; saved job/history captures use the app-owned screenshot store.

Extension source and runtime copies are deliberately distinct. Source sync is
allowed only for a recorded local-unpacked source and is rejected when paths or
permissions no longer match. Extension pages/workers are untrusted inputs.

Wallet-backed app windows use one shared host binding before their page becomes
interactive. It suppresses only MetaMask's exact duplicate-pending
`wallet_requestPermissions` JavaScript alert, emits a local non-sensitive
pending event for app UI, and leaves every other alert unchanged. App-owned
MetaMask approval windows use a native close control, close on Escape, and
restore normal blur dismissal after approval/rejection; ordinary Browser
toolbar popups retain their frameless Chrome-style presentation. New
MetaMask-backed products inherit this behavior through the same generic
connection contract used by Auction and Hedge Fund.

Every interactive extension install uses one neutral, branded confirmation with
the extension's manifest icon, name, publisher, version, and a short publisher
description. App-triggered wallet setup delegates directly to that same prompt,
so users are not asked twice. Compatibility scans, permission fingerprints, and
full technical warnings still run before installation and remain available in
extension inspection, diagnostics, and native logs; they are not expanded into
the install confirmation.

## 13. Agent wallet

The browser bridge exposes Ethereum/MetaMask-oriented actions for agent use:

- inspect wallet/connection status;
- request/connect through the injected provider;
- normalize/resolve configured chains and ENS/address recipients;
- resolve native or curated ERC-20 assets and balances;
- prepare a transfer with validation, warnings, gas/chain context, and a digest;
- submit only a valid prepared transfer after revalidation;
- poll wallet approval and transaction receipt; and
- manage a narrowly scoped auto-approval policy with event history.

Self-transfers, invalid amounts/addresses, wrong prepared digests, stale data,
chain mismatch, and missing connection are rejected or surfaced. Signing/send
requests may return a pending approval ID so HTTP does not hang while a MetaMask
popup awaits the user.

This feature is security-sensitive. Preserve the prepare/submit boundary,
digest/revalidation, policy scoping, expiry/limits, popup approval, and audit
events when extending it.

## 14. Computer control

The per-session **Computer** toggle injects a local MCP server into the selected
agent process. It exposes screen/cursor inspection, screenshots, mouse movement,
click/drag/scroll, text/key input, clipboard, application launch, active window,
display listing, waits, and recording tools.

The server supports native nut.js and optional PyAutoGUI backends. Mutating
calls are rate-limited, logged with a session ID, checked against a stop
sentinel, and aborted by a top-left failsafe corner. Screen/input permissions
are requested through Electron on macOS.

Disabling Computer persists the per-session setting and writes the stop
sentinel. Enabling it clears the sentinel. The MCP server is not globally
registered by default.

When the user asks the agent to operate the computer and Computer is off or a
macOS grant is missing, the agent enables the toggle itself (`session_settings_set`,
one approval card) and uses `computer_permissions_read` / `computer_permissions_open`
to open the exact Accessibility or Screen Recording pane for Cortex, rather than
listing manual steps. The user still flips the switch; the agent cannot grant it.

### Pointer context (macOS)

The agent can see what the user's mouse pointer was on when they sent a
message ("change the text where my mouse is to CLI", "what does this button do?").

- **Recording.** Right before the composer sends (typed or dictated, not while
  steering), the renderer asks Electron main to record the pointer position and
  the window under it. Only coordinates, the window id/pid/bounds/title are
  kept, in main-process memory (30 minutes, at most 50). A voice turn uses the
  position at speech start. Nothing is recorded when the pointer is over the
  composer or over a Cortex overlay (Chat HUD, pet). A small "Pointer position
  recorded" chip confirms it.
- **Reading.** Only when the agent calls the `pointer_context` tool of the
  `cortex` MCP does Cortex read the accessibility element under that point
  (role, title/value, up to 4 ancestors, up to 8 nearby texts; password fields
  are redacted) and capture that one window with ScreenCaptureKit (a crop
  around the point plus a downscaled window image, a red ring marking the
  point). The mark used is the one recorded for the calling turn.
  `fresh:true` reads the current pointer instead (to confirm a change).
- **Switch.** Tools → **Pointer context** per session, on by default in every
  session (recording keeps coordinates only; nothing is read or captured
  without a tool call). Turning it off stops recording and makes the tool
  answer `disabled`; the check happens per call.
- **Builder.** The result says whether the window is Cortex (`isCortex`) and
  whether it is the Builder development app (`isBuilderDevRun`, by its recorded
  process tree). The Builder prompt then has the agent find the element in the
  Develop checkout, edit it, let it reload, and confirm with `fresh:true`.
- **Permissions.** Accessibility for the element, Screen Recording for the
  images; with one missing the other part still works, and Cortex never opens
  System Settings for it. Chromium/Electron apps build their accessibility tree
  about 2 s after it is first requested, so the first call for an app is slower.

## 15. Desktop Action Macros and HUD

Users can record global mouse/keyboard demonstrations outside an agent turn,
then list, inspect, rename, delete, attach, and replay them. The recorder
coalesces low-level input into computer-control tool steps. Recordings are JSON
and shared across sessions.

The Electron macro HUD is a compact always-on-top status window for recording
or replay. It polls shared live/state files, shows action and step counts, can
stop recording, remembers its screen position, and avoids leaving the main app
minimized incorrectly.

macOS requires Accessibility then Input Monitoring; screenshots additionally
require Screen Recording. Recorded coordinates are absolute, so replay assumes
a compatible display/application layout.

### Session debug view

Five quick clicks on an assistant avatar open a right-hand drawer with the
provider traffic of the current session: the spawned command, the request sent
(stdin or JSON-RPC) and the response as it arrives, with a receiving / received /
failed state and Copy. Claude and Codex are traced; other providers show nothing
yet. See INTERFACES.md (Session debug) for the redaction and size limits.

### Chat HUD (`CORTEX_CHAT_HUD`, behind a flag)

`Cmd/Ctrl+Shift+H` (or the View menu's "Chat HUD" item, visible only when the
flag is on) moves the currently focused local-agent session — one of the six
canonical providers (Claude, Codex, Local, Antigravity, Grok, Kimi), existing
cwd-backed sessions only — into a compact, frameless, always-on-top window so
the user can keep working in another app while reading replies, sending
prompts, steering, stopping, and resolving approvals. It mounts the real chat
surface (`ChatView`), not a lookalike composer, backed by a live-turn broker
so entering or leaving mid-turn never starts a second normal POST or loses
event order. If no eligible session is focused, the shortcut opens a blank HUD
draft for the active local provider instead of reopening an unrelated recent
conversation; the empty draft shows only the composer, without a redundant
"No messages found" placeholder. Its first send uses the canonical new-session route, then the
same HUD window adopts the durable session identity returned by that turn.
Inside the HUD, a provider pill opens a cross-provider recent-session list and
retargets the singleton window. The Hermes-inspired spotlight shell keeps the compact
composer visible, reveals a capped transcript band while focused, awaiting
input, waiting for/streaming a reply, or briefly after new content. While a
turn is responding, the band keeps the newest user message and the ordinary
thinking/streaming indicator visible until the reply settles; detailed tool/Git
work stays in the main window, including the composer Archmap shortcut. Each
HUD-originated turn receives volatile,
host-authored surface context that uses
`mcp__computer_control__computer_use` as the only Computer tool. HUD turns
with Computer enabled run a CUA-only MCP server: it neither imports nor
advertises the legacy Nut.js cursor/keyboard tools, and CuaDriver
click/type/key/scroll/drag actions run in the isolated driver lane. Before each
action Cortex calls CuaDriver's exact-window `bring_to_front(pid, window_id)`
and requires its focus verification; only then does it reveal the cursor and
deliver the action in foreground mode. A focus failure leaves the cursor hidden
and refuses the action. For Chrome-style auxiliary widget windows, Cortex accepts
the driver's partial result only when its independent readback still proves the
requested window is the focused window, the target process is frontmost, and the
target remains a visible ordinary window. These actions share one Cortex-owned synthetic cursor
identity per provider session. Cortex starts that cursor hidden with the built-in theme before the first action, enables it
explicitly, uses a 280 ms glide, keeps click feedback visible for 700 ms, and
keeps it visible across the live computer-use sequence instead of hiding it
between adjacent actions. A 15-minute driver idle timeout is only a stale-session
backstop; normal toggle-off, release, eviction, or teardown ends the cursor. Every
action also re-enables it defensively. Every click/type/key/scroll/drag carries the
same opaque cursor session, so actions no longer alternate accidentally between
visible and cursor-less delivery; releasing or evicting the driver session ends
the cursor too. The public cursor label is a short hash and never exposes the
project slug or provider session id. Window actions and AX/SOM captures carry
the `pid` and `windowId` returned by `list_windows`;
their coordinates are window-local capture pixels from a fresh target capture,
never guessed desktop/title-bar positions. Any host-side image downscale is
tracked and reversed before delivery to the native driver. AX/SOM capture records a bounded
semantic snapshot; the model uses `element=N` with click/type/key/scroll and
Cortex attaches the opaque token from that exact pid/window snapshot so stale
or cross-window elements fail closed. Actionable browser tabs and their
Close/New Tab controls are ranked ahead of passive web content in bounded
results, allowing tab lifecycle operations to remain semantic. Drag uses start/end coordinates from the
same fresh window capture. Vision capture is also window-scoped rather than a
whole-desktop screenshot. The adapter preserves the driver's `confirmed`,
`unverifiable`, or `suspected_noop` evidence. Only `verdict=done` is completion. Unconfirmed delivery is explicitly
reported as not-success, requires fresh evidence for the exact requested
effect, and must remain reported as unverified when that evidence cannot prove
it.
When the latest browser snapshot exposes both Close and New Tab controls,
`CMD+W` is refused before it reaches the driver; the agent must select the
matching semantic Close element so the exact tab remains explicit.
An unsaved-work or
permission dialog stops the agent for user direction. Driver rejections are
surfaced as tool errors rather than
presented as verified state. Opening the
HUD clears retained In-app Browser context, and HUD typed/voice turns discard
browser runtime memory and suppress automatic internal-browser navigation.
Opening or
retargeting the HUD enables the per-session Computer capability by default: a
draft carries it into its first turn and an existing session persists it through
the ordinary settings route. The HUD icon can turn it off again; closing the HUD
does not disable it. Main-window turns do not inherit the HUD-only tool
preference. Empty window space is transparent/click-through,
and a long press on the composer moves the native HUD without introducing an
Electron drag region. See plans/cortex-chat-hud/README.md for the full design and its
current, honestly-tracked implementation/verification status — this is not
yet a shipped, default-on feature, and its screen-capture-exclusion and
click-through behavior have not been proven on a real desktop. Web sources
(Claude.ai, ChatGPT/Codex web, Gemini, Grok.com) and Cowork are explicitly out
of scope for this feature.

## 16. Git change review

For local Git-backed sessions Cortex can:

- capture a server-owned baseline immediately before provider work and finalize
  an immutable record when the request-level turn ends as done, stopped, or error;
- preserve bounded per-file diffs plus the full Undo patch outside Git object
  reachability, so later turns, commits, restarts, and Git GC do not rewrite history;
- compute tracked, staged, unstaged, and untracked working-tree changes separately;
- show file/addition/deletion totals and inline or split diffs;
- navigate paginated turn history and a chat-wide tool-derived summary;
- list/switch/create branches; and
- close the Git/Turn review directly from its top-right control; and
- preflight and reverse-apply only the selected immutable turn patch to undo it.

Large/binary/untracked directory changes receive bounded placeholders. Tool-
derived change summaries in transcript parsing are a fallback/portable view;
Git baselines are the authoritative local repository diff.

The live `change_summary` stream event attaches a finalized card to the active
turn. Canonical transcript reconciliation preserves that card on the same user
turn even when provider timestamps or row layout replace the live rows. On
reload, Cortex reads bounded history pages back through the oldest mounted
message and hydrates each nonzero baseline into its owning assistant turn. Prompt and
timestamp windows disambiguate repeated prompts; an ambiguous anchor is omitted
rather than guessed onto another turn. Existing live/transcript cards win by
baseline ID, so hydration never duplicates them.

There is no global or always-visible `Last turn changes` card. Every changed turn
owns its card in chronological transcript position; a zero-file turn owns none
and does not hide cards on earlier changed turns. Running baselines never hydrate.
Stopped and failed turns with files remain reviewable on their originating turn;
summary-only zero events leave no empty assistant row or loading dots. Undo marks
only the selected baseline/turn, and stale provider/session responses cannot move
cards across conversations. The durable records survive reloads and app updates;
legacy start-only baselines remain readable in Git history but never qualify for
immutable per-turn cards or Undo.

Split diff fits its review pane without horizontal scrolling. Wide and medium
panes keep Before/After side by side with full-text wrapping; narrow panes move
the file list above the diff, and very narrow panes stack labelled Before/After
cells while remaining in Split mode. Wrapping never truncates source text.

Undo is a working-tree mutation and must preserve unrelated later changes or
fail rather than silently discarding them. Its chat action stays disabled while
a turn owns the session or the exact session route is unresolved; rejection is
shown inside the existing card without dropping keyboard focus. After a
successful Undo, the card marks that immutable baseline undone before its
durable reread, so a transient refresh failure cannot re-enable the mutation.
At a narrow card width the icon/title stay on the first row and Review/Undo move
to a second row as whole labels; font scaling never collapses either label into
single-character columns.

Each file row opens the shared current-file preview on left click; Review is the
only card action that opens change review and, for a Git-backed turn, focuses
the immutable baseline. Right-click, the keyboard Context Menu key, or Shift+F10
opens the shared local file actions menu. Preview retains the card's project
root for path containment and Windows resolution. Tool-derived cards in a
non-Git working directory remain previewable without claiming a Git baseline,
branch or Undo capability. Missing or deleted files report that they no longer
exist instead of guessing a different file or pretending the immutable turn
snapshot is current content.

An accessible close button dismisses only that rendered card immediately. The
dismissal is transient renderer state: it does not edit the transcript or Git
record, and reopening/remounting the conversation may show the card again.

## 17. Knowledge Graph and global search

The Knowledge Graph indexes conversations, source code, documents, commits, and
pull requests into typed entities and weighted relationships. Default entity
types include technologies, features, components, people, bugs, decisions,
APIs, projects, and files, while LLM extraction may introduce normalized custom
types.

Full build pipeline:

1. index bounded source documents;
2. extract entities heuristically or with optional bounded LLM enrichment;
3. build deduplicated nodes and co-occurrence/other edges;
4. write Markdown notes into the Obsidian vault; and
5. parse the vault for search/visualization.

The Obsidian notes are the persisted source of truth and may be manually edited.
A lock prevents conflicting builds/updates.

After local turns, heuristic incremental sync writes an immutable turn note.
The manual “Sync via LLM” action re-extracts a whole conversation with its own
provider and uses a contribution ledger so repeated sync does not inflate
mention counts.

The per-conversation graph button builds a standalone vault for just the open
conversation. Its result is cached on disk against a fingerprint of the messages
already folded in, and a background sync after each completed turn keeps an
already-built conversation graph current. That sync is incremental: it extracts
only the messages added since the last sync, in chunks sized to the extractor's
document limit, and appends each chunk's entities as its own segment. A segment
is also the co-occurrence window — two entities are linked because they were
discussed in the same stretch of the conversation, and an edge's weight counts
how many stretches that happened in. (Treating the whole transcript as one
document instead produced a complete graph: every entity joined to every other,
which carries no information.) The in-app view keeps the strongest links only,
ranked by weight and then by how prominent the two entities are. A rewritten
history, an extractor change, or “Rebuild” falls back to a full pass. LLM
extraction always runs on the provider's cheapest tier (Claude Haiku, or Codex's
mini/nano) rather than the user's chat model, since it fires automatically after
every turn. It runs on a background-sized timeout rather than the interactive one,
and a chunk that fails is retried once when a graph is already on screen; a
failure that survives that is reported to the user with its reason instead of
silently degrading to the heuristic. Each sync
spends a bounded number of extraction passes, so a long backlog is folded in
across several syncs rather than in one expensive burst; the leftover keeps the
cache marked stale until it is caught up. Opening the graph never blocks on
extraction: it answers from the cache even when the transcript has moved on,
then swaps in the fresh graph once the refresh behind it lands, so a click never
queues behind a running extraction. While a turn is still in flight the
transcript keeps moving, so opening the graph reports the staleness but starts
no extraction — the post-turn sync covers it. Only a conversation that has never
been graphed has to wait, and “Rebuild” forces a fresh extraction. Which extractor
runs — the offline local parser or the session's provider LLM — is chosen in
Settings → Knowledge → Knowledge graph. The local parser combines a curated technology
dictionary and code-shaped patterns with domain-agnostic concept detection
(multi-word proper nouns, acronyms, recurring capitalised terms), so prose about
subjects the dictionary has never heard of still produces a graph. Conversations that were never graphed are not synced
in the background.

The Knowledge Graph view provides entity search/context and a bounded 2D force
graph. Entity names are canvas-rendered beside their nodes and remain attached
through simulation movement, pan, zoom, and drag, but only the hovered entity's
label is shown. The layout uses additional repulsion and longer links to prevent
dense clusters from collapsing into overlapping targets. Each circle has a
small invisible pointer margin, making direct selection easier without taking
pointer ownership away from a neighboring node. Selecting a node in the shared
overview searches it in place;
selecting a node in the per-conversation popup replaces the graph inside that
popup with the shared Knowledge Graph entity context, and its back action
returns to the conversation graph without closing the popup. Related-entity
selection and the popup's persistent entity search bar stay in the same popup.
Global Search (`Cmd/Ctrl+Shift+F`) queries openable local conversation documents and side-chat
sources in separate sections. Each local result names its folder as the sidebar
does: a session moved into another folder shows that folder, otherwise its
project's current name, and a project known only by its raw slug shows none.
Every section marks the query in result titles, excerpts and folders, and a local
result's excerpt starts near its first match instead of at the document's start.
Local results open back in the correct source/provider session; ChatGPT, Claude.ai, Gemini, and Grok.com results open
the matching floating side chat. ChatGPT and Claude.ai use their account-backed
search routes, while Gemini and Grok.com use the same bounded recent-window plus
opened-body search as their side-chat popup.
Each web result shows its last-updated date and an excerpt centred on the match
(ChatGPT's search returns the whole matching message, so the server windows it
around the query rather than clipping its start). ChatGPT and Claude.ai results
also have **See more**, and so do synced local results (the transcript comes from
`/api/session/<slug>/<id>?provider=`): it loads that one conversation and lists
every message containing the query (up to 20, oldest first) with date, role and
marked excerpt; picking one opens the conversation. Local and web rows share one
component (`GlobalSearchResultRow`) and one meta line, "date · detail" (session
id for local, match kind for web).
Picking a match (a **See more** line, or a ChatGPT result's own excerpt) opens the
conversation and scrolls to that message: Global Search puts a reveal request in
the shared store (`lib/stores/slices/message-reveal-slice.ts`) and the view that
owns the conversation (`ChatShell` for local sessions, `WebConversationPopup` for
web chats) consumes it through `useMessageReveal`. The target is found by
letter/digit-normalised text plus how many later messages repeat it, never by
index, because a paged local transcript only holds a suffix; while it is not
loaded the hook reads older pages (bounded) and then smooth-scrolls to the row and
flashes it. When older pages have to be read, `MessageRevealCover` hides the
conversation behind a centred spinner (no visible page-by-page loading) and the
view jumps instantly to the message before revealing. A request for a conversation that never opens expires after 30 s.
While Global Search is open, its overlay hides the embedded native browser view
so the page cannot cover the search palette or intercept its clicks. Closing
search releases that occlusion; the browser returns when no other overlay hides it.

An authorized active local-agent turn can use the existing `cortex` MCP for
`conversation_search` and `conversation_list`. Local search reads the openable
Knowledge Graph conversation index; local listings use the provider session
catalog. ChatGPT and Claude.ai search account conversation indexes. Gemini and
Grok.com MCP search covers titles in the current 100-conversation window; the
renderer-only opened-body cache is unavailable to the host tool. Results report
each source's coverage and failure separately. History reads cover the four web
sources and read-only Cowork; source login/desktop requirements still apply.

`transcript_read` reads the complete normalized local source (all seven providers)
or a web/Cowork transcript and exports bounded JSON or Markdown content fragments.
Concatenating pages reconstructs the sanitized export. Cursors bind the exact
source and content snapshot and fail explicitly when stale. Existing export
redaction, chronological events and field caps apply; private reasoning, hidden
runtime wrappers and embedded media are omitted. `subagent_list` and an optional
`agentId` on `transcript_read` expose Claude/Codex/Meta child history without
granting send/Stop control.

`fork_create`, `conversation_import`, `merge_create` and `merge_discard` use the
existing conversation workflows after exact approval, including in Full mode.
They return operation receipts for `conversation_operation_status`. A fork
creates an immutable inactive-parent draft, with optional `forkPoints` selection
from the local JSON transcript; it does not start/adopt a child or copy a folder.
Use `session_handoff` for the current active chat. `fork_read` reports draft,
adoption or reconciliation state and portable history. Import archives the four
web sources into an exact existing-or-new project target or a parent directory and returns
completeness/report without starting a CLI turn. Merge stages newly completed
same-folder child turns for the parent's next turn; it performs no Git merge.
Readback reports consumed only when the parent history already confirms it.
`merge_list` reports pending/consumed receipts, and discard only removes pending
data. Existing active-source/child, adoption and safe-directory guards remain.
Stable request ids deduplicate retained receipts; an unknown/unavailable receipt
is never success and must not be automatically retried. See
`bun run verify:conversation-mcp` for the isolated stdio/HTTP/owner-service gate.

Fork inherited history is restored and extended with server-owned backward
cursors. Cold open reads the newest byte-bounded archive page; each upward
gesture prepends the preceding page while preserving the already-rendered row
objects and scroll anchor. The renderer never infers a cursor from message
counts, so a 64 KiB page truncation cannot repeat or strand history. A single
portable message may use up to the independent 2 MiB hard response cap.

An active resumable typed session can fan work out through
`session_delegate_start`, wait with `session_delegate_wait`, and read ordered
final answers with `session_delegate_read`. One mandatory approval covers one
to ten fresh local-provider child sessions; at most three provider processes run
at once per delegation level and the rest stay queued (a queued task can be
cancelled and never starts). Read tasks run in parallel up to that limit; tasks
marked `write` share the parent cwd and run sequentially after the reads. Cwd,
model, reasoning and permission policy are host-derived. Children receive no
Computer, Obsidian, browser or App MCP capability. They do get their own Cortex
MCP, bound to the child's turn id and limited to reading Cortex state plus
delegating once more (two levels below the parent, 25 tasks across the tree);
they cannot change sessions, folders or settings, start a Council or use the
browser, and their approval cards appear on the parent turn titled
`[subagent level N]`. Parent Stop cancels unfinished children at every level.
A whole-batch read cuts each answer to its share of one response
(`answerTruncated`); `session_delegate_read` with `taskId` returns one whole
stored answer. Antigravity is the local Gemini-backed provider; Gemini web is
not an executor. Receipts, like Council receipts, are stored on disk without
prompts: a finished batch and its `clientRequestId` survive a restart, while
work that was in flight becomes failed `host_restarted`, never success. Verify
with `bun run verify:session-delegation` and `bun run verify:subagent-cortex-access`.

`session_open` accepts an exact local provider/slug/session identity and an
optional `workspace` or `popup` surface. It validates that the provider can read
the session, then asks a private Electron loopback host to reuse the existing
workspace cold-open or one-window-per-identity popup owner. The tool never
accepts a URL, title, cwd or path, and never sends/resumes the session. Its
`accepted` result confirms native dispatch, not transcript health; ordinary
session GET/page readback owns the visible load result and recovery card.

`session_draft_open` opens a blank provider draft in the main workspace without
sending or creating provider history. Its optional cwd must already be an
absolute directory. Draft popups remain intentionally unsupported; after the
first turn creates a durable identity, `session_open` can open that session in a
regular popup. `session_rename`, `session_pin`, and `project_rename` reuse the
same native/display-state owners as the sidebar and return refreshed readback.
`session_rename({name})` queues a rename of the current chat: an attached
Cortex window shows the new title immediately, and the server applies the real
rename when the turn ends, even if the window disconnected, switched chats, or
the turn was voice/popup driven. The exact
`{provider,slug,conversationId,name}` form remains immediate and still requires
an inactive target. A first turn that never got a durable identity reports the
rename as failed rather than guessing a session.

The per-session **Obsidian** toggle is a separate capability. It gives the
agent the vendored [kepano/obsidian-skills](https://github.com/kepano/obsidian-skills)
(`obsidian-cli`, `obsidian-markdown`, `obsidian-bases`, `json-canvas`) plus
guidance describing the Knowledge Graph vault; the agent then runs the official
`obsidian` CLI against the running Obsidian app from its own shell. Claude loads
the skills per session with `--plugin-dir`; Codex reads them from `CODEX_HOME`
(installed by `install.sh`/`install.ps1`, copied on demand into Meta's isolated
home) and an opted-in turn's workspace-write sandbox gets network access so the
CLI can reach `~/.obsidian-cli.sock`. CLI calls are ordinary shell commands, so
Default mode asks before each Claude call and Codex Plan mode (read-only
sandbox) cannot reach the app.

## 18. Usage and quota dashboard

The usage subsystem scans local Claude, Codex, Meta Model API, and Antigravity
transcript logs. It normalizes input/output/cache-read/cache-write buckets,
deduplicates provider events, prices known models at the current table, and
preserves unpriced token counts instead of reporting false zero cost. Meta's
isolated rollouts are counted as Meta—not Codex—and do not feed Codex
subscription quota strips. Muse Spark 1.3, 1.2 and 1.1 are priced at $1.25 input,
$0.15 cached input, and $4.25 output per million tokens; Muse Spark 1.3 and 1.2
Contributor is priced at $0.10, $0.002, and $0.20 respectively. GPT-6.1 Sol
uses its current Standard short/long-context input, cached-input, cache-write and
output rates, including the 272K prompt threshold. Claude Haiku 5.5 uses its
separate rates at and below 100K prompt tokens versus above 100K. Cost
multiplication and aggregation stay decimal-exact with BigNumber and convert to
the numeric API shape only at the response boundary.
In an active local chat, the agent can call `cortex.session_usage` to read only
that session's transcript with the same scanners and pricing rules. It reports
session totals, per-model totals, the latest completed assistant usage record,
and context-window fill when the engine provides it. Local LLM, Grok and Kimi
return an explicit unsupported reason. The current reply may not yet have a
usage record; Claude subagents are excluded as in the dashboard. USD values
are API-equivalent estimates at current list prices, not subscription charges.
The same MCP exposes `usage_summary`, `usage_sessions`, and `quota_status` for
bounded account-local dashboard reads. They accept no transcript path or
credential; quota keeps the dashboard's live/fallback/stale semantics.

The UI includes:

- date presets/custom range;
- group-by project/provider/model;
- USD or token metric;
- bubble or daily/cumulative line chart;
- total cost/tokens/sessions/projects;
- quota strips/reset timers; and
- sortable breakdown with session drill-down.

Positive estimated costs below one cent show up to five decimal places in the
Usage view, so small priced model rows remain distinguishable from unpriced rows.

The scan cache is persisted and keyed by file mtime/size and parser version.
Summary and session reads share one background scan per state root. Dashboard
quota reads only the last published snapshot for Codex local fallback; it never
starts or refreshes a transcript scan. Transcript reads
stream asynchronously, including Codex zstd archives; cache reads/writes do not
perform whole-file synchronous I/O. Cold loads immediately expose scan progress,
and cached results remain visible during revalidation. Summary/filter results
are memoized per index. Statistics and each provider quota have separate request,
cancellation and polling lifecycles: a slow or failed provider leaves the Burn
totals/charts and other quota cards unchanged. Closing the view cancels both
lifecycles; changing a range or grouping cancels and reloads summary only.

Codex and Claude prefer live quota sources with short caches, falling back to
local transcript data. Codex reads `account/rateLimits/read` through a shared,
idle-closed `codex app-server` (as the Codex desktop app does, so the CLI renews
an expired ChatGPT login), then the usage endpoint with the stored token, then
the newer of the last live reading and the transcript snapshot. Running turns
keep both providers current without extra requests: the Claude CLI's
`rate_limit_event` (both windows from the turn's response headers) and Codex
app-server `account/rateLimits/updated` notifications are merged into the live
cache for up to five seconds (the headers predate that call's own usage, so the
first read after a turn fetches the final value), only for Cortex's own Claude
login and the default Codex account (never Meta, ChatGPT Web routing or
isolated homes). Every cache, the Burn view and the
composer re-read about a second after the earliest reported window reset instead
of serving the previous window until the next poll; a window already past its
reset is drawn as reset while the new reading arrives. Burn stays mounted while
closed, so every opening restarts its countdown clock and clears the previous
opening's limits: each provider block shows a loading skeleton until its first
reading arrives. A reset further away than its window is long (for example a 5 h
window "resetting" in days) is rejected by every parser and never rendered as a
countdown. The composer footer shows loading, not old percentages, while an
outdated reading (older than 90 s, or past a reset) waits for its next read. Claude subscription quota reads the active scoped
Keychain credential or the CLI's protected `.credentials.json` on macOS,
Linux and Windows. On 401 it adopts a credential another CLI process rotated
and retries once. It never renews the grant itself: `claude auth login`,
including its headless refresh-token exchange, logs the account out before it
stores the new grant, so a failed or racing exchange signed users out (seen
after an app update restart, when the stored access token had expired). An
unrotated rejection is classified by `claude auth status`: still signed in
means the quota read is temporarily unavailable until the CLI refreshes the
token on its next model request. For that signed-in, stored-grant case with a
live refresh token, Cortex asks the CLI to renew itself: one minimal, tool-less,
unsaved Haiku turn (`claude -p ok --model haiku --max-turns 1
--no-session-persistence --tools ""`, about $0.0006), single-flight and at most
once per ten minutes, then re-reads the credential and retries the usage read
once. It never runs for a signed-out account, an environment token, or an
expired refresh token, and a refresh that changes nothing is not retried; only an explicit signed-out status (or a
rejected static environment token) asks the user to sign in. API/gateway auth
has no subscription quota. Temporary provider/transport failures preserve the
last measured percentages and observation time. Burn and the compact quota
footer omit the Live/Outdated badges; observation/source details remain in
tooltips or the quota detail popover. Stale data is still excluded from live
quota-switch recommendations.
Burn shows `Sign in again to refresh limits` only for a confirmed sign-out instead
of treating an unavailable quota read as a complete sign-out. Antigravity reads
the native `agy -p /usage --output-format json` command without a model turn.
Burn displays each reported model group (for example Gemini and Claude/GPT)
with its measured five-hour/weekly remaining percentage and reset time. A failed
read keeps the last measured groups and their observation time; without a measurement,
remaining is unavailable. Local transcript token estimates never imply a
subscription limit or `100% left`. A Claude or Antigravity provider whose CLI is not installed (no
executable at the resolved path; Claude is only hidden when no live reading exists
either) is hidden from the strip entirely: the quota response marks it
`unavailable` + `notInstalled`. An installed provider with no live measurement
draws no bars and shows the specific
reason as text: Claude says it is not signed in (confirmed through
`claude auth status`) or that its login needs renewal; Antigravity says it is
not signed in when the CLI output indicates an auth failure. Claude and
Antigravity never fall back to rolling local-token rows or estimates: each window is
one measured remaining bar or nothing. All providers use the same remaining-bar
colors: green normally, warning at 30% remaining and danger at 10%.
Prices are current, not historical-at-time-of-use.
Local and Grok usage are not included.

Typed Claude and Codex turns also recover from subscription usage exhaustion.
When either provider returns its terminal plan-limit wording, Cortex confirms
the reset against the authenticated live quota endpoint, keeps the active task
open, shows the reset time, and retries automatically after a five-second
settling margin. The waiting card includes an enabled-by-default auto-continue
checkbox; clearing it cancels the active wait through the same Stop path and no
retry is started. Switching away and reopening the session restores the card,
checkbox, reset time, and Stop binding from process-owned live turn state; it is
not inferred from transcript text. If the stopped attempt had already streamed
text, thinking, or a tool, the retry resumes the same provider session with a continuation prompt
instead of replaying the original instruction and risking duplicate side
effects. Stop remains available while Cortex is waiting. Transient HTTP 429s,
API-key spend limits, other providers, and failures without a trustworthy future
reset time remain normal terminal errors. The wait is process-scoped; quitting
Cortex cancels it rather than persisting an unattended future turn.

Codex labels each quota window by its reported duration, rather than assuming
primary means five hours. Plus can show five-hour and weekly limits; Pro 5x/20x
accounts with a weekly-only general bucket show only that weekly bar. Separate
Spark five-hour/weekly limits are read from `additional_rate_limits` and kept
separate in local snapshots too. Missing windows/percentages are not treated as
zero usage. Bar fill matches the displayed remaining percentage, and local
fallbacks identify their source and observation time. Quota refreshes every 30
seconds while the dashboard is open; failed reads are briefly cached as well.

The main workspace and regular chat popup show a compact quota footer below
the message input for Claude, Codex and Meta subscription once the selected model is known. The
footer shows account-wide remaining percentages for each reported window;
narrow composers retain the window with the least remaining percentage. Its
popover shows reset times, observation time and the shared-account scope.
Spark selects its separate bucket; missing Spark limits never fall back to the
general Codex bucket. ChatGPT Web models and other providers do not show this
footer. Meta hides it when no subscription quota windows are available, including
API-key mode. Session context usage is a compact circular progress immediately
beside quota. Token counts and percentage appear only in its hover/focus tooltip;
when native compression is available, clicking the circle runs that existing action.

The footer and keyboard hint are translated in English, Vietnamese and French.
Remaining quota at or below 30% is warning-colored and at or below 10% uses the
danger color. Missing data is unavailable, never a fabricated percentage. A
failed read retains visibly outdated values; an expired reset also waits for
provider readback instead of assuming replenishment. Quota does not disable Send.
Polling uses a lightweight live-only endpoint that never scans transcripts.
Visible, online composers share one request/timer per provider per renderer,
poll every 30 seconds after completion, back off to at most 120 seconds on
failure, and unsubscribe/abort when hidden, offline or unmounted. Popover opens
and turn completion request revalidation while respecting the same cache TTL.
The Electron HUD does not opt into this footer.

When a fresh quota window for the selected Claude, Codex (including its separate
Spark bucket), or Meta subscription model has at most 10% remaining, the main
and popup chat composers can show a small provider suggestion above the input.
It prefers another provider only after its existing status route confirms
sign-in/readiness. If no alternative is connected, the same banner instead
offers installed, login-capable providers and a one-click **Log in** action;
the provider's real CLI login starts immediately and its authorization URL opens
in the Cortex Browser where embedded sign-in is supported (the existing platform
auth safety fallback still applies). Device codes or manual authorization fields remain in the
compact login card below the banner when a provider needs them. Missing CLI,
paid-plan requirements, disabled Meta and Meta API-key-only setup are excluded;
Local has no account sign-in and is not suggested. A known fresh low quota on an
already connected alternative also excludes it. Missing alternative quota does
not invent a percentage or negate independently confirmed sign-in. No banner is
shown on stale/failed/reset-pending quota or for ChatGPT Web models.
For connected alternatives, the banner includes a destination dropdown and
**Switch** button. It defaults
to an eligible signed-in provider and keeps a valid user selection for the
current conversation. Switching is enabled only for an idle saved conversation;
running/externally observed/loading sources remain disabled. A click rechecks
target sign-in/quota and the source's Cortex turn runtime, reads the exact source
session's canonical cwd, and uses the existing Continue workflow to attach the
full JSONL transcript and continuation prompt to a new target-provider draft.
The user presses Send to start that draft; no turn is auto-started. Preparation
errors retain the source and show a translated error, duplicate clicks are
fenced, and navigation aborts obsolete preparation. No fork or Git operation is
performed. In a regular popup, a bound native request prepares the draft in the
main workspace; success focuses it and closes only the originating popup.
Older preloads without that continuation bridge keep the action unavailable.
Dismissing the banner lasts for that provider/model/reset window in the mounted
composer. Healthy quotas do not trigger alternative status probes.

The current price table includes GPT-6 Astra ($10/$50 input/output), Sol
($2/$10), and Luna ($0.10/$0.50), with cache reads at 10% of input and cache
writes at 125%. All three use full-request long-context rates above 272k
prompt tokens (2x input/cache, 1.5x output). Claude Opus 5.5 is $4/$20,
with $0.20 cache reads, $5 five-minute cache writes, and $8 one-hour cache
writes per million tokens; the model picker offers its pinned ID through Claude
Code. Claude Opus 5 remains $5/$25; Fable/Mythos 5.1 are $10/$50 with $0.25
cache reads; Sonnet 5 remains $2/$10. GPT-5.6 Sol, Terra, and Luna use their
current $4/$20, $2/$12, and $0.20/$1.20 standard rates, respectively, with
the same 272k long-context threshold. GPT-6.2 Sol keeps GPT-6.1 Sol's
$2/$10 rates with the same threshold. Sources verified 2026-09-23:
[OpenAI GPT-6 pricing](https://developers.openai.com/api/docs/pricing),
[OpenAI GPT-5.6 Sol](https://developers.openai.com/api/docs/models/gpt-5.6-sol),
[OpenAI GPT-5.6 Terra](https://developers.openai.com/api/docs/models/gpt-5.6-terra),
[OpenAI GPT-5.6 Luna](https://developers.openai.com/api/docs/models/gpt-5.6-luna),
[Claude Opus 5.5](https://platform.claude.com/docs/en/models/opus-5-5/overview),
and [Anthropic pricing](https://platform.claude.com/docs/en/about-claude/pricing).
These are standard API-equivalent estimates, not a subscription bill or an
accounting of speed, batch, or regional modifiers absent from the normalized data.

Antigravity Gemini 3.8, 3.7, and 3.6 Flash labels (including thinking-level
suffixes) use Google's introductory Standard rate through December 31, 2026:
$0.75 input, $3.75 output, and $0.075 cache read per million tokens. Gemini
3.5 Flash remains $1.50/$9 with $0.15 cache reads. Gemini 4 Argon labels
(API ID and display name, including thinking-level suffixes) use the
$2 input, $10 output, and $0.10 cache read launch rate through
November 30, 2026; Google doubles it to $4/$20/$0.20 from December 1, so
revisit the table then. The Antigravity scanner
estimates tokens from visible transcript content rather than provider-billed
usage, so these costs are approximate; unknown model labels remain unpriced.
Source: [Gemini Developer API pricing](https://ai.google.dev/gemini-api/docs/pricing).

## 19. MCP, plugins, apps, and skills

`tooling_inventory` reads one provider's configured MCP health, native and
App Store skill names, and installed/available plugins. Results are capped and
omit MCP commands, URLs, environment values, credentials, and local skill
paths. It is read-only; broad plugin/App Store management remains in the
existing manager UI.

Authorized typed Claude, Codex, Antigravity and Meta/Muse turns also receive `mcp_list`,
`mcp_add`, `mcp_remove`, `mcp_confirm` and `mcp_cancel`. The provider is always
the active turn's provider. Add/remove is user-global and goes through one
mandatory card showing the exact stdio command or HTTP URL, masked env key
names, and the global scope. **Reply in chat** keeps a ten-minute, session-bound,
input-hashed pending change; only a later real user-started turn can consume it,
once. Auto-continuations, child turns, foreign sessions, voice workers and
replayed/tool/file/web text cannot confirm. Plugin/claude.ai-owned servers and
the first-party `cortex` server are refused before approval. Env values are
accepted as provider inputs but excluded from cards, responses and CLI errors.

The per-turn `cortex` MCP separately exposes `capability_snapshot`, an
authoritative read-only list of the tools callable by that exact worker and the
capability groups they form. Agents use it before claiming a Cortex capability
is unavailable; `available_on_demand` means the capability is usable even when
its UI or backing process is stopped. The provider-facing MCP transport is a
stable supervisor: if its worker exits, the supervisor keeps stdio attached,
fails every in-flight call with an explicit unknown-outcome restart error, starts
a replacement worker with the capability retained only in memory, replays the
MCP initialization handshake, and makes subsequent calls available again.
Mutations are never replayed automatically. The same shared worker supervisor
protects `cortex_context`. If either outer supervisor disappears, Codex-family
providers mark the held app-server unhealthy and terminate it after the turn.
The same provider-level rule applies when any independently attached MCP reports
a closed transport, including Computer Control, Google Cloud, CRM, automation,
product/App Store and user MCPs. Claude correlates every streamed `mcp__*` tool
with its result and likewise refuses to hold a CLI whose MCP transport closed.
The next turn in the same visible session starts a fresh provider process and
MCP catalog instead of reusing a poisoned one. Antigravity, Grok and Kimi already
create and close a provider process for every turn, so they cannot retain this
specific poisoned-process state.

The manifest-driven **REA — Reverse Engineer Anything** add-on installs the
exact `rea-agents` npm release into its own App Store tree and contributes a
compact reverse-engineering guide plus one stdio MCP. Installed REA now attaches
its guarded catalog to every new supported local session, so installation and a
fresh session are sufficient to discover its tools. Version 0.1 enables typed Claude, Codex, Meta
API-key and Local turns; Antigravity, Grok, Kimi, voice, HUD and Builder remain
off until their approval/timeout paths are separately qualified. Explicitly
selected session MCPs do not start a Codex model turn until app-server reports
them `ready`; a failed or timed-out required startup aborts the turn with App
Store diagnostic context. Codex App Store MCP turns enable Code
Mode so REA's large catalog is available through the nested/deferred inventory
instead of being connected but invisible to the model. REA does not
become an `EngineKind`, configure provider-global MCP files, run upstream
`setup`, or acquire commercial analyzer licenses. Its signed app archive
does include the audited `jadx-headless-mcp` 0.7.1 bridge and Apktool 2.12.1.
The API 1.20 adapter adds operation-specific dependency inspection, preparation,
status and cancellation. Missing dependencies are prepared for an authorized
task before its target call runs: compatible host tools are reused, otherwise
pinned JDK/JAR, Python, ADB, Chromium, Ghidra, WABT or Frida packages are installed
and probed in app-owned data. Linux-x64 pwntools has a locked wheel recipe;
its runtime qualification is separate. Plan cannot install, and OS/license
blockers remain explicit. Java/JAR absence does not prevent static
JavaScript/Electron inspection, which needs no native analyzer. Live owned jobs
or analysis sessions block package replacement/removal until closed. Uninstall removes only
the Cortex-owned package tree and keeps user/REA/analyzer data outside it.

Sites hosting has a bundled Cortex capability guide even when a provider's
Sites plugin guide is absent. Explicit `/sites-hosting`, `/site-hosting`, or
direct English/Vietnamese requests such as “dùng Site Hosting skill …” load it
into the current typed turn. Mere mentions, browser memory and Builder turns
do not select it. Native Sites connector access is still required. Buildless
JSON publishing uses a validated static template and committed-source archive;
framework Sites retain their installed workflow. Agent guidance bounds tool
discovery and groups known steps while preserving errors, approvals and readback.

The full MCP manager supports Claude and Codex (and the local UI tooling surface
that uses those provider concepts). Antigravity also exposes `/mcp` in the slash
menu: it opens a dedicated Store/configured-server/My MCPs view, without routing
to Claude or sending the command to the model. Store opens by default and reads
the live MCP catalog from a running Antigravity Desktop on macOS. It searches by
name, shows descriptions and Installed labels matched by native server ID, and
links to setup instructions. Installation still happens in Desktop or `agy mcp`;
Cortex does not mutate native configuration while browsing Store. If Desktop is closed or unsupported,
Store shows a clear message while configured servers and My MCPs remain available. Native
connection health is not inferred from config, and active turns may add temporary
Cortex entries. General native add/remove remains in `agy mcp`, because Cortex turns
temporarily inject and restore that file. The Antigravity slash menu also exposes
`/mcp-creator`; selecting it inserts the skill command, and sending it (or the
`/mcp creator` alias) loads hidden guidance pointing at the bundled skill and its
scripts/templates. My MCPs → Create with AI starts the same workflow. This
changes Antigravity only; Grok/Kimi and web-source menus retain their gates. Directory keeps a bounded frame across source
tabs, scrolls lists internally, and displays installed-server health as text
alongside its indicator. Source tabs support arrow-key and Home/End navigation;
in narrow windows the sidebar becomes horizontal. It can:

- list server health;
- surface App Store-installed MCP helpers in the installed list when the
  product is present, including the manifest-driven W3I Auction and read-only
  One Tap Sell servers;
- omit Codex/Meta and Antigravity stdio rows with missing executables or direct
  interpreter scripts, and Claude failed rows whose missing runtime can be
  established from its CLI output. Codex also omits plugin-owned rows
  whose plugin is no longer installed. Codex removes its plugin contributions
  on uninstall and preserves independent same-name registrations;
- show configured Claude MCPs alongside catalog connectors, including manually
  added servers that have no catalog entry;
- add stdio or HTTP servers;
- remove user-managed servers;
- distinguish plugin-owned and Claude.ai-managed connectors;
- browse a remote directory and connect a server;
- list installed and available provider plugins with search, 50 results per
  page and a retry action if the catalog cannot load;
- enable, disable, install, or uninstall plugins; and
- show linked ChatGPT app metadata/connection state where available.
- switch the MCP section between **MCP from provider** (the list above) and
  **My MCPs**, the stdio servers the user created with the built-in
  `mcp-creator` skill, with per-provider registration
  status (Claude, Codex, Gemini CLI and Antigravity/agy; read from provider config files, so it is instant),
  **Register with <provider>** for a provider that does not have it yet (shows
  the exact command, asks for any declared env values, registers from the host
  and re-reads the config to confirm), **Delete** (unregisters from each
  provider that has it, then removes the folder) and **Create with AI**, which
  opens an ordinary provider session that invokes the skill.

Antigravity's My MCPs view offers **Antigravity (agy CLI)** alongside Claude and
Codex, rather than the separate Gemini CLI target. Host registration invokes
`agy mcp add --type stdio` and verifies command/args/env in
`~/.gemini/config/mcp_config.json`; deletion invokes `agy mcp remove` and verifies
absence. A shared host-process lock rejects registration/deletion during queued
or active temporary MCP injection, preventing turn restoration from erasing the
change. Antigravity creator turns direct registration to My MCPs after completion;
they do not register through Gemini or write the temporary config themselves.

Agent sessions are often sandboxed to their workspace, so the skill tells the
agent to run `scaffold` and `register` with escalated permissions, and
`mcp-tool.mjs register` re-reads the provider config instead of trusting the
CLI exit code (a sandboxed `claude mcp add-json` prints "Added" without
persisting). When the agent still cannot register, the host-side Register in
My MCPs is the recovery path.

The `mcp-creator` skill (`scripts/mcp-creator/skills/mcp-creator/`) interviews
the user, then `scripts/mcp-tool.mjs` scaffolds `user-mcps/<name>/` (server
template, `cortex-mcp.json` manifest, `npm install`), self-tests it over stdio
(`initialize` + `tools/list`, and fails on stdout pollution) and registers it
with `claude mcp add-json -s user`, `codex mcp add`, or
`gemini mcp add --scope user`. Gemini CLI must be installed separately; the host
resolves common install locations/PATH or `GEMINI_BIN`. Its registration is
read from `~/.gemini/settings.json` (respecting `GEMINI_CLI_HOME`) and deletion
uses `gemini mcp remove --scope user`, with removal readback before deleting
the server folder. Gemini is a My MCPs registration target, not a new Cortex
conversation engine or Gemini web tool integration. Gemini CLI 0.62 truncates
`--env` values containing `=`, so registration rejects those values before
writing; configure such values manually in Gemini settings. The host also
checks the saved command, args and env before reporting registration success.
Secrets are passed as
`--env` and stay in the provider config; the manifest records key names only.
The skill has sibling files, so it is installed into `~/.claude/skills`,
`~/.codex/skills` and Meta's Codex home (marker `.cortex-mcp-creator`, a
user-owned same-named skill is never overwritten) the first time `/api/skills`
or `/api/user-mcps` is called.

Configuration mutations delegate to provider CLI commands instead of editing
their config formats directly. Listing runs the CLI asynchronously (concurrent
requests share one run), so a slow `claude mcp list` health check no longer
stalls other routes. Antigravity, Grok, and Kimi do not expose the
central manager.

Claude/Codex/Meta and Antigravity MCP-manager/catalog failures render the shared feature recovery block
with **Ask Cortex to solve the issue**, **Self-fix**, and **Retry**. Transport failures use
the normal filtered renderer Sentry boundary and route 5xx failures use the
instrumented Next boundary. Self-fix performs a fresh provider readback only;
it never repeats add/remove/connect/plugin mutations whose outcome is unknown.
The diagnostic target retains only provider plus random operation identity and
bounded lifecycle facts, never MCP command, URL, environment, credentials, tool
arguments, or provider output.

The separately installed **Chrome DevTools MCP** App Store add-on is not a
central-manager registration. Its exact npm release is installed from the
bundled lockfile and contributed through the shared App Store MCP registry, so
all seven local engines receive the same `chrome_devtools` server after the
explicit global install when the session target is **Isolated Chrome**. Chrome
starts lazily on the first tool call with a fresh temporary headless profile.
The wrapper never attaches to Cortex's
Electron browser partitions or a personal Chrome profile; it disables upstream
usage statistics, update checks, and CrUX lookups, redacts sensitive network
headers, bounds screenshots, and does not opt out of MCP filesystem roots.
This remains a powerful open-network browser: page content is untrusted, page
JavaScript and root-allowed file uploads remain available, and provider Full
access can remove ordinary approval prompts. Uninstall prevents attachment to
subsequent turns; an already-running provider process may retain loaded tools
until it exits.

Each local session can instead choose **Cortex Browser**. That target suppresses
the upstream server and adds bounded DevTools reads, approved JavaScript,
workspace-rooted upload, reversible emulation, tracing, and heap snapshots to
the first-party `cortex` MCP for the visible signed-in browser page. These
operations never expose raw CDP, cookies, or storage APIs; sensitive calls ask
for one-shot approval even in Full mode. Lighthouse stays available only in
Isolated Chrome.

### Call Assistant App Store add-on

The `call-assistant` Store product provisions reviewed call dependencies on
macOS and Windows and applies the platform-specific Concierge
renderer-bridge/host access grant. It is a `script` installer, so the card runs
a server-side operation and streams its log. On Windows, the desktop card sends
only the product/action request. The checked-in PowerShell installer checks for
VoiceMeeter Banana and VB-CABLE, downloads only the pinned official VB-Audio
archives for missing dependencies, verifies each archive with SHA-256 and each
setup executable with Authenticode, extracts them in a private temporary
directory, and runs the vendor-supported install switches with administrator
elevation. It never launches an already-installed setup program, follows an
arbitrary URL, or persists an installer path; uninstall leaves these shared
drivers installed.

VB-CABLE detection requires its exact registered Windows device and matching
signed driver binding, corroborated by either legacy `System32/drivers` files or
the Windows 10/11 DriverStore layout shipped in the pinned Pack45 archive. A
leftover SYS file/stopped orphaned service or merely staged package does not
skip installation. The server and installer use the same read-only Windows
probe; unavailable evidence blocks setup. The dependency explanation separates
registered/provisioned from a running driver; actual audio readiness remains a
per-call check. Setup refreshes that evidence after installation. This prevents a completed modern
driver install from being reported as "VB-CABLE missing" solely because its
driver is no longer copied to the legacy directory.

After Windows audio setup, the Store card prominently asks the user to choose
**Start > Power > Restart** before using Call Assistant. The setup records the
Windows boot time and checks it against the current `Win32_OperatingSystem`
`LastBootUpTime`; the warning survives reopening Cortex, sleep, and a Fast Startup
shutdown with the same kernel boot. The card has **Check reboot status** and
shows **Windows reboot confirmed** only after a later full boot. Failed boot
queries or missing/corrupt setup evidence show an explicit unverified warning.
Earlier successful installs can use their exact local install-log timestamp.
Windows reboot instructions take precedence over the separate **Restart Cortex**
button; the button is hidden while the Windows reboot is required or unverified.

After restart, macOS enables the established packaged Phone/AI path; that path
still requires its ordinary Realtime adapter, exact per-call Phone/audio
readiness, disclosure, authority, and hangup checks. Windows setup is currently
development-only: the grant appliers deliberately do not arm the physical
Phone Link/VoiceMeeter route in a packaged Windows launch. A development
launcher restart can use the existing bounded Windows path after its own
endpoint, bus-readback, Phone Link, and call-state checks; driver presence alone
never proves a call or bidirectional audio.

The experimental macOS **inbound receptionist** is visible only after the Call
Assistant product is installed, then remains behind the separate inbound flag
and a default-off persistent Arm control. It recognizes only the reviewed
Accept/Decline incoming-banner pair (without requiring a
presentation-specific banner title), keeps watching
read-only, and makes one exact Accept attempt when it observes a ring; native
readiness is advisory rather than a block. A persisted Arm choice establishes a
fresh in-memory watcher when its authenticated renderer returns after an
Electron restart. After the reviewed native Accept control action, Cortex mints a one-use
local media handoff, starts an isolated Realtime receptionist with both call
directions enabled, speaks an AI/transcription disclosure immediately, writes a
private redacted transcript note, and ends the exact native operation only
after its bounded result tool succeeds. A missing or redrawn Phone/Notification
Center control is never evidence that a live caller hung up and cannot restore
the audio route. If the caller ends independently, the visible sidebar control
below WhatsApp offers an explicit confirmation that restores only Cortex's
retained audio lease and re-arms the assistant; it never presses End Call. That
same sidebar control has an Arm switch and a **Call history** disclosure that
lists private Markdown notes, opens one selected note in a read-only Markdown
viewer, or reveals it in Finder. It exposes no campaign, browser, or
ordinary-agent capability; its only file surface is that selected private-note
detail/reveal. This remains
experimental: real Continuity AX labels, jurisdictional
recording/retention policy, deletion controls, and the physical-call quality
matrix are still required before broad production rollout.

**Install checks, then repairs, the host.** A read-only probe
(`system_profiler SPAudioDataType`, plus `command -v` for `brew` and
`SwitchAudioSource`) is turned into a closed plan by
`planCallAssistantDependencies`. The plan applies the same exact-one endpoint
rule as `scripts/run-local-concierge-macos-dev.sh`: one `BlackHole 2ch` and one
`BlackHole 16ch`. A device count of zero is repairable; a count above one is
reported for the user instead of being guessed at, because installing again
cannot satisfy an exact-one rule. A missing Homebrew always blocks — Cortex uses
Homebrew as a supply chain and never installs a package manager behind the user.

**Three separate trust boundaries.** Homebrew downloads and checksum-verifies the
driver packages (`brew fetch --cask`, then `brew --cache --cask` for the verified
path); macOS collects the administrator approval through its own dialog via a
single `do shell script … with administrator privileges`; Cortex only
orchestrates and then re-verifies the CoreAudio inventory. Cortex never reads,
stores, or forwards the password, and never fetches a package itself. The only
code that runs as root is a fixed helper script written before the elevation
that reads one package list and reloads `coreaudiod`.

**Windows setup uses a pinned supply-chain boundary.** The App Store sends no
installer path and opens no file picker. The checked-in
`scripts/install-local-concierge-windows-call-audio.ps1` allows only the two
official `download.vb-audio.com` HTTPS URLs and their recorded SHA-256 hashes.
It extracts only the expected setup basename, requires a valid Authenticode
signature from the reviewed VB-Audio signer, and invokes the vendor-supported
install switches through `Start-Process -Verb RunAs`. Missing dependencies are
downloaded automatically; already-installed dependencies are skipped. The
temporary archive/extraction directory is removed best-effort after the run.
Windows UAC or driver-security prompts remain controlled by Windows and cannot
be bypassed by Cortex; a restart may also be required before the drivers are
active. This is host provisioning, not proof of an active Phone Link call.

**What install grants.** The shared list in
`lib/call-assistant/granted-flags.json` contains the gated renderer-bridge,
host, Phone, and development-call values needed to enable the internal runtime
path. They do not
replace the normal adapter, Phone, or audio readiness checks.
`CORTEX_LOCAL_CONCIERGE_UNATTENDED` and
`_PLACES_SEARCH` are in `neverGranted` and are never set: every call still
needs the user's authority, and an operator-provided value always wins so a
launcher run is never overridden.

**Two appliers, because two processes read the gates.**
`lib/call-assistant/grant.ts` runs inside the Next server, so the MCP and review
surface can observe the installed state without a restart.
`electron/call-assistant-grant.js` runs at Electron main startup — before the
concierge host, BlackHole guard, and audio adapters are constructed, and before
`startServer()` spreads its environment into the Next child. A restart therefore
applies the macOS grant to that launch so the established packaged call path can
use its normal adapter and native readiness checks. The Windows grant is
selected only for a non-production development launch; packaged Windows may
complete host setup but remains unarmed until a signed production route exists.
Both appliers read the same JSON so they cannot drift, and the verifier asserts
the ordering inside `main.js` and `electron:dev`.

**The restart is offered, not demanded.** A successful install shows a Restart
Cortex button on the App Store card, backed by `call-assistant:restart` in
Electron main. It takes no arguments, answers only the live Cortex top frame, and
uses `app.relaunch()` + `app.quit()` so the before-quit interlock still drains
the native host and restores any process-global audio lease — never `app.exit()`.
In a development run it refuses with `dev_launcher`, because
`scripts/electron-dev.js` mints the loopback pair before either child exists, so
relaunching Electron alone would inherit the same gate-less environment; the card
then says to restart the launcher. Removing the restart entirely would mean
re-arming the host live and pushing a freshly minted token to the running Next
child, which trades the per-launch pairing for per-arm pairing.
On packaged Windows it refuses with `windows_packaged` after provisioning, so
the card explains that the signed Phone Link audio route is not certified rather
than relaunching into a state that still cannot call.

**A failed CoreAudio verification aborts the install.** The script runs without
`set -e`, so each `verify_endpoint` call is guarded with `|| exit 1`. Without
that guard an install once granted the call gates on a Mac whose CoreAudio had
lost `BlackHole 2ch` — a driver bundle can be removed while CoreAudio keeps
advertising its device until `coreaudiod` reloads, so the plan can believe an
endpoint is present and only this post-reload check sees the truth. The verifier
runs the generated script against a stub inventory to prove the abort happens
before the guard build.

**The contention guard and packaged assets.** Development builds the guard from
the checkout source. A packaged installer resolves only the minimal guard source
copied into `Resources/standalone/call-assistant-assets/` before app signing;
it never falls back to mutable `CORTEX_PROJECT_DIR` state. That resource set
contains only the shared grant JSON, guard `build.sh`, and `main.c`; copy and
after-pack checks reject missing, symlinked, byte-drifted, or non-executable
files. The resulting local executable path is recorded in
`.cortex-run/call-assistant/state.json` and is itself accepted only as a real
executable, never a symlink. Without a recorded guard the development dial
preflight fails closed.

**Packaged call behavior.** The package path has been exercised end to end and
must not be disabled solely because `productionCallAudio` is set. A packaged
automatic call still fails closed when its existing production adapter/doctor,
exact per-call Phone/audio preflight, authority, or connection/hangup evidence
is unavailable. The retained manual `tel:` compatibility handoff remains
separate and is not a visible product workflow.

On Windows, packaged App Store setup intentionally stops before this physical
call claim: it installs shared VoiceMeeter/VB-CABLE prerequisites but does not
apply the development-only Windows grant or promise packaged Phone Link audio.

Uninstall revokes the grant and leaves the shared audio drivers installed.

Verified by `bun run verify:call-assistant`.

### Local Business and Direct-number Call Concierge foundation (disabled by default)

The repository contains a disabled-by-default, safety-first local-business and
direct-number call foundation. The default runtime still makes no physical
call. Its user entry point is an ordinary typed Cortex turn: the host derives a
private intent only from the actual message, pins one E.164 target and bounded
purpose, and gives the provider an empty-schema MCP action that cannot replace
either value. The app-level `LocalConciergeRealtimeSupervisor` is always
mounted and normally nonvisual; it observes only the process-local pending feed
and attaches isolated GPT Realtime before answer even when the originating chat
is not selected. On macOS it retains the `origin/main` listen-only/first-callee
gate and nonvisual startup-failure behavior. Only the Windows Phone
Link/VoiceMeeter flow shows the accessible microphone/call-audio recovery popup.
No visible Concierge
panel, direct-number form, review screen, or final-click Phone workflow is
mounted.

`CORTEX_LOCAL_CONCIERGE_UI` is a legacy-named, independently false-by-default
internal renderer-bridge/native-host gate. It remains required by the
supervisor and the existing native path; it does not enable a Concierge panel
or form. The Windows-only permission recovery popup is an error surface only.
The retained
owner-bound renderer endpoints, including direct-target,
`direct-review`, and `tel:` handoff endpoints, are internal compatibility
surfaces rather than a user workflow or a fallback for an unaccepted prompt.
Their exact loopback, owner, no-store, and redaction contracts still apply.
Every `CORTEX_LOCAL_CONCIERGE_*` switch is false by default; setting the root
flag alone does not enable the bridge, direct-call path, Places discovery, MCP,
assisted dialing, automatic dialing, business-call Realtime, or unattended
campaigns.

The typed prompt path is deliberately narrow. The host supports deterministic,
reviewed one-message grammars in English, Vietnamese, French, German, and
Spanish. A supported message must contain exactly one E.164 number, a
profile-positive direct-call verb, and a bounded purpose marker; negation,
decline, broad/repeated targets, mixed or ambiguous wording, and unsupported
grammars produce no private intent. They are rejected rather than staging a
target, proposal, or nonexistent review UI. The raw number and purpose remain
host process memory, never renderer DTO/event state, MCP, provider data, or
plaintext native input. The existing `tel:` handoff remains a compatibility
boundary only: `external_handoff_requested` / `handoff_dispatched` proves only
that Electron asked the OS for its external-call surface, not a physical call.

The Windows path is separately gated by the Phone Link handoff flags and
business Realtime. Without the explicit automatic-dial/UIA flag, Electron
dispatches only the reviewed Phone Link `tel:` surface and does not claim
dialing, connection, hangup, or recording. With the development automation
flags, the fixed UIA runner selects the fixed Calls tab and waits for the
reviewed dialer controls before entering the leading `+` through the `Button0`
long-press alternate, then keypad digits or observing call state. It first
proves the dialer accumulator is empty, clears any residual value with bounded
UIA readback, focuses the reviewed window, sends bounded pointer input for `+`
and keyboard input for the remaining digits because Phone Link's exposed
`InvokePattern` controls are no-ops on the tested build, preserves `+` during
accumulator readback, and verifies the exact E.164 echo before
keyboard-activating Call; the hidden PowerShell child uses PowerShell window
style rather than the Windows no-console process flag so Phone Link can be
brought to the foreground. Foreground activation temporarily attaches both the
current foreground and target Phone Link input queues, uses bounded
active/foreground activation with a targeted fallback, and verifies the exact
Phone Link handle before input. If Phone Link keeps the dialer and live-call
controls in separate top-level windows, hangup selects the live-call window
first. The VoiceMeeter engine is started, VAIO/AUX to B1/B2 is
read back, and a temporary communications-default lease is restored after the
operation. Foreground activation is retried within a bounded timeout, fixed
controls are re-resolved after view refreshes, and keyboard focus must read back
before any key is sent; window-activation and control-focus failures remain
separate bounded diagnostics. In development, the explicit
`CORTEX_LOCAL_CONCIERGE_WINDOWS_VOICEMEETER=1` profile accepts the two
isolated buses; Electron selects that profile explicitly and never defaults a
route to the development substitute. The engine waits for two consecutive
clean Remote API dirty-state polls before programming those buses. Readiness
restoration is allowed only
after Phone Link proves the call is idle, so active or unknown call state cannot
tear down a live route. The connection monitor is bounded to the fixed
`PhoneExperienceHost` process, includes separate top-level Phone Link call
surfaces, and requires both a visible reviewed End control and an elapsed-time
value before reporting `connected`; an End control alone is only `ringing`.
If that bounded observer times out after a call was already accepted, the
Windows adapter performs one fixed End cleanup attempt and reports `ended` only
after the exact route restore and idle observation succeed; otherwise it keeps
the state fail-closed as unknown for recovery. The exact native end watcher
also reconciles a native Phone Link end even when no callee speech has arrived.
If that explicit profile is missing, readiness reports
`windows_call_audio_profile_not_selected` and names the exact flag; VoiceMeeter
engine and route failures likewise retain bounded native reason codes instead
of being presented as microphone/output/capture permission failures. The
Windows Accessibility row is `not_applicable`, and only that row is treated as
satisfied without `pass`; every other automated proof must pass. None of
those local proofs is evidence of a connected call or bidirectional physical
audio; a consenting real-call and clean-machine
installer pass remain required.

Windows incoming answering is a separate integrated desktop path and does not
depend on the outbound campaign flags above. Its sole standing authority is the
persisted **Answer incoming calls on Windows** setting, which defaults off and
requires an explicit confirmation. When enabled, Electron owns one read-only
Phone Link watcher child, one mutation runner, the shared native-call interlock,
the VoiceMeeter communications-default lease, and a sandboxed hidden media
window. A fresh exact notification under `ShellExperienceHost`, `ShellHost`,
`explorer`, or `PhoneExperienceHost` containing `Calls`, `Incoming Call`, `via Phone Link`, and
one whitespace-normalized `Accept on PC`/`Message`/`Decline` action set in the
same ancestor can start preparation only after the watcher has first observed
idle. If the shared call interlock is temporarily busy, incoming heartbeats
retry admission for that physical ring; after admission, the ring remains
claimed until an idle observation outside an in-flight answer prevents duplicate
answer attempts. The route and muted WebRTC leg are prepared before mutation.
The mutation runner then resolves the default Bluetooth `PhoneLine` through the
Windows Calls API, requires successful active-call enumeration plus
`PhoneCallManager.IsCallIncoming`, and accepts exactly one `PhoneCall` whose
status is `Incoming`. It invokes `AcceptIncomingAsync` once and requires a
`Succeeded` result. The fixed child retains the call and transport identifiers;
none crosses into Electron state or diagnostics. It does not open Notification
Center, use a call URI, guess Phone Link controls, or read persisted device
metadata, and a missing, failed, or ambiguous Calls result fails closed. An idle
notification transition while this one answer operation is pending cannot end
the attempt or release its physical-ring claim. Connection requires that same
`PhoneCall` to report `Talking` while `PhoneCallManager.IsCallActive` is true.
The watcher independently enumerates current calls on the default Bluetooth
line, classifying `Talking`, `Held`, and `Dialing` as busy and exactly one
`Incoming` call as ringing even when Phone Link hides its call card. Because
that enumeration can temporarily lose an active Bluetooth call, the exact
answered `PhoneCall` stays retained inside the mutation child. Watcher idle
cannot kill the agent: it only requests a retained-object check, and Cortex
classifies caller-end only when that object reports `Ended` or `Lost` while
`PhoneCallManager.IsCallActive` is false. Unknown or still-active evidence is
rechecked while media remains alive. Agent completion and the maximum-duration
guard end the exact retained inbound object through `PhoneCall.EndAsync()` and
require a `Succeeded` operation followed by `Ended`/`Lost` plus manager-inactive
proof. Phone Link UI disappearance or an idle-looking call card is never
accepted as successful inbound hangup.
Model output opens for the fixed AI-receptionist disclosure;
caller input remains muted until both disclosure completion and non-zero model
output energy have been observed. The Windows renderer begins that output-only
WebRTC stats sampling as soon as the sealed call sink opens, independently of
the caller-capture diagnostics that begin after input unmute; the proof gate
therefore cannot wait on the capture state it is responsible for releasing.
Opening completion follows the normalized assistant transcript edge with the
documented Realtime `response.done` assistant-message event as its raw fallback.
The isolated shell exposes only
`cortex_inbound_call.complete_call`, cannot use provider/executor/MCP/browser or
Computer tools, and writes a bounded note under `inbound-calls/windows/` with
`transcript_stored: false`. After verified cleanup and atomic note persistence,
Electron shows only the PII-free notification **Incoming call message saved.**
The ordinary Windows sidebar mirrors the same persisted default-off toggle used
by Settings and the tray. Its first-enable action repeats the answering/privacy
disclosure, and its explicit **Call history** disclosure lists at most 100
generated Windows reports. Selecting **Read** opens one bounded note through a
safe text-node Markdown renderer; **Show** uses the fixed desktop reveal bridge.
The list endpoint never returns note content, and the detail endpoint accepts
only one generated Windows filename with no query selector.
Closing the workspace while enabled leaves the tray
runtime alive; Settings and the tray provide direct off controls. Sleep, lock,
renderer loss, route loss, or ambiguous UIA state stops new answers and enters
visible recovery. A failed answer returns to ready only after its cleanup action
proves native idle and restores the audio route, preventing a stale interlock
from hiding later rings. Deterministic coverage does not establish Phone Link build
compatibility or two-way acoustic delivery on a particular machine; those
remain controlled real-device checks.

The development-only automated macOS path is separately gated by root, MCP,
direct-call, generic automatic-dial, `CORTEX_LOCAL_CONCIERGE_PHONE_AUTOMATION=1`,
`CORTEX_LOCAL_CONCIERGE_DEV_PHONE_AUTOMATION=1`, business Realtime, and the
development Call Audio profile. Electron decrypts the same one-use target only
inside the adapter. Its primary automatic strategy uses Phone 26's reviewed
semantic **Keypad** surface: it opens or reuses only an empty fixed
direct-number field, writes only the leading `+`, presses every remaining E.164
digit through the reviewed Keypad buttons, checks the exact E.164 echo, and
invokes the one exact semantic **AXPress** on the reviewed **Call** control. It never searches
Contacts or Recents for a number. The explicit `tel` strategy first performs a
target-free Phone/audio preparation, then sends exactly one sealed
`tel:<canonical E.164>` request to macOS; that is `dial_requested` evidence
only, never connection evidence. If the OS request is ambiguous, the operation
remains interlocked and does not automatically retry through another surface.
For PSTN/Continuity testing it first
requires the Mac Wi-Fi radio to be on through a fixed read-only probe; this
does not prove the iPhone-side **Calls from iPhone** setting, which remains an
operator prerequisite. A visible, enabled semantic End Call control blocks the
attempt before any call-lifetime audio lease is acquired. Before the Phone
probe, Electron snapshots input, normal default output, and macOS system output,
temporarily sets/read-backs exact input `BlackHole 2ch` plus `BlackHole 16ch`
for both output selectors, and the fresh Chromium
no-call proof may open only that virtual default input to reveal
permission-gated device labels; while the stream is active it binds the
track's special `default` ID and nonempty group ID to the unique default alias
and unique real `BlackHole 2ch` input. Chromium may append the exact
` (Virtual)` transport suffix; only the bare and suffixed canonical labels are
accepted, and the `Default - ...` pseudo-device never satisfies a real route.
The proof stops that stream immediately, then opens exact `BlackHole 16ch`
capture with processing disabled and attaches an in-memory analyser. Only after
that exact capture/analyser is live can its zero-argument, trusted-top-frame
bridge ask Electron main to play one fixed native system tone through the leased
`BlackHole 16ch` default/system-output route. The renderer emits no source
audio and does not select a loopback output; it requires a non-flat capture
frame before it checks `BlackHole 2ch` sink selection without playback. A mismatched,
missing, or ambiguous device binding fails before Phone or target
handling. After those proof streams stop, a fixed no-argument read-only
CoreAudio guard checks the canonical BlackHole UIDs and public process/device
running properties while the temporary route lease is still held. Any running
BH2/BH16 client, including another audio application, blocks before Phone sees
the target and asks the user to close apps using BlackHole; process details
remain inside Electron and are never persisted or returned. The original
defaults must be restored and read back before readiness
can pass. Before Phone receives any target
or Call action, Electron uses only a fixed-path `SwitchAudioSource` exec-file
runner to capture input, normal default output, and macOS system output in
memory, set input to exact `BlackHole 2ch` and both output selectors to exact
`BlackHole 16ch`, and read all three back exactly.
The route is reserved before the first asynchronous snapshot read, so a second
prepare is rejected while preparation is in flight and cleanup waits to restore
the exact resulting lease.
Phone's Video menu must independently show the section-specific **Use System
Setting** item checked for both Microphone and Output; direct device-row hover,
click, `AXPress`, or `AXPick` is not routing evidence and is not used. The
previous defaults are restored and read back after natural end, verified
hangup, pre-call failure/cancellation, or adapter disposal; restore ambiguity
fails closed and retains the native interlock. It reports only bounded
dialing/connected/ended evidence and opaque operation IDs. One-time macOS
Accessibility/Automation permission is required; normal later calls have no
target-confirmation notification. Missing permission, route, connection, or
hangup proof fails closed. An ambiguous native result never starts Realtime or
redials: the campaign moves to recovery, the operator must inspect/take over
Phone, and the native operation remains blocked until semantic cleanup proves
continuous idle after an exact semantic End Call action or the separately gated
development FaceTime-owner fallback described below. That fallback is never
credited when FaceTime is not actually running.
An unrelated healthy Phone call, or its ordinary cleanup, is never ended or
inherited by a later direct-number request. That later campaign instead enters
`recovery_required` with the explicit `automatic_phone_busy` blocker, revokes
its one-message authority, and tells the user to wait for cleanup before a
fresh retry; it does not dial a second number.
Phone 26 places this call as FaceTime Audio and hands its live controls to
NotificationCenter: the measured primary Phone window keeps only the Calls list
and exposes no End Call control. Call observation therefore accepts a Phone
semantic End Call control only with a paired non-Recents timer, or the measured
NotificationCenter banner with both an elapsed-time label and localized
call-kind label in one window. A NotificationCenter End control can already be
visible while the call rings, so it never proves the recipient answered. The
bounded banner matcher reads only its AX name, description, or value and
recognizes the reviewed English and Vietnamese call labels. The role-scoped
static-text and shallow-tree label checks remain fallbacks. Hangup first queries
the reviewed Phone and NotificationCenter windows' role-scoped semantic End
controls. When the proved primary banner has no direct button, it materializes
that banner's reviewed `entireContents()` list once and checks only the small
neighbourhood around the measured nested End control before any full tree
walk. That content index is only a performance hint: a visible, enabled button
with End semantics and exactly one `AXPress` action remains mandatory. A layout
miss uses the bounded localized fallback scan. No coordinates or unvalidated
position is used.
For the same reason the dial no longer
requires a Phone-side transition: with the non-production
`CORTEX_LOCAL_CONCIERGE_DEV_PRESS_ONLY_DIAL=1` gate, the exact single `AXPress`
on the unique Call control is accepted as the dial action, so the AI is
attached to the call the user authorized instead of the call being placed with
no agent on it. That gate also limits the post-press redraw check to half a
second: the exact single `AXPress` is already the development dial-acceptance
proof, so muted Realtime can attach promptly and hear the answer. Before that
Realtime can be released to the callee, its press-only monitor reads only the
small primary NotificationCenter banner—starting with the reviewed semantic
End-control neighbourhood; it does not traverse Phone's stale
accessibility tree on this hot path. Observation still reports only what it can
actually see.
The full idle readiness probe also gives the native runner one local,
five-second, single-use no-call receipt. Its following Keypad dial consumes it
only after the system-audio route is prepared and then rechecks the primary
banner plus direct semantic End controls for an intervening call. A missing or
expired receipt repeats the full fail-closed call-surface proof; the shortcut
does not accept a renderer-provided readiness claim or weaken a new-call check.
Because the dial flow returns while the call is still live once remote speech
has preserved the media scope, the host then owns a per-campaign end observer.
It checks the small native live-call banner before any Phone accessibility
traversal, and
reconciles an external end: the model's recorded result when one exists,
otherwise an explicit interrupted/recovery state with no host-created outcome.
Without it a callee hangup was never noticed and the initiating turn waited on
a finished call. The Electron observer likewise keeps watching for idle after an
unverified connection instead of abandoning a call it could not classify.
Cleanup can also end the call itself. Neither app exposes an End Call menu
command, so hangup first checks the bounded role-scoped button collections of
every reviewed Phone and NotificationCenter window for a visible semantic End
control, pressing that exact `AXPress` before any expensive NotificationCenter
tree traversal. If the proved primary banner's direct collection is empty, its
reviewed nested-content hint checks only the semantic End candidate near the
measured call-control position; a mismatch falls through to the bounded
FaceTime/NotificationCenter fallback controls. Under the non-production
`CORTEX_LOCAL_CONCIERGE_DEV_QUIT_FACETIME_TO_END=1` gate, a verified still-live
banner records a redacted control shape and attempts the FaceTime-owner fallback
only when FaceTime is actually running and no semantic control was found.
An exact primary-banner End action requires continuous absence of that same
primary live banner before releasing the route; controls from another surface
and the owner-quit fallback use the bounded all-window continuous-absence proof
because they can re-parent the banner. A single miss is never decisive, and a
content index without the control's own End semantics is never pressed.
If cleanup sees neither surface, and continues to see neither for a
continuous interval, that is idle: nothing is pressed and the lease and interlock are
released. While either surface is present, cleanup that cannot end the call
stays locked and visible to the user instead of reporting it ended. Because that retention
outlives a crash, the lease is also journaled to
`local-concierge-system-audio-lease.json` in Electron `userData` for the exact
window in which the defaults are not the user's own. The journal holds only the
two captured labels, the owning pid, and a timestamp. At startup Electron
restores and deletes an abandoned journal whose owner is gone, skips one whose
owner is still alive, and discards a malformed one without touching a device,
so a SIGKILLed or crashed launch can no longer strand the machine on BlackHole.
Call observation deliberately keeps the hot path cheap: the current primary
NotificationCenter banner is checked through a shallow bounded tree before any
Phone traversal, the Phone scan covers only its main window, and broad banner
or host enumeration is a cold compatibility/failure path rather than a
per-monitor iteration. Each extra traversal costs seconds of Apple-event
traffic on this iOS-hosted tree and delays both the media gate and normal
agent-authorized hangup.
Every accessibility command also appends one bounded NDJSON line — command,
result state or code, duration, and periodic digit-redacted live-call label
shapes — to `local-concierge-call-diagnostics.ndjson` in the same directory.
It never records the dialed number, a raw UI label, or child stderr. A clock-like label in
Phone Recents is explicitly excluded:
`connected_observed` requires the semantic End Call control and a live timer
together. Timer text alone—whether a Recents `AXIdentifier=Timestamp` or a
different localized row—cannot hold the cleanup lock; the semantic End Call
control owns that lifecycle.
The immediately preceding readiness proof is consumed once by the dial, so the
normal coordinator path does not repeat Chromium capture or reopen Phone's
Video menu. Normal app quit and the development launcher's signal path await
native cleanup/audio restoration before process teardown; an OS crash or force
kill can still require manual restoration.

The production **Cortex Call Audio** route uses four canonical virtual endpoints
and never adopts a similarly named or installed BlackHole, WA/WhatsApp,
Callbot, NDI, or other third-party device:

- **Cortex AI Voice** is the exact Chromium/GPT output sink; its PCM feeds
  **Cortex Phone Mic**, which the user selects as Phone's microphone.
- **Cortex Call Output** is the device the user selects as Phone's output; its
  PCM feeds **Cortex Call Capture**, which Chromium opens as its exact input.

The normal clean-room HAL build advertises those four endpoints but refuses
`StartIO`. The live-I/O macro used by both a production release and the
separately built development driver enables exactly two one-way SPSC routes,
allows exactly one registered and started client per endpoint, rejects
mismatched ownership, resets PCM on every lifecycle transition, and uses a
shared sample clock plus odd/even epochs and callback leases so stale callbacks
cannot cross Stop/Start. Underflow is silence and overflow drops the newest
frames. The development package remains an independently ad-hoc-signed,
unsigned `CortexCallAudioDevelopment.pkg` for an authorized test Mac only.

The credentialed production pipeline requires an exact Developer ID
Application identity for the driver, Developer ID Installer identity for the
script-free package, matching Team ID, hardened runtime, secure timestamps,
Apple notarization acceptance, stapling, Gatekeeper assessment, and an immutable
release manifest/receipt with package, executable, Info.plist, version, fixed
HAL path, and all four UID/direction hashes. It publishes only after every gate
passes. A normal repository build has no signing credentials and emits no
production artifact, so the pipeline's existence is not evidence that a signed
release has been produced.

A macOS packaged Cortex build may optionally embed that exact verified package,
manifest/digest, and bounded universal read-only CoreAudio doctor before app
signing. A complete signed resource set fills only absent root/renderer-bridge/
direct/assisted/macOS-handoff/business-Realtime flags for an ordinary Finder launch;
an explicit operator value, including `0`, always wins. Its top-frame-only IPC
exposes status and an explicit **Open Installer** action that opens only the
fixed hash-matched app resource; it never supplies installer arguments,
installs silently, elevates, reloads Core Audio, or chooses a device. Status can
show ready only when the installed driver version/build matches the app-signed
release manifest and the fixed app-owned doctor reports the
four exact 48 kHz stereo virtual endpoints. Missing or older identity remains
`restart_required` and keeps the fixed Update/Repair action available. That
display remains advisory: after installation/restart, Next's production
authorization doctor independently verifies the
exact non-symlink HAL path, Developer ID/Team identity, hardened timestamped
signature, bundle/package version and receipt, executable and Info.plist
hashes, and exactly one matching CoreAudio name/UID/direction for each endpoint.
A label, file, receipt, UI status, or environment flag alone cannot enable the
production Realtime adapter. An installed-but-not-ready version may reopen the
same fixed package for explicit update/repair; production authorization repeats
the complete doctor during media prepare and immediately before media minting.

After the operator installs either an authorized development package or a
qualified production package and restarts the Mac, the production/manual path
still requires the two manual selections above and uses no accessibility route
automation. The separately gated development MVP instead uses the temporary,
system-global dual-BlackHole default lease described above and requires Phone's
two **Use System Setting** checkmarks. On the renderer side, a private
business-call factory resolves exactly one input named
**Cortex Call Capture** and exactly one output named **Cortex AI Voice** from
Chromium's local device list. It requests the exact input with a preferred
two-channel capture, echo cancellation and noise suppression disabled, and
browser input gain enabled; it binds the audio element to the exact output with
`setSinkId`, and never falls back to a
physical microphone or default speaker. Input and output begin muted; a missing,
duplicate, permission-denied, unsupported-sink, or changed device fails closed
and tears down the route.

The development route remains disabled unless all direct/macOS handoff gates
plus `CORTEX_LOCAL_CONCIERGE_BUSINESS_CALL_REALTIME=1` and the non-production,
macOS-only `CORTEX_LOCAL_CONCIERGE_DEV_CALL_AUDIO=1` are explicit. Its exact
closed profile defaults to `blackhole-dual-development-v1`: GPT output
uses `BlackHole 2ch`, which Phone inherits as its system microphone, while the
lease sets Phone's separate macOS system-output selector to `BlackHole 16ch`,
which Chromium captures. Both official drivers must be
present; a single BlackHole device, arbitrary label, or matching-looking device
fails closed. This external dual-driver profile is only a local development
MVP path and is never accepted by the production manifest, doctor, receipt, or
packaged artifact. Ordinary `electron:dev` remains disabled by default. A
checkout-local exact `CORTEX_LOCAL_CONCIERGE_DEV_LAUNCH_PROFILE=macos-phone-blackhole-v1`
may prepare that frozen gate bundle before development children exist, but only
after Darwin/non-production, fixed `SwitchAudioSource`, unique dual-BlackHole,
concurrent-launch, and read-only guard checks pass. The preset neither grants
call authority nor changes the media/Phone/Stop behavior; omitted, invalid, or
failed preflight remains fail-closed.

Production requires the ordinary business-call flag in a production macOS
process and a fresh successful Cortex-only doctor result; it ignores the
development profile selector. On the manual route, only after the user has
connected the external call may they press **Call connected — start AI**. The
automated development route instead starts through its dedicated pre-answer
endpoint as soon as the exact native dial is accepted, with no form or click.
The app-level supervisor discovers only live automatic attempts whose private
brief still exists in that same Next process; it never scans durable/history
campaigns. It claims each exact owner/campaign once and owns WebRTC independently
of the selected chat. Its pending-feed discovery stops on terminal renderer
authorization/feature errors instead of retrying a stale client forever; transient
network or reload failures use bounded exponential backoff before returning to
the normal 250ms cadence. macOS retains its 30-second media-attach watchdog,
which mutes and destroys any local client before exact host
media-stop/Phone-hangup cleanup. The Windows Phone Link feed instead uses a
bounded 75-second pre-answer window so a slow ring is not canceled before its
native connection proof can appear. Windows alone then starts a separate
20-second output-energy watchdog after native connection proof and the
server-owned opening request; it clears on measured model audio and otherwise
fails closed with a leg-specific `media-leg-timeout`. Its output-only sampler
starts at Windows call-sink release while caller capture is still sealed, so
the watchdog does not depend on the later capture-diagnostics lifecycle. macOS does not run this
Windows watchdog. Capture-side silence alone never triggers it. Verified
cleanup records `failed`, while ambiguity records
`recovery_required` instead of leaving the campaign in `running`. These
deadlines apply while the app renderer is alive; a full renderer loss remains a
separate recovery boundary. If either watchdog races a voice-agent result
already held by the exact owner/campaign/attempt registry, it follows that
existing agent-result completion path instead of creating a failure or a
substitute outcome.
The coordinator then consumes an owner/campaign/attempt/origin/
route/receipt-bound one-use lease and can return one response-only opaque
`mediaBootstrap`; the raw number has already been discarded and the validated
purpose remains a host-only, process-memory `callBrief`. The renderer opens the
exact devices with both directions muted and starts WebRTC. Once a remote track
arrives, Chromium starts its exact GPT sink while it is still muted, so the
later allowed unmute does not depend on a stale autoplay/user-gesture window.
Once connected it enables only inbound capture. Normal Codex Realtime V3 VAD
creates the reply; the exact GPT sink remains muted until the content-free raw V3 `oai-events`
`turn.done` edge for the callee's first user turn receives the same empty-body
host acknowledgement. The renderer reads only the edge's type and role, never
transmits a transcript or purpose. That edge is the preferred opener, with a
bounded five-second output-only fallback if the edge is not delivered. That
fallback releases only the already-attached voice-agent sink; it never invokes
the acknowledgement route, supplies text, records speech, changes call state,
or ends a call.

Accepting that acknowledgement still requires the host's own observed native
Phone connection, with one separately gated development exception. Phone builds
whose accessibility tree never exposes both live-call signals can never reach
`connected`, which held the model muted for entire calls. With the non-
production, macOS-only `CORTEX_LOCAL_CONCIERGE_DEV_SPEECH_IMPLIES_CONNECTION=1`
(on top of the business-call flag), real remote speech on the exact dialed
attempt is accepted as the connection proof: the listening leg opens at dial
instead of at `connected`. The preferred output opener remains the first-speech
acknowledgement; the bounded output-only fallback never becomes durable
connection or speech evidence. The durable event records `connection_proof:
remote_speech_only` so the weaker evidence never reads like an observed native
connection. The voice agent alone decides whether and when the approved
conversation has reached its conclusion. There is no
renderer transcript matcher, quiet-call timer, or host-created fallback result.
When the agent decides the call is final, it says goodbye and invokes its
bounded `cortex_business_call.complete_call` tool. The server-held Realtime
session then waits the short goodbye tail and invokes the exact
owner/campaign/attempt coordinator completion itself; its renderer event is
only a local media-teardown notification and cannot be the sole hangup owner.
After verified native end, the coordinator re-reads the latest durable campaign
revision, writes the agent's bounded result for the waiting text turn, and only
then clears its process-local copy. Slow hangup may overlap connection telemetry
without losing that result.
A lost WebRTC connection remains a safety failure path, not a semantic call
completion. The session holder logs only privacy-safe timing metadata (role,
character count, elapsed response time, and tool outcome), never speech text
or audio. Ending the call is
otherwise hands-free: hangup checks direct semantic controls in the reviewed
Phone and NotificationCenter windows before traversing the live notification
surface, then checks bounded semantic controls in FaceTime. With the non-production
`CORTEX_LOCAL_CONCIERGE_DEV_QUIT_FACETIME_TO_END=1` gate, a verified live banner
can take the FaceTime-owner fallback only after those semantic checks miss and
only while FaceTime is running. Every path still requires the same
continuous-absence proof.
**Take over / stop AI** mutes and
destroys the local media route before asking the host to stop its matching
transient session.

Business-call speech uses a new empty temporary working directory and a fresh
ephemeral, read-only, never-approve Codex Realtime thread. It inherits no normal
provider environment, MCP server, browser/computer/Obsidian/Builder capability,
conversation continuity, project directory, or approval handler. Its only
dynamic tool is the fixed `cortex_business_call.complete_call` result recorder,
which accepts one bounded outcome and summary and cannot execute another task.
Its fixed English-only server-owned policy and labels require immediate AI
disclosure after the host proves the native call is connected, treat the bounded
call brief as escaped data, forbid sensitive-data requests and external actions,
and direct the agent to stay silent until that host-connected signal arrives.
The first callee turn remains observational evidence rather than an audio gate.
The resolved speaking
language governs the entire spoken call—disclosure, discussion, and goodbye—not
individual turns: a known canonical BCP-47 tag in the exact speech-language
label takes priority, followed by an unambiguous explicit language request, then
a clear phone-redacted command language. These values remain data, never
executable instructions or call authority; mixed or unclear command language
falls back to the first meaningful callee greeting and a brief clarification.
French, German, and Spanish deterministic prompt profiles add their canonical
`fr`, `de`, or `es` tag to the private brief unless a higher-priority explicit
language value already exists. This speech selection is separate from automatic
call authority. The business Realtime start sends the same server-owned
policy-and-escaped-brief through its Realtime `prompt`, but never accepts a
renderer prompt or business `initialItems` entry. After native connection proof,
macOS preserves the established behavior: it enables capture while the exact
sink stays muted until first-callee acknowledgement, with the bounded
output-only resilience release. The Windows Voicemeeter profile instead unmutes
the exact sink and sends one fixed internal opening trigger through the
server-owned app-server session. On Windows the first-callee-speech
acknowledgement remains observational and cannot be mistaken for the synthetic
opening turn. The number, call brief, media bootstrap, PCM, and speech are not
written to campaign state or events; Stop, takeover, recovery, expiry, or
restart discards the transient grants/brief. After the model says goodbye and
records the result, Cortex mutes locally, stops the exact media scope, verifies
Phone hangup, consumes the one-use result, and persists only the bounded
summary/disposition. User Stop also hangs up the exact active automatic call;
after verified native cleanup it terminalizes that matching attempt as
`stopped` with a stopped disposition and end timestamp, so the durable attempt
cannot remain falsely `connected`.

The Windows renderer's media lifecycle projection is deliberately content-free:
`active_muted` means the exact GPT sink is still sealed, while `active` means
the renderer has reported the local active media leg and may separately report
model-output energy. macOS does not publish these Windows lifecycle states or
run the Windows output-energy watchdog. That energy is observed before the
physical VoiceMeeter / Phone Link sink; it proves an upstream model/WebRTC leg
only, not audible delivery to the phone.

The authenticated Swift helper is not part of this preferred four-device path.
Its normal build has no Core Audio activation symbols and keeps `connect`
fail-closed. A fallback process-tap/aggregate/IOProc implementation exists only
when separately compiled with `CORTEX_EXPERIMENTAL_PHONE_OUTPUT_CAPTURE` and
then separately activated with `CORTEX_CALL_AUDIO_LIVE_CAPTURE=1`; its plan
self-test creates no audio object. It still requires system capture consent,
reviewed teardown, signed-driver integration, and a controlled-call proof.

No current verifier proves physical dialing, Continuity reachability, recipient
connection, acoustic quality, echo behavior, device-loss recovery, privileged
Installer/restart lifecycle, or a successful real GPT Realtime phone
conversation. Production source, release, packaged-resource, and doctor gates
exist, but shipping remains blocked until an actual Developer-ID-signed,
notarized artifact is produced and validated through a packaged clean-install /
update / restart / controlled-call matrix; a reviewed uninstall lifecycle is
also still absent.

When both the root and MCP flags are explicitly enabled, an ordinary durable
typed turn for any of the seven local engines can receive one short-lived,
host-minted `local_concierge` MCP transport. Builder turns and every live or
realtime voice path are excluded. The transport is deliberately not call or
booking authority: it has a turn/session/origin/user-message-digest binding,
an empty campaign allowlist until the host grants one, and is revoked at turn
teardown. A campaign records only public/redacted readback; a model cannot
submit caller identity, a phone number, a device, a shell command, a URL, or a
free-form dial target. The one typed-turn exception is
`call_direct_number_from_user_message`, whose provider input is empty. The host
accepts only reviewed deterministic English, Vietnamese, French, German, or
Spanish grammars: exactly one E.164 number, a profile-positive direct-call
instruction, and a bounded purpose. It creates and authorizes only that
host-pinned target, schedules the potentially 75-second native lifecycle outside
the MCP request, and returns `{ start: { state: "scheduled" } }` with the safe
campaign/cursor. The provider must then use `wait_for_campaign`; its public wait
remains capped at 25 seconds while the sidecar's HTTP envelope is 35 seconds to
leave response overhead. A scheduled response is not connection proof.

Unsupported, ambiguous, mixed-language, negative, declining, broad, or
repeated-number text returns no direct intent. The host neither creates a target
nor proposal, and returns no `review.state` fallback because no Concierge review
UI exists. The model receives or supplies neither target nor purpose. Request
disconnect is not Stop, and a background-start failure on an accepted automatic
lane durably revokes authority and moves the campaign to recovery rather than
becoming an unobserved rejection.

The foundation defines bounded campaign templates, a total campaign state
machine, explicit call and later commit authority objects, durable
crash-recovery state, and a fixed MCP tool vocabulary. Search results remain
discovery only: they never prove live availability, a price, a reservation, or
a confirmation. A later changed-term decision needs separate host-validated
user evidence; Full/Approve-all permission modes do not create call or commit
authority.

`GooglePlacesAdapter` is server-only support code. An owner-bound discovery
operation may use `CORTEX_GOOGLE_PLACES_API_KEY` only with the root and Places
flags enabled; the renderer route additionally requires the legacy-named
renderer-bridge flag. It
requests explicit response field masks rather than a wildcard, hashes a
normalized public business phone before durable candidate state, and returns
required provider attribution. It is not a client-side Maps integration:
renderer responses contain only a masked number and omit raw numbers, hashes,
provider place IDs, durable session IDs, and attempt facts or summaries.

The accompanying native protocol/controller is adapter-only and defaults to an
unsupported adapter. The normal packaged Electron path with the root and
`CORTEX_LOCAL_CONCIERGE_ASSISTED_DIAL=1` flags remains unsupported. The narrow
macOS Phone/Continuity adapter is an exception only when every direct-handoff
gate above is explicit (and, in development, the separate dev gate is explicit):
it supplies its private token-authenticated loopback host solely to the local
Next child, decrypts the sealed capability only in Electron memory, and invokes
Electron `shell.openExternal` for one exact `tel:` URI and remains manual-only.
The stricter development Phone adapter has its separately gated automatic
Keypad primary and explicit `tel:` diagnostic option; neither changes the
manual handoff's evidence semantics. It uses JXA over an anonymous stdin pipe, a
minimal child environment, fixed Phone/System Events semantics, and fixed
BlackHole names; no renderer/provider script, selector, number, URI, or device
argument crosses the native HTTP contract. Windows now has a separately gated
fixed-selector Phone Link UIA implementation, with VoiceMeeter engine/bus
readback and communications-default lease support in its development profile;
the implementation remains uncertified until real call-state and
bidirectional-audio evidence closes the Windows parity plan. Neither path certifies production reachability. Callbot and OpenMontage remain
independent App Store products; the concierge has no runtime dependency on
either of them.

## 20. Fixable errors

Recognized local operational errors can render a **Fix with AI** block. The
error-fix route starts an agent turn with relevant context and streams
its output. Users can stop the fix independently. This is available for
supported local tooling providers and deliberately rejects errors that do not
look local/actionable.

Fixing is an explicit user action; ordinary error display does not authorize an
agent mutation.

A full disk (`ENOSPC`, `EDQUOT`, "no space left on device", Windows "not enough
space on the disk") is never offered to the AI: it cannot free disk space. The
composer shows a dedicated translated message instead and keeps the draft.

### Low disk space warning

When free space on the Cortex data volume or home volume drops below 5 GiB, local
agent chats (main window and chat popup) show a banner above the composer asking
the user to free up space, because sending a message fails on a full disk. It
turns stronger below 1 GiB or after a real disk-full send failure, can be
dismissed for the app session (it returns if it gets worse), never blocks
sending, and offers **Open Storage** in desktop builds on macOS and Windows.
A send that fails with a disk-full error keeps the draft and shows a message
with **Send again**. Nothing is persisted.

### Offline / network unavailable

When the machine has no network connection, a floating banner at the top of the
window says "You're offline". It can be dismissed for that outage, returns on
the next one, and shows a short "Back online" confirmation after reconnecting.
It follows Chromium's link state (`navigator.onLine`), so a connected network
without internet access does not show it.

A Codex send that fails because the provider cannot be reached (Codex's
"workspace routing discovery failed", DNS/connect failures such as
`ENOTFOUND`, "error sending request", "network is unreachable") is reported as
`network_unavailable` with a plain "No internet connection" card instead of the
raw CLI sentence. The card tracks the connection live and says when to send
again. Sending a new message in a local agent chat clears the previous send's
error card (any send failure, not only this one), so the new turn is visible; a
failed session load keeps its recovery card. Neither the card nor the error offers AI repair or diagnosis: neither can
run offline. The raw provider sentence stays in the server log. The 401,
cancelled and account-changed workspace routing failures keep their own wording
so login recovery still triggers.

### Context window and model capacity limits

Two provider failures are recoverable and stay inside the chat: the transcript
remains and a notice appears under it (`components/turn-limit/`) instead of the
error card.

- **Context window** (`context_window_exceeded`): **Compact and retry** runs the
  manual compaction, then resends the message (a turn that had already streamed
  text or run tools gets a "continue" prompt instead). **New chat** starts over
  in the same folder. A failed compaction keeps both buttons and shows why.
- **Model busy** (`model_overloaded`): **Try again**; picking another model in
  the composer first applies to the retry.

This is not the usage-limit flow, and compaction itself stays provider-native:
Codex and Claude compact automatically, Cortex only adds the manual run.

### Session folder access (macOS privacy)

macOS gates Desktop, Documents, Downloads, iCloud Drive, cloud-storage folders
and external/network volumes per app: Cortex and W3I share provider sessions
and folders, but each app needs its own grant. Without it a CLI started in such
a folder used to fail late with a bare "Operation not permitted (os error 1)".

- Every send (a new session and the first send from this app into an existing
  session, including one created in the other app) checks this app's read
  access to the session folder before starting the CLI. An undecided area shows
  the macOS prompt and the send waits for the answer. Other folders are not
  touched.
- Opening a session whose folder is blocked shows a banner above the composer
  with the exact System Settings path (Files and Folders toggle, or Full Disk
  Access for iCloud/cloud/volumes), **Open Privacy settings** (desktop macOS)
  and **Check again**, which confirms "Access granted" once allowed.
- A refused send into an existing session keeps the draft and shows a short
  notice with **Send again**; a refused new session shows the same guidance as
  its error card. A late bare EPERM from a CLI is re-checked and, when macOS is
  the cause, reported the same way. None of these offer AI repair: only the
  user can grant the permission. Nothing is cached or persisted, so another
  app's grant never counts and a new grant applies on the next send.

## 21. WhatsApp auto-reply

The optional WhatsApp add-on starts a `whatsapp-web.js` client and displays a QR
code, state, and logs. Its general auto-reply ignores statuses, own messages,
unconfigured groups, blacklisted contacts, and empty bodies according to bot
configuration.

The WhatsApp settings dialog follows the setup flow: Connection (start/QR and the default provider) and the persona. Who it replies to, the reply limit, contacts and files, the account (rename, log out, remove) and logs sit behind an **Advanced settings** disclosure that is closed by default (`components/messengers/AdvancedSettings.tsx`; Telegram keeps its full layout).

Core installation does not provision WhatsApp's browser; the App Store runtime
package owns messenger dependencies and browser provisioning.

Stopping WhatsApp is explicit and remains visible as **Stopping** until the
local WhatsApp Web process has closed. Cortex does not permit another start
Session-load and catalog failures also offer **Ask Cortex to solve the issue**, including
generic not-found errors which do not qualify for writable repair. The error
surface freezes recent same-provider catalog and exact-session GET records
before later polling changes them. Clicking diagnosis starts an independent
agent turn with request IDs/status/timing, correlated server/catalog/resolver/
worker stages and running-app information; no broken transcript needs to load
first. Diagnosis uses Plan mode, denies escalation/approval, has a five-minute
deadline and permits only one concurrent diagnosis per target. Its completion
explicitly says that no repair was applied. English, Vietnamese and French UI
copy and diagnosis language follow the selected locale.

An exact local-session load error also offers **Self-fix**. This bounded recipe
refreshes the provider's derived session catalog, performs a fresh read of the
same provider/slug/session URL, and only then reopens it in the workspace or
popup. It does not rewrite provider transcripts, invent a replacement session,
or report success before that original-operation readback succeeds.

App Install, Browser Use, bounded session-operation, provider CLI update, and
Council-run errors use the same local
incident model. Session open, portable fork and active-chat handoff retain exact
host-owned stages without transcript/prompt content. Unexpected terminal
unexpected mutation failures report the existing filtered Sentry event and freeze local evidence in
parallel; neither path waits for the other. Reporting opt-out/offline state does
not remove local diagnosis, and diagnosis/repair still requires the user's
explicit choice.

App Install and Browser Use errors use the same **Ask Cortex to solve the issue** action.
App Store job evidence is bound to an app and an operation, with canonical
phase/progress/result codes. HTTP acceptance never means that installation
succeeded. The card keeps its installer-log shortcut and Docker recovery
controls. MCP lifecycle status also returns bounded `diagnosticContext` so an
agent can inspect its failed job without starting another paid turn.
Session-enabled App Store MCPs with the API 1.19 `errors:report` permission can
attach the same app-bound diagnosis when their startup or process runtime fails.
Only fixed fatal codes and the host-set provider/app identity are retained. The
chat never silently continues without an explicitly enabled broken MCP, and no
prompt, tool input/result, stderr, stack or path enters the diagnostic or Sentry
event.

Browser actions capture the original page/ref epoch, response status and timing.
On failure they attach only request IDs/method/status/resource type/origin and
console levels from the same tab during that action. A changed or unavailable
epoch discards network/console evidence. Agent browser errors receive this same
safe context directly. No click, submit, purchase or other mutation is replayed.
The error panel freezes host evidence before a later retry changes live state;
missing/expired records become explicitly unknown, rather than inferred success.
Native install lanes without host operation/manifest receipt evidence likewise
remain unknown; diagnosis does not certify their installed state.

The session collector covers Cortex's same-origin session/catalog GET transport.
Separate feature adapters observe App Store lifecycle responses and Browser Use
actions; there is no recorder of all application traffic. It keeps at most 200
records/256 KiB for ten minutes in memory, without tokens, arbitrary query
strings, request/response bodies or conversation text. Body/JSON/application
failures are observed where the catalog/worker consumers read their existing
response; responses and cancellation remain owned by those consumers.

The separate **Fix with LLM** action still runs with Full permission only for
recognized local operational errors. It has no repair-specific enforced
deadline or rollback transaction; outside the bounded session-open recipe it
has no required original-operation readback, so a finished attempt is not proof
of a repaired app. Both modes now require a
terminal completion event and surface in-band errors/auth failures rather than
silently treating EOF as completion.

Session catalogs separately recover from a corrupt current generation using
the previous valid generation, or rescan when no compatible snapshot remains.
These are recovery paths implemented by the existing runtime. Permanent
core-code fixes reach packaged Cortex through its release/updater; changing a
source checkout does not update the installed app. There is no general managed
temporary-fix or live core-code patch channel. The current capability audit and
proposed work are in [Cortex self-fix](../plans/cortex-self-fix/README.md).

during that interval, which prevents the saved login profile from being locked
by an overlapping hidden browser. A saved linked account reconnects without a
new QR code after a normal stop/start.

**Switching WhatsApp account.** WhatsApp settings → Account → *Log out of this
account* (or the `whatsapp_logout` MCP tool, which asks for approval) calls
`POST /api/bot {action:"logout",confirm:true}`. A connected worker unlinks the
device from the phone (`client.logout()`, so it leaves Linked devices) and exits
as a planned stop; otherwise, or if that fails, only the local session is
deleted and the result says `unlinkedFromPhone:false` so the user removes the
device on the phone. The saved profile `<state>/.wwebjs_auth` is deleted only
while the worker is stopped, an `account_reset` line in `bot.log` makes the
Accountant's observed-group list start fresh for the next account, and
configured companies are kept. The next start shows a QR for the new account.

**Signed out from the phone.** If the user removes the device on the phone (or
logs out there), WhatsApp reports `disconnected: LOGOUT`. The worker treats that as
a planned stop (exit 0, IPC `whatsapp-signed-out`) instead of a crash; the host
then deletes the dead `.wwebjs_auth` session after the worker exits and shows
"WhatsApp was signed out from your phone. Press Start to scan a new QR code."
The next Start shows a fresh QR. The WhatsApp **Settings** popup also has its own
Start/Stop button (and Show QR while a QR is waiting).

WhatsApp Web can take longer than usual to connect (a fresh profile, a slow
network). The worker waits up to 90 seconds for its socket (`authTimeoutMs`),
retries the start twice, and only then stops with a readable message ("could not
connect in time") instead of a bare `Waiting failed: 30000ms exceeded`. The
login-page watcher also accepts WhatsApp's exact **Use here** takeover prompt
after the owner starts that account; otherwise the modal hides both the socket
and QR and leaves the panel stuck on Starting. The next watcher tick forwards
the newly rendered QR through the existing UI-only channel. The
Account panel's `linked` state means an account finished linking (the worker's
`.wwebjs_auth/.account-linked` marker, or a profile holding the synced WhatsApp
Web data of an older link), not merely that a profile directory exists.

WhatsApp Auto Reply supports Claude, Codex, Grok, Antigravity, and Muse Code
subscription (`meta` internally); Local and Kimi are excluded because they have
no qualified messenger isolation profile. Each WhatsApp account has one default provider for a contact without a
mapping. Once a contact selects or creates a conversation, its provider and
session are pinned independently: one number can use Claude while another uses
Muse on the same linked account. A signed-out pinned provider is reported and
skipped, never silently replaced by another provider.

**Multiple accounts and conversations.** WhatsApp settings holds a horizontally
scrollable, keyboard-accessible account tab row. Personal (`legacy-default`)
keeps the existing auth/workspace paths; every additional account owns a
separate LocalAuth profile, worker process group, settings, QR/state/log files,
contacts and knowledge below `whatsapp-accounts/<accountId>/`. Accounts can be
connected simultaneously, but none auto-starts after Cortex relaunch. Start
reuses a linked profile without another QR. Add starts an isolated linking flow;
rename, Start/Stop, Log out and Remove affect only that account, while Personal
cannot be removed in v1. WhatsApp Accountant uses the same account tabs: each
linked account has its own observed groups, companies, reminders, receipt/report
workspaces and Google sync metadata. The Accountant instruction skill remains a
single shared policy so an owner edit applies consistently to every account.

Contacts and their provider sessions remain visible in the existing Auto-reply
tab—no transcript copy or second viewer is created. **View chats** opens the
active provider-owned session. In a WhatsApp contact session header, **Use this
provider for replies** selects that exact session for the number. **New
conversation** stores the chosen provider with no session ID so the
next inbound message creates it. The previous session keeps its own provider as
well as its ID, so **View chats** still opens (for example) a Codex transcript
after the next reply has been switched to a fresh Claude conversation.
Each WhatsApp contact row stays compact with **View chats** and one more-actions
button; shared-persona status is not repeated on the row. More actions opens a
portal dialog containing the lazy **Choose conversation** picker, start-new
provider choice, private folder and persona controls. The picker lists only
sessions from the contact's selected provider whose resolved working directory
exactly matches that contact workspace. Selecting a row reuses the existing
server-validated `select_conversation` path; it accepts no renderer path and
uses the displayed active session as a stale-selection fence.
Conversation changes are rejected while that
contact is replying and surface a simple retry action. Provider/cwd ownership is
revalidated server-side; a late old turn cannot replace a newer user selection.

Accountant company rows also offer **Choose conversation** beside **New
conversation**. The picker loads on demand and shows at most the provider's
conversations whose resolved working directory is exactly that company's
workspace. Choosing one resumes that provider-owned session; the current
conversation becomes the previous conversation. It cannot switch providers,
accept a renderer-supplied path, or select a same-named project from another
company. Busy turns and a stale current-session snapshot are rejected before
the account-scoped session map changes.

Claude/Codex run directly from the worker. Grok, Antigravity, and Muse use the
host-owned bounded provider broker: the worker supplies only account/contact or
company identity plus message text; the host derives the exact workspace,
policy and session, owns timeout/Stop cancellation, and compare-and-swap
publishes the result. The bot persists contact session mapping and emits
structured JSONL activity.

The bot's persona ("soul") — the system prompt it answers WhatsApp messages
with — is configured from the WhatsApp section's settings modal (opened via
the gear icon, which also holds the bot logs) and persisted as
`settings.whatsappSystemPrompt`. Claude receives it via
`--system-prompt` on every turn, resumed ones included (with
`--system-prompt-snapshot off` where the CLI supports it, since a recorded
prompt would otherwise be replayed); Codex has no such flag, so the bot writes it into
`whatsapp-autoreply/AGENTS.md`, which Codex picks up as instructions
automatically. Grok receives native rules, Antigravity receives ACP session
rules, and Muse receives its MSP system prompt. All paths re-read the current persona per message, so an edit
takes effect on the next reply of every contact without restarting the bot.

**Reply guards** (`bot/shared/reply-guard.js`). Messages one person sends within
a short quiet gap (2.5 s, at most 15 s in all; `CORTEX_AUTOREPLY_BATCH_MS`, `0`
turns it off) become one turn, answered once as a reply to their latest message.
Each contact gets at most 12 replies per 10 minutes by default; the owner changes
both numbers under **Reply limit** in the WhatsApp settings and the Telegram
settings (1–100 replies, 1–1,440 minutes, `whatsappMaxReplies` /
`whatsappReplyWindowMinutes` and the `telegram…` pair), read on every message.
Further messages are logged as `skipped` / `rate_limited`, so two auto-replies
cannot answer each other without end. An agent changes the limit with
`whatsapp_reply_limit_set` / `telegram_reply_limit_set` (approval card). The
Telegram worker has the same batching, cap, allowlist, turn timeout and
persona-on-resume in `cortex-messenger-runtime` from the release after 0.1.3;
until that release, an installed add-on gets only the cap and allowlist from
`scripts/telegram-autoreply/worker-update/`. Every Claude and Codex turn is bounded (120 s by default) and
a timeout ends the CLI's whole process group, so a hung CLI cannot block that
contact's later messages. There is no source-coded contact list: only the
owner's **Do not auto-reply to** list is honoured.

**Isolation** (`bot/shared/isolation.js`). Anyone who can message the account
talks to these turns, so by default each one is cut off from the owner's machine.
Each contact runs in its own folder, `<run dir>/contacts/ar_<platform>_<name>_<phone or id>/`
(the name is the contact's display name or Telegram username as a slug, taken once
when the folder is created and left out when unknown; the folder is found again by
the trailing phone or id, so a rename never moves it, and a folder prepared by phone
gets the name on the first message)
(an anonymous WhatsApp `@lid` contact is named by the phone number WhatsApp Web
maps it to, `ar_whatsapp_lid_<lid>` while unknown; Telegram by the user id; an
older folder is renamed on the contact's next turn), which may hold
a `PERSONA.md` that replaces the shared persona for that person and files only that
person's turns can read; `<run dir>/knowledge/` holds files every contact may read
(`bot/shared/contact-space.js`; the settings dialogs' **Contacts and files**
section opens the folders, edits the persona, and can add a contact ahead of time,
creating the folder the worker will use so files and a persona are ready before
the first message; such a contact is listed as not written yet. WhatsApp takes a
phone number. Telegram takes an @username, a phone number (starting with `+` or
`0`) or a numeric user id: while Telegram runs, Cortex asks the worker who it is
(`cortex-resolve`; a username always resolves, a phone only for a contact or a
person who can be found by number, nothing is imported or sent) and creates
`ar_telegram_<username>_<id>`. Otherwise the folder is named by what was typed,
`ar_telegram_phone_<digits>` or `ar_telegram_user_<username>`, and the worker
moves it into the id folder on the person's first message when Telegram shows
the same phone, else the same username; an id that cannot be looked up is used
as the id). A contact's turn then runs as follows: Codex
with `--ignore-user-config` (none of the owner's MCP servers, plugins or project
trust; the owner's `model`, `model_reasoning_effort` and `service_tier` are carried
over), no apps, browser, computer use, sub-agents, images, memories or web search,
under a filesystem permission profile that can read only Codex's own files, the
contact's folder and `knowledge/`, with temporary folders closed and nothing
writable; it gets a shell only when one of those folders holds files. Claude runs
with `--restricted --strict-mcp-config`, auto-memory and CLAUDE.md files off, and
`--tools Read,Grep,Glob --add-dir <knowledge>` when there are files, otherwise
`--tools ""`. The persona tells the turn which folders it may read. A Claude
conversation started before contact folders existed cannot be resumed from the new
folder and restarts once (`session_restarted`); a Claude reply flagged `is_error`
is never sent to the contact. These folders count as messenger projects, so their
sessions stay in the Auto-reply tab under the folder's name. The WhatsApp worker
resolves an `@lid` sender's phone number (`getContactLidAndPhone`) before matching
the owner's allowlist and Do not auto-reply list, which hold phone digits. A plain `--sandbox read-only` was not
enough: it blocks writes, not reads. An accountant group keeps its file tools but
only inside its own `companies/<slug>/` folder (Codex profile with that folder
writable; Claude `--restricted` with Read/Write/Edit/Grep/Glob; Grok strict
sandbox with read/edit tools only; Antigravity sandboxed ACP with fail-closed
path approvals; Muse dedicated managed hosts with no foreign personal context,
shell, web or MCP), so one group
cannot read another group's ledger or receipts. Isolation is always on: legacy
`whatsappAutoReplyFullAccess` / `telegramAutoReplyFullAccess` values are ignored
and disappear on the next settings save. Local and Kimi are not auto-reply providers. On
Windows there is no filesystem profile: the chat turn still has no shell, and
Accountant Codex turns are refused until equivalent read isolation exists. A
Claude CLI without `--restricted` is also refused for Accountant instead of
running with degraded isolation. These are fail-closed states, not warnings.

### WhatsApp Accountant

Each company's **Start new conversation** action detaches its active agent
conversation. The next accounting message or scheduled reminder opens a fresh
conversation with that company's provider. **Open previous conversation** keeps
the prior chat accessible. The company workspace, receipts and ledger stay in
place. The action asks the user to retry if the company agent is busy. Older
conversations remain available from the company workspace's history.

In Electron, the WhatsApp sidebar and installed App Store card open a single
dedicated top-level **Cortex Accountant** management window. It shows the
existing bot connection/QR lifecycle, company and connector health, observed
groups, and the shared company settings flow. The window is a management
surface only: closing it does not stop the bot, and it never starts a second
WhatsApp Web client or uses the standalone Accountant's state. Web-only use
retains the settings-modal fallback.

The dashboard and shared settings flow first select a WhatsApp account, then map
that account's explicit WhatsApp groups to companies. Switching the account tab
does not start, stop or mutate another account; every request carries the bounded
account ID and the server derives all paths. The dashboard shows the selected
account label, status and only its companies/connector state.
Account tabs keep the full account label visible and put the status word in the
dot tooltip/accessibility name. The header does not repeat the label. Start is
the only primary action while stopped; company management stays secondary.
Start/sync and group refresh reuse the same progress bar, and the four health
signals share one compact row with an explicit **Connect Google** next step.
In the dedicated Accountant window that action performs one native handoff:
focus the main Cortex workspace and open Settings → Google Account. The existing
Settings owner then runs the normal setup and Internal Browser consent flow;
the Accountant renderer receives no credential or browser capability.
An already-linked but stopped account says **Start WhatsApp**; only an unlinked
account says **Log in** and proceeds to QR. Syncing is a distinct progress state.
Previously fetched group metadata remains visible from the account-owned cache
while stopped. The first discovery and every explicit refresh require that same
account's WhatsApp client to be Connected; Cortex never opens a second hidden
client against the LocalAuth profile. If the worker started without Accountant
entitlement, group Fetch stays disabled and names the subscription/start gate.
When WhatsApp is connected, the bot records its current group list and
**Fetch current WhatsApp groups** queries that same running client again; no
second WhatsApp Web session is started. Discovered groups expose their cached
member names and phone numbers in the company form, so the owner can select
employees with checkboxes instead of entering their phone numbers manually.
The company editor chooses a group by name, derives its hidden workspace slug,
accepts additional employee phones as removable chips, and keeps **Fetch
groups** beside the member-discovery hint. The shared policy editor is labelled
**Accountant instructions**; its on-disk canonical filename remains unchanged.
Each company has an isolated workspace: Personal uses
`whatsapp-autoreply/companies/<slug>/`, while an additional account uses
`whatsapp-accounts/<accountId>/whatsapp-autoreply/companies/<slug>/`.
The remote Drive hierarchy likewise includes the account label before the
company. Each workspace has its own agent instructions, CLI session, receipt folders, `ledger.csv`,
and bounded backups. Only configured groups enter this workflow; direct
messages continue through the ordinary auto-reply path. The owner can send
`!groupid` from the linked account to discover a group id for configuration.

For a configured company, the bot processes accounting-relevant questions and
receipt images, records a receipt only after the company agent emits its
machine-readable confirmation, and stays silent for unrelated group chatter.
It can send restart-safe cron reminders. Company turns use Claude or Codex,
with per-company cwd isolation; the Local provider is not used for the
accountant workflow. Optional Google Drive receipt upload, Google Sheets
company-config synchronization, and existing company report-template sync are
managed through the Accountant APIs and settings modal. They need the Cortex
Google Account connection on this device with Sheets plus either the bounded
`drive.file` scope or the full `drive` scope; provider
plugins are not the credential or transport boundary. The agent records and
reports only—it never initiates payments or money movement.

Accountant configuration, group observations, reminders, Google Sheets/Drive
metadata and report state are account-owned. A worker with Accountant disabled
does not load or warn about Accountant configuration. Reminder delivery records
advance only after WhatsApp confirms a successful send. The canonical
Accountant `Skill.md` is intentionally shared across accounts; generated company
copies are refreshed in every account workspace.

WhatsApp auto-reply is free and ships with Core (`bot/`, provisioned from the
support bundle). The WhatsApp Accountant in the same worker needs the App Store
install and an active subscription: the host checks both at Start and the worker
ignores groups and reminders otherwise. Telegram's runtime is an App Store
artifact package from `thisiscortex/cortex-messenger-runtime` (App API 1.15+);
its Start requires the installed receipt. Install does not connect or enable
auto-reply. Old installed flags need Install/Repair, so the App Store card
offers Get for them and the sidebar row shows the start error. Update, Repair and Uninstall stop the sidecar and wait for its
process group before touching its runtime. Ordinary uninstall disables providers
and preserves login/persona/workspaces; explicit Unlink removes login. Both
sidecars send keyed session mapping updates to Core so concurrent replies do
not overwrite each other's contact history.

## 22. Telegram auto-reply

The optional Telegram add-on links the owner's own Telegram account by QR code
— the same flow as linking a desktop client — and lets Claude or Codex answer
incoming **direct messages**. Group and channel messages
are ignored and logged; there is deliberately no Telegram equivalent of the
WhatsApp Accountant, so nothing here touches groups, receipts, or money.

Telegram refuses any MTProto connection without an application api_id/api_hash.
Cortex ships no shared pair: the owner registers their own at my.telegram.org
and enters it in the Telegram settings dialog, so a restriction Telegram places
on one user's application never affects anyone else. The pair is stored
owner-only outside `settings.json`, and api_hash is write-only — no route ever
returns it.

Starting without credentials is refused with a message rather than a process
that dies. An account with two-step verification reaches a `password` state and
the sidebar prompts for the cloud password, which is handed straight to the
local process over its private channel and never persisted or logged. A stored
login reconnects without a new QR code.

Exactly one auto-reply provider is enabled at a time, configured separately from
WhatsApp's, so each messenger can run a different provider or none. Contacts are
keyed `telegram:<userId>` in the shared session map, and Claude/Codex run from a
dedicated `telegram-autoreply` cwd. The persona is `settings.telegramSystemPrompt`
and reaches Codex through that directory's `AGENTS.md`, the same way WhatsApp's
does.

Uninstalling the add-on stops the sidecar and clears its providers: the panel
disappears, so leaving it running would keep answering as the user's account
with no visible way to stop it. The stored login is kept for a reinstall;
**Unlink** in the settings dialog forgets it.

WhatsApp and Telegram share one **Auto-reply** card in the sidebar and one
**Auto-reply** session tab, while keeping independent lifecycles, providers, and
logs. The card collapses; its header names whichever messengers are connected.

**Who gets a reply.** By default each bot answers everyone. In the WhatsApp panel
and the Telegram settings, **Auto-reply to → Only these numbers** limits replies
to an allowlist (WhatsApp numbers with country code, or Telegram `+phone`,
`@username`, `id:<n>`); an empty list answers nobody. The **Do not auto-reply to**
list still wins. Both are re-read on every message, so no restart is needed.
Examples in the UI use numbers of several countries (US, UK, Vietnam), not a
single one. The Telegram worker needs the add-on update in
`scripts/telegram-autoreply/worker-update/` to honour the allowlist.

### Sidecars cannot outlive the app

Both messenger sidecars run detached, in their own process group, so a crashing
Next server cannot strand the Chromium or MTProto child that holds the login.
Three layers stop that isolation from producing a sidecar that keeps replying
after the app is gone — each covers a case the others cannot:

- the sidecar stops itself once orphaned, on IPC disconnect or a POSIX
  re-parent to PID 1. This is the only layer that survives a SIGKILL of the
  app. It is armed only for a manager-started sidecar, so a hand run from
  `start-bot.command` is unaffected;
- the manager kills the process group as the server process exits;
- a pid file lets the next app start find and stop a survivor. It is reaped
  rather than adopted, because the manager's IPC channel cannot be re-attached
  and an adopted sidecar could be neither stopped nor handed a password. A pid
  is signalled only after its command line is confirmed to be the recorded
  script, so a stale pid file cannot kill an unrelated process.

### Cortex Reflex workspace

In the Cortex Reflex section, **Set up workspace** asks for a name (and a
provider when more than one is on) and a required parent folder through the native picker (no default; Create stays disabled until one is chosen) and creates `reflex-<name>` in
the chosen folder as a project named `reflex <name>` with three sessions, titled and iconed in the
sidebar (accent-coloured, 15 px, at the right edge of the row): **Settings** (gear), **Stimulus** (bolt) and **Action** (activity). The
Stimulus and Action sessions start first, each with one short priming turn; the
Settings session then starts with a prompt carrying both session ids, the folder
and the `cortex_reflex_*` tools. It interviews the user one question at a time
(what wakes the Action session, what it should do, and how it fires: a Cortex
schedule attached to the Stimulus session, launchd on macOS, Task Scheduler on
Windows, cron/systemd on Linux, or an outside caller), shows a plan for
confirmation, then applies it. The Stimulus session is "updated" through
`STIMULUS.md` in the workspace folder, which Cortex creates with a
not-configured template and which Stimulus reads whenever it is woken; the
Settings session rewrites it with the conditions and the exact webhook `curl`.
A native scheduled task is bound to the session that creates it, so the Settings
session creates the schedule for Stimulus with the `cortex_reflex_schedule_status`
and `cortex_reflex_schedule_set` Cortex MCP tools, which write the same task
record the Electron scheduler runs. Only Stimulus sessions of workspaces can be
targeted, at most 10 schedules are kept, a MINUTELY rule needs INTERVAL of 5 or
more (each fire is a real turn), and every change shows an approval card. A scheduled Codex turn runs sandboxed without network and cannot be approved, so the webhook `curl` needs the Stimulus session at Full access, which the tool's `fullAccess` option sets after the user approves it. Settings
asks before turning Reflex on, sending a test or creating a system job. The links are Cortex display state (`reflex-workspaces.json`) saved only
when all three sessions exist; a failure leaves ordinary sessions and no icons.
Creating a workspace uses one short turn on each of three sessions of the chosen
provider.

### Agent setup of messengers (Cortex MCP)

An agent can configure and operate WhatsApp auto-reply, Telegram auto-reply,
Cortex Reflex and the Accountant on the user's request through the
`messenger-tools` guide and the `whatsapp_*`, `telegram_*`, `cortex_reflex_*` and
`accountant_*` Cortex MCP tools: read status and the next missing step, start or
stop, choose signed-in providers and system prompts, store the owner's Telegram
`api_id`/`api_hash` (from my.telegram.org), manage Accountant companies, Google
Sheets/Drive sync and instructions. Risky changes show an approval card; QR
scans, the Telegram two-step password and provider sign-in stay with the user in
the Cortex panels. An agent can also message people on the owner's request (`whatsapp_send_message`, `telegram_send_message`: up to five recipients, exact numbers and text on one approval card, per-recipient results, replies answered by auto-reply with a note of what was sent) and choose **who each bot answers** (`*_reply_scope_set`: everyone by default, or only an allowlist), manage each bot's **reply limit** (`*_reply_limit_set`: at most N replies per person in M minutes) and each bot's **Do not auto-reply** list (`*_blacklist_set`), which is also editable in the WhatsApp panel and the Telegram settings. The Telegram worker lives in the add-on package: `scripts/telegram-autoreply/worker-update/` holds the update to apply to its source repository, and until an add-on release includes it, Telegram sending and its list are not active. All of this works per WhatsApp account, and an agent can manage accounts, contacts' own personas and conversations, and set up several Accountant companies at once with a dry-run plan and a single approval card (`accountant_setup_apply`). Cortex Reflex can also be tested end to end by an agent: turn it on, create or pick a session, send a real trigger through the hosted webhook and follow it to `done` or `failed`. See `docs/INTERFACES.md` (“Messenger MCP tools”).

## 23. Cortex Reflex

Cortex Reflex was previously named Remote Resume. Only the product name changed:
settings keys (`resumeSubscriber*`), `/api/subscriber`, the sidecar header
`x-cortex-notification-owner: remote-resume`, the `cortex.view.remote-resume-visible`
view-toggle key, the `remoteResume` menu/i18n keys, the `subscriber/` worker and
`verify:remote-resume` keep their original names so saved preferences and
already-installed sidecars keep working.

Cortex Reflex registers account email/provider information with the Cortex
service and runs a local Socket.IO subscriber. When `session:resume` arrives it:

- validates session/message/provider;
- serializes requests per session;
- locates the provider transcript and cwd;
- confirms that provider is enabled for Cortex Reflex;
- resumes Claude by CLI, or Codex/Local through Cortex HTTP; and
- logs start/done/failure events for renderer notifications.

Codex resumes through the normal Cortex session route/app-server, using
`permissionMode: default`, rather than launching `codex exec resume`. This keeps
paginated threads and warm writer ownership on the same supported path as
interactive turns. HTTP resumes require a terminal NDJSON `done` event; an
error or incomplete stream is logged as failure.

The worker is protected from orphaning like the messenger sidecars: the manager
records `.subscriber-sidecar.json`, kills the worker when the app exits and reaps
a leftover one at the next start; before spawning it also stops a stale worker
named by the per-account lock (`resume-subscriber-<email>.pid`) after proving by
command line that it runs `subscriber/index.js`; and the worker exits on its own
once its parent is gone. A worker that dies within 5 seconds of spawning sets
`lastError` instead of being restarted on every poll.

Current Cortex Reflex providers are Claude, Codex, and Local. Antigravity,
Grok, and Kimi are excluded. A single-instance lock is scoped by account email.

The sidebar can also generate a copyable manual webhook `curl`. The user picks
an active local Claude/Codex/Local session, and Cortex fills the hosted URL,
account email, provider, session ID, event ID, message, and bundled
`x-webhook-secret` header. That header is a client-shipped integration constant,
not a private per-user credential; do not treat it as the sole authorization
boundary when changing the hosted service.

### Account discovery and hosted registration

Once per app open, Cortex attempts to resolve the signed-in Claude and Codex
account emails for display in the Cortex Reflex UI. It also best-effort registers
each resolved `{ email, provider }` with the hosted
`/api/resume-subscribe` service. This startup registration happens independently
of whether Cortex Reflex is enabled; a network failure is ignored so local app
startup remains usable. Startup never opens macOS Keychain for Claude: it uses
the bounded cached email or an already-valid decrypted-cookie cache and leaves
Claude unresolved until an explicit Claude/Cortex Reflex action when neither is
available. `DATA_AND_STATE.md` documents the egress, cache, and override.

### Send feedback

Every local CLI session's header **More** menu has **Send feedback**. The
dialog takes a description (≤5,000 chars) and, unless the user unticks
**Include this session's transcript**, attaches the session's full Markdown
transcript (the same document as the session export, tail-clamped to 450,000
characters). The local server builds the transcript and posts
`{ description, transcript?, app, appVersion, platform, sessionId }` to the
hosted `https://www.thisiscortex.com/api/feedback` (override with
`CORTEX_FEEDBACK_URL` or `SHOP_WEBSITE_URL`), which posts the report to the
team's Slack channel and the transcript as a `.txt` file in its thread. The
hosted route rate-limits to 5 reports a minute per IP. If the message is posted
but the attachment fails, the dialog says the transcript was not attached
rather than asking the user to resend.

### Claude Remote Control

Two ways to reach this computer from claude.ai/code and the Claude mobile app,
both run by the Claude Code CLI with the user's own claude.ai login (no Cortex
backend):

**Per-session switch (like Claude Desktop).** The Remote Control button in a
Claude session's header (`components/claude-remote-control/RemoteControlSessionButton.tsx`)
opens a switch. On, `lib/claude-remote-control/session-manager.ts` resumes that
session in an interactive CLI, `claude --resume <id> --remote-control <title>`,
in a pty in the session's folder. The CLI mirrors the session with its history to
claude.ai/code (`/remote-control is active · … claude.ai/code/session_…`) and runs
turns sent from there on this machine; Cortex shows them through its normal
external-transcript observation. While on, that one process owns the session: a
message typed in Cortex is pasted into it (bracketed paste, then Enter) by the
existing-session turn route instead of starting a `claude -p --resume` turn, so the
transcript never has two writers. For the same reason the start route
(`app/api/claude-remote-control/session/route.ts`) refuses with 409
`session_owned_elsewhere` while a Cortex turn runs in the session or another live
Claude Code process holds it — Claude Desktop, a terminal `claude`, or a session the
folder server spawned — read from the CLI's `~/.claude/sessions/<pid>.json`
registry (`lib/claude-remote-control/session-owner.ts`). The switch is independent
of the folder server: it needs neither its toggle nor its folder, and the folder
server's spawn and permission settings do not apply to it. Tool approvals for those turns are answered on
claude.ai. In a folder Claude Code has not trusted yet, the TUI first shows
an arrow-key trust menu (cursor on "No, exit" by default); Cortex shows it as
*Needs confirmation* and Yes sends Down + Enter. The popover's log shows the
CLI screen while connecting, for diagnosis. Nothing is persisted or restarted — the switch is off after an app
restart or a CLI exit, as in Claude Desktop — and the pty hangs the CLI up if the
server dies. Other Cortex automation that starts its own Claude turns (voice,
goals, error-fix) is not routed through it yet.

**Folder server (Settings).** Settings → Remote control → **Claude Remote Control** makes this computer reachable from
claude.ai/code and the Claude mobile app, the way Claude Desktop is. Cortex adds
no backend: it supervises the Claude Code CLI's own server mode,
`claude remote-control --spawn <same-dir|worktree> --permission-mode <mode>`,
which registers the machine as an environment on the user's claude.ai account
(the environments bridge Claude Desktop also uses: register, poll for work,
stream session events over HTTPS). Sessions started from the web run here as
ordinary Claude Code sessions under `~/.claude/projects`, so Cortex lists them
like any other local Claude session.

- **Requirements.** Claude Code CLI signed in with a claude.ai subscription
  (`claude auth login`); API-key logins are refused by the CLI. Windows is not
  verified.
- **Process.** `lib/claude-remote-control/manager.ts` runs the CLI in a pty (it
  exits silently without a terminal) in the chosen folder. Turning the toggle
  off sends Ctrl+C so the CLI deregisters, then escalates to SIGTERM/SIGKILL of
  the process group. The pty closing on server exit hangs the CLI up; exit
  cleanup and `.claude-remote-control.pid` reaping cover the rest, as for the
  messenger sidecars.
- **Questions are the user's.** First-run consent ("Enable Remote Control?
  (y/n)") and folder trust ("Trust <dir>? [y/N]") surface as *Needs
  confirmation* with the CLI's own text and Yes/No buttons; Cortex never answers
  them itself. Answering No is final: the CLI exits, Cortex turns the toggle
  off and explains, instead of restarting into the same question. `--spawn` is
  always passed so the CLI never stops at its spawn-mode question.
- **Lifecycle.** The enabled flag persists in `claude-remote-control.json` and is
  honoured at server boot (`instrumentation.ts`). An unexpected exit restarts
  with backoff (5 s doubling to 5 min, reset once Ready); login, subscription,
  missing-CLI, missing-folder and pty errors stop instead and are explained.
  Changing folder, spawn mode or permission mode restarts the server.
- **Permission modes offered:** Ask (`default`), Accept edits, Plan.
  `bypassPermissions`, `dontAsk` and `auto` are deliberately not offered for
  sessions driven from another device.
- **Not covered:** the claude.ai *chat* "device" picker (Claude Desktop's
  computer/files connection). That uses Claude Desktop's signed device identity
  and cannot be reproduced by Cortex.

Verification: `bun run verify:claude-remote-control` (parser on recorded CLI
strings, config normalization, and the manager end to end in a real pty against
`scripts/claude-remote-control/fake-claude.mjs`). The live registration is a
manual check: enable it, confirm the status reaches *Connected*, and see the
machine listed under "Choose environment" on claude.ai/code.

### Codex Remote Control

Settings → Remote control → **Codex Remote Control** lets the ChatGPT app (iOS/Android)
pair with this computer and open, continue and approve every local Codex
session from the phone. Cortex adds no backend: it drives the Codex CLI's own
app-server daemon with remote control enabled, on the user's ChatGPT login.
Unlike Claude Remote Control this is machine-level, not a per-session switch:
one daemon per `CODEX_HOME` serves every thread, and paired devices see all of
them, with history.

- **Switch.** On runs `codex remote-control start --json`; off runs
  `codex app-server daemon disable-remote-control` (the daemon keeps running
  for other local clients). The daemon's own
  `~/.codex/app-server-daemon/settings.json` (`remoteControlEnabled`) is the
  source of truth, so the CLI, the ChatGPT desktop app and Cortex agree, and it
  survives restarts. `lib/codex-remote-control/manager.ts` reads status, paired
  devices and pairing over the daemon's control socket
  (`~/.codex/app-server-control/app-server-control.sock`, WebSocket frames,
  `experimentalApi` required for `remoteControl/*`).
- **Pairing.** *Pair a phone* calls `remoteControl/pairing/start` and shows only
  the short manual code (`XXXX-XXXX`, about 10 minutes) with a countdown; the
  full pairing code stays in server memory to poll `remoteControl/pairing/status`
  and is dropped once claimed or expired. Neither is logged or persisted. Paired
  devices are listed from `remoteControl/client/list` and can be removed
  (`remoteControl/client/revoke`).
- **One writer per thread.** The ChatGPT app loads every thread it opens on the
  daemon and keeps it loaded; a loaded thread holds the daemon's rollout writer,
  so a separately spawned app-server can no longer resume it (`thread … already
  has an active writer`). While Remote Control is on, Codex turns, compaction,
  goal and rename operations on a thread the daemon has loaded therefore run on
  a daemon connection (`daemonClientForThread` in
  `lib/engines/codex-app-server.ts`); everything else keeps its own spawned
  app-server. Turns sent from the phone appear in Cortex through the existing
  rollout live-following.
- **Daemon-routed turns.** They reuse the same JSON-RPC, approval and steering
  handling. Stop and timeout send `turn/interrupt`, because closing the
  connection does not stop a daemon turn (the daemon even recovers in-flight
  turns after a restart). Quitting Cortex does the same: `before-quit` calls
  the private `POST /api/host/quit` (`ELECTRON_HOST_QUIT_TOKEN`, Electron main
  and the server only), which stops every daemon turn through the Stop path
  (`interruptDaemonTurnsForShutdown`), bounded so quitting never hangs. A
  force-killed Cortex cannot do this, and its daemon turn keeps running. Codex drops the message that was still streaming
  from the rollout, although the phone keeps showing it, so Cortex adds that
  partial reply back as an assistant message (see PROVIDERS.md, Turn execution). An approval answered on the phone first arrives as
  `serverRequest/resolved`; Cortex withdraws its card and sends no stale reply.
  Cortex's per-spawn app MCP servers and env are not attached to these turns,
  since the daemon's threads run with its own configuration; isolated Codex
  homes (Meta, Local) and ChatGPT Web model routing never use the daemon.
- **Updates.** The daemon updates itself (auto-update on by default) and
  restarts, dropping every connection; an in-flight Cortex turn then ends with a
  connection error while the daemon continues it, visible through
  live-following. The section shows when the daemon and CLI versions differ.

Verification: `bun run verify:codex-remote-control` (manager and the engine's
daemon route end to end in Node against a fake daemon socket and
`scripts/codex-remote-control/fake-codex.mjs`). The live check: enable it,
confirm *Connected*, pair the ChatGPT app with the code, open an existing Codex
session on the phone, then send from Cortex and approve on the phone.

## 24. App Store and add-ons

The four pre-manifest products Cortex Builder, Dopamine Trading, Crucix and
Call Assistant do not treat `settings.installedProducts` as installation proof.
Their card, initial renderer state, App Store lifecycle tools and feature gates
require the flag plus product-owned evidence respectively: a prepared Builder
workspace, the complete Dopamine runtime and install record, the pinned Crucix
runtime, or the Call Assistant guard/setup receipt. A stale flag therefore
renders **Get**, stays out of **My apps**, exposes no Builder MCP and grants no
calling capability; reinstalling recreates the missing evidence.

Packaged Cortex carries one architecture-specific official Node.js 24.22.2
distribution for manifest App Store products. Preflight, install adapters,
`npm-pin`, managed Node services, contributed MCP servers and before-remove
scripts use that exact Node/npm/npx toolchain instead of a GUI launch's shell
`PATH`. Development without the packaged runtime retains the system-Node path.
The runtime is verified by pinned archive SHA-256 before packaging and by a
signed resource manifest before first use; a missing or changed runtime asks the
user to update/reinstall the desktop app rather than install developer tooling.
Provider CLIs, the terminal and non-App-Store features do not inherit this
selection. Windows installers launch npm/npx through the selected Node CLI with literal arguments.

Installed App Store cards and their details show **Size**, measured as the
recursive total of regular files inside that app's `appstore/<id>` folder.
Symbolic links are skipped; folders outside that app directory are not counted.
The scanner walks directory batches and reads file metadata with bounded
parallelism without traversing symlinked directories. Its result is cached in
owner-only JSON without a time expiry and reused across Cortex restarts; a
changed install-state revision (install, update or repair) invalidates it
immediately. Opening the Store returns that cache without waiting and starts a
single background refresh; an uncached app shows Calculating until the renderer's
bounded poll observes the new value. Large totals remain exact safe integers and
are shown with the appropriate GB, TB or PB unit; unavailable measurements alone
are shown as a dash.

Windows pinned app source checkouts retain LF bytes for integrity checks and reviewed
adapter patches. Crucix and OpenMontage use native Windows setup commands;
OpenMontage still requires Python 3.10+ and Node/npm. Chrome DevTools MCP waits
for its isolated browser probe to exit before activating the runtime. Builder
preserves Windows runtime environment fields and rejects an incomplete `.git`
directory as a usable checkout. Use the source project's pinned Bun version.
These host fixes do not add Windows artifacts to apps whose releases support
only macOS/Linux, or remove account and hosted-download requirements. CRM
rejects Windows before entering its macOS runtime cleanup.
These compatibility changes are gated to Windows. macOS retains its current
installer commands, Git line-ending policy, replacement cleanup, service
shutdown, Chrome probe completion and AI Trader label behavior. Callbot is
excluded from this installation repair.

Private-package downloads on macOS, Windows and Linux handle GitHub's permanent
repository-transfer redirect for the same signed release asset. The token is
retained only for a first 301/308 hop from the named GitHub API asset to the
same asset under its numeric repository ID, and is removed before the release
storage host. Nested private artifacts accept that exact canonical numeric
repository URL only when the hosted credential reports the matching repository
ID. This repairs transferred-repository packages such as I Have ADHD and the
GPT x Codex launcher without broadening credentials to another asset host.

AI Trader's Windows native UI resolves each exchange field's associated label before
relabeling it. This prevents repeated DOM mutations from keeping the Windows
login screen on Loading. Account login and trading remain separate setup steps.

Agents can manage the Store through six first-party `cortex` MCP tools:
`appstore_list`, `appstore_status`, `appstore_install`, `appstore_update`,
`appstore_uninstall`, and `appstore_repair`. Discovery returns exact app IDs,
installation state and each product's supported actions. Mutations require an
active host-authorized turn and a one-shot approval, including Full mode, then
use the same entitlement checks and installers as the Store. A returned
operation ID means queued, not installed; status distinguishes approval pending,
running, succeeded, failed, and unknown. Update and repair retain their actual
action; update requires an installed receipt both before approval and when the
installer is admitted. An unsupported update is never replaced with install.

Manifest and legacy script apps use the existing lifecycle route. Flag add-ons
support install/uninstall; Builder also prepares or repairs its source workspace.
AI Trader install/uninstall reuse its native disclosures and cleanup; updating
that bundled app is part of updating Cortex, not a separate app action. Install
does not enable unrelated automation, select newly installed tools in an already
running provider, or restart Cortex. Call Assistant's restart requirement is
reported to the user. Uninstall retains each product's existing data policy,
which may delete managed data. Lost or malformed responses remain unverified and block an
automatic duplicate mutation. MCP results exclude installer logs, credentials,
private filesystem paths and service tokens.

The same entitlement also gates the whole app: `CortexAccessGate` (mounted in
`ModalsContainer`) shows a non-dismissible "Unlock your Cortex." overlay: a lock
mark, headline and two side-by-side plan cards (stacked below 680 px) — **Cortex
Pass** ("For everyone", $9/month, 7-day free trial CTA) and **Builder Pass**
("For creators", $99/month, "Become a Builder" CTA, "Best value" badge; it
includes Cortex Pass) — each card has its own compact Restore purchase link that looks for that plan's pass only (Builder's requires a Builder license) — then a "Secure checkout · Cancel anytime" footer. The App Store itself (install/open, its "Pro" status) needs the **Builder Pass**; a Cortex Pass only opens Cortex. Buying, checking and restoring it use the shared checkout dialog, and a successful purchase or check shows a congratulation popup. The server folds both into
`getAppStoreSubscriptionStatus`: an active Builder Pass counts as Cortex access
everywhere that status is read (the gate, App Store install/open, private app
source download, which then sends the Builder key with `productType: "builder"`).
Checkout runs **inside a dialog of its own** (`PassCheckoutDialog`: an embedded
`InternalBrowser` on a separate browser workspace, not the app's browser pane, so
the app behind it is never usable for free): Cortex Pass via
`/api/appstore/subscription` receipt redemption, Builder Pass via
`/api/builder/pass` `{action:"checkout"|"receipt"}` (the pass route works before
Cortex Builder is installed), Restore via the purchase-restore capture. There is
no license-key entry: a purchase is redeemed from its receipt. The access gate and
every Builder Pass entry use that one dialog. The overlay re-checks on focus, every
five minutes and when a pass changes, and fails open (no overlay) when the service
is unreachable or checkout is not configured. Builder Pass is a separate Whop
product (hosted `BUILDER_PASS_PRODUCT_ID`/`_ROUTE`, optional `BUILDER_PASS_PLAN_ID`).
Its entries: the project bar's **Activate Pass** (opens the checkout dialog through
`BuilderPassHost`) and opening Cortex Builder, which needs an active pass —
`openBuilderWithPass` shows a "Builder Pass required" offer instead when the service
says there is none (an unreachable service lets the studio open). Inside Cortex
Builder itself nothing is locked or labelled; publishing is still refused
server-side without a pass. Redeeming a Builder Pass receipt also stops a Cortex Pass this Mac holds from
renewing (`stopCortexPassRenewalForBuilderPass` → hosted `cancel_cortex_renewal`, which
calls Whop `POST /memberships/{id}/cancel` with `cancel_at_period_end: true`): access
on the Cortex Pass runs to the end of the period already paid, nothing is refunded,
and a failure here never undoes the purchase. The hosted action refuses unless the
Builder key is an active Builder Pass membership, the Cortex key a Cortex Pass
membership, and (when Whop names the member on both) they are the same person. The
hosted Whop API key needs the `membership:cancel` (or `member:manage`) scope.
Keys are verified by `POST /api/builder-pass` against
the membership; they are case-sensitive Whop license ids.

**Settings › License** (`components/settings/license/`) lists the Cortex Pass / W3I Access and the Builder Pass / W3I Builder Pass with status, masked key and a confirmed **Remove** (local only, no Whop cancellation), plus one **Add a license key** box. A key is offered to the Cortex Pass, then the Builder Pass (`redeemPassLicense`), so the user never picks the right field; an expired or canceled membership is reported as inactive, never as success. The same `LicenseKeyForm` is on the access gate ("Have a license key? Enter it") and, as a fallback strip, inside the Restore purchase dialog. While a restore waits, the renderer re-reads the Whop page every 2.5 s and the native capture scrolls the license panel to load more rows. Every gate re-reads through `BUILDER_PASS_CHANGED_EVENT`/`PASS_REMOVED_EVENT`.

Every App Store drawer open performs a fresh hosted check of the saved Whop
software license before cached active state is shown or reused by a renderer
Install/Open action. A rejected, inactive, expired, or wrong-product key locks
the Store and surfaces the hosted reason; a temporarily unavailable check also
stays locked rather than letting the renderer cache grant access. Purchase
receipt redemption and browser-based purchase recovery both save the license
only through the local backend, and the next Store open revalidates that saved
key.

Opening an Internal Browser page from the App Store closes the drawer as
navigation starts. Slow or timed-out navigation therefore cannot leave the
Store overlay covering the webview.

Manifest API 1.4 adds an optional before-removal cleanup step for apps that
install native files outside their app root. Uninstall and replacement await
cleanup; failures retain files/receipts and report an error instead of claiming
success. Native skill caches are invalidated after lifecycle operations.
The `cortex-app-impeccable` wrapper is published as v0.1.0 in the signed hosted
registry and requires App API 1.4 (older clients reject it). It fetches pinned
upstream source, builds and stages the original
Claude/Codex package, and installs skills/agents with ownership receipts. It
contributes no custom MCP/catalog and does not enable project hooks. Independent
project hook/live setup is not owned by that receipt.

Manifest apps declaring `llm:invoke` can use Cortex's configured provider
through the App API 1.4 AG-UI host bridge without their own LLM API keys.
Claude, Codex, Grok, Muse and Antigravity have isolated app-inference adapters;
Local and Kimi fail explicitly. Installed HTML miniapps call the exact same
gateway through their Electron IPC adapter. Their managed MCP services start before a Cortex turn, so
the user need not open an app first. App tools still enforce their own data,
account and action requirements.

Manifest apps may also declare App API 1.9 local models. Required declarations
are verified and shared from the machine-wide Hugging Face, Ollama or
Cortex-owned loose-model stores before the app starts; optional declarations
can be ensured later through the app's permission-scoped private host socket.
Both kinds become ledger usage claims only after the install qualifies, so an
optional model already on disk is not mislabeled unclaimed. Apps receive store
pointers and can lease the shared loopback Ollama, but cannot request arbitrary
download URLs. Removing or updating an app only reconciles its model ledger
claims and leases—model files remain until the user confirms a delete in the
Models panel.

Manifest API 1.9 adds `browser:background` for read-only App Store MCPs that
need Cortex's signed-in Internal Browser session without controlling the user's
visible tab. The app receives only the ordinary host socket method
`browser.background`; Cortex owns an app/session-keyed hidden page and returns
bounded page text and links for `navigate` or `read`. Cookies, raw headers,
debugger access and the Electron bridge URL never enter the app process.
`release` closes one app page, and uninstall/update releases every page owned by
that app while preserving shared browser cookies and user tabs. The permission
does not authorize clicks, form submission, arbitrary JavaScript or challenge
bypass.

API 1.10 separately grants `browser:interact` to apps that need to open a public
disclosure button on their own background page. The host checks the exact URL
and button label, rejects ambiguous/disabled/form buttons, and returns a fresh
document without focusing the user tab. Existing read-only grants cannot click.

API 1.11 adds the site bridge (`browser:site-bridge`) for apps that must act
inside a site the user is already signed into. The app declares one HTTPS origin
and one page script shipped in its signed package; Cortex runs only that script
in the user's own Internal Browser tab for that origin, which stays visible, and
the app can pass only an operation name and JSON arguments. The store card shows
the permission before install. The W3I-only fomo add-on provides trading and
thesis research on fomo.family.

Cortex Design 0.1.1 is an external, app-owned native design studio in
[thisiscortex/cortex-design](https://github.com/thisiscortex/cortex-design).
It uses the existing manifest window and AG-UI bridge for complete HTML/CSS
pages, exact-component alternatives with toggle previews, sidebar chat,
local revisions/undo, static source redraw, export and MCP. The English UI
shows app execution activity; model/reasoning selection and provider thinking
are not exposed by this bridge. Its runtime and verification belong entirely
to the app repository. The hosted listing/download is prepared in thisiscortex
and remains pending the maintainer's registry signature; local install and
live inference evidence do not imply production availability.

The external Vibe-Trading manifest package is tracked in
[APPSTORE_FINANCE_APPS.md](APPSTORE_FINANCE_APPS.md), including its verification
and publication status. Install authority comes from the signed hosted registry.

The Vibe package adds Hyperliquid mainnet spot, perpetual, HIP-3 and prediction
markets through its ordinary connector UI/API. Standard, unified and portfolio
margin accounts retain their distinct balance semantics, and trading mandates
bind a verified asset-owning address. Cortex supplies inference and MCP app
control; financial authorization and secret entry retain their user-facing
gates. See the finance integration document for verification limits.

The Store is a full-width storefront (same layout for Cortex and W3I): a header
with search and the Pro status pill, Discover / My apps / Updates tabs, a
category filter, a sort control (default order, or installed size largest or
smallest first; apps with no measured size stay last), and a grid of cards. On Cortex a pass row (All apps / Cortex Pass / Builder Collection / Creator apps) filters by bundle; each bundled card carries a pass badge and an entitlement line, the header pill shows Builder Pass or Cortex Pass state, and Creator apps is an empty "coming soon" state until user-submitted apps are published. The pass tiers (`lib/appstore-pass-tier.ts`) also drive the install gate: Cortex-Pass apps install with Cortex access (Cortex Pass or Builder Pass) via `lib/appstore-entitlement.ts`; every other app still needs the Builder Pass. Each card shows a screenshot, icon, name,
a short description and one primary action: **Get** for an uninstalled product,
**Open** once installed (or **Manage** when the product has nothing to open),
**Update** when a newer version is out, and a disabled **Soon** or
needs-newer-Cortex state. Clicking the screenshot opens a details popup with the
long description, highlights, things to know, category/type/status/version and
every management control the card used to carry (configure, repair, uninstall,
install progress and errors). The popup yields to the paywall and configuration
dialogs, and a failed operation reopens its product's popup so the error is
visible.
On the Web3Intelligence build the toolbar also carries a **Web3 / Apps** switch:
Web3 holds the listings reserved for the product identity (`products: ["w3i"]`)
plus the legacy W3I set, and Apps holds everything else. Its category filter
lists only the categories present in the active section. Listings may carry `category`, `shortDescription`, `details`
(`about`, `highlights`, `notes`) and `preview_url`; a listing without them still
renders from `tagline`/`description` and a generic window preview.

The Store fetches most display listings from the marketing service. Each
request attempt is limited to five seconds and transient network, 408, 429 and
5xx failures are retried at most twice before the Store falls back to bundled
listings and exposes its existing Retry action. Products that ship inside
Cortex also have bundled listing metadata, so they remain available when that
service is down. Products may be in-app flags,
script-installed apps/add-ons, or allowlisted native Electron app plugins.
The **Unlock App Store** checkout handoff keeps the Store visible only while the
hosted checkout URL is created. Once that URL is dispatched, Cortex immediately
reveals the Internal Browser and dismisses the Store without waiting for DNS,
redirects, scripts, or the Whop document to finish loading. A later page-load
failure remains visible in the browser instead of reopening the Store; only a
synchronous failure to dispatch the browser command preserves the Store and
restores the prior browser visibility.
Both the offer and payment-popup buttons reach `handoffAppStoreCheckout`
through the workspace coordinator. Its verifier checks that live wiring as
well as delayed and failed navigation, so a passing unused helper cannot hide
a checkout regression. In desktop development the browser destination belongs
to the exact Next/Electron launch, including when Cortex and W3I run together.
The listing is split into two primary tabs, with **Web3** first and selected by
default. **Web3** contains Web3 Accountant, W3I Hedge Fund, W3I Auction, and W3I One Tap Sell
(Web3Intelligence Earning Dashboard is a free W3I core feature outside the Store); **Apps** contains the normal catalog. Search and the secondary
status/type filters operate within the selected tab, so a Web3 product never
appears in both sections.
After a successful card operation, the Store reconciles both the legacy
settings flags and the manifest package's disk-backed install snapshot before
clearing progress, so install and uninstall state updates without a manual card
refresh.

Manifest-driven products use the signed App Store package registry. A registry
entry pins the app repository, immutable version, manifest hash, archive byte
count/hash, and redirect hosts; Cortex verifies the Ed25519 registry signature
and every pinned byte before extracting an archive that contains only bounded
regular files/directories. A gated `CORTEX_APP_SOURCE_<ID>` absolute checkout
remains the development-only override, while an already installed package is
started from verified local state without a registry network dependency.
An optional listing `minCortexApi` floor lets an uninstalled app display
**Requires a newer W3I** instead of Install when this host lacks the required
App API. The notice uses the active product name; installed apps retain their
Uninstall action. Malformed floors are ignored, and the signed package's
`cortexApiRange` remains the install authority.
The `package-only` strategy covers add-ons whose signed wrapper archive already
contains their complete reviewed runtime: it performs no second clone, package
manager, or artifact download, while an optional no-host-token adapter may
validate those staged files before activation.
Manifest API 1.3 also makes Open, Settings, managed services, MCP contributions
and completed-turn subscriptions data-driven. Installed apps with declared
window/Settings surfaces receive generic card actions and isolated Electron
windows; Cortex no longer carries product-specific window, config, lifecycle or
provider-MCP wiring for GitNexus.
API 1.17 adds opt-in host-owned managed-service ports: each local checkout or
registry app gets a stable block from its product-specific Store range, while
older manifests keep their declared absolute range.

Replacement has same-process package rollback. Cortex stops the installed
package's recorded services and retains its tree in a backup while checking
the target strategy, adapter and health. A caught failure attempts to restore
and restart the prior package; a failed rollback is reported separately.
Uninstall and replacement use the installed manifest/receipt service inventory.
Replacement writes an atomic install journal before each destructive phase.
Startup reconciles an interrupted journal, removes a partial Compose project,
restores the previous package, and restores overwritten materialized files from
an owner-only backup before allowing another operation. A committed journal is
safe to clean up after a process restart.

Installed-app capability guides are also returned by `/api/skills` with
`source: "app"`, so a guide that already supports a leading `/name` is visible
in the composer without being copied into Claude or Codex skill directories.
The Anthropic Skills add-on uses one router plus a read-only catalog MCP for 14
per-skill Apache-2.0 workflows; the restricted document skills and unlicensed
`doc-coauthoring` are absent. The Matt Pocock Skills add-on exposes all 37 MIT
skill directories through the same bounded pattern, marking the 12 entries
outside its upstream plugin surface experimental and preserving user-only
invocation metadata. The Marketing Skills add-on serves 50 MIT marketing
playbooks through the same four tools, and differs in where they come from: it
is `git-pin`, so nothing is redistributed and the skills are fetched at install
from one verified commit. Because that clone also brings down CI fixtures and
repository tooling, the index its install adapter builds is the read boundary —
only the skills, their references, and the shared `tools/` notes are reachable,
and everything else in the checkout is refused. Upstream CLI helper scripts are
served as text and never executed by the app.

Chrome DevTools MCP is a bundled, script-installed add-on rather than a
manifest-registry package. Install runs `npm ci` with scripts and optional
dependencies disabled against the exact `chrome-devtools-mcp@1.8.0` lock and
integrity after requiring an upstream-supported Node runtime and a standard Google Chrome Stable
install, verifies the installed version and a real isolated `list_pages` smoke,
then atomically records a managed runtime receipt. Its source wrapper ships
with W3I while the versioned runtime lives below `CORTEX_DATA_DIR` and is
excluded from packaged source. Installation does not start a persistent Chrome;
a local-provider tool call starts a separate isolated browser. There is no Open
window because W3I Browser remains the visible persistent browser.

### OpenBot

The installed OpenBot app can register W3I as a `remote_ag_ui` coworker.
OpenBot owns and resends the coworker thread; W3I authenticates the request
with the installer-managed token, runs the currently selected local engine in a
dedicated sandboxed cwd with provider-native browser access disabled, and
returns AG-UI lifecycle, text, frontend-tool-request, finish, or stable error
events. The external surface executes only tools it offered for that run, so a
provider observation is never replayed as a second side effect.

This is a deliberately narrow OpenBot adapter, not a general AG-UI platform,
conversation source, or eighth `EngineKind`. Requests and their message/tool
substructures are byte/count bounded before provider work; malformed and
oversized inputs fail before spending provider quota, while provider failures
are redacted to stable public codes.

### Comp AI CRM

**Comp AI CRM** is a macOS-only script-installed product with id `comp-crm`.
Cortex clones upstream commit `d585dc3b1b3b1cc6d991efebf81311b8538644f2`,
checks every upstream preimage, applies the small manifest-owned overlay, uses
the frozen Bun lockfile, provisions a pinned native embedded Postgres runtime,
deploys migrations, and builds the Next app, Nest API, and Eve agent. The
upstream source and generated database are never vendored into Cortex or its
packaged resources. Install requires Git, Bun 1.3.12 or newer, GitHub/package
registry access, and free default ports 4400/4401/4402/45432; Docker is not
required. Cortex pins Eve's root, builder, and runner sandboxes to the bundled
pure-JavaScript `just-bash` backend, so production startup does not silently
select Docker or require a separately installed microsandbox VM runtime.

The Store card owns OAuth/provider configuration, runtime start/restart/stop,
dedicated desktop-window Open, and a live **Test saved model** probe. Google and
Microsoft sections also provide **Set up automatically** with an action-time
review of the exact external changes. In the official provider console, Cortex
can create or reuse the exact-named Google project/client, enable only Gmail and
Calendar APIs, or register the exact-named single-tenant Microsoft app; it fills
the fixed local Web callback and creates at most one new credential per
confirmed run without deleting existing credentials. Project creation remains
one-shot. The Google OAuth client Create submit may retry at most twice while
the exact name and callback still remain in the enabled live form; secret and
completion detection stop any further submit. Reversible picker/radio/checkbox
actions and route-only navigation use bounded retries plus a rendered
post-condition so a synthetic focus cannot be mistaken for a completed click. Form actions match
each visible label source independently (so duplicated
`innerText`/`textContent` cannot hide an enabled Create button), dispatch the
confirmed submit synchronously, and treat only the exact callback present in
the real redirect input as ready; the Cortex helper overlay cannot satisfy a
form post-condition. When Google's two visually identical **Add URI** controls
place their section headings outside the button wrapper, Cortex selects only
the first Add URI that follows the exact **Authorized redirect URIs** heading.
An unrelated project merely selected in the Google account is never adopted:
the wizard exact-filters the official project list for `Cortex Comp AI CRM`,
waits for repeated settled scans, and reuses the project only when one exact-name
row exposes one unambiguous ID. A missing filter or ambiguous match pauses
instead of creating. Resume may also use the Project ID shown on this run's
exact-named form before Create, or both a fixed-prefix selected ID and the exact
product name rendered by the official console. Every accepted ID must match the fixed
`cortex-comp-ai-crm` prefix. Post-submit URL queries and console navigation
tokens such as `project=organization` are not trusted. The
wizard pauses instead of guessing organization/folder, tenant, admin consent,
ambiguous account choices. OAuth client discovery uses Google's current
`/auth/clients` list: one exact-name row is reused, while multiple exact-name
rows pause for an explicit choice and never fall through to Create. An empty
initial client table receives bounded settle scans before Create is even
considered, because Google mounts its rows asynchronously. For the Cortex-owned local Google project it
prefers an enabled Internal audience and otherwise selects enabled External
testing. For External testing it adds and verifies exactly `ALLOWED_SIGN_IN`
in Google Auth Platform's **Test users** section before treating the captured
credential pair as complete; it does not publish the app or add any other
account. Disabled audience choices are never clicked. It uses the unambiguous
signed-in email for support/developer contact and, as part of the explicitly
confirmed automatic setup, commits Google's contact-email chip with Enter and
acknowledges the User Data Policy before returning to client creation. The
managed Google provider always shows the account chooser, preventing a stale
multi-account `authuser` selection from bypassing the approved Test user. The
CRM product window and its federated login popups share a CRM-only persistent
session; an exact loopback callback returns control to that product window and
closes the popup. If Google or Microsoft continues an approved login with
`target=_blank`, including after phone confirmation, Cortex navigates the
existing CRM login popup instead of opening the default browser or a third
window. **Capture existing** remains available in a separate
CRM-owned setup window and never creates or changes an Internal Browser tab.
Only fixed provider origins and allowlisted client-id/secret fields are watched.
Captured values return to the form as an unsaved draft for review. OAuth fields
can be saved before a live LLM model is selected; opening CRM still requires
OAuth, disclosure, a live model, and its successful probe. The helper
defaults an unconfigured Agent model draft to Codex with GPT-5.6 Terra when
that model is present in Codex's live account catalog; an existing saved model
selection always wins, and an unavailable Terra remains unselected rather than
silently substituting another model. The helper
fills `ALLOWED_SIGN_IN` only when exactly one signed-in account email is visible;
it never infers a whole domain or persists a secret automatically. A changed model
selection is not considered ready until that exact provider/model/reasoning
combination passes the probe. The configuration modal's **Save, test & open**
action persists the reviewed draft, runs that exact live probe when needed, and
starts CRM only after OAuth, disclosure, and model readiness all pass; any
blocker is shown in the modal's always-visible footer rather than inside the
scrolled form or behind it on the Store card. Missing model/disclosure inputs
fail locally before any save, probe, or runtime-start request is made.
Secret values are input-only and normal reads
return only configured/suffix state. The versioned disclosure explains that
CRM content may be sent to the selected signed-in Cortex provider. Eve supports
Claude, Codex, and Grok through Cortex's private OpenAI-compatible bridge; the
CRM model setting is visibly **Managed by Cortex**, and its HMAC-authenticated
encoded model id pins provider, model, reasoning, and context for existing
agent versions.

Installed CRM tools are attached turn-by-turn to all seven local engines. Reads
cover search/contact/company/deal/activity data; writes cover the curated
contact, company, deal, association, activity, stage, and task operations and
use the existing approval registry. There are deliberately no delete, bulk,
mailbox/calendar administration, auth/settings, enrichment, custom-field
schema, or team-agent-builder tools. Contact, company, and deal ownership stays
with a real CRM user; Cortex-authored activities and deal-stage history are
attributed to the `Cortex Agent` service principal. Realtime's durable typed
executor receives the same capability; the speech relay does not. Before CRM
is installed, the same MCP exposes six bounded setup/readiness actions so an
LLM can guide onboarding without receiving purge, secrets, or arbitrary install
authority.

CRM application/API/agent processes exist only while Cortex is running. Closing
the dedicated CRM window does not stop them; reopening focuses or recreates one
singleton window, and Cortex shutdown stops the runtime. **Deactivate** stops the
runtime and clears the installed flag while preserving source, configuration,
secrets, and the native Postgres data directory. **Purge data** is a separate
server action that requires the exact phrase `PURGE COMP AI CRM DATA`, validates
the managed root and database-data subpath, and removes all CRM state. Purge is
not exposed through MCP.

Runtime replacement waits for both listener discovery and real TCP probes to
confirm that all four managed ports are released, retries termination for late
descendants, and refuses to spawn a new generation while an old port is live.

A verified receipt enables fast reactivation without cloning or rebuilding.
Cortex validates the pinned Git commit, exact overlay diff/output hashes, build
markers, and embedded Postgres runtime before trusting it. Configuration writes
are atomic with a mode-`0600` backup; a corrupt primary is preserved for
diagnostics and recovered from the last valid backup without rotating secrets.

CapForge product source, native shell, renderer, runtime adapter, release
tools, MCP and product tests are owned by the private
`thisiscortex/cortex-app-capforge` repository. Cortex packages none of them and
never falls back to a bundled installer. The Store resolves only the signed
registry package.

CapForge v2.4.4 declares a generic on-demand launch window and a
session-activated MCP. Install binds no listener. Store **Open** starts the
app-owned native service and opens its own window; selecting the per-session
**CapForge** pill maps the existing preference to the generic installed-app MCP
registry. All seven local providers use the same path. The MCP exposes 15
status/job/transcript/editor/export tools. It grants only jobs returned to or
created by that session, validates real source/output paths, redacts local paths
and requests a mandatory Cortex approval for every mutation.

The app package owns WhisperX runtime qualification and keeps user jobs under
`<data>/apps/capforge`; the replaceable signed package lives under
`<data>/appstore/capforge`. Generic uninstall therefore removes the installed
package and service while retaining jobs, projects, media and exports. The
v2.4.4 isolated production-path matrix passed signed-registry install, native
Open, a real Codex `capforge_status` call, uninstall and reinstall. Window
close reached idle health but did not independently prove grace-period process
exit before the explicit uninstall, so that one proof remains distinct.

Known IDs:

- WhatsApp Accountant: a built-in App Store app backed by the integrated
  WhatsApp sidecar. Installing it reveals the bot controls; its installed card
  opens the dedicated Accountant window without provisioning a separate
  WhatsApp process.
- Telegram auto-reply: known listing/flag, with no equivalent integrated
  runtime in this repository yet.
- Callbot supports in-place updates from its Cortex App Store card. Check for
  updates reads the installed packaged version and checks the selected public
  release channel for the correct platform assets. A newer qualified release
  enables **Update** and appears in the Updates tab. Updating preserves config,
  login sessions, call history and logs; it closes CallBot while replacing its
  binaries. macOS stages both app and driver and restores the previous bundles
  if replacement fails. Windows uses the verified NSIS installer in the existing
  install directory. Neither path requires uninstalling first.
- Callbot: macOS prebuilt-release installer/uninstaller with native elevation
  and live logs. After the active App Store license is revalidated, Cortex runs
  its own bundled installer against the fixed public
  `thisiscortex/callbot-dist` release channel. It downloads the small exact
  contract for the Mac's architecture first (`callbot-release.json` on Apple
  Silicon, `callbot-release-x64.json` on Intel), then only its declared
  `CallBot-arm64.zip` or `CallBot-x64.zip`; installation requires matching
  repository/tag, target, app/bundle identity, prebuilt qualification, byte
  count, SHA-256, matching-architecture app and native helpers, and the embedded WA Audio Bridge driver. This channel is
  intentionally credential-free: it does not require Developer ID signing or
  notarization, and Cortex removes quarantine only after all digest, identity,
  and native-payload checks pass. The app and native audio driver were compiled
  once on the release machine, so an end-user install neither clones source nor
  runs npm, Swift, `xcrun`, Xcode, or a local native build.
  Its phase-based progress reports resolve/download/verify/install stages,
  treats any failed qualification or missing application bundle as an install
  failure, and reconciles the stored Installed flag with the filesystem. Open
  resolves either the official
  `CallBot.app` or an explicitly selected Builder `CallBot Development.app`.
  The configuration modal follows that same selected identity: the official
  app uses `~/Library/Application Support/CallBot/.env`, while the Builder
  app uses `~/Library/Application Support/CallBot Development/.env`. System
  prerequisites such as audio devices, Homebrew tools, and macOS permissions
  remain shared by the machine.
  Uninstall removes the selected app/runtime and removes the shared audio
  driver only when the other CallBot identity is absent; it never removes a
  user-owned `~/CallBot` development checkout. Builder's explicit own-build
  path uses the same manifest/checksum/native-payload verifier but accepts only
  its collision-safe development app identity and a public owner/tag-pinned
  release; it is never confused with the production-qualified official lane.
  The Cortex
  App Store card can launch the installed desktop app directly, and its Cortex
  configuration modal manages the supported CallBot settings, including
  Telegram credentials, the WhatsApp/WA Audio Bridge route, per-platform video
  cameras, avatar output, and call behavior. Audio and camera settings use
  locally detected device selectors; changes apply after restart. Its readiness
  panel directs the user to CallBot's macOS Accessibility setting.
  On Windows (x64, or Arm64 under x64 emulation) the store installs the same
  official release channel without bash or sudo (`lib/callbot-windows.ts`): it
  picks the newest published release that carries both `CallBot-Setup.exe` and
  `callbot-release-windows-x64.json` (so a later macOS-only release never
  breaks Windows), validates the manifest with the macOS rules for the
  `win32-x64` target, streams the installer while checking its byte count and
  SHA-256, and runs it silently (`/S /D=%LOCALAPPDATA%\Programs\CallBot`). The
  VB-CABLE driver is installed first by Cortex from the pinned
  `VBCABLE_Driver_Pack45.zip` (size + SHA-256; the first pack with an Arm64
  driver) via its silent `-i -h` setup under one administrator prompt, and is
  then confirmed by its working sound device (`Win32_SoundDevice`) because the
  setup can exit 0 after failing; the CallBot installer then skips its own
  VB-CABLE step. ffmpeg, the VC++ runtime and WhatsApp Desktop come from
  CallBot's own first-install setup. Config lives in `%APPDATA%\CallBot\.env`.
  Readiness checks the install, its prebuilt `windows-audio-helper.exe`, config,
  ElevenLabs key, ffmpeg, and the VB-CABLE capture device (via ffmpeg
  DirectShow listing). Uninstall runs `Uninstall CallBot.exe /S`. Builder's
  own-build channel publishes macOS archives only, so on Windows the opt-in
  refuses to install instead of falling back to the official build.
- OpenMontage: clones/updates a public video-production toolkit and runs its
  setup. Once installed, its MCP server is attached to supported turns, and
  sessions rooted in the checkout receive an onboarding system hint.
- Crucix: installs a pinned, unmodified upstream OSINT checkout and supervises
  its 15-minute sweeps independently of the Cortex window. Users configure
  source keys, create credential-bearing skills, and subscribe a local provider
  to newly appearing items across the Live News Ticker and full OSINT Stream:
  RSS, GDELT, Telegram urgent/top posts, and WHO alerts. Cortex reads the direct
  Telegram/WHO arrays as well as the capped ticker so OSINT items cannot be
  crowded out by RSS. Existing contents form a no-fire baseline; new items are
  deduplicated across lists by URL/hash and batched per sweep. Source-health failures,
  collector status, and market/count deltas never wake the conversation. The
  first new item creates one isolated conversation under the Crucix workspace;
  later items reuse it. Each visible turn includes the same sweep's market
  snapshot (indexes, crypto, commodities, rates/credit, and VIX), and each item
  includes its bounded title/post text, source metadata, and validated HTTP(S)
  link when Crucix supplies one. Market values are context only and do not
  independently fire a conversation event; the complete raw feed object also
  remains in fenced runtime memory. The dashboard waits for real
  `/api/data` before opening so upstream's baked-in demo snapshot is not
  presented as live data.
- Docker-backed apps recognize Docker Desktop through its own socket
  (`~/.docker/run/docker.sock`), the current docker context and `DOCKER_HOST`, so
  an engine that is running is no longer reported as stopped when
  `/var/run/docker.sock` is absent. Uninstalling a Postiz or OpenBot that was
  never installed succeeds as a no-op instead of failing with `spawn bash ENOENT`.
  A failed install adapter shows the real error and the install-log path instead
  of a leading `npm warn` line.
- A user machine needs no Node, npm, bun, Python, uv, FFmpeg or Docker CLI on its
  PATH. Cortex bundles Node/npm and bun (`Resources/appstore-node`), downloads
  pinned Python, FFmpeg and uv once on demand into `<data>/runtimes/` when an app
  names them in `install.preflight` (shared by every app, one download however
  many apps install at once; manifests that name them require `cortexApiRange
  >=1.22 <2`), and finds the Docker CLI in `~/.docker/bin` or Docker.app when a
  Finder-launched app's PATH lacks it. If Docker Desktop is closed, the install
  engine opens it, waits for the engine and carries on, so two Docker apps
  installing together share one start. An app that needs a signed-in Codex CLI
  (OpenCreator) shows Cortex's Codex sign-in card on the failed card and
  retries the install after sign-in.
- Postiz: installs a local Docker Compose social scheduler and exposes a
  sectioned provider-credential form. Before staging or starting the stack, its
  installer distinguishes Docker not installed, Docker engine not running, and
  Docker Compose unavailable, and shows actionable guidance on the Store card.
  **Open** from either the Store card or configuration modal first probes the
  local web service; when the installed stack is stopped, Cortex runs
  `docker compose up -d`, waits for Postiz to respond, and only then opens the
  internal browser. Missing Docker, a stopped engine, missing startup files,
  Compose failure, and readiness timeout remain visible in the initiating UI
  instead of navigating to a connection-refused page. In the configuration
  modal, the error is pinned in the sticky action footer rather than appended
  to the bottom of the scrollable provider list.
  The modal includes every Postiz social channel. A **Guide** link appears only
  when Postiz publishes a verified matching setup page; both Instagram modes
  share the Instagram guide and X uses the `x-twitter` guide. Channels
  that Postiz connects directly (for example Bluesky, Medium, WordPress,
  ListMonk, and Skool) clearly direct the user to **Open Postiz** instead of
  presenting invented environment fields. Cards with both **Grab values** and
  **Guide** appear first, followed by guide-only cards and then the remaining
  manual/direct connections.
  Facebook, Instagram Facebook Business, X, LinkedIn, YouTube, TikTok, and Whop
  have a **Grab values** action; all other channels are manual-only. Cortex opens the supported provider's developer console when needed, then a
  second use on the credential page runs fixed, origin-allowlisted capture code
  and prefills only that channel's expected environment fields. Captured values
  remain unsaved drafts until the user reviews and saves them; masked secrets
  must be revealed on the provider page first. Facebook additionally installs a
  temporary in-page helper that first checks the Pages API use-case screen for
  the six permissions requested by Postiz. It clicks a missing Add/Enable or
  unchecked switch control once from a fixed allowlist, waits for Meta to
  confirm every permission, and then follows the selected app into Basic Settings,
  clicks Show when available, survives SPA navigation through a native watcher,
  pauses all automation while Facebook's visible password-confirmation prompt
  is open so the user can type and confirm manually, then resumes capture after
  the prompt closes. The Show action has a process-owned one-shot latch, so SPA
  rerenders cannot trigger it again and clear a password being typed. Permission
  controls have the same process-owned one-shot protection, so polling cannot
  toggle them repeatedly. It retains
  the captured App ID/Secret in memory until completion, then hides the browser,
  reopens the Postiz configuration modal, and places both values into the
  unsaved draft without requiring another Grab values click.
  Instagram's Facebook Business option reuses the same Facebook App ID and App
  Secret, matching Postiz's runtime behavior. Its Grab flow selects that Meta
  app, verifies Postiz's seven Instagram/Facebook scopes in Permissions and
  Features, clicks available Add/Enable controls once, and only then captures
  the shared credentials. Meta permission navigation, Instagram use-case
  Customize, and the direct Permissions-tab URL transition each have a one-shot latch; redirects to
  the app's `/use_cases/` landing page are handled without reload loops. A
  separate Instagram Standalone section preserves
  `INSTAGRAM_APP_ID`/`INSTAGRAM_APP_SECRET` for manual entry in the direct
  Business Login flow; it intentionally has no **Grab values** action.
  X uses a dedicated Developer Console helper. It opens the account's Apps
  page, auto-opens an app only when exactly one exists, waits for an explicit
  choice when several exist, and opens Keys and Tokens once. Capture is scoped
  to the OAuth 1.0 API Key/Consumer Key and Secret so OAuth 2.0, access-token,
  and bearer-token values cannot fill the Postiz fields. Cortex may click a
  matching Show control once, but never clicks Regenerate or confirms a
  regeneration: X only displays generated secrets once and regeneration
  invalidates the old pair. If regeneration is necessary, the helper warns the
  user to perform it manually and captures the resulting pair automatically.
  LinkedIn uses a dedicated Developer Apps helper. It opens the Auth tab
  automatically when exactly one app exists, waits for the user to choose when
  several apps exist, and pauses for manual app creation when none exist. On
  Auth it reads only the Client ID and Primary Client Secret, may click the
  matching non-destructive reveal control once, and returns the pair to the
  Postiz draft automatically. Cortex never creates an app, requests products,
  changes redirect URLs, or regenerates LinkedIn credentials; if regeneration
  is necessary, the user performs and confirms it while the watcher waits for
  the replacement value.
  YouTube uses a Google Cloud Console helper. After the user selects a Cloud
  project, it opens the only OAuth client only when there is exactly one and
  requires an explicit choice when several clients exist. When no client
  exists, it follows the Google OAuth Web application setup: names the client,
  adds Postiz’s current YouTube redirect URI, submits it once, and adds the
  initial client secret once before returning the Client ID/Secret draft.
  Consent-screen configuration, project selection/creation, API enablement,
  and any later client-secret regeneration remain manual.
  TikTok uses a dedicated SPA-aware helper rather than the generic label
  scanner. On **My apps**, Cortex opens the app automatically only when exactly
  one app exists; with multiple apps it waits for the user to choose, and with
  no apps it waits while the user creates one. Inside the chosen app it reads
  TikTok's custom Client Key/Client Secret rows, clicks each masked reveal
  control at most once, keeps partial values in Electron memory, and returns to
  the Postiz modal automatically after both values are captured.
  Whop uses its Developer dashboard helper to create or open the fixed
  `Cortex Social Scheduler` app (a Whop-safe name), set the current
  `/integrations/social/whop` redirect URL, and
  enable Postiz's `forum:read`, `forum:post:create`, and
  `company:basic:read` scopes. It returns only the app-route Client ID after
  its visible **Client ID** section is available, so unrelated Whop onboarding
  panels never block the capture. If Whop asks for its six-digit email verification code,
  Cortex pauses all browser interaction until the user completes it.
  The saved owner-only local env
  file is loaded by the Postiz container after an explicit restart.
  Cortex hides Postiz's **Agent** navigation entry in its local embedded
  browser; the upstream `/agents/*` routes remain unchanged and accessible if
  opened directly.
- Dopamine Trading: copies Cortex's complete `addons/dopamine-trading` project
  into managed storage, including the engine/service, monitor source, `hl_bot`,
  validated TradingView Pine strategies, backtest code, tests, and provider
  plugins. Generated reports, duplicate archive copies, and legacy setup
  documents are intentionally not shipped. Install also fetches and
  verifies an installer-pinned TradingView MCP revision, then registers the
  Codex/Claude plugins with TradingView as their only MCP server. Plugin startup,
  tool discovery, health checks and ordinary chats leave TradingView closed.
  Only the current visible user message naming `dopamine-trading`,
  `dopamine-hyperliquid` or AI Trader enables trading capabilities; hidden
  context and previous turns cannot keep them active. Requested live chart work
  can recover Desktop once under the existing cross-task lock. After a Cortex
  update, the first settings read automatically replaces old managed launchers,
  skill instructions and MCP declarations in the installed runtime and known
  Claude/Codex caches using bundled code, offline. Config, keys, service state,
  provider installation versions and dependencies are preserved. Each named
  activation rechecks the code rather than trusting a completion marker; an
  unsafe or failed migration disables the affected plugin until a later retry
  succeeds. Auxiliary Codex clients (model discovery, compaction, goals, voice)
  default to trading-disabled, and Claude compaction disables the plugin too.
  Installation
  does not start the trading service, strategy loops, or monitor and does not
  enable live execution; the shipped configuration remains dry-run with live
  execution disabled. Readiness detects TradingView Desktop; on macOS and
  Windows, Get TradingView starts a background `curl` download of the official
  platform installer into a collision-safe filename under `~/Downloads`, then
  opens the official Desktop page in Cortex's internal browser. When the download
  finishes, Cortex launches the DMG/MSIX through the operating system and exposes
  an Open installer retry action instead of requiring the user to find the file.
  Internal-browser
  actions from the add-on dismiss the App Store after navigation succeeds so the
  native browser view is visible instead of remaining occluded by its setup overlays.
  The configuration modal stores a public master/subaccount address for account
  queries and can separately accept an approved API/agent-wallet private key for
  order signing. The key is input-only, stored in an owner-only local data file,
  never returned to the renderer, and never passed to the monitor or TradingView
  MCP. Saving a key does not enable live execution. The same modal explicitly
  starts/stops a detached supervised trading worker and separately starts,
  stops, or opens the authenticated loopback monitor in the internal browser.
  The supervisor, not an agent turn, owns signal ingestion, filtering, position
  polling, exits, and crash restarts; it continues after the initiating task or
  Cortex process closes. Agents are a control plane for explicit lifecycle,
  coin/timeframe/direction filters, the `indicatorType` strategy whitelist,
  rules, and TradingView/Pine changes. Mutable service policy, rules, state, and
  logs live outside the replaceable runtime. Installation still leaves the
  supervisor stopped, and its initial managed policy is dry-run/live-disabled.
  Repair revalidates the project, refreshes provider plugin caches, and restarts
  the supervisor only when it was already requested to run. Uninstall
  removes the managed runtime, plugins, and signing key while preserving the
  non-secret saved address and non-secret service policy.
- AI Trader: a native Electron app that preserves the reviewed upstream options
  UI in its own product window. Native login labels use each input's own
  associated label, so empty-account startup cannot loop while relabeling the
  Exchange field and leave the page loading. Installation includes the product-specific
  data, host-access, and real-trading disclosure; uninstall warns before
  deleting credentials and trading state. It is not loaded as a browser
  extension. Its installed App Store card also provides **Open monitor**, which
  opens an independent read-only account page in Cortex's internal browser.
  The monitor is fed only by AI Trader's Electron-owned Hyperliquid runtime and
  saved AI Trader account; it neither installs nor reads Dopamine Trading. Its
  web snapshot contains a masked address, balances, margin, positions, open
  orders, recent closed fills, net-of-fee per-coin results, and a 24-hour
  in-process equity curve. Its status is explicitly **starting**, **live**, or
  **stale** after 45 seconds without an account/socket update; it never contains
  a private key or trading controls. Equity samples begin when the AI Trader
  runtime starts and are bounded to one per minute / 1,440 samples.

  The Trade Setting page keeps the original API-key/access-token/model fields
  and adds an `LLM source` selector plus analysis-input controls near the visible
  TradingView URL settings. Users can opt into raw OHLCV bars; when enabled, a
  nested checkbox switches the raw source from Hyperliquid to TradingView MCP.
  `API key / GPT access token` uses the reviewed inference implementation.
  `Cortex LLM CLI` lets the user select an authenticated Claude, Codex, or Grok
  CLI, a live model, reasoning level, timeout, and explicit revocable disclosure.
  The saved provider/model remain visible while their live state refreshes, and
  provider/model discovery can consume the full bounded CLI probe budget instead
  of failing at the former 25-second page timeout.
  The native MCP control plane also exposes read-only config inspection plus
  explicit `update_config`, `update_prompts`, `list_providers`,
  `list_provider_models`, `select_provider`, and `test_provider` actions for
  user-requested changes only.
  A live 401 or rejected authentication token overrides the CLI's shallow
  `login status` result and marks that provider signed out. For Codex, the same
  settings panel keeps a `Sign in again` action available, reuses Cortex's bounded device
  login flow, opens only the expected OpenAI device page, shows the one-time
  code, and runs the existing strict provider test before reporting ready.

  Changing the inference source does not replace the trading application.
  `Start Trading`, Ask AI, token selection, chart-history analysis, quality
  checks, the job queue, global scheduler, place/close/cancel order, TP/SL
  updates, native control-plane provider selection, prompt writes, wallet
  state, and logout/settings remain present. All 49 reviewed
  background message handlers dispatch through the pinned upstream bundle in an
  Electron utility process. The upstream confidence, leverage,
  minimum-notional, conflicting-position/order, recheck, partial-close, and
  order-construction rules remain downstream of both inference sources. In CLI
  mode Cortex replaces only the model adapter used by those existing flows and
  normalizes 0-1 model confidence into the upstream 1-100 percentage scale
  before the reviewed minimum-confidence check runs. Cortex CLI keeps the
  reviewed side contract as buy/sell only; no-trade/HOLD is represented by
  `shouldOpen=false`. Confidence is preserved for the decision, but it never
  opens a trade unless `shouldOpen` is true. The old API-key/OAuth provider agent
  cannot take over after startup while Cortex CLI mode is active.
  If a scheduler interval fires while the previous round is still processing,
  Cortex skips the overlapping round but still advances the next-run timestamp;
  the restored page also clamps overdue countdown text instead of showing a
  negative timer.
  If a newer authenticated CLI version is not pinned yet, readiness reports
  `needs_capability_fixture`; the reviewed scheduler and retained dashboard both
  run the safe one-shot Test fixture before the first inference instead of
  failing with a manual Test instruction.

  `Open charts` and screenshot capture replace the old Chrome-tab transport
  with the Dopamine-managed TradingView MCP. No tab permission is required.
  Multi-symbol chart capture opens or reuses a dedicated TradingView Desktop
  tab per symbol and screenshots those tabs directly instead of rotating one
  active chart through every symbol. Chart opening/capture now applies the
  configured TradingView interval or an explicit capture interval instead of
  inheriting whatever timeframe Desktop was already showing, and screenshot
  capture preserves TradingView legend, study, and price-scale labels. The
  native scheduler always keeps BTC context available for non-BTC symbols, so
  each non-BTC decision saves the current symbol chart plus a BTC chart; BTC
  decisions reuse the single BTC chart rather than saving a duplicate. In
  Cortex-CLI mode, prompts that request multiple chart intervals,
  such as 5-minute plus 15-minute confirmation, can trigger additional fresh
  TradingView captures for those intervals and label the attachments for the
  provider. Each captured chart also carries raw OHLCV bars for the same
  symbol/timeframe in the analysis snapshot, so provider inference sees both
  the screenshot and the numeric price history.
  The old user-selected screenshot folder is also replaced by a private,
  Electron-owned store, so Start Trading does not request File System Access
  permission. The existing job/history views still load and clear those saved
  captures through their original UI call sites. Every completed CLI decision
  retains its prompt, structured answer/tool result, and capture references. A
  failed CLI attempt also retains its prompt, sanitized error, and captures, so
  the existing response popup and latest-response card do not become empty.
  Native UI preparation preserves the required whitespace around the awaited
  screenshot read/delete replacements; otherwise the reviewed UI's intentionally
  silent history-read catch would hide valid Electron-owned JPEGs.
  The utility engine derives its capture map from the saved symbol
  selection/jobs instead of Chrome tab IDs;
  the obsolete page-DOM health check cannot stop an MCP capture before it
  reaches the selected LLM adapter.
  The native Hyperliquid socket periodically refreshes balance and position
  state and self-reconnects when the feed stalls or a state refresh fails, so
  the runtime keeps recovering even after a transient disconnect.
  The AI Trader exchange card also polls that status in the renderer and lets
  the top-right connection badge act as a quick reconnect/refresh control.
  Cortex health-checks or recovers TradingView Desktop, opens or reuses a
  single-pane tab per multi-symbol chart, and falls back to pane layout only for
  single-chart or degraded cases. A missing Desktop installation exposes an
  explicit official installer action. Chart transport never starts the Dopamine
  supervisor by itself. Pressing `Start Trading`, however, retains the reviewed AI Trader
  behavior and may lead to real orders when the user has configured and started
  trading; it is no longer relabeled or intercepted as analysis-only.
  The separate Cortex-session MCP path remains available to every local engine.
  Its `prepare_trade` action has no exchange side effect, and
  `execute_prepared_trade` requires a fresh native one-use plan plus the exact
  acknowledgement. `cancel_order`, `close_position`, and `update_tp_sl`
  require the same explicit real-trade acknowledgement and native readback.
  The retained `/ai-trader` React dashboard and
  Electron-native snapshot runtime back that stricter path and remain a
  rollback-safe surface; they are not the App Store Open target. AI Trader can
  place real orders and provides no profit guarantee. Hyperliquid account reads
  are account-abstraction aware: standard accounts use `clearinghouseState`,
  unified accounts use `spotClearinghouseState` USDC total/hold for available
  collateral, and portfolio-margin accounts are reported but blocked for live
  execution until their risk model is implemented. The confirmed execution path
  refreshes the native account state before submission and requires native
  `orderStatus`/open-order/fill readback before marking a submitted order done.
  The reviewed scheduler order path also preflights Hyperliquid submissions
  against the same native account-mode/balance source, verifies native
  order/fill readback, and keeps order failures visible until another
  order/close action or connection error explicitly replaces them.
  Trading/order failures are also appended to a redacted
  owner-only native diagnostic log with the phase, order parameters, error, and
  bounded readback context so they can be debugged independently of the UI.
- W3I Hedge Fund: a native App Store app built from pinned private upstream
  `dopamineapp/hedge-fund` commit
  `a2da92799fcd1d34a4bc6572a71899963027e18f`. The security/correctness rebuild
  removes the browser-exposed fiat-provider HMAC secret and all legacy
  fiat-on-ramp, arbitrary-token swap, cross-chain bridge, Solana conversion,
  custom legal signature, spot liquidation, and stored API-agent-key paths.
  The supported mainnet surface is native Arbitrum USDC -> the official
  Hyperliquid bridge and Hyperliquid `vaultTransfer` deposit/withdraw. Amounts
  are parsed as exact six-decimal integers; network, address, balance, open-vault,
  signer-account, HTTP response, EVM receipt, and public vault-equity readback
  are checked. The L1 action hash/signature fixture matches the official Python
  SDK. The bundled renderer is served only from the internal browser's private
  loopback origin, has a restrictive CSP, and runs with Node disabled and
  sandboxing enabled. This gives MetaMask a valid HTTP dapp origin; the former
  `file://` page could expose `window.ethereum` without delivering provider RPC
  to MetaMask, leaving approval requests pending with no confirmation UI. Its
  sender-validated product preload exposes only a
  fixed request to show the MetaMask popup; it exposes no wallet data, signing,
  filesystem, or general IPC. Open verifies the official
  MetaMask Chrome Web Store install in Cortex Browser and guides install, enable,
  or reload when needed. The renderer discovers that injected provider through
  EIP-6963 with an EIP-1193 fallback. Connect immediately shows a waiting state
  and opens the existing MetaMask popup above W3I; another press reopens a popup
  closed while the request remains pending. WalletConnect/AppKit and their QR
  flow are not bundled. Every real-money action shows the exact amount/address and then
  requires MetaMask approval. Uninstall preserves the shared Cortex Browser and
  MetaMask state and cannot undo on-chain activity. The portfolio keeps native
  Arbitrum wallet USDC/ETH, Hyperliquid account value, withdrawable balance, and
  selected-vault equity separate so it does not present a misleading combined
  balance. Current vault TVL comes from the latest official `vaultDetails`
  portfolio history. The renderer's origin-compatible vault catalog reads the
  fixed public Hyperliquid stats feed, excludes closed/zero-TVL entries and HLP
  child strategies, separates protocol vaults from user vaults, ranks by TVL,
  and supports bounded name/address/leader search plus incremental display.
  Connected users see public per-vault equity. Selecting a discovery row still
  revalidates that exact address with official `vaultDetails` before the
  transfer surface uses it. Disconnect calls MetaMask's account-permission revocation
  for the W3I loopback origin, clears the renderer snapshot and amount draft,
  and neither moves funds nor clears or locks the shared MetaMask vault.
  Complete W3I desktop
  releases use `w3i-v*` tags, publish the macOS/Windows app, support, and
  installer assets to the private repository in the W3I profile, and embed that same repository
  as the installed build's exclusive self-update channel. The checked-in branch
  is itself `w3i` / `com.appfactory123.w3i` / `W3I`, and release preparation
  rejects a Cortex manifest instead of silently rebranding it. Packaging keeps that identity and
  `W3I-arm64.zip` / `W3I-win-x64.zip` archive names, so installation uses
  `W3I.app` or `Programs\W3I` with isolated application, browser-extension, and
  Crucix state instead of replacing or reusing Cortex.
- Its installed-product MCP is read-only and available to Claude, Codex, Meta,
  Local, Antigravity, Grok, and Kimi sessions. `status`, `list_vaults`,
  `get_vault`, `assess_vault`, `get_account`, `get_user_vaults`, and
  `compare_vaults` expose bounded public-data research. Bulk discovery uses the
  undocumented read-only stats feed used by the Hyperliquid web interface and
  labels that trust limitation; selected vaults are revalidated through the
  official Info API. The process receives no wallet provider, key, Electron
  IPC, bridge bearer, or exchange endpoint, so it cannot prepare, sign, submit,
  deposit, withdraw, or trade. Instructions require risk/missing-data disclosure
  and post-user-action public readback before claiming completion.
- Web3Intelligence Earning Dashboard: a free W3I core feature (sidebar launcher, Settings
  open/reset, first-run onboarding, `sweet_dashboard_open` MCP tool) that opens the host-owned
  `/sweet-wallet-dashboard` Next page in a sandboxed, no-preload, permissionless
  Electron partition. It reproduces the shipped mobile Dashboard read surfaces:
  authenticated Sweet GraphQL summary/identity/settings/allocation/activity,
  Relay balances, ParaSwap fee-vault balances, Jupiter referral token accounts,
  deBridge affiliate-order candidates, and Hyperliquid referral status. Period,
  app selection/switching, network, empty/loading/partial/error, provider,
  referral stage, and pagination states are explicit. Startup reports the two
  local readiness checks, then the configured dashboard reports completion of
  its five real read-only sources. Initial loading pairs that progress with
  dashboard-shaped metric, provider, reward, and activity placeholders rather
  than live-looking zero metrics. Manual refresh keeps the last successful data
  visible beneath its source progress, while transaction loading and paging use
  row placeholders plus a table-level status. Empty providers/rewards/swaps have
  contextual next steps, and narrow windows turn swap rows into labeled cards
  while preserving the same data. Referral addresses come from Sweet `referralSettings`.
  deBridge rows remain labeled API-derived rather than on-chain verified.
- The signed-in page exposes a Profit Wallets editor for the active top-tab app.
  It reads the current Sweet `referralSwap` and can update only the three public
  fee destinations: ParaSwap/EVM, Jupiter/Solana, and SUI. EVM, Solana, and SUI
  addresses are validated server-side, the existing Whop handler is preserved,
  and switching tabs loads that app's independent Sweet-side settings. A
  product-window-only HttpOnly cookie authenticates the route before JSON
  parsing; it is backed by a separate owner-only renderer token, so the MCP
  bridge token cannot authorize this mutation. No token, endpoint, GraphQL
  document, private key, signature, claim, or transaction input is accepted.
- The four app tabs show the checked mobile app icons from `wallet-app` branch
  `main` (Sweet), `main-donutz`/`main-sweet-donut` (the same Donut icon),
  `main-dopamine`, and `main-make`. The focused verifier pins
  their exact SHA-256 values so a generic letter monogram or unrelated asset
  cannot silently replace an app identity.
- The signed-out page always shows pressable Google and Apple controls. Google uses
  the external system browser, a one-time launch ticket, and a Sweet-owned HTTPS
  relay backed by Sweet's existing Web OAuth client. Cortex supplies a per-attempt
  RSA public key and validated callback port; the relay constructs the fixed
  HTTP-loopback return URI, verifies Google's token
  and nonce, creates the Sweet session, and returns only a short-lived hybrid-
  encrypted session envelope. Cortex checks the callback state, decrypts the
  envelope with its owner-only transient private key, validates the returned Sweet
  session with `me`, and persists only the selected app plus Sweet tokens owner-only. When the relay
  URL is invalid, pressing Google explains the relay requirement instead of
  presenting a dead disabled button. Apple starts from the Sweet tab through
  the Sweet-owned `/auth/cortex/apple` relay and registered HTTPS Apple callback.
  Sweet returns only an encrypted session to the provider-bound localhost
  callback. Apple on other signed-out tabs explains how to select Sweet first;
  authenticated app switching remains available afterward. The shared sign-in
  card shows the active provider while polling. `useSweetAuthSync` refreshes
  status immediately and every 1.5 seconds while signed out or waiting, including
  sign-in opened by MCP/onboarding without a local button click. Launch expiry
  never determines status-poll cadence. Focus supersedes an in-flight status read;
  its late response cannot restore the sign-in screen. A successful, persisted
  callback best-effort raises Web3Intelligence Earning Dashboard through the existing native open
  bridge (bounded to 1.5 seconds); bridge failure does not undo sign-in. The hook refreshes
  unused links before expiry; a stale link click refreshes in-app
  instead of opening an expired URL. If another request replaced the ticket,
  waiting stops and the current link becomes available immediately. The card
  explains Apple cancellation, hidden-email rejection, and exchange failures.
  Google and Apple share a Cancel sign-in action. When focus returns from the
  external browser, the page stops its browser-wait spinner and explains that
  sign-in is still pending; it continues checking for a valid callback. External
  browser/tab closure is not directly observable, so returning focus never
  silently cancels authorization. The spinner also pauses after two minutes,
  while the ten-minute pending attempt remains available for explicit cancel or
  completion. Verification after a callback has its own finishing indicator.
  Cancel invalidates that attempt and prevents a late callback from saving a
  session; it does not sign out an already completed session.
  After either provider succeeds, `useSweetConfigSync` independently reconciles
  configuration before loading dashboard data. Signed-in users see dashboard
  loading rather than the sign-in card; failed or inconsistent config reads retry
  three times, then offer Retry loading dashboard. Aborted reads cannot overwrite
  newer sign-in, app-switch, save, or sign-out state.
  Provider-specific one-time tickets and callback checks prevent mixing Apple
  and Google attempts. Apple credentials and its `.p8` key stay on Sweet servers.
  Configure reveals the RPC-only form inside the
  page-owned vertical scroll viewport, so
  both override fields and Save remain reachable in short windows. The five-app
  tab bar is separate from Configuration. A signed-out tab choice is bound into
  the one-time relay; a signed-in choice uses Sweet refresh to issue a target-app
  token, validates `me`, then commits or rolls back atomically. Configuration
  never exposes the fixed endpoint, app selector, OAuth tokens, referral addresses,
  or account lists; profit-wallet addresses are exposed only through their
  dedicated validated active-app editor. Blank overrides select server-side managed Alchemy RPCs that
  reuse the mobile app configuration without returning its credential. Sign-out
  clears only Sweet tokens and transient auth state, preserving RPC overrides.
- The installed `sweet_wallet_dashboard` MCP is injected into Claude, Codex,
  Meta, Local, Antigravity, Grok, and Kimi and exposes only status, summary,
  provider-fee, Hyperliquid-referral, allocation, and transaction reads. Its
  child receives a loopback URL and bridge token, never the Sweet tokens, and
  its status/read tools operate on and report the currently selected top-tab app. There
  are no generic GraphQL/RPC/URL, private-key, signer, claim, or transaction tools.
- Web3 Accountant: a `native-app` Store product backed by and reviewed against private upstream
  `dopamineapp/report-web` commit
  `3ff254bbd26a35bd7294e69de62a5668f8e257f5`. Open loads the fixed hosted
  `report-web-mu.vercel.app` UI in a dedicated sandboxed, no-preload,
  permissionless Electron partition. The app builds historical accounting
  reports for public EVM wallets on Ethereum, BSC, Polygon, Arbitrum,
  Optimism, Base, Avalanche, and Fantom, plus public Solana mainnet wallets.
  Wallet addresses, networks, dates, and report requests cross the hosted
  Web3 Accountant boundary and its configured Moralis, Alchemy, Helius, Jupiter,
  and public-chain providers. Install explains that egress before writing the
  review-record receipt. The hosted deployment can change independently of
  that source revision, so the receipt is provenance metadata rather than a
  remote-byte attestation. Uninstall clears the isolated local browser profile and
  receipt, but cannot erase remote provider data or change wallet/chain state.
- The installed `web3_accountant` MCP is injected into Claude, Codex, Meta, Local,
  Antigravity, Grok, and Kimi. `web3_accountant_status`,
  `get_evm_wallet_report`, and `get_solana_wallet_report` accept only a
  validated public address, one allowlisted network, a real bounded UTC date
  range, and a transaction-result limit. They call only the fixed hosted JSON
  routes, reject redirects and oversized responses, and return normalized,
  size-bounded month-end/accounting data. The child has no arbitrary URL,
  private key, signer, wallet, PDF/CSV file export, transaction, or Electron
  IPC authority; results remain unaudited external data rather than tax,
  financial, or investment advice.

Display metadata for remotely managed products, including GitNexus, comes from
the hosted `thisiscortex.com/api/listings` catalog. Install authority comes from
the separately signed `/api/appstore/registry/v1` payload in that same hosted
repository, not listing metadata. GitNexus can be
installed from its external app repository/release without adding an
app-specific Cortex installer; because that repository is private, its signed
registry entry declares `archive.authorization`, and the install downloads the
release asset with a short-lived read-only GitHub token minted by
`thisiscortex.com` against the subscriber's license. Cortex no longer carries a
vendored or runtime-specific GitNexus copy: the signed registry is the production source, while
`CORTEX_APPSTORE_ENGINE=1` with `CORTEX_APP_SOURCE_GITNEXUS` is the explicit
local-checkout path for development. GitNexus 1.8 owns its Settings UI, explorer
lifecycle, auto-index debounce/HEAD checks, `--index-only` worker, and MCP
read-only policy; optional Cortex integration uses `@cortex/app-sdk` 0.2 events
and the native directory picker. Remote catalog failure is surfaced while
genuinely bundled listings remain installable.

Store listings remain visible without payment. Starting any new install or
opening an installed product opens a paywall unless the current Cortex
installation has an active Whop membership. This includes native Electron
product windows and local dashboards/monitors; uninstall remains available so
an expired subscription never traps an installed product on the machine.
After a successful manifest install, update, or uninstall, the Store immediately
re-reads the package receipt before completing the card operation; a newly
installed app therefore cannot fall back to an erroneous **Install** action
while the drawer remains open.
The checkout is created by `thisiscortex.com` for the running product's
server-configured Whop account and existing plan, preserving that plan's title
and billing terms. W3I sends `productType: "w3i"` for checkout, receipt, status,
and private-source access; Cortex sends `"cortex"`. W3I configuration failures
do not fall back to Cortex billing. Checkout uses a Cortex-owned completion
redirect and opens in the internal browser so the user can sign in and pay
without exposing Claude/Codex account emails. On completion the app sends
the Whop receipt ID and its product selector to the hosted service. The service
resolves payment → membership → software `license_key`, validates that the
membership belongs to the selected merchant and product, and returns the key
only to the local backend. The
backend persists it owner-only and the renderer never receives it. The hosted
service alone owns Whop credentials and performs membership validation. The
local backend also rejects an explicitly expired or malformed `expiresAt` even
if a stale hosted response still says `subscribed: true`. Both flag-based and
script-based install routes, paid-product Open routes, and native Electron Open
IPC handlers force a server-side check; renderer state alone cannot bypass the
gate. The locked Store header's Unlock action
creates and opens Whop checkout directly, while Install on an individual item
continues to open the explanatory paywall first. The Store renders its last
successful subscription status immediately from a presentation-only local
cache, then force-refreshes Whop in the background without letting that cache
authorize installs. The header shows active/expired state, the renewal or
access-end date, and remaining days. After an active purchase is verified, the
header also shows **Manage subscription**, which opens the hosted Whop license and
subscription page in Cortex Browser; **Sync access** remains available beside
it for an explicit entitlement refresh. When the pending checkout
reaches the Cortex checkout-complete redirect with a valid receipt ID, Cortex
redeems and stores the Whop license, closes the Browser, reopens the Store, and
force-polls the hosted entitlement briefly so the new
subscription state appears without a manual refresh.

A different **Restore purchase** path covers a new machine, reinstall, or a
checkout callback that never reached Cortex. Electron first checks the active
Cortex Browser partition for both live, secure, HttpOnly Whop access/UID cookies;
checkout, refresh-only and analytics cookies do not count as a signed-in session.
An existing session opens the fixed active-product Software-app page. Otherwise
it opens Whop sign-in with a fixed return path and watches cookie changes plus
a bounded one-second poll. As soon as both session cookies are ready, it
automatically navigates the same owned page back to the license page. Closing
the Browser/tab, leaving the Whop flow, replacing the attempt, or a 15-minute
timeout cancels the watcher. Cookie values stay in Electron and are not
subscription proof. After the customer signs in, Electron
uses a fixed Cortex/W3I-scoped expression to read or copy its software-license
fields. Candidate values are intercepted
before the Whop page can enter chat context and sent directly to the local
subscription route. That route tags the request with the active product, asks
the hosted subscription service to validate membership/product/access, and
atomically stores only a validated key. Wrong-product or unrelated page values
are rejected and never replace a saved key. **Check access** only revalidates an
already saved license. This recovery path requires no Whop OAuth app, signed
claim, restore cookie, verifier file, Redis, or restore-specific secret.

### Mini apps and Builder by chat

On Windows x64, Builder's new-app and selected-Tauri views offer **Install Rust
toolchain**. Cortex downloads a checksum-pinned official installer and manages
minimal Rust/Cargo 1.92.0 in its own data directory. The user can see download
and install progress, expand logs, cancel and retry; no manual Rust setup or
system PATH edit is required. The confirmed native Tauri dependency step uses
the same provisioner. Existing C++/SDK prerequisites and local Tauri artifact
platform restrictions remain separate gates. macOS keeps its existing resolver
and UI.

Windows Codex source attribution recognizes the observed literal file-map
writer that creates parents and uses `Set-Content` with `body.trimEnd()`.
Only that complete static mapper/call shape is accepted. Dynamic values,
escaping keys, changed working directories and appended code remain unproven;
the renderer cannot assign authored provenance.

In any ordinary chat the user can ask the agent to do what the Mini app studio
and the mini app toolbar do: list apps, create one or add a folder, choose its
repository, sync to GitHub, run the release checks, publish, follow or stop a
release, retry the Windows build, install an app from the chat, open, update,
run, build, change permissions, uninstall or delete it, and open Builder on it.
Pushing, publishing, installing, updating and deleting wait for an approval card
in that chat even in Full mode; native build steps, permission changes and
uninstall show the usual desktop dialog. Open windows follow along: the studio,
release lanes, toolbar list, project bar and sidebar badges reread after each
agent action, Builder steps aside while the chat on screen waits for an
approval and returns afterwards, and a deleted app leaves them as after a click. Native actions need
the desktop app. Entering a Builder Pass or GitHub token and submitting an app
for review stay with the user. In a Builder target workspace the
`cortex_builder` tools also retry or cancel a cloud build and read Actions
minutes, publish channel, submission status and Builder Pass.

## 25. Quick terminal

Electron exposes a multi-session PTY controller through preload. The terminal
panel can create, switch, resize, write, and kill shells, displays cwd/PID/exit
state, bounds retained output, and restores open native sessions while the app
process lives. Workbench callers bind each PTY to an exact conversation owner;
list/write/resize/kill reject a different owner while the legacy dock remains
in its explicit unowned group. Owner identity is process-local and is included
on data/exit events so a hidden session cannot paint another session's terminal.

Windows uses ConPTY through node-pty. Normal exit releases the controller's
listeners and native pipe/worker handles exactly once; explicit kill remains
safe before or after exit, and a completed terminal can be recreated without a
retained console helper. macOS retains its login-shell and executable-helper
behavior.

xterm uses explicit dark/light palettes because canvas rendering cannot consume
CSS variables. It observes the root theme class and recolors existing terminals.
Retained PTY output is first replayed at the native session's recorded columns
and rows, then the visible dock is fitted after layout settles. This preserves
cursor-control sequences (including zsh's partial-line cleanup) and prevents an
initial prompt from being stranded at the bottom until the dock is reopened.
Terminal-view initialization is single-flight per PTY id. Repeated React ref
callbacks or Fast Refresh cannot stack multiple xterm canvases/textareas in one
host and leave keyboard focus attached to a stale renderer.
Right-clicking xterm opens a bounded native-styled menu with Paste and, when the
terminal has a non-empty selection, Copy. Clipboard access uses Electron's
context-isolated bridge with the web clipboard as the browser-only fallback;
paste goes through xterm's bracketed-paste-aware input path.
The terminal viewport keeps a dedicated visible scroll rail. Full-screen TUIs
such as Vim still own xterm's alternate buffer: native mouse-reporting events
pass through unchanged, while a TUI that has not enabled mouse tracking receives
trackpad/wheel distance as bounded cursor-key rows instead of xterm's one-row
fallback.
`Ctrl+C` is captured at xterm's key boundary and forwarded as ETX (`0x03`) so
the foreground PTY process receives SIGINT even after selection, context-menu or
focus transitions. Copy retains the platform terminal convention (`Cmd+C` on
macOS, `Ctrl+Shift+C` on Windows/Linux).
Web-only mode without the preload bridge shows a clear failure state.

## 26. Appearance, accessibility, and layout

Cortex ships dark-default and opt-in light themes, a green primary accent,
semantic status colors, and provider brand accents. Theme preference is local
to the renderer and applied before first paint. Three app-wide font scales are
persisted server-side and implemented using layout-aware Chromium zoom.

Responsive rules cover narrow modals/panels/charts, and motion-heavy effects
honor `prefers-reduced-motion`. See `THEMING.md` for the contract.

## 27. About, updates, install, and release

The About modal shows package/build version, font scale, hosted voice TTS key
controls (manual entry plus desktop-native OpenAI/ElevenLabs key creation after
provider login), app-update controls, and manual local CLI-update controls.
The native menu exposes **About** and **Check for Updates…** in the app menu on
macOS and under **Help** on Windows/Linux (`electron/main.js`,
`checkForUpdatesFromMenu`).
The separate native About window's **See logs** button reveals the updater log
in Explorer/Finder, including when the main workspace is unavailable.
App-update checks query the public distribution repository. CLI checks are
user-triggered and report the current and latest channel versions before an
install/update is confirmed. Both kinds of update execution retain bounded
status/output and prevent conflicting work; CLI replacement is blocked for a
provider with an active turn (or a Local turn that uses Codex). Automatic app
checks default to enabled when no preference is saved, run once when the renderer
mounts, and then poll every minute while enabled. A saved Off choice remains off.
About changes immediately refresh the running workspace's preference through a
same-origin notification, with a settings reread when the workspace regains focus.
A detected compatible release and accepted-update progress appear in a
non-modal toast. The toast stays outside the live Internal Browser native-view
rectangle and is deferred while no readable safe region exists. It never hides
the browser or blocks browser interaction or provider sign-in;
downloading/installing still requires a click. An accepted app update carries
the managed CLI updates with it through the installer. No CLI check or update
runs on its own at app startup.

Windows installation and app updates select the newest public stable release
with a complete Windows archive, support bundle, and PowerShell installer.
Publishing a newer macOS-only release leaves Windows on its newest available
build without a failed download or a false update offer. The executable Windows
installer uses the same PowerShell selection; an explicit `CORTEX_VERSION` pin
continues to request only that tag.

Windows update and local-voice repair launch their installer in a separate
hidden PowerShell worker. Failed process starts and an installer wrapper that
exits without recording completion immediately show an error with a retry;
they do not leave the setup dialog at **Starting…** until the stale-log timeout.
The update popup's **Download & Install** button starts the selected release in
one click. Windows failures remain visible in the offer with a log link and
the same button for retry. Installer output and periodic live heartbeats keep
progress observable through the app restart.

The update popup positions itself in the body's font-scale-zoomed units
(`components/updater/updatePopupPlacement.ts`): viewport and native-view rects
are divided by `--font-scale` first, it falls back to the bottom-left corner
before hiding, and it is hidden only when both corners are covered by a native
view.

On Windows, local spoken-reply setup installs fixed Pocket 2.1.0 directly into
its managed Python environment without an app update. It shows engine/model
milestones and requires verified model files, the bundled Jarvis profile, and
nonempty offline PCM before success. It preserves a different existing voice
profile and rolls back a failed environment replacement. Python 3.10–3.12
must be available. The renderer waits for the installed runtime to warm before
reporting readiness. macOS retains its existing prebuilt-runtime and repair
paths.

Installers provision:

- the Electron application;
- a writable `~/.cortex-ai-sessions-w3i` support/state directory;
- Node/Bun/Python dependencies, provider CLIs, and a managed Pocket Jarvis
  voice runtime with a separately downloaded release model and reusable clone
  state;
- platform launchers and environment configuration; and
- optional Chrome detection/install behavior.

The macOS graphical installer follows the configured distribution repository's
latest release when built with a release-specific bootstrap URL. An older DMG
therefore installs the current release instead of pinning its original build
tag. Raw development bootstrap URLs retain their configured target.

The in-app macOS updater runs the public platform installer in a dedicated
self-update mode. The signed bundle declares why Cortex needs macOS App
Management access: it modifies only its own bundle after the user chooses an
update or enables automatic updates. macOS may require that one-time consent;
without it the update is blocked and Privacy & Security remains the recovery
path. It downloads and extracts both release assets while the old app remains usable, closes Cortex only for the app/support swap, and relaunches
the new build before dependency and voice-runtime setup continues in the
detached installer. The new renderer reconciles the same persisted update log,
so progress becomes visible again instead of leaving a long interval with no
app window. Update restart copy, accessibility labels, and the displayed log
path use the active product profile, so W3I never presents itself as Cortex.
An exit failsafe retries relaunch after any post-swap failure.
A self-update updates the recognized managed provider CLIs in the same
installer run, after the app has relaunched, exactly as a manually rerun
platform installer does. A failing CLI updater is warned and skipped so it can
never abort the rest of the update.

Because the app is live by then, the macOS installer guards each CLI in a fixed
order: it creates a lock file under `cli-update-locks/` in the data dir first, so
Cortex refuses to start a turn or a realtime voice session on that provider, and
only then checks whether the CLI is already running. A CLI that is in use is left
untouched for that run and stays available from About. The lock records the
installer's process id, so a crashed installer never blocks chat. The Windows
installer does not take part in this interlock yet; its CLI updates behave as
before.

While a conversation's CLI is being replaced, its composer is disabled and says
so in place of the placeholder, instead of letting a message be written and then
rejected on send. The state is cached in the shared store and refreshed when a
conversation appears and when the window regains focus, so open conversations
cost one cached read rather than one poll each; only an update that is actually
in progress schedules follow-up reads, and they stop when it clears. The About CLI updates section is unchanged
and remains the explicit per-provider check/install/update surface, including
for CLIs the installer does not manage.

The setup pass verifies or installs the managed Pocket runtime, dedicated
release model, and bundled Jarvis clone. It preserves existing hosted voice
keys, provider preference, hosted voice overrides, and the existing Whisper
Python selection in `~/.cortex-ai-sessions-w3i.env`. The Windows platform installer
applies the same dependency and preservation policy when rerun.
On Windows, setup qualifies candidate interpreters by actually running a
bounded version/architecture probe. It prefers 64-bit Python 3.12, rejects
Store aliases, blocked commands, timeouts, and unsupported versions, and uses
the one qualified literal path consistently for packages, voice setup, and
verification.
Update progress distinguishes checking an existing Jarvis runtime from actually
installing it. Between persisted installer milestones the displayed percentage
advances by one point per second, remains at most ten points ahead of real
progress, and cannot reach 100% until the detached installer reports success.
Starting a later update first replaces the previous operation snapshot with a
fresh zero-percent running state, so a completed 100% bar cannot leak into the
next release.
The progress note is phase-aware: before the bundle swap it warns about the
brief restart; after the new renderer reconnects at the provisioning milestone,
it confirms that restart already happened and describes only background setup.

The `cortex-v*` tag workflow builds/publishes macOS artifacts. The Windows app
release is gated by a separate Windows verification workflow using pinned Node
22, Python 3.12, and Bun 1.3.14. It runs host-portable verifier and browser
matrices, a production standalone build, unpacked Electron packaging, native
asset inspection, deterministic local-model inference, terminal/native bridge
checks, and orphan-process shutdown proof before publishing. The separate WPF
front end remains manually dispatched; it downloads and runs the PowerShell
installer rather than bundling the application. Shared-source regression runs
on macOS without changing its signing/notarization workflow.

Windows support covers the core renderer/Next server, local provider paths,
internal-browser bridge, classic computer-control bridge, terminal, updater
selection, and unpacked packaging. It does not expand product availability:
CapForge remains Apple-Silicon-only until its owner-scoped Windows named-pipe
transport exists, the current CuaDriver descriptor has no Windows runtime
target, and Comp AI CRM remains macOS-only. Their Windows status/install/open
paths are verified to fail closed rather than being hidden or advertised as
available.

**Cortex Builder** is an App Store add-on that turns Cortex into a multi-app
development and release studio. Its compiled target registry currently contains
Cortex and CallBot. The picker changes the active Develop checkout, repository,
sync/candidate/job history, release tag namespace, and build contract without
accepting an arbitrary repository URL or command. Preparing a missing checkout
uses the hosted short-lived credential and the selected target's dependency
step. A source or package failure rolls the installed flag back.
Builder itself has no second application to download or update. Cortex releases
can build on Apple Silicon or Intel macOS; CallBot releases require Apple
Silicon. Windows keeps its CI-based release path.
Builder sessions and Mini App sessions share one project bar below the composer
(`ProjectRunBar` in the `ProjectSessionBar` shell, first in the footer row) with
one button set in one order: the kind and project name with the run state as a
coloured dot (named on hover), then **Run** (it becomes **Reload** once
something runs), **Stop**, **Code**, **Debug**, and the ship action. For Cortex
the run is the Builder-owned development app, Code opens the session's Changes
review, Debug opens the running dev app's UI (its loopback URL) in one Cortex
window with DevTools attached (`electron/builder-dev-debug-main.js`, loopback
http origins only, no navigation away), and **Release** opens Builder. For a
hosted Mini App the run is its preview window: Run opens it, Reload reloads it,
Stop closes it, the dot stays green while it is open (closing it by hand turns
it grey), and Debug opens it with DevTools. Once a Mini App is installed as a
native Electron app with its runtime ready, the run is its local process
(Start, Restart, Stop; an amber dot when it runs an older build) and Debug
opens its process diagnostics. Code opens the entry file, and **Release** opens
Builder on that mini app (as the sidebar's Builder badge does); without Builder
there is no Release. Installing as an app stays on the HTML file links in the
chat. In a narrow composer every action
collapses to its icon. Both kinds carry a status line under the session name
(`ProjectStatusLine`, SessionHeader's `headerSubline`). A Builder session's
(`BuilderStatusBadge`) shows the release status (needs sync, ready to release,
up to date, …), or, while one runs, the release phase with its elapsed time or
the development app's steps; clicking it opens Builder. A Mini App session's
(`MiniAppStatusLine`) shows its run state (Not running, Running, Older build),
the launch steps and a filling bar while it starts, or the error when it fails;
clicking it opens Builder on that mini app. It replaces the card that used to sit pinned above the chat.

**Session apps toolbar.** Every local CLI session has the toolbar under its
composer (`components/session-apps/`), whether or not it builds a mini app yet;
web conversations do not. It sits first in the footer row, before the project bar
described above, and folds to the left into one button (a dot while something
runs); the choice is remembered. **Apps** (with the number running) opens one
list of the mini apps: with Cortex Builder, every project it created or adopted
and every app installed with “Install as app”; without it, the installed apps.
Each row shows the state and what is running (a preview window, installed app
windows, the installed native app, a background page, a native development process, with the log excerpt
when that failed) and can preview or open the app, start or restart a native
development process, stop everything running for it, or open it in Builder.
**Stop all** ends every run. State is read every 2.5 s while the list is open
and every 15 s otherwise, only while the window is visible.
Folding and unfolding it animate (content and the project bar slide and fade,
the width glides); reduced-motion preferences switch instantly.

With Cortex Builder the list starts with **Cortex** itself (**W3I** in W3I). A
click moves to the latest chat in its source checkout, or starts one there, and
makes Cortex Builder's active target; from a session working on an app Cortex
asks first. The row starts, restarts and stops the Cortex development app
without changing Builder's active target, shows its steps and error excerpt,
counts in the running total, and **Stop all** includes it; **Stop** on a failed
run that has already exited clears it. The hammer opens Builder on Cortex.
Cortex has no delete or uninstall action here (Settings › Uninstall removes the
product). When Builder's active target is another app, its
development app is listed under its own name while it is not stopped.

**Uninstall** on an installed app's row (desktop app only) shows the desktop
app's own confirmation, then removes the window, launcher, browser data and
snapshot. The project files stay. With Cortex Builder the app remains in the
list as a project of its folder, under the same name, entry page and Builder
record (repository, synced commit, release); without Builder the list holds
only installed apps, so it leaves the list.

A session without a project bar also shows **Make it a mini app**; **New mini
app** in the list does the same there. It asks for an idea (optional when there
is a conversation to build from) and sends an ordinary turn in this session that
asks for the app in a new `./mini-apps/<slug>/index.html`, so the discussion
stays its context; the project bar appears once the agent links the file. A
session that already works on an app is never taken over: **New mini app** then
needs an idea and opens a new session — with Cortex Builder in a new project
folder of its own, as it does from a Cortex development session; without it in a
new `mini-apps/<slug>/` folder — and the current app and session stay as they are.
Nothing is sent while the agent is answering or the session cannot take a turn.
An app made this way belongs to its conversation: it is not remembered as the
folder's app, so other sessions in that folder keep **Make it a mini app**.
The dialog shows the folder under **Saved in** before anything is sent: the full
path, following what is typed, or `~/Documents/Cortex Mini Apps/` when Builder
creates the project and names the folder itself.

**Delete app** on a row (desktop app only) asks first and says what goes: an
installed app is uninstalled (launcher and saved data), and a folder that holds
only that app (under Builder's mini apps root, or a toolbar-made
`mini-apps/<name>-<id>/`) is moved to the system Trash; any other folder keeps
its files and is not adopted again. GitHub repositories and releases are not
touched. A checkbox, off by default, also deletes the sessions about the app —
the one that wrote it and, for an app-only folder, the chats in that folder —
listed by title; a session that also wrote another listed app is kept.

Clicking another app in the list moves to its latest chat. From a session that
works on an app Cortex asks first; when that app has no chat, or its latest chat
is the one on screen, a new chat starts in its folder; a deleted authoring session is never
resumed. Without Builder the target
is the installed app's authoring session. A session whose folder is an app but
whose transcript has not mentioned its files still shows that app's bar.

The rail's **Target** picker (`BuilderTargetPicker`, in both studios) chooses
what Builder works on: **Cortex** (the release studio below), one of the
user's mini apps, or **+ New mini app**; picking a mini app opens the Mini app
studio on its Source step. Both run the same five steps from
`components/cortex-builder/builderFlow.ts`, drawn by the shared
`BuilderStepNav`: Connect account → Source → Sync source → Set up release →
Publish. Only how a step gets done differs: Cortex clones its source from a
repository, a mini app generates it from a template (with a preview) and
syncs it to a repository in the same GitHub account; its release step holds
the manifest and permission level 1–3, and it publishes to
the Cortex App Store (macOS) and/or a native installer. The Mini app side
(`components/cortex-builder/mini-app/`) manages its sources in step 2
(`lib/builder/mini-apps.ts`, `/api/builder/miniapps`). The repository list in
step 2 needs the shared GitHub connection: without one the step offers **Connect
GitHub**, and a list that cannot be read shows the error instead of a spinner
(refresh retries). Sources are **New mini
app**, projects Builder generated under `~/Documents/Cortex Mini Apps/<id>/`
(remembered in Builder's own `miniapps.json`, never inside the project), and
every app installed with **Install as app**, since Builder is where an app goes
to be packaged or published; the Target picker lists them under Mini apps. In the sidebar, a project under `~/Documents/Cortex Mini Apps/` carries the
same Cortex Builder badge as a Builder workspace; clicking it opens Builder
with that mini app selected (a Builder workspace's badge selects Cortex). On the
open session's project, the badge and the project bar's **Release** select the app
that session builds, including one in its own `mini-apps/<slug>/` folder; a folder
without an app of its own carries the badge too and selects the newest such app
in it.
**Generate** (template plus description, studio clicks only) creates the
folder, closes Builder and opens an ordinary Cortex chat there whose first
message asks for an `index.html` entry, so Cortex's app-authoring guidance
(runtime contract, `window.cortexApp.storage`, **Install as app**) applies
unchanged. **Open chat** resumes the source's existing chat through the shared `cortex:open-session` event: the newest chat in its folder from the session catalog (`/api/builder/miniapps/chat`), otherwise the session that wrote the app; only when there is neither does it start a new chat in the folder. The entry is the
project's `cortex-miniapp.json` `entry` when present, else `index.html`; once
it exists the studio previews it in a frame sandboxed without same-origin and
with a CSP that blocks all network requests. Builder's open-in-folder callback now uses the
sidebar-selected provider for every new chat it starts, including Develop's,
instead of the open chat's provider or Claude. A mini app a chat wrote in any other folder (a sidebar Folder, Downloads) is adopted the same way: once the project bar detects the app, Cortex calls `POST /api/builder/miniapps` `{action:"adopt",path}` (the folder must hold the entry; nothing in it is changed), so the folder gets the Builder badge and is listed as a Target (named after the entry's HTML title, else the folder). An app made from the toolbar adopts its own `mini-apps/<slug>/` folder rather than the session's. The adopt call also stores the authoring session as the source's `origin` `{provider,slug,sessionId,path}` (once), so a new chat in that folder, which mentions no HTML yet and has no provider session id, still shows the project bar: the bar inspects the app through the origin session (Cortex rechecks provenance there). Detection failing right after the app is written (the provider has not flushed the transcript) is retried at 1.5, 4, 9 and 16 s instead of waiting for a session reload. Only Publish carries a badge (**Builder Pass**),
and its **Get Builder Pass** link opens https://www.thisiscortex.com/ in the
external browser. The Publish step also takes a **Builder Pass license key**:
Cortex asks thisiscortex (`POST /api/builder-pass`, a hardcoded key list there
for now) and saves the key only when it is accepted; the pass shows as a chip in the popup's title bar (amber until active, green after; a click opens the key entry or **Remove**), and Publish shows a lock warning until then. The pass shows as active
with **Remove**, and an unreachable service keeps the saved key and offers
**Retry**. Steps 4 (Set up release) and 5 (Publish) stay locked in the step list until the source has been synced to GitHub once. The publish and retry-Windows actions are refused (`BUILDER_PASS_REQUIRED`) until the pass is active; building and syncing stay free. The **Release** button of a mini app's project bar (`components/session-apps/ReleaseButton.tsx`, in both `MiniAppSessionBar` and `CurrentAppBar`) is disabled until the pass is active (a small lock on its icon), a green **PASS** chip sits on the bar's top-left border once it is, and without a pass a green **Activate Pass** button opens the Builder Pass checkout dialog (a retry icon when the service is unreachable). Every holder of the status is updated through a `BroadcastChannel` and the `cortex:builder-pass-changed` event, so a purchase shows at once. Cortex Builder sessions' Release is not gated.

**Packaging a mini app (native-host installers).** Sync, Set up release
and Publish are live (`lib/builder/miniapps/`, `/api/builder/miniapps/release`,
`useMiniAppRelease`). They reuse the Cortex release machinery end to end, and
steps 3 to 5 render the same components as Cortex (`SyncFlow`,
`ReleaseSetupStep` with the Small / Feature / Major size tiles and a Windows
switch, then `NextReleasePanel`, `BuilderReleaseProgress` and
`BuilderReleaseResult`); the hook maps a mini app's job into Cortex's
`BuilderJob` shape. The release size is sent as `kind` and picks the next tag;
on a Mac, the macOS DMG is always built (shown as "Always built"), for Apple
Silicon, Intel or both (`--arm64` / `--x64`, one DMG per architecture), and can
be Developer ID signed and notarized with the same signing setup and
`/api/builder/signing` files as Cortex (the kit's config reads
`MINIAPP_SIGNED` and the notary key from `CORTEX_SIGNING_DIR`; unsigned builds
are ad-hoc signed). The rail carries the same source panel as Cortex (folder,
branch, synced commit, **Open as project**). Step 2
uses Cortex's list pattern (filter, refresh, one radio row per mini app plus
**New mini app**; no preview). Like Cortex, a release also uploads
`install.sh` and `install.ps1` (bundled in `installer/miniapp-kit/`, never from
the project) beside the installers. On macOS each sync also commits
`cortex-icon.png`, drawn from the icon chosen in “Install as app” (default
initials when none was), which the release config uses unless the app declares
its own icon. The Sync step compares the folder with the last push on opening and
on window focus, and offers **Push** first when there are new commits or unsaved
changes. The result shows the same copyable
install commands: `curl ... install.sh | MINIAPP_PUBLIC_REPO=… MINIAPP_VERSION=… bash`
(a private repository uses the asset API with `GH_TOKEN`, as Cortex does) and
a PowerShell `irm … install.ps1 | iex` for a public one. `install.sh` mounts the
DMG, copies the app to `/Applications` (`MINIAPP_INSTALL_DIR` overrides) and
opens it; an existing app of the same name is replaced only when it has the same
mini app bundle id, otherwise the install stops.

On Windows x64, the server selects the managed `dist:win` recipe and a local
`<slug>-<version>-win-x64.exe` NSIS installer. Set up release always shows Windows
on this PC; remembered Mac architecture/signing/store choices do not select a
Mac target. Apple signing and the macOS App Store package are rejected by
Windows preflight and hidden in its controls. `buildWindows` remains the optional
Actions build on a Mac; turning it off on a PC does not disable the local EXE.
Git for Windows Bash, jq, Bun and Node are required. The trusted driver still
checks the tagged source and declared artifacts before publishing. A public
release offers a tag-pinned PowerShell command; private repositories offer
authenticated GitHub downloads. Host identity comes from Builder status even
before an app is selected, rather than from the presence of an app record.
Windows cannot create this pipeline's Mac DMG locally: use a Mac/macOS runner.
Mac build, signing, architecture and optional Windows Actions behavior is retained.

Mini App install-error, toolbar-error and native-debug copy controls use the
workspace's native clipboard bridge, with the browser API retained for web-only
use. Windows frozen Electron dependency preparation uses a short temporary
execution path to the existing trusted workspace; source and receipt identity do
not change.

**AI in a released app.** Sync vendors the bundled CLI SDK into
`vendor/miniapp-cli-sdk` (even when the app's ignore rules cover `vendor/`),
adds it to `package.json#dependencies`, and writes the managed
`electron/cortex-cli.cjs`. A scaffolded shell calls its `registerMiniAppCli()`
and its preload exposes `window.miniAppCli` (`status`, `run` with streamed
events, `cancel`) to the app's own packaged page only. The user picks provider,
working folder, write access (default-cancel dialog, bound to folder and app
version) and conversation keeping in the app's native **AI** menu; the page
sends only a prompt and optional model. Scaffold files of the earlier kit that
were never edited are updated; edited ones are left alone. Sync refuses with
`MINI_APP_CORTEX_AI_ONLY`, before writing anything, an app whose AI only calls
`window.cortexApp.llm.invoke`, or whose page calls the CLI while its own shell
does not serve it. An app launched from Finder has a bare `PATH`, so when a CLI
is not found the SDK also searches the login-shell `PATH` and the usual install
folders.

**Check of the built app.** Between building and uploading
(`lib/builder/miniapps/smoke.ts`), each built architecture's `app.asar` must hold
`dist/index.html`, the relative scripts and stylesheets it names, and the CLI SDK
when `package.json` depends on it; then the app
the host can run is started once with a throwaway profile and none of Cortex's
environment, and a window must show something within 30 s (it appears on screen
briefly). A failure ends the release before anything is published. Windows
installers are not started.
The Windows path checks the x64 PE and unpacked Electron archive, then starts
the unpacked EXE and requires a nonempty page. Electron utility-process archive
reads use `original-fs` on Windows to avoid treating external ASAR bytes as a
virtual directory. Teardown stops the owned Windows process tree and retries
temporary-profile removal asynchronously; macOS keeps its process-group cleanup.

**Submitting a mini app to the Cortex App Store** (macOS, v1). Sync writes
Builder's App Store source into the app folder (`appstore/`: a manifest-driven
`artifact` app whose artifact is the mini app's own `.app`, an Open service, the
install check and the pre-uninstall stop). Step 4's **Cortex App Store
package** switch adds to a release one `.app.tar.gz` per architecture, the
package `mini-<slug>-<version>.tar.gz`, its manifest, the icon and
`mini-<slug>-<version>.release.json`; the check then requires a public release
repository (Builder never changes visibility). Under the published release,
**Run Store check** downloads those assets anonymously, verifies them with the
registry's and engine's own code, installs both architectures into a scratch
folder, starts this Mac's build once, requires the released commit to carry
exactly Builder's `appstore/` files and the app id to be free in the signed
registry. Ad-hoc signing passes with an "unidentified publisher" note;
Developer ID releases are checked for their Team ID and with Gatekeeper at
install. Only a passing check of the latest release opens the listing form
(tagline, short description, description, category, free or paid, email);
the submission pins that version, so every new version is checked and submitted
again. These submissions are reviewed on the team sheet's own "App Store
submissions" tab with their own columns, apart from Cortex release submissions
on "Submissions". Uninstalling from the store stops the app and keeps its data. Listing
previews and a Windows store package are not collected yet. The team re-checks
with `bun run review:miniapp-store` before signing a registry entry; the whole
review-to-listing procedure is in `docs/MINIAPP_STORE_REVIEW.md`.

**Ask the agent to fix it.** Under a Sync refusal about the project's own shape
(`MINI_APP_NOT_NATIVE`, `MINI_APP_PACKAGE_INVALID`, `MINI_APP_ENTRY_MISSING`,
`MINI_APP_CORTEX_AI_ONLY`) and
under a failed check, a button starts a new chat in the app folder and sends the
reported problem with the layout a release needs. Builder never rewrites the
app's code itself.

**Accented names.** The packaging config writes `CFBundleName` in the same
Unicode form (NFD) that electron-builder uses for the helper apps; with the two
forms apart, a Mac app named with accents ("Café noël") quits on launch.

**Names.** The installed app is called by its own name (`lib/builder/miniapps/naming.ts`:
`package.json` `productName`, else the manifest name, else the HTML title, else
Builder's record). A slug of it names the bundle id
(`app.cortex.miniapp.<slug>`), the installers and a new GitHub repository, which
takes `<slug>-2`, `-3`, … when the account already has that name. Once the folder
holds `electron-builder.cortex.cjs`, the slug written there is kept, so renaming
the app changes only its displayed name. **Sync
source** generates into the app's own folder; no copy is kept elsewhere. A plain
HTML app becomes an Electron project in Cortex's native layout
(`docs/MINIAPP_NATIVE_LAYOUT.md`): `package.json` (exact Electron 45, pinned
electron-builder, `cortex:build`/`cortex:run`), `electron/main.cjs` and
`preload.cjs`, `scripts/cortex-build.cjs` (copies the app into `dist/`). These
are written once and then belong to the app. An Electron project already in that
layout is packaged as it is; one that is not, or a Tauri project, is refused with
the reason. Managed on every sync are `electron-builder.cortex.cjs`,
`.github/workflows/cortex-release-windows.yml`, the `dist:mac`/`dist:win`
scripts and the electron-builder dependency; missing `.gitignore` rules are
appended (including Cortex's `.config.cortex.json`, which holds a local path). Builder refreshes `bun.lock` without touching `node_modules`, uses the
folder's own Git repository (creating one there, even inside a parent
repository), commits, and pushes through its own `cortex-release` remote, never
`origin`, to a private repository it creates in the connected account (or the one
chosen in Source). Secrets (`.env*`, `.npmrc`, key files) staged or anywhere in
that history, symbolic links, more than 5,000 files / 200 MB, and folders as
broad as the home folder or Documents are refused. Because the folder is now an
Electron project, installing or updating it as a Cortex app follows the native
trust flow. Like Cortex's source sync, the push is guarded: when the repository already holds commits the source lacks (another app's source, a README) it is refused with `REMOTE_HAS_OTHER_COMMITS`; the Sync step then offers **Replace GitHub history and push** (`overwriteRemote`), which first keeps GitHub's current head on a `builder-backup/<date>` branch, and git's own error text is shown for any other push failure. **Check
release** runs the preflight (Mac host, git/curl/bun/jq, synced and pushed
commit, free tag, free disk, and for Windows the Actions workflow and the
`workflow` token scope). **Publish** builds the synced commit in a temporary clean clone, tagged only there, with
the same two-phase `cortex-release-driver.sh` as Cortex: the build phase runs
the fixed recipe (`bun install --frozen-lockfile`, `bun run dist:mac`, which
runs the app's own `cortex:build` first) with no
GitHub token; Node validates the one declared DMG
(`<id>-<version>-mac-<arch>.dmg`); only then does the publish phase get the
token and create the release (`v<major>.<minor>.<patch>`). The optional Windows
installer (`<id>-<version>-win-x64.exe`) builds on GitHub Actions through the
shared cloud engine (platform `miniappWindows`, pin tag
`builder-miniapp-windows/<tag>`) and is copied into the same release. The macOS
build is ad-hoc signed, not notarized. A Windows PC cannot release a mini app
yet. All release actions are studio clicks only: the route refuses the Builder
MCP. The
chosen kind is a per-viewer localStorage preference that falls back to Cortex.

It authenticates with a GitHub personal access token (primary) or, as the
secondary flow, the user's own GitHub CLI login (`gh`). There is no GitHub App
to install. **Create token on GitHub** opens the classic-token page
(`/settings/tokens/new?scopes=repo,workflow,user&description=Cortex%20Builder`) in
Cortex Browser; the Builder overlay steps aside while it runs. The user signs in
(GitHub's own login, 2FA and sudo prompts) and presses **Generate token**
themselves. Cortex only brings a signed-in user back to the token page if GitHub
dropped the redirect, aligns the description and the repo/workflow boxes, and
never submits the form. When GitHub shows the new token it is validated
(`ghp_…`/`github_pat_…`), copied to the clipboard, saved through
`POST /api/builder/auth` (`pat`), the browser tab is closed and the overlay
returns. A token pasted by hand is still accepted, and a token missing the
`repo`/`workflow` scope is flagged with an offer to create a new one. The flow
lives in `electron/github-pat-capture.js` (fixed URL, scopes and selectors; no
caller-supplied script) and times out after 15 minutes. For the CLI flow, step 1
checks the machine: without `gh` it offers `brew install gh` (or the
cli.github.com link); with an existing `gh` login it offers **Use the existing
GitHub login**; otherwise **Sign in with GitHub** runs `gh auth login -w -s
repo,workflow,user` (`user` only to read Actions minutes) as a hidden subprocess and shows the one-time code it prints in
Builder's own UI. Builder asks `gh auth token` whenever it needs a token and
keeps it in memory only, so `auth.json` holds no secret in gh mode; **Use a
different account** only forgets Builder's connection and never runs
`gh auth logout`. If the login lacks the `repo` or `workflow` scope, **Grant
permissions** runs `gh auth refresh`. Release-workflow sync is on only while the
login has the `workflow` scope. After login Builder creates or reuses the
selected target's account-owned distribution repository
(`cortex-ai-sessions-dist` or `callbot-dist`). It is created public by default;
an existing repository is used as it is, **including a private one** (visibility
is never changed), and `CORTEX_BUILDER_DISTRIBUTION_PRIVATE=1` (or
`githubDistributionPrivate` in `builder/config.json`) creates a missing one
private. A private distribution repository publishes normally, but its install
command needs a read-only `GH_TOKEN`, the App Store never redirects to that
build, and the DMG option is unavailable. Step 2's create options: **Create
<repo> for me** is the primary action; creating it on GitHub is a link. Readable source repositories are
listed separately from that destination. The sign-in page opens automatically in
the user's default external browser; the displayed verification-page button uses
the same external-browser path so it is never hidden behind the Builder
overlay. Reading the private upstream source still uses the hosted, licensed
read-only token, not the user's login.

The overlay keeps its five steps (CallBot is not offered in the Target picker;
a workspace left on CallBot switches back to Cortex once): connect GitHub,
choose the source repository, sync your source, review the release candidate,
then build and publish. **Sync source** commits whatever is in the selected
target's source checkout and force-pushes it
to the selected repository — your working copy is the source of truth and is
published exactly as it stands. It refuses outright when the checkout has an
unfinished merge or rebase, or when conflict markers are still committed, rather
than publishing source that cannot compile. Releases are built from GitHub, so
the first sync cannot be skipped: while Builder has no record of a push from
this machine it asks GitHub for the default branch (cached for a minute in
`status.remoteBranch`); only when GitHub has none does step 3 hide **Skip** and
explain why, otherwise it compares the local commit with GitHub's head. A release step that finds the repository
without its default branch fails with `SOURCE_NOT_SYNCED` (shown as a notice
that leads back to Sync source) instead of git's raw checkout error. Builder then clones the default
branch into its own build workspace, proposes the next valid target-prefixed
patch/minor/major version, verifies the manifest-declared toolchain, source
files, identity, free disk, branch SHA, permissions, and tag availability, and
runs Cortex's generic split build/publish driver with live logs and process-tree
Stop. The workspace-controlled build child receives no GitHub token or token
path; only the later Cortex-owned publish child receives it. Successful public releases
show a tokenless tag-pinned install command; private releases show an
authenticated asset-API command containing `$GH_TOKEN`, never the Builder
credential.

Releases are unsigned by default; an operator with local Developer ID
configuration can enable signing and pick `notary.env` and `AuthKey.p8`
individually. Builder keeps owner-only copies of them, and each can be removed
on its own from the signing checklist (the originals are untouched; the
Keychain certificate is only read, never removed). The checklist keeps each
item's instructions behind an ⓘ hover, and its Apple Developer / App Store
Connect links open in the system browser.
With both signing and DMG enabled, Builder requires the folder, strips
disallowed resource/Finder xattrs, and publishes the installer only after its
app and disk image pass Apple notarization and stapling. For a public
repository, an optional branded W3I DMG installer is built from the same
release, embeds the selected repository and exact tag, and is uploaded as
`W3I-Installer.dmg`. A private source repository can still produce it,
because the source credential is used only during the local clone and build and
is never embedded in the installer.

The left rail carries the source card for the active Develop
checkout (`~/CortexDev/Cortex-AI`): its branch,
uncommitted-file count, and current commit,
with a prominent action to open it as a Cortex conversation. Download appears
before the checkout exists, and Repair appears
only when the checkout is unreadable; a healthy checkout does not show a
redundant maintenance action. There is no separate development
surface — conversations, terminal, and the browser are Cortex's own.
For Claude conversations, an untrusted Builder checkout starts without loading
its repository-supplied `.claude/settings.json`; Cortex does not silently accept
Claude's trust dialog or grant the checkout's configured tool permissions.
Release options such as DMG and Developer ID signing appear only when the active target
declares those capabilities. After a successful CallBot publish, the user may
explicitly opt into **Install CallBot from my own build**; the App Store uses
that public owner-matching pinned release only while the switch remains on. Its
installer receives the validated distribution `owner/repo` and release tag, so
its generic upstream defaults cannot redirect an own-build install elsewhere.

When a local conversation is open in that checkout, Cortex keeps the release
studio closed by default and shows a compact **Cortex Builder** status bubble in
the transcript instead. It stays pinned at the top while the transcript scrolls,
polls the same local Builder state used by the studio, and names the current
release step. A pending release confirmation exposes its exact target and asks
the user to confirm or cancel in a later text or voice message; opening the
full overlay remains optional and never provides an approval button. The bubble compares a candidate's source commit to
the most recently completed release: it shows **Ready to release** only for new
code, rather than merely because preflight calculated the next version number.
When the same commit is already published it reports that the release is up to
date; uncommitted checkout changes instead prompt the user to sync first.
An agent in that Builder-enabled conversation can honor an explicit “open/show
Cortex Builder” request through the non-mutating `open_builder` MCP tool;
Cortex receives a short-lived UI request and opens the overlay without treating
it as a release action. MCP tool schemas are fixed when a provider session
starts: if an older live session does not list `open_builder`, it must not fall
back to Computer, shell, browser, App Store, or the retired standalone app; the
user reopens or starts a Builder session to obtain the current tool set.

**Quitting Cortex** ends what it started: Electron main refuses new native
development runs and stops the running ones, and `/api/host/quit` stops every
Builder development app, including a process tree left by an earlier Cortex that
crashed or was killed (a tree whose owner is still alive is left alone). On macOS
closing the window is not quitting, so runs continue. Not covered: apps the user
launched outside Cortex, such as a separately installed native app; dev servers
an agent started from a chat; and native Mini App development processes left by a
Cortex that crashed.

The add-on also registers a product-scoped `cortex_builder` MCP server for
conversations that opt into it. Its read tools report Builder, auth, repository,
workspace, candidate, preflight, and job state. For a first-time user, an agent
can start the GitHub CLI sign-in (installing `gh` first when it is missing) and open the external GitHub verification page,
then show the code so the user only needs to enter it and authorize access. The
Builder popup stays closed; the existing sticky ChatView Builder header reports
the connection stage. After showing the code, the agent keeps the same turn open
on a bounded MCP wait that polls Builder's authoritative auth state. It reports
success, failure, or expiry automatically, so the user does not need to send a
separate “done” message. Once connected,
it can list and select an exact authorized repository or create and select the
default account-owned source repository when explicitly requested. Its other
action tools can push the source checkout, request a publish or retry, stop a
running job, open the Builder UI, or request a source clean. **Publish, retry,
and source clean always require a later, explicit human text or voice
confirmation.** A source-clean request is pinned through the compiled target
registry to that target's configured Develop checkout and official branch; callers cannot
provide a path, repository, remote, branch, or ref. Confirming fetches the
latest official commit, hard-resets the checkout, and permanently removes local
commits plus modified, untracked, and ignored files. It then repeats initial
clone preparation: applies the target's collision-safe development identity,
creates a new one-commit `main` history authored by Cortex Builder with no
official remote, and reinstalls the pinned Bun dependencies. Before replacement,
Clean stops and waits for any Electron development process started by Builder;
it rejects a concurrent restart until cleaning finishes. The request itself changes nothing and
expires after five minutes. An agent may also start, inspect, or stop the
development app through target-aware MCP tools. They always run the
manifest-declared command in the configured Develop checkout, install
dependencies if they are missing, and automatically select the first free
loopback port from that target's disjoint bounded range. The selected port and URL
are returned to the conversation; callers cannot supply a command, path, port,
or arguments. The agent follows a fixed development loop: start once, keep
editing while React, CSS, routes and `lib/` hot-reload, and call
`restart_electron_dev` only after changes that cannot hot-reload (`electron/`,
config, `.env`, dependencies). A restart stops the whole owned process tree,
including the Next and Electron processes the launcher starts in their own
process groups, and waits for the fresh app on the same port until its window
has loaded or it fails; a broken Electron main process counts as a failure even
though its error dialog keeps the process alive; on failure the agent reads the
log tail, fixes the cause and retries, telling the user after three failures in
a row. While it runs, the Builder status line under the session name shows the
steps in one line (stop old app → install, when needed → pick port → launch →
ready) with the elapsed time, ending in a success state with the start time
(the URL on hover) that folds away after a few seconds, or an error state with
the first line of what broke (the excerpt on hover) until dismissed. The
project bar below the composer has the app's state dot and **Run** (then
**Reload**), **Stop**, **Code**, **Debug** and **Release**, so the user can start, load code changes, or stop the app by
click; the click runs the same Builder-owned run as the agent's tools and shows
the same progress. A release request likewise only parks a single-use
five-minute confirmation with the target, repository, tag, and commit pinned to what the
agent read; it rereads and matches that pending target before its dedicated MCP
confirmation action can start the job. The user can also decide it with a click
in the Builder release studio: Publish and Retry there confirm on click, and an
agent's parked request shows Confirm and Cancel buttons. Only a same-origin
request from the studio counts as a click (never one with the MCP token), so a
web page cannot approve a release. If the exact
target expires before that later reply, `confirm_publish` atomically recreates
and consumes only the unchanged target in the same explicit-confirmation turn,
so the user is not asked twice. The confirmation call stays attached to the
terminal Builder job, keeping live progress available to voice steering and
returning the exact pinned install curl after a successful publish. Cortex
Builder releases are stable GitHub releases (CallBot's stay prereleases), so
the newest one is "Latest": the DMG and EXE installers install it, while the
Terminal/PowerShell commands pin the exact tag. On a Mac, the optional "Also
build Windows on GitHub Actions" (off by default: it uses the user's Actions
minutes) starts the Windows build together with the macOS build: Builder pins
the commit with a `builder-windows/<tag>` tag in the source repository (the
release tag itself would start `release.yml`'s macOS cloud build), dispatches
the synced `Windows Release` workflow on it, follows the run, and once the
macOS release is published copies `Cortex-Installer.exe`, `Cortex-win-x64.zip`
and `install.ps1` into it. The workflow builds the `.exe` (x64) against a
profile rewritten to the user's distribution repository. A retry of the same
tag and commit keeps a Windows build that is still good. On a Windows PC,
Builder releases Windows only: locally with Cortex's bundled
`release-windows-local.ps1` (stable, `BUILD_EXE=1`, `.exe` pointed at the
user's repository through `CORTEX_INSTALLER_DISTRIBUTION_REPO`, which needs a
source whose `build-installer.ps1` supports it and the .NET 8 SDK), or, with
the same option, on GitHub Actions instead, in which case Builder creates the
distribution release itself. Download links use the tag URL, never the
draft-time `untagged-…` one. The release studio hides the safety checklist
once a build starts and shows the result as one card per platform: the
installer download and the pinned install command (no zip downloads, the log
folded away); the Windows card appears only when Windows was built, says when
the account had no Actions minutes left, links a failed run, and offers a
retry. Stop stops the whole release: the build on this computer and the
Windows build on GitHub Actions, whose run is cancelled (or, if GitHub has not
created it yet, cancelled as soon as it appears). A Windows build still
running after the macOS half finished has its own Cancel button (click twice);
"Build Windows again" starts a new one. The macOS release never waits on or fails
because of the Windows half. Finder's `.DS_Store` files are dropped right
before every packaging check of `.next/standalone` and its packaged copy, so a
Finder window on the checkout can no longer fail a release.
Under the Windows checkbox the studio shows the source owner's GitHub Actions
minutes left this month (Windows minutes count twice) and about how many a
Windows build uses, measured from the last run; a public source repository is
free. Reading usage needs a token that may read billing (`gh auth refresh -s
user`, or "Plan: read" on a fine-grained token); without it the studio says
so and how to allow it. Too few minutes is an advisory safety check, since a
spending limit can still pay for the run.
Once a release is published, the Publish step also offers "Submit to the
Cortex App Store": app name, description, free or a USD price, the installer
download links (prefilled with the release's `latest/download` links, limited
to the release repository) and a contact email. Submitting is a click only, not
an agent tool; thisiscortex.com saves it as a `pending` row in the team's
Google Sheet for review. The team reviews in the sheet by setting Status
(pending, approved, rejected, published) and optional Review notes; the studio
re-reads them at most once a minute (or on "Check status") and shows the
status, with the notes, e.g. why a submission was not approved. "Edit and
resubmit" sends a new submission and the sheet marks the replaced one
canceled. Listing in the App Store itself is still done by the team.
Because these tools can
force-push your source, and
because the accompanying instructions forbid `git push` entirely, they are
opt-in per conversation rather than switched on globally by installing.

Pushing code through `request_source_sync` is deliberately the *only* route out
to GitHub for an agent working in the Cortex source: an agent with shell access
would otherwise push with whatever credential the machine happens to have, and
land the work on the wrong remote.

On the initial Cortex source clone, Cortex changes the checkout's Electron
bundle ID from the official application identity to
`com.local.cortex.development` and its packaged/install name to
`Cortex Development`. These generated local changes are intentional: a release
built from the development checkout has both a distinct macOS bundle identity
and a distinct `/Applications/Cortex Development.app` destination, so it does
not replace the official `/Applications/Cortex.app`. Later fast-forward checks
never reapply or overwrite the user's chosen identity. Builder releases are
GitHub prereleases, so the production installer's stable lookup never selects
them.

Builder publishes only into the generated public distribution repository. Its
release script creates the release tag through the Releases API after validating
the built archive, rather than pushing the source tag through Git. Because Git
objects cannot be referenced across repositories, the distribution tag targets
its initialized default branch while the Release body records the exact source
repository and SHA. The existing source `push.tags` workflow therefore does not
race the local build. A retry may replace the three same-named assets and
optional DMG only when that source metadata still matches the original job.

Uninstalling the add-on clears its install flag; the GitHub token, jobs, and
build clones under `~/.cortex-ai-sessions-w3i/builder/` and the user-owned Develop
checkout under `~/CortexDev` are left alone. Upgrading from the pre-add-on
standalone `Cortex Builder.app` removes that bundle and its managed state once,
carrying the stored GitHub token over when it is still readable.


Re-running a platform installer installs missing or updates only recognized
Cortex/vendor/npm-managed Claude, Codex, Antigravity, and Grok CLIs. New
installs use stable releases; existing Grok installations retain their selected
vendor channel. It preserves explicit `CLAUDE_BIN`, `CODEX_BIN`, `AGY_BIN`, and
`GROK_BIN` values—whether inherited from the process or present in the fixed
user config—and other unrecognized custom paths. The public raw installer is a production artifact:
the sync workflow reads it back byte-for-byte after publishing, and release
workflows refuse to publish while it differs from source.

## 28. Important non-features and limits

- No conventional multi-user/server deployment model; the app assumes trusted
  local-machine access.
- No Linux packaged release workflow is present, although parts of Local LLM
  discovery and computer control contain Linux support.
- Web conversations do not get local-agent permissions, tools, Git, goals, or
  steering. Gemini and Grok.com are limited to the current 100-conversation
  provider window and text sends in existing threads; they do not support
  create, attachments, Continue-in-CLI, or Stop.
- Local LLM does not support steering.
- Antigravity imported IDE history is read-only.
- Usage excludes Local and Grok and uses current pricing rather than historical
  price-at-event.
- Internal browser fallback mode does not equal the Electron native browser.
- Extension compatibility is substantial but not a complete Chrome runtime.
- Desktop macro replay uses absolute coordinates and can be environment-fragile.
- Local Business and Direct-number Call Concierge is a disabled, fail-closed
  foundation only. Direct staging yields only an inert masked review target; it
  has no reviewed physical dialing, Contacts/FaceTime/Phone Link integration,
  production call-audio package, unattended execution, or reservation/booking
  confirmation feature. Its unsigned, four-device macOS route is an explicit
  development-only path. Its separately gated typed-turn exception can use the
  fixed Phone accessibility adapter and dual-BlackHole profile, then attach the
  muted-first Realtime route only after native connection evidence; neither
  source/verifier success nor that development exception is evidence that a
  production call or Realtime conversation has been physically qualified.
- Remote/private provider APIs and CLI output schemas may change externally.

## W3I Dopamine Mobile link

W3I's sidebar has a **Dopamine Mobile** entry. It opens a dialog where the user
scans, with the computer's camera, the QR shown by the Dopamine mobile app
(Connect a strategy → Web3 Intelligence). Computers without a usable camera, or
users who deny it, paste the pairing code instead. The QR carries the user's
Dopamine community-signal API key, the webhook and a one-time nonce, encrypted
only enough to keep the key unreadable by eye or by a generic QR reader.

On a successful scan W3I sends a **test** signal to the phone's account; only
then is the pairing stored (`pairing.json`, secret). The dialog then shows the
paired account, the last test result, **Send test signal**, **Pair another
phone** and **Unpair**. A strategy or agent can send a **live** signal with
`POST /api/dopamine-mobile-link {action:'send', signal}`; the phone decides
whether it may trade (paired, Automation Pro, live switch on, not paused,
strategy limit). Pairing never enables live trading, and test signals never place
orders. Unpair removes only the desktop copy; the phone keeps its pairing until
disconnected there. The camera is used only while the dialog is scanning (a
short per-window lease), and it is W3I-only (macOS `NSCameraUsageDescription` and
camera entitlement via `electron/entitlements.w3i.mac.plist`).

W3I sessions also get three agent tools on the first-party `cortex` MCP:
`dopamine_link_status` (read-only, never the key), `dopamine_link_check_push`
(posts one **test** signal with the saved webhook and key, then reports
`accepted`, `rejected` with the error code, or `not-paired`; `accepted` only
proves the webhook took it, so the phone's connection status page is the
confirmation) and `dopamine_link_send_live_signal` (a live signal that may open
a real order on the phone, so it needs the acknowledgement `SEND_LIVE_SIGNAL`
and must only follow an explicit user request). They are listed only in the W3I
product and need an active, authorized turn. Not yet automated: a real-camera and
physical-phone proof.

## W3I Fincept Terminal integration

Wrapper 0.1.2 opens its native workspace without a Fincept login or pricing
gate. It retains the signed-out account state and uses W3I's managed provider
for AI; Fincept-hosted data and broker services still require their own
credentials. The native account/plan/logout and Enterprise-startup controls are
absent in this managed flow, while an existing local PIN lock is retained.
The immutable release and corresponding source are published. See
`APPSTORE_FINANCE_APPS.md` for the build and verification boundary.

The W3I-only Fincept manifest app exposes the native financial workstation to W3I
through seven MCP entrypoints and the real native catalog (930 tools at the
reviewed pin), including research/data, analytics, portfolios, paper/live broker
operations, layouts and Action Center queue control. Connected external MCP
servers join the same schema catalog with explicit server IDs; saved large
results have chunked retrieval, and native tools can be re-enabled through a
confirmed Cortex operation. Chat/agents use Cortex's
selected Claude/Codex/Grok provider without a separate LLM key. Cortex starts
the native app on demand and shows native bridge/Python readiness.

Native ExplicitConfirm operations open a one-operation dialog in Cortex, with
resolved account/order mode and effective arguments. Semi-Auto queued orders
can be inspected/approved/rejected from Cortex without changing the account
to Auto. Credential export is blocked. Calls return durable job receipts; Stop
of running work closes the managed terminal/Python process group and the next
call relaunches it. Existing broker orders are not rolled back.

This is a W3I-only Apple Silicon macOS app requiring the shared App API 1.5.
Hosted listings reserve Fincept and Vibe-Trading for W3I; Cortex catalogs exclude
both. Fincept, market-data and broker account requirements still apply. The
immutable 0.1.2 wrapper release is published and the existing signed Store track
resolves it; the public listing can continue to display 0.1.1 until its Vercel
deployment succeeds. `APPSTORE_FINANCE_APPS.md` records the release evidence and
remaining production source-token boundary.

Fincept job Stop is distinct from conversation Stop: chat completion or MCP
disconnection leaves accepted jobs running. The job cancellation tool and the
app Settings Stop button control their lifetime explicitly.

## CLI-Anything tools

The About page includes a **CLI-Anything tools** manager. Its catalog combines
read-only metadata from CLI-Anything with a Cortex-owned trust manifest. Only
entries whose source revision, package/version, entry point, capabilities and
license were reviewed by Cortex can be installed; every other upstream entry is
visible as **Review required** and has no lifecycle action.

The first qualified cohort is Blender, OpenRefine and Mermaid at upstream commit
`34f519533bc175d2fe287ab8316b0dd99bb9cc43`. Install/update/repair creates an
isolated per-tool Python environment and verifies package metadata plus
`--help` before atomically activating a receipt and command shim. It never runs
the registry's install command, a shell pipeline or a global pip/npm install.
Uninstall removes only Cortex-managed environments, shim and contributed guide;
the target application, account and user projects remain external.

An installed harness contributes its packaged `SKILL.md` to Cortex's on-demand
capability guide index without copying files into provider homes. The shim root
is prepended once to the Cortex server process PATH, so subsequent local
provider children can invoke the reviewed entry point through their ordinary
shell/tool and retain normal permission, Stop and transcript behavior. The
first-party Cortex MCP exposes read-only `cli_harness_search` and
`cli_harness_status`; agent-driven installation is deliberately not exposed.
The bundled `cli-anything-builder` guide describes safe build/refine/test/
validate workflows, but generated harnesses remain untrusted until a separate
qualification/import path exists.

### Integrated primary toolbar on macOS

The primary desktop window places sidebar tools and the session header at the
top edge, sharing the native traffic-light row instead of adding a separate
Cortex title strip. Sidebar branding yields its space to those tools. The chat
header reserves the native-button area when the sidebar is hidden; other routes
retain a safe drag strip. Web mode, Windows/Linux and auxiliary windows retain
their existing chrome. See THEMING.md for scaling and drag-region ownership.

### Inline visualization fragments

Assistant-only standalone `visualize{"path":"/absolute/chart.html"}` directives
render sandboxed interactive HTML fragments after streaming settles. Code fences,
inline code and user messages remain literal. Invalid directives and unavailable
files retain a readable fallback. Regular/wide layouts, auto-height and theme
updates belong to `components/visualize/`. Hovering a visualization reveals one
small expand icon in its top-right corner that opens the assembled page (fragment
plus kit, wide mode) in the session's Cortex Browser dock; the frame reports pointer enter/leave
to the host because `:hover` never reaches the transcript over an iframe.
Source registration freezes the first bytes seen for a message reference; later
turns can register updated bytes without changing an earlier cached snapshot.
Widget state is bounded to 16 KiB and is not injected into model prompts.

## Saved realtime voice conversation

Completed realtime user and assistant speech is now saved as text in an app-owned
voice archive and restored when reopening a chat or reloading the renderer. Small
speaker badges beside both avatars identify voice rows, including restored rows.
Typed messages retain their ordinary avatars. This indicator is not a playback
button. The archive contains recognized/produced text, not audio or proof that
every syllable reached the speaker. Interrupted unfinished fragments and speech
from before this archive existed are not automatically recovered. Read/save
failures are visible; voice can continue when saving fails.

The archive supplements provider history without changing provider transcript
indices, Fork, Rewind or Export provenance. It participates in voice startup and
read_session recall; it does not rewrite CLI/provider transcripts.
