## Skill bundle installer

- `app/api/skill-bundles/route.ts`: loopback install intent, asynchronous jobs,
  Antigravity configuration lease and per-job status.
- `scripts/mcp-creator/skills/mcp-creator/scripts/install-bundle.mjs`: reviewed
  recipe validation, complete payload, dependency install/probe, MCP stdio smoke,
  native registration/readback and durable receipts for four providers.
- `scripts/mcp-creator/skills/mcp-creator/references/install-all.md`: repository
  inspection and recipe preparation workflow linked by the mcp-creator skill.
- `scripts/verify-skill-bundles.mjs`: dependency, four-adapter, stdio, collision,
  path and idempotence regression verification.
- `scripts/verify-skill-bundle-route.ts`: loopback Origin/intent and route error
  contracts, including Next standalone hostname reconstruction.
- `scripts/mcp-creator/skills/mcp-creator/scripts/remove-bundle.mjs`: owned
  provider unregistration, unchanged payload cleanup and shared dependency release.
- `scripts/verify-local-media.ts`: temp-path, byte-range and canonical containment
  checks for `app/api/local-file/route.ts`.

