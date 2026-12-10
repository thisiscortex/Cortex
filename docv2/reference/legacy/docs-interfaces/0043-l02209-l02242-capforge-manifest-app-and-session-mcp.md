## CapForge manifest app and session MCP

CapForge is a signed manifest-driven app, not a Core product protocol. Its
`cortex-app.json` declares the on-demand `native` service, the launch window,
one `activation:"session"` stdio MCP and `approvals:request`. The app package
owns the native HTTP `/health`, `/open` and `/activate` endpoints, daemon
socket, CLI schema and all 15 MCP tools.

Cortex exposes no `/api/capforge/mcp` route and no CapForge IPC. The retained
session setting is a compatibility preference only: new/existing/realtime
routes validate that `installedSessionAppMcpAvailable("capforge", provider)`
is true and pass `capforge` through the generic `appMcps` list. The generic
engine injects the installed current/data directories, allocated service port,
permission mode, provider kind, host grant and current approval reference.

The app MCP performs runtime/CLI integrity checks, activates the native service,
enforces job and pagination grants, sanitizes output and calls
`POST /api/appstore/approvals` for every mutation. That generic route binds the
app host token to the active turn and always requests a one-operation decision;
a missing/finished turn denies. Provider-native MCP startup approval may still
appear separately in Default mode.

Store lifecycle uses the existing generic routes:

- `POST /api/appstore/install` for install/update/uninstall;
- `POST|GET /api/appstore/apps/capforge/launch` for native Open/poll;
- `GET /api/appstore/apps/capforge/update` for receipt/version/size;
- installed-app MCP discovery for all provider transports.

The v2.4.4 isolated proof observed `Installed`, `CapForge is open`, a real
Codex MCP transcript result, `Removed`, retained durable state, successful
reinstall and final cleanup. No production Cortex instance or state root was
used.

