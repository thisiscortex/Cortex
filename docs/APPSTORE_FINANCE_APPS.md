# Finance App Store integrations

These three apps follow the [new-app playbook](NEW_APP_PLAYBOOK.md):
their own manifest repository, pinned upstream, the shared App Store engine, and
Cortex/W3I-provided inference. Neither adds a legacy installer or an
`EngineKind` to core.

| App | Product | Market | Status |
| --- | --- | --- | --- |
| [Vibe-Trading](#vibe-trading-app-store-integration) | W3I only | Hyperliquid spot/perps/predictions | Published |
| [Fincept Terminal](#fincept-terminal) | W3I only | Native research, analytics and trading tools | Published at 0.1.2; App API 1.5 required |
| [W3I AutoHedge](#w3i-autohedge) | W3I only | Solana spot | Paper verified; live never funded |

## Vibe-Trading App Store integration

[Vibe-Trading](https://github.com/thisiscortex/cortex-app-vibe-trading) follows
Cortex's [new-app playbook](NEW_APP_PLAYBOOK.md): its own manifest repository,
pinned upstream and installer, using the shared App Store engine and provider
bridge. No Vibe-specific legacy installer or EngineKind is added to core.

## Product ownership

Fincept Terminal and Vibe-Trading are reserved for the separate **W3I** desktop
on `w3i-main`. Both hosted and app-owned listings carry `products: ["w3i"]`, so
Cortex's default catalog and `include=cortex` exclude them. W3I opts in with
`include=w3i` and groups them under Web3. Existing app IDs, repository names and
signed release tracks remain unchanged. References to Cortex in the original
integration/release evidence describe the shared SDK/protocol and historical
verification host, not current catalog ownership. W3I must include App API 1.5
and the native confirmation bridge before opening Fincept; its confirmation
dialog takes the active desktop product's name.

## Source and publication

- App repository: `thisiscortex/cortex-app-vibe-trading`, private GitHub ID
  `1359665546`.
- Reviewed upstream: `HKUDS/Vibe-Trading@c09deeaa0412c6404c1a5163bb69e25b2ebcc167`.
- Wrapper release: `v0.1.0`, tag commit
  `38ebc9abc4dca1c628ed47c24f69a211e6b584e4`.
- Stable archive: `cortex-app-vibe-trading.tar.gz`, 70,292 bytes,
  SHA-256 `aaed309f71e82bbdf61e6af074b6047f6491412102340c70b2a096772dd21c53`.
- Manifest SHA-256:
  `89cbfe6a55fdc7d0ec775568c2b34f1e6490fda36d94a9e1528675f4f173ddc7`.

The release assets were uploaded and downloaded for hash comparison. The
maintainer-signed Store update is `example-owner/thisiscortex@8f4f61c`; its live
catalog and registry both expose Vibe-Trading. The hosted track authorizes the
numeric repository and stable asset name; it resolves eligible future releases
without signing the registry again. It uses the existing subscription-bound
`github-source-token` flow with Contents read access to this repository.

## Shared Cortex inference and MCP readiness

App API **1.4** and SDK **0.3.0** expose AG-UI on the app's authenticated private
host socket. The manifest declares `llm:invoke`; Cortex selects its configured
default provider and saved model/reasoning. App aliases cannot choose another
account or supply a provider credential.

The runner reuses the isolated, tool-disabled Claude/Codex/Grok/Muse/Antigravity adapters.
Local and Kimi return an explicit unsupported error for inner app
inference. All seven outer Cortex engines still receive the installed app's MCP
through the normal capability registry.

The app owns an authenticated OpenAI-compatible loopback gateway that translates
Vibe requests to AG-UI. Its generated token is a local process capability, not
an OpenAI account key. The trusted Node service holds the Cortex host token;
actual provider credentials remain in Cortex's provider process/home. Cortex
returns text or requests for offered app tools; the app executes those tools.
Host shell/browser/MCP tools are not attached to inner app inference.

Before `getEngine().runTurn`, Cortex prepares managed services for installed
MCP apps declaring `llm:invoke`. Startup is deduplicated per app, optional app
failures remain local, and Stop interrupts the wait before the provider starts.
The app does not need to be opened manually for its MCP to work.

## App-owned behavior

Vibe installs its pinned Python hash lock and builds its production React UI.
A preimage-bound overlay redirects 27 hardcoded home-state paths. The original
74 MCP tools are supplemented by API discovery/dispatch, file upload,
Hyperliquid instrument discovery and order reconciliation: **79 tools** total.
API schemas and upstream action checks remain authoritative. SSE reads are
bounded observations; they do not cancel the underlying research job.

LLM routing remains Cortex-managed across restarts. Settings displays the
selected provider/model/reasoning through the redacted app-local
`GET /cortex/provider`; writes to `/settings/llm` are rejected. Scheduled
research is disabled on install and can be explicitly enabled through
`POST /cortex/scheduler`. Shell tools and automatic messaging remain off.

The Hyperliquid mainnet connector follows Vibe's existing SDK interface for
spot, validator perpetuals/hyperps, HIP-3 DEXs and HIP-4 binary/categorical
outcomes. It uses exact native asset IDs, precision and collateral metadata.
Standard accounts retain separate spot/per-DEX balances; unified and portfolio
margin accounts use shared-ledger valuation without counting equity twice.
Unknown modes and incomplete valuations fail explicitly. Legacy DEX abstraction
allows diagnostics/cancellation but blocks new orders and aggregate valuation.

User accounts, API wallets, subaccounts and vaults remain distinct identities.
The mandate card verifies and binds the asset-owning address. Trading retains
mandate, halt, exposure, daily-counter and audit checks. Per-signer nonce and
per-client-ID journals prevent automatic resubmission after uncertainty;
explicit reconciliation repairs local accounting from exchange evidence.
Transfers, withdrawals, agent approvals and mode changes are outside this
connector. MCP cannot commit a mandate, clear a halt or enter connection secrets.

Account setup is **Portfolio → Manage accounts → Open connection center**.
The initial connection uses `hyperliquid-live-sdk-readonly`; the app agent's
mandate-gated `hyperliquid-live-trade` profile can use that same saved connection.
Secrets stay in the existing OS credential vault. Implementation, reviewed
exchange references and limits are maintained in the app's `docs/HYPERLIQUID.md`.

## Runtime, state and trust packet

- **Runtime:** Next/Electron manifest engine plus supervised app Node/Python
  services and the app's own web window.
- **Provider/source:** an external app, not a new conversation EngineKind.
- **Call path:** signed package → engine/adapter → managed service → app API/MCP;
  app inference → private host socket → isolated Cortex provider → app readback.
- **State owner:** managed `appstore/vibe-trading/`; `VIBE_TRADING_HOME` contains
  app data, connection references, mandates/audits/counters and nonce journals.
  Provider credentials and OS-vault signing keys retain their own owners.
- **Trust boundary:** signed registry, pinned release/upstream bytes, owner-only
  capabilities, normal provider approvals and app account/action checks.
- **Proof:** shared bridge/readiness verifiers and the app-owned real installer,
  MCP, provider, archive/registry and uninstall checks below.

Repair preserves app data; uninstall removes it. Resolve uncertain orders before
uninstalling: deleting local state does not cancel exchange orders. Runtime data,
credentials and generated reports remain untracked. The wrapper, SDK snapshot
and upstream are MIT; market-data and broker permissions are independent of LLM
access.

## Verification

Core checks cover `verify:appstore-ag-ui`, `verify:appstore-mcp-services`, existing
App Store core/engine/host-bridge/SDK checks, OpenBot AG-UI, system prompts,
steering, typecheck and production build. SDK distribution checks load the AG-UI
subpath from both an npm tarball and an exact Git dependency.

The app's `verify:hyperliquid` applies the shipped overlay to a fresh pinned
archive and tests account modes, identities, signing vectors, order gates,
reconciliation, portfolio normalization and MCP boundaries. Its real-engine
`verify:appstore -- --registry` ladder covers checkout/archive/local signed
registry installs, MCP calls, upgrade retention and uninstall. A fixture signer
never changes production trust.

Public mainnet quotes/candles were checked for all four market families. Real
Cortex inference was verified with `codex / gpt-5.6-terra / medium`. No funded
account order, transfer, approval or mode change was executed during validation.
Earlier Git HTTPS outages required an explicit local Git mirror; a subsequent
manual release build completed the real checkout installation through GitHub
HTTPS, frontend build, MCP discovery, mainnet reads, inference and uninstall.
Reports remain in the app's ignored `dist/` directory.

## Cortex Market Maker

[Cortex Market Maker](https://github.com/thisiscortex/cortex-app-market-maker) is a manifest-driven Cortex app that combines the Kuru MON-USDC market/quote engine with local Laya-MLX inference. Release `0.4.0` adds an app-owned fine-tuning data boundary: exact compact Laya inputs are sampled and horizon-labeled below the persistent `appstore/market-maker/data/training` root, never below the replaceable installed package. Release `0.5.0` adds a paired 70/80/90/100 Confidence Lab; later UI releases hide diagnostics by default. Release `0.6.0` adds explicit Laya/Jev Settings, TypeSafe/OpenRouter Jev transports and a primary Realtime/7D/1M P&L chart; `0.6.1`–`0.6.5` harden activation/timing and add configurable confidence. Release `0.7.0` restores full Jev state, reducing-side override and model-book dispatch; `0.7.1` rolls back only replace-per-decision cadence after measured gas loss, restoring five-block/two-tick quote retention while preserving the other parity points. The installed comparison reduced 30-second estimated gas by 72.2%; no real trade was sent.

Collection does not train online, mutate the active checkpoint or automatically promote a model. The app keeps its pinned checkpoint until enough usable training examples exist and a separately reviewed fine-tune improves unseen walk-forward validation/test metrics. Hypothetical fee-aware outcomes do not prove that a post-only order would have filled, and no real transaction is part of dataset verification.

## W3I AutoHedge

[W3I AutoHedge](https://github.com/thisiscortex/w3i-autohedge) is a **W3I-only**
manifest app running a Solana spot research and trading workflow. App id
`w3i-autohedge`, initial version `0.1.0`, `cortexApiRange: ">=1.4 <2"`.

W3I-only visibility is **hosted catalog metadata**, set by `products` in the
`thisiscortex` listing. The separate signed package registry authenticates downloads. The manifest schema has no `products` field; do not add one to
`cortex-app.json`.

### Source and pin

- Reviewed upstream: `The-Swarm-Corporation/AutoHedge@c549c7950da112286e76725d49f6a25de8fa99bd`,
  MIT, fetched by the `git-pin` strategy into `upstream/`.
- The app derives the four agent role prompts from it and replaces everything
  else. `overlay/preimages.json` records the exact bytes of every file it took
  behaviour from or deliberately declined to use; `cortex/adapter.mjs` verifies
  each at install time and fails the install on drift.

Two reviewed upstream defects are corrected rather than carried:

1. `autohedge/tools/ultra_tools.py:216` calls
   `VersionedTransaction.populate(message, [signature])`, which replaces the
   entire signature array and destroys every co-signer's slot — on input its own
   docstring describes as possibly "partially signed". The app's signer writes
   only its own slot and asserts no other slot changed.
2. The documented key variable (`WALLET_PRIVATE_KEY`) is not the one the code
   reads (`SOLANA_PRIVATE_KEY`). The app takes no key from the environment at
   all.

The app also uses Jupiter Swap V2 `/order` and `/execute` rather than upstream's
Ultra path, which Jupiter marks unmaintained.

### Inference

The manifest declares `llm:invoke` and nothing else. The app owns an
authenticated loopback OpenAI-compatible gateway that translates the pinned
upstream's client shape to AG-UI over the per-app private host socket. Its
bearer token is generated per launch and is a **process capability, not an LLM
account key** — it must stay out of renderer state, exports, and provider
credentials. There is no upstream provider URL and no fallback path: an
unavailable W3I provider is a structured app error, never a call to
`api.openai.com`.

### Live-trading boundary

Live trading is the reason this app needs its own review, and the boundary is
enforced in the app, not in core:

- The wallet key is entered locally and saved at
  `<CORTEX_APP_DATA_DIR>/wallet.json` with mode `0600`. Arm reads it
  from that file; restart restores wallet availability but never armed
  authority. Clear wallet deletes it. The key is never logged, exported, or
  returned.
- Arming happens only in the app window, with a wallet loaded and all ten
  mandate limits non-zero. It binds to the wallet, RPC endpoint, strategy hash,
  mint allowlist, exact limits, and **service generation**; any drift disarms.
  Arming is in-memory only, so a restart cannot resurrect it.
- Mandate capacity is reserved inside one `BEGIN IMMEDIATE` transaction before
  an order is requested, so overlapping cycles cannot both pass the same check.
- Host liveness is polled every two seconds and again before every signing
  action. Losing the authenticated host disarms live trading, kills the worker,
  and terminates the signer.
- An uncertain submission moves to `unknown` and **blocks further trading** until
  reconciled against Solana RPC. It is never automatically replaced.
- Halt and the `beforeRemove` hook stop new signing and preserve unresolved
  transaction evidence. Neither claims to recall a broadcast transaction.
- The MCP surface exposes status, config summary, market, token search, paper
  research, run history, portfolio, reconcile, and halt. It cannot accept a
  wallet key, arm live trading, raise a limit, pass transaction bytes, sign,
  broadcast, or clear a halt.

### Runtime, state and trust packet

- **Runtime:** manifest engine → managed Node control service → app-owned Python
  signer and short-lived research worker → the app's own window.
- **Provider/source:** an external app, not a new `EngineKind`.
- **Call path:** signed package → engine/adapter → control service → app API/MCP;
  app inference → loopback gateway → private host socket → isolated W3I provider.
- **State owner:** normal app state remains under the engine's app data
  directory. The wallet key is stored in `wallet.json` there (`0600`); armed
  state remains process-only.
- **Trust boundary:** signed registry, pinned upstream bytes verified by
  preimage, hash-locked Python wheels, owner-only arming, and an app-owned
  signer that re-quotes rather than accepting supplied transaction bytes.
- **Proof:** `verify:appstore` (58 checks against core's real manifest validator
  and install engine), `verify:broker`, `verify:session`.

### Verification status

Verified: manifest against core's validator, deterministic archive with declared
directory entries, service start, both surfaces, path-traversal and cross-origin
refusal, all six activation blockers, refused activation, halt semantics, export
redaction, MCP boundary, hash-locked install against the real pinned upstream,
preimage drift rejection, and co-signer signature-slot preservation against real
`solders`. Live Jupiter (keyless) and Solana mainnet reads were exercised.

**Not verified: any funded transaction.** No wallet has been loaded and no order
has been signed or submitted. The live release gate is a user-authorized funded
mainnet trade reconciled against both Jupiter and Solana RPC evidence. Paper
fills, automated tests, and screenshots are not a substitute for it.
## Fincept Terminal

### W3I workspace without Fincept sign-in

Wrapper 0.1.2 removes the native sign-in/registration and pricing gates for a
validated W3I-managed launch. It opens the workspace while Fincept's
authenticated session remains false. Account/plan/logout controls, the vendor
updater action and the startup Enterprise dialog are hidden in this flow.
Existing local PIN locks remain independent of the Fincept account.
Fincept-hosted APIs and broker connections still enforce their own credentials;
this change grants no account, subscription, trading mandate or approval.

The implementation lives in `native/overlay/CortexWorkspace.h` and the app's
reviewed native patch in `cortex-app-fincept-terminal`. Its archive-based build
verifies the exact published corresponding-source hash, reconstructs the
upstream tree, applies the reviewed patch, and rejects unexpected source inputs
without creating or switching a Git branch. Local validation covers the native
signature/relocation/tamper checks, real-engine archive/registry-fixture install
ladder, a signed-out native workspace and a local Black–Scholes calculation.
The immutable app release and corresponding source are published; the existing
versionless Store track resolves 0.1.2 without a registry re-sign.

`thisiscortex/cortex-app-fincept-terminal` (private repository **1359665662**)
publishes wrapper **0.1.2** at `47c41f85fdc764106788155bd891d8d629d3d1b8`,
wrapping Fincept 4.5.0 at `ec88590aa6e9c3ee76504a7571bcb1fcb2e1398e`. The
app-owned artifact installer verifies the official arm64 DMG and a rebuilt
Cortex executable; its native code remains AGPL-3.0-or-later with a required
corresponding-source release archive. The derivative is ad-hoc signed, with
no Developer ID/notarization or Windows/Linux build claim.

The manifest requires App API **1.5** and `llm:invoke`/`approvals:request`.
The existing AG-UI gateway forces native chat/agents to Cortex's selected
provider. Seven MCP entrypoints expose native status/catalog, durable submission,
job list/status/result and cancellation. The current catalog is 930 tools across
37 categories: 926 upstream tools, three Action Center queue operations and a
confirmed native tool enable/disable control.
Source-owned schemas, broker risk/account/entitlement checks and expiry apply.
One credential-export tool remains blocked; session reads and MCP results are
redacted. A catalog entry is not proof a broker operation succeeded.

ExplicitConfirm calls prepare normalized arguments and a fixed broker identity,
trading mode and Auto/Semi-Auto order mode, then request a native Cortex dialog.
Only its matching one-use verdict unlocks that operation; nested native calls
never inherit it. Semi-Auto orders may queue, then be inspected, approved or
rejected through Cortex. Legacy queued smart-order semantics remain refused.
Basket/split results and interrupted writes require broker reconciliation.

The controller journals receipts before dispatch and does not automatically
retry writes. Running-job Stop terminates the owned native process group and
Python children; status/discovery/cancel remain responsive and the next tool
relaunches native. This does not undo a submitted order. Uninstall removes the
managed wrapper/journal and retains upstream's `cortex` profile and shared
Python runtime. Detailed contracts and tests are in the app's
`docs/INTEGRATION.md`.

Local proof has exercised the actual native agent with the selected
`codex / gpt-5.6-terra / medium` provider, Node host approval, real native
Cancel/Approve once against a nonexistent layout fixture, and native/Python
process-group Stop/relaunch. No funded broker action or credential export was
performed. The immutable 0.1.2 release is published with a 34,568,693-byte
wrapper archive (`e56c11e057e732a17c23e4073dfd98fda60e23a958f3bc9ff71d27c79bbbed66`)
and the corresponding native source. The existing maintainer-signed,
versionless Store track resolves eligible stable releases without re-signing.
Production GitHub App Contents-read access remains a separate source-token
gate, and the hosted listing can continue to display 0.1.1 until its Vercel
deployment succeeds. No production signing key is used by the app build.

Fincept 0.1.2 also pins and overlays the Python model factory:
team/member, workflow and saved-model overrides remain Cortex-managed, while
Fincept/Financial Datasets/Tavily keys remain available to native data tools.
Agent services are initialized on the Qt thread, and MCP listens to both
request-correlated normal and streaming completions. Accepted background jobs
survive chat/MCP teardown; use `fincept_cancel_job` or Settings → Stop current
job to stop native work.

The combined MCP catalog also includes connected external stdio servers with
complete input schemas, stable revision-checked pages and explicit server IDs
for colliding names. Native discovery has 930/930 registered handlers; one
credential-export tool remains intentionally blocked. External discovery follows
all cursor pages within declared limits and fails explicitly on malformed or
oversized catalogs. Calls preserve MCP content blocks/structured results and
bind confirmation to the exact client/config/schema. Native/host approval and
local LLM capabilities are removed from external child environments. Results up
to 16 MiB are retained, with chunked retrieval above 512 KiB. The app-owned
`verify:tool-coverage` fixture tests these routes without financial actions;
its approval handler is simulated and restricted to harmless fixture operations.

## OpenStock

[`thisiscortex/cortex-app-open-stock`](https://github.com/thisiscortex/cortex-app-open-stock)
wraps `Open-Dev-Society/OpenStock` at commit
`9677edd2097b80023a0a6883e2d05f2814a181fc` as an AGPL-3.0 Cortex app. Release
`v0.1.2` removes hosted authentication, email and scheduled jobs, uses one local
profile, keeps watchlists and settings in a private MongoDB 7 container, and
adds an on-demand AI Market Summary through the App API 1.4 AG-UI bridge. A
Finnhub key remains required for market data and is stored in the app database;
no LLM provider key enters the container.

The package uses the shared `docker-compose` strategy. Source is fetched at the
immutable upstream pin, the local patch is applied during the Node 22 image
build, the web service binds only to loopback, and MongoDB is not published to
the host. Mongo data is a bind mount below `appstore/open-stock/data/mongo`, so
it survives the engine's replacement-time `compose down -v` and is removed with
the app root on uninstall. The small host-side bridge owns the current Cortex
host token, authenticates container calls with a generated app secret, and
returns a loopback Open URL only after the web health route answers.

The real-engine verifier installs the release archive through the production
manifest engine, checks both health surfaces and Open, receives a real AG-UI
response from `codex / gpt-6-astra`, writes a local watchlist record, reinstalls
and reads that record back, then confirms uninstall removes the app root and
managed services. The GitHub release archive and manifest were downloaded and
matched against their local SHA-256 values. The Store listing, icon and tracked
private-repository entry are prepared in `thisiscortex`; publication still
requires the maintainer registry signature and GitHub App Contents-read access.

Release `v0.1.1` also keeps `/watchlist` usable before a Finnhub key is set,
redacts the credential-bearing Mongo URI from container logs, moves Finnhub key
reads outside the browser-callable server-action module, and makes the macOS
bind-mount entrypoint patch fail closed if the upstream image layout changes.
Its verifier exercises those boundaries from the real web container rather
than only from the host.

Release `v0.1.2` corrects the remaining first-run summary path: Generate now
directs a user without a Finnhub key to Settings before it reads news or invokes
Cortex AI, instead of misreporting an AI outage. The regression test proves none
of the watchlist, news or AI calls run on that path.

## fomo

[`thisiscortex/w3i-fomo`](https://github.com/thisiscortex/w3i-fomo)
is a W3I-only `package-only` add-on for [fomo.family](https://fomo.family) and the
reference App API 1.11 site-bridge app. Its signed page script drives fomo's own
API client, swap builder and Privy wallet inside the user's signed-in fomo tab,
so the desktop host never sees the Privy token or keys. Release `v0.1.1` uses
W3I names in user-facing messages while retaining the `fomo` app ID, shared
`CORTEX_*` protocol names, and the signed track's archive asset name. It covers
portfolio and history,
thesis-feed research, two-phase buys/sells (one-use 90-second plans, a per-trade
cap, a 3% quote-drift floor, fomo's price-impact gate) and USDC withdrawals that
also require an App API 1.5 approval. Perpetuals are not offered because fomo's
web app does not trade them. Contracts and tests live in the app repository.
