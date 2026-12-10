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

