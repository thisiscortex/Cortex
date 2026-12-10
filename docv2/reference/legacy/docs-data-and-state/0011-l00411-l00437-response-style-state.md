## Response-style state

`settings.json` holds `defaultResponseStyle` and a crash-recovery pending
activation reference; `session-settings.json` holds `responseStyleOverride`.
They contain app/style identifiers only. Bodies remain under the installed App
Store package. Removal makes resolution fail closed immediately and clears the
global reference after successful package deletion.

App API 1.4's shared AG-UI gateway keeps provider credentials inside Cortex and
hands only permission-scoped host capabilities to trusted app Node services.
Installed HTML miniapps reach that same gate through sender-bound IPC; their
renderer receives neither the host token nor a provider selection/credential.
The Vibe-Trading wrapper persists its local gateway descriptor and research
state under its managed app data root; that capability is not an LLM account
key. Detailed owners, egress and removal semantics are recorded in
[APPSTORE_FINANCE_APPS.md](APPSTORE_FINANCE_APPS.md).

Vibe's Hyperliquid connector keeps saved connection metadata, mandate/audit/
counter state and `hyperliquid/` signer-nonce/client-ID journals under its
managed `VIBE_TRADING_HOME`. Signing keys use Vibe's existing OS credential
vault and are never MCP arguments or renderer provider settings. Account reads
use the selected asset-owning address, independent of the signing wallet.
Unresolved order journals survive service restarts and block automatic retries;
explicit reconciliation requires matching exchange evidence. Repair preserves
this state; uninstall removes managed data, so resolve uncertain orders before
uninstalling rather than treating removal as an exchange cancellation.

