### Antigravity MCP composer surface

Antigravity's `/mcp` modal reads `~/.gemini/config/mcp_config.json` and projects
server names/transport/configuration status only. It does not expose command
args, URL queries, env values or headers. Its configured-server view is read-only.
Active turns can temporarily inject Cortex entries into this same file; the
existing runner owns restore. This file is separate from Gemini CLI settings.
Store discovers only the current user's standalone Antigravity Desktop process
from `/Applications/Antigravity.app` or `~/Applications/Antigravity.app` on macOS,
then reads its own IPv4 loopback listener with its transient CSRF token. Ports
and token stay in server memory; they never reach the renderer or logs. The TLS
certificate exception is confined to that fixed loopback connection. No catalog
or credential is persisted. Desktop owns upstream catalog access; Cortex sends
only OS and a bounded search string through the local RPC. Catalog DTOs expose
ID/title/description, safe HTTPS documentation links and installed booleans,
excluding templates, env/header values and credential-bearing links. The native
configuration is unchanged by browsing or search.
The `mcp-creator` command uses the packaged `SCRIPTS_DIR` skill bundle directly
through hidden runtime guidance; normal transcript text retains the user command.

