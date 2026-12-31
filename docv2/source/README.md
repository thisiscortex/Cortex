# Source ownership map

This page routes directories, not individual files. The exhaustive file list is
generated at [`../audit/generated/file-inventory.tsv`](../audit/generated/file-inventory.tsv).
Per-code-file hashes, static import/export evidence and resolved owners are in
`../audit/generated/code/files.tsv`; the summarized owner coverage is
`../audit/generated/code/owners.md`.

| Source area | Primary owner docs |
| --- | --- |
| `app/api/session*`, `lib/engines/`, `lib/session-*` | `features/sessions/`, `providers/`, turn lifecycle |
| `components/chat/`, `components/markdown/`, transcript modules | chat/session feature cards |
| `electron/internal-browser-*`, browser components/libs | `features/browser/` |
| `lib/voice/`, voice APIs/components/Electron/scripts | local/realtime voice cards |
| `lib/appstore/`, App Store routes/UI, `packages/app-sdk/` | App Store and manifest runtime cards |
| `lib/builder/`, Builder routes/UI/MCP | Builder card |
| `lib/installed-apps/`, installed-app Electron/UI/routes | installed apps card |
| `lib/callbot-mcp.ts`, `scripts/callbot-mcp/` | CallBot MCP card |
| `lib/callbot-sessions.ts`, `app/api/callbot/sessions/`, `components/callbot/` | CallBot sidebar tab: call list and transcripts |
| `lib/dopamine-trade-mcp.ts` | Dopamine trade MCP card |
| messenger/Google/CRM/Concierge product areas | matching `features/apps/` card |
| `lib/storage/`, `lib/usage/`, `lib/knowledge-graph/` | matching system card |
| `electron/observability/`, `lib/observability/` | observability card |
| `products/`, product profile/extensions/build config | product variants card |
| install/setup/release scripts and workflows | install/update/release card |
| `scripts/verify-*`, fixtures and harnesses | owning feature + verification contract |
| `plans/` | historical/design evidence only; never shipped authority |

When a new runtime directory or API route has no feature owner, add the smallest
feature card and update this table/index. Do not add it to a global prose dump.

Owner resolution is most-specific first: `owners.json` path rules, then the API
first-segment map, then a top-level fallback. This keeps nested routes such as
session approvals/side chat/context and voice realtime with their actual feature
instead of their broad `/api/session` or `/api/voice` parent.
