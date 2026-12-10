# Cortex Builder

Builder is an in-app product surface for source sync, development runs,
branding, signing, release and submission. Its agent receives Builder-scoped
guidance and `cortex_builder` MCP; it does not inherit the ordinary Cortex
browser/action MCP.

Publishing, push, retry and destructive source cleaning use separate explicit
confirmation/authority. Jobs have authoritative process state and recovery;
logs alone are not success.

Owners: `lib/builder/`, `app/api/builder/`, `components/cortex-builder/`,
`lib/cortex-builder-mcp.ts`, Builder MCP server and develop-source modules.

Verify: Builder app-store, release recovery, MCP, platform cloud, branding,
submission, actions usage and develop-run verifiers; typecheck and real overlay
publish smoke on qualified hardware.
