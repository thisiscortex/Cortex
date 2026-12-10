### Cowork / Claude Desktop

`lib/cowork.ts` scans Claude Desktop's local agent-mode session audits. Cowork
is read-only. On Windows, `lib/paths.ts` resolves the real MSIX LocalCache path
instead of trusting the `%APPDATA%\Claude` reparse point.

Cowork availability depends on Claude Desktop and its local auth/session data.

