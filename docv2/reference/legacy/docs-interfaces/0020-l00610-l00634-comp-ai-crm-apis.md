## Comp AI CRM APIs

| Route | Method | Contract |
|---|---|---|
| `/api/appstore/crm-config` | GET | Redacted `CrmConfigView`, runtime status, open URL, and selected provider's live model catalog. No stored secret value is returned. |
| `/api/appstore/crm-config` | PUT | Save validated OAuth/provider/model/reasoning/port fields, input-only secrets, explicit secret clears, and disclosure acceptance. A blank model is valid for an OAuth-only save; any non-empty model must match the selected provider's live catalog. Runtime start remains model-readiness gated. |
| `/api/appstore/crm-config` | POST | Owner UI action `start`, `restart`, `stop`, or `test-model`; the model test uses the saved exact selection and records readiness only after a successful live synthetic probe. Successful start returns the fixed local CRM URL. A non-running start/restart returns `503` and repeats its sanitized blocker as both top-level `error` and `runtime.error` for the fixed modal footer. Subscription validation reuses the existing App Store boundary. |
| `/api/appstore/install` | POST | Existing install/deactivate contract plus CRM-only `{action:"purge", productId:"comp-crm", confirmation}`. Purge requires the exact confirmation phrase and is absent from MCP. For manifest apps, `GET ?productId=` reports the engine operation any App Store route started: operation records are one process-wide map (`lib/appstore/engine/operations.ts`), not per route bundle, so the Store card sees its install or uninstall finish. |
| `/api/appstore/crm/llm/v1/chat/completions` | POST | Loopback + owner bearer OpenAI-compatible request. Supports system/user/assistant/tool-result text messages, JSON or SSE, and at most eight validated function calls per step. Images, audio, native provider web search, and inherited provider tools are rejected/disabled. |
| `/api/appstore/crm/mcp` | POST | Headers bind a minted capability token to the exact session and turn. The body contains one strictly schema-validated allowlisted tool plus bounded arguments. Provider registration requires CRM install evidence. Record tools require an installed runtime. Reads forward directly; writes first request `source: provider-mcp` approval. Purge and secret values are never exposed. |
| CRM `/internal/cortex/rpc` | POST | Loopback + Cortex bridge bearer; invokes only the 16 allowlisted operations through existing Nest services and Zod contracts. |
| CRM `/internal/cortex/model-sync` | POST | Loopback + Cortex bridge bearer; synchronizes the Cortex-encoded model selection into `AppSetting`. |

Install and runtime management provision pinned `embedded-postgres` artifacts
from `scripts/comp-crm/postgres/` into the writable CRM root. This is a local
process boundary, not a Docker/Compose or hosted-database interface; Postgres
listens only on the configured loopback port and follows Cortex lifecycle.

`CrmConfig`, `CrmConfigView`, `CrmRuntimeStatus`, and
`CrmMcpTurnCapability` are the owning shapes under `lib/comp-crm/`.
`RunTurnInput.crm` is optional so an absent/deactivated CRM changes no provider
behavior. Claude receives turn MCP config; Codex/Local receive app-server
config; Antigravity/Grok use temporary restored config; Kimi uses per-session
ACP injection. Terminal typed and durable-realtime turns revoke capabilities.

