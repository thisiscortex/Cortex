# CLI-Anything

CLI-Anything installs qualified harnesses, exposes their tools/catalog and
contributes bounded capability guides. Runtime trust comes from the managed
manifest/install receipt, not a discovered executable or arbitrary repository.

Owners: `lib/cli-anything/`, `app/api/cli-anything/`,
`components/cli-anything/`, `scripts/cortex-mcp/cli-anything-tools.mjs`,
`cortex-skills/cli-anything-builder/`.

Verify: `bun run verify:cli-anything`, Cortex skills/MCP, typecheck/build and a
live pinned install only when network access is intentional.
