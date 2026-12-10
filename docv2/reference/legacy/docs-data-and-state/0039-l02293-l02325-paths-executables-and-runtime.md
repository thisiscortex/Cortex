### Paths, executables, and runtime

| Variable | Purpose |
| --- | --- |
| `CORTEX_PROJECT_DIR` | Mutable support/state directory |
| `CORTEX_INTERNAL_BROWSER_DIR` | Cortex-managed browser extension-copy root |
| `PORT` | Next app starting port |
| `CORTEX_SESSION_RESPONSE_CACHE_MB` | Positive MiB override for the process-wide raw JSON session-response LRU budget; default 64. Read when the singleton is created; restart to change it. |
| `CORTEX_SESSION_RESPONSE_ENTRY_MB` | Positive MiB override for the response-cache per-body admission ceiling; default 4. Oversized bodies use canonical readback and do not evict unrelated entries. Read when the singleton is created; restart to change it. |
| `CORTEX_SESSION_PARSED_CACHE_MB` | Positive MiB override read at module initialization for each Codex/Meta/Local parsed map and Claude observation cache; default 32 per map. Invalid/absent values retain the default; this remains source-byte accounting with Codex's one-entry oversize exception. |
| `CORTEX_APP_URL` | Sidecar callback URL to Cortex |
| `CORTEX_NODE_BIN`, `NODE_BIN`, `MCP_NODE` | Node executable overrides for bundled helpers/MCP |
| `PYTHON_BIN`, `PYAUTOGUI_PYTHON` | Python executable overrides. Platform setup/installers preserve `PYTHON_BIN` across app updates so the existing Whisper/runtime selection is not lost. |
| `CLAUDE_BIN`, `CODEX_BIN`, `AGY_BIN`, `GROK_BIN`, `KIMI_BIN` | Provider CLI overrides; explicit user-managed paths that Cortex installers and in-app updates never replace. The packaged app may read them from `~/.cortex-ai-sessions.env`; setup/installer code preserves and safely parses its known provider override assignments. |
| `UV_BIN` | Optional `uv` executable override. Cortex uses it for Kimi updates only when it resolves to an executable; a missing value cannot become a bare-command spawn and Kimi installation falls back to Moonshot's official bootstrap. |
| `CODEX_HOME`, `GROK_HOME`, `KIMI_SHARE_DIR` | Provider home/share overrides. For Grok, Cortex resolves the managed launcher at `$GROK_HOME/bin`; installer reruns pass that directory to xAI's `GROK_BIN_DIR` option while its vendor auth/download metadata remains under `~/.grok`. |
| `CORTEX_META_MODEL_API` | Exact `1`, `true`, or `yes` enables the Meta Model API engine selector and turns. A saved Muse Code subscription choice (`.meta-model-api/access-mode.json`) also enables them without this variable; otherwise its session engine rejects use. |
| `CORTEX_META_MODEL_API_KEY`, `MODEL_API_KEY`, `META_API_KEY` | Meta API-key environment precedence. These are host-only credentials and are scrubbed from Meta app-server, shell, and MCP-child environments. |
| `MUSE_BIN` | Optional absolute Muse Code CLI executable override for subscription mode. An explicit override is externally managed and is never replaced by in-app install/update. Without it, Meta setup can run the official installer on user request. |
| `OPENMONTAGE_DIR` | OpenMontage checkout override used by its MCP server |
| `CORTEX_BUILDER_STATE_DIR` | Cortex Builder add-on state root override (token, jobs, build clones); normal use is `~/.cortex-ai-sessions/builder` |
| `CORTEX_BUILDER_APP_ROOT`, `CORTEX_BUILDER_APPLICATION` | Legacy locations of the retired standalone `Cortex Builder.app`, read only by the one-shot migration that removes it |
| `CORTEX_BUILDER_DISTRIBUTION_REPO`, `CORTEX_BUILDER_DISTRIBUTION_PRIVATE`, `CORTEX_BUILDER_SIGNING_DIR` | Non-secret Builder configuration overrides layered above `builder/config.json` |
| `APP_STORE_GITHUB_SOURCE_TOKEN_URL` | Test/deployment override for the hosted short-lived Builder source credential endpoint |
| `CORTEX_DOPAMINE_ADDON_ROOT` | Managed Dopamine runtime/data root override; mainly for verification and controlled deployments |
| `CORTEX_CRUCIX_DIR` | Managed Crucix checkout, skills, workspaces, install record, and supervisor runtime override; normal platform paths deliberately contain no dot-prefixed component |
| `CORTEX_APP_URL` | Explicit Crucix-to-Cortex callback origin fallback; normal dispatch learns the actual origin from the bridge request |
| `CORTEX_DOPAMINE_SOURCE_DIR` | Absolute bundled add-on source override for focused verification; normal development and production use `addons/dopamine-trading` beside the running Cortex server |
| `CORTEX_DOPAMINE_EXECUTION_ENV_FILE` | Explicit installed-runtime override for the owner-only Dopamine address/API-wallet environment file; direct process environment variables retain precedence |
| `CORTEX_DOPAMINE_DATA_DIR`, `CORTEX_DOPAMINE_SERVICE_CONFIG_FILE`, `CORTEX_DOPAMINE_RULES_FILE` | Managed service state/policy overrides used for isolated verification and controlled deployments; normal installs derive them from the add-on data root |
| `CORTEX_DOWNLOADS_DIR` | Downloads-directory override for isolated App Store verification; normal desktop use resolves the current user's `~/Downloads` |
| `DOPAMINE_HYPERLIQUID_ROOT` | Provider-plugin launcher override for locating an explicitly managed standalone runtime |

