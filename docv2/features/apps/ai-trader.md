# AI Trader

AI Trader is an external app-owned product with Core lifecycle/package/native
window compatibility and a turn-scoped session MCP. Market context, prepared
plans and execution authority are separate. Real trading requires explicit
reviewed authority; a model proposal, feature flag or chart capture cannot
execute a trade.

Owners: Core `electron/ai-trader-*`, `lib/ai-trader-*`, App Store routes/UI and
MCP/package compatibility. Product/runtime source belongs to
`thisiscortex/cortex-app-ai-trader`.

Verify: focused AI Trader bundle/package/inference/native lifecycle verifiers,
typecheck, packaged payload source proof and product-owned live-engine ladder.
Never use real funds as an automated fixture.

Dopamine Trading owns its runtime installer, tests, and release package in
`thisiscortex/cortex-app-dopamine-trading`. Its installer verifies the
TradingView adapter revision and dependencies, then provisions them using
managed uv. Starting with Dopamine 0.1.6, chart actions open TradingView Desktop
with a managed Desktop profile for OHLCV, panes, layouts, and tabs. Saved layouts
and account-dependent pane options use the account signed in to that instance.

Cortex App API 1.24 resolves Dopamine releases through the signed registry
and retains host-side staging, Repair, provider registration, and the existing
data directory. Offline and rollout installs can extract the checksum-pinned
app release under `addons/dopamine-trading/`. That directory also carries the
six offline plugin repair templates for legacy installations. Registry installs
record their own verified plugin template hashes, so provider repair follows
the installed release.
