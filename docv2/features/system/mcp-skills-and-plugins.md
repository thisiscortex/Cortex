# MCP, skills and plugins

Cortex manages provider-native MCP/skill/plugin configuration and its own
bundled capability guides. Native provider skills shown in the composer differ
from Cortex guides read through `cortex_context`. User-created MCPs have managed
ownership and must survive/report conflicts safely.

Owners: `lib/mcp.ts`, `lib/skills.ts`, `lib/command-skills.ts`,
`lib/cortex-skills/`, MCP/skills APIs and manager UI.

Installed/declared/configured/connected are distinct states. A guide never
creates its tool. Temporary provider config changes must restore exact prior
state and keep capability secrets owner-only.

Verify: provider list/add/remove/manage smokes, Cortex skill/MCP/capability
verifiers and typecheck.
