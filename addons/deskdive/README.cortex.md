# DeskDive (bundled)

Unmodified `deskdive` binary used as an optional computer-control backend
(`deskdive mcp`, stdio JSON-RPC). Shipped inside the app at install/update time;
there is no on-use download, install state, receipt or uninstall step.

- Pin and hashes: `runtime-descriptor.json`, provenance: `UPSTREAM.md`.
- Build: `bun run prepare:deskdive -- --target mac-arm64` (also `mac-x64`).
- Runtime lookup and checks: `electron/deskdive-resolve.js`.
- macOS permissions belong to Cortex (the parent app), not to "DeskDive":
  Screen Recording, Accessibility and Input Monitoring.
- Never use `deskdive run`: it has its own Gemini Live voice and bypasses
  Cortex sessions, Stop and audit.
