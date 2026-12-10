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

