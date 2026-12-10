## W3I Fincept Terminal integration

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

This is a W3I-only Apple Silicon macOS app requiring the shared App API 1.5. Hosted listings reserve Fincept and Vibe-Trading for W3I; Cortex catalogs exclude both. Fincept,
market-data and broker account requirements still apply. Production availability
depends on app/Core publication and the maintainer-signed Store registry; local
verification is not publication. `APPSTORE_FINANCE_APPS.md` records its scope.

Fincept job Stop is distinct from conversation Stop: chat completion or MCP
disconnection leaves accepted jobs running. The job cancellation tool and the
app Settings Stop button control their lifetime explicitly.

