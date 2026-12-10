## Native App Store skill packages

Codex native skill discovery also reads `~/.agents/skills`, in addition to its
existing `.codex` roots. This shared root is added only for Codex, not isolated
Meta/Local. Native skill caches invalidate after App Store lifecycle operations.
The Impeccable wrapper targets Claude/Codex native packages with full references
and launchers; it does not contribute MCP tools or configure project hooks.

