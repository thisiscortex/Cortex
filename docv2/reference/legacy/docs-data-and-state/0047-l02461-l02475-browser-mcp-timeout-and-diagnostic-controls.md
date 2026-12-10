### Browser, MCP, timeout, and diagnostic controls

| Variable family | Purpose |
|---|---|
| `CORTEX_CWS_ENABLE_IMPORT`, `CORTEX_CWS_ALLOW_ALL`, `CORTEX_CWS_ALLOWLIST_EXTENSIONS` | Chrome Web Store import gate and allowlist |
| `CORTEX_EXTENSION_DEBUG`, `CORTEX_DISABLE_POPUP_BRIDGE` | Extension/popup diagnostics and compatibility control |
| `CORTEX_INTERNAL_BROWSER_PASSKEYS` | Native browser passkey feature control |
| `CORTEX_COOKIE_TTL_HOURS` | Cached private-web authentication lifetime |
| `CODEX_API_TIMEOUT_MS`, `CODEX_EXEC_TIMEOUT_MS`, `LOCAL_LLM_EXEC_TIMEOUT_MS` | Provider operation timeouts |
| `OPENMONTAGE_MCP_TIMEOUT_MS` | MCP operation timeout |
| `CORTEX_E2E_URL`, `CHROME_PATH`, `CORTEX_SYSTEM_PROMPT_CAPTURE`, `STEER_CAPTURE`, `GROK_ACP_CAPTURE`, `MACRO_HUD_SMOKE_DIR` | Verification-only URL/browser/capture paths |

Subsystems define additional timeouts/debug flags. Document a new public or
operationally important variable in `DEVELOPMENT.md` or here.

