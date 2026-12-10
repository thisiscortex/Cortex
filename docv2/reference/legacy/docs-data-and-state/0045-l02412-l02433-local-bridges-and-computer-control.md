### Local bridges and computer control

| Variable | Purpose |
|---|---|
| `ELECTRON_INTERNAL_BROWSER_URL` | Native browser bridge URL passed to Next |
| `ELECTRON_WEB_CONVERSATION_TOKEN` | Internal per-launch token shared only by Electron and its Next child/dev sibling for Gemini/Grok.com list/read/send requests |
| `ELECTRON_CAPFORGE_HOST_TOKEN` | Internal per-launch token shared only by Electron main and its local Next child/dev sibling. It authenticates fixed Repair/Deactivate lifecycle calls and is never persisted or renderer-visible; quick Open does not use a Next verification route. |
| `ELECTRON_CAPFORGE_LIFECYCLE_URL` | Electron-owned fixed IPv4-loopback `prepare-uninstall` URL passed only to local Next. The server derives only the sibling fixed complete/abort paths; no caller-provided endpoint or operation is accepted. |
| `ELECTRON_AI_TRADER_TOKEN` | Internal per-launch token passed from Electron to Next and then only to installed AI Trader MCP children; never renderer-visible |
| `ELECTRON_AI_TRADER_UI_TOKEN` | Separate per-launch token shared only by Electron main and local Next for private `/api/ai-trader/*` calls; removed from provider child environments and never renderer-visible |
| `ELECTRON_AI_TRADER_MONITOR_TOKEN` | Separate per-launch secret used only by Electron main and local Next to create an internal-browser AI Trader monitor session; Electron sets it as a scoped HttpOnly cookie in the browser partition and never returns it through a URL or renderer preload |
| `ELECTRON_LOCAL_CONCIERGE_HOST_URL`, `ELECTRON_LOCAL_CONCIERGE_HOST_TOKEN`, `ELECTRON_LOCAL_CONCIERGE_CAPABILITY_KEY` | Electron-to-Next-only Local Concierge controller origin, per-launch token, and a 32-byte base64url AES-GCM target-sealing key. In the ordinary packaged assisted-dial configuration Electron provides the URL/token to its Next child for the unsupported controller. In the separately gated macOS Phone/Continuity configuration it also provides the capability key; Electron mints the packaged values, while `scripts/electron-dev.js` pre-seeds fresh sibling values only under the separate development handoff gate. The server accepts only exact `http://127.0.0.1:<port>/` origin and fixed protocol paths. They are absent when the owning Electron path is disabled, never renderer-visible, never persisted, and scrubbed from provider/MCP children. The key only seals a scope-bound single-use target capability with a maximum 60-second life; it cannot authorize a raw URI or generic native action. |
| `AI_TRADER_BRIDGE_URL`, `AI_TRADER_BRIDGE_TOKEN` | Child-only names used by the AI Trader MCP process to call its authenticated native product actions |
| `AI_TRADER_CORTEX_INFERENCE`, `AI_TRADER_CORTEX_EXECUTION` | Optional launch-time rollback controls; exact value `0` disables the respective AI Trader path without persisting state |
| `AI_TRADER_CORTEX_MAINNET` | Launch-time mainnet release gate; only exact value `1` permits native Hyperliquid mainnet connect/prepare/execute, and the value is not persisted |
| `ELECTRON_COMPUTER_CONTROL_URL`, `CC_ACTION_PROXY_URL` | Computer action bridge |
| `ELECTRON_ACTION_MACRO_URL` | Native macro bridge |
| `CC_LOG_DIR`, `CC_RECORDINGS_DIR`, `CC_STOP_FILE`, `CC_SESSION_ID` | Computer MCP audit, recordings, and session scope. `CC_STOP_FILE` is an exact opaque per-session path derived by the host; it is not a shared global sentinel, so one session's toggle/failsafe cannot block another. |
| `CC_CUA_ENABLED`, `CC_CUA_MUTATION_ENABLED`, `CC_PROVIDER`, `CC_SLUG`, `CC_SESSION_KEY`, `CC_ACTION_TOKEN`, `CC_IMAGE_POLICY` | Per-provider-child Cua settings. The host derives them from the local opt-in, HUD surface, provider identity, and authenticated install evidence. Mutation is enabled only for the opted-in CUA-only child; the short-lived session key and in-memory semantic snapshot are not persisted. |
| `CORTEX_CUA_MCP_SECRET` | Electron/Next-only HMAC secret for minting/verifying Cua session capabilities. It is generated per launch when Electron owns Next and never passed directly to an MCP/provider child. |
| `APPROVAL_BASE_URL`, `APPROVAL_TURN_ID` | Turn-scoped permission-hook callback context |

