## CLI-Anything tools

The About page includes a **CLI-Anything tools** manager. Its catalog combines
read-only metadata from CLI-Anything with a Cortex-owned trust manifest. Only
entries whose source revision, package/version, entry point, capabilities and
license were reviewed by Cortex can be installed; every other upstream entry is
visible as **Review required** and has no lifecycle action.

The first qualified cohort is Blender, OpenRefine and Mermaid at upstream commit
`34f519533bc175d2fe287ab8316b0dd99bb9cc43`. Install/update/repair creates an
isolated per-tool Python environment and verifies package metadata plus
`--help` before atomically activating a receipt and command shim. It never runs
the registry's install command, a shell pipeline or a global pip/npm install.
Uninstall removes only Cortex-managed environments, shim and contributed guide;
the target application, account and user projects remain external.

An installed harness contributes its packaged `SKILL.md` to Cortex's on-demand
capability guide index without copying files into provider homes. The shim root
is prepended once to the Cortex server process PATH, so subsequent local
provider children can invoke the reviewed entry point through their ordinary
shell/tool and retain normal permission, Stop and transcript behavior. The
first-party Cortex MCP exposes read-only `cli_harness_search` and
`cli_harness_status`; agent-driven installation is deliberately not exposed.
The bundled `cli-anything-builder` guide describes safe build/refine/test/
validate workflows, but generated harnesses remain untrusted until a separate
qualification/import path exists.

