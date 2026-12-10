## Conversational four-provider skill installation

The mcp-creator guide's `references/install-all.md` handles one repository URL
for Claude, Codex, Antigravity and Muse. An agent inspects the repository and
prepares a portable recipe; the Cortex host installs missing prerequisites,
verifies the full payload and a read-only MCP smoke call, installs four native
skills and registers/readbacks four native MCP configurations. This is a chat
workflow, not an automatic URL-only parser or a new Store UI. Instruction-only
skills need no fabricated MCP. Existing conflicting installations are retained
and reported per provider. Antigravity installation queues until its active
turn releases the native config lease; Muse reloads user MCP configuration on
the next foreground session.

Bundle removal uses recorded ownership: unchanged owned skills/MCP entries and
the managed runtime (including downloaded libraries/apps) are removed together.
Pre-existing dependencies remain; shared external dependencies stay until their
last bundle owner is removed. Modified user content yields a partial result.
Antigravity and Muse subscription skill menus read their native user roots.
Inline video supports macOS `/tmp` aliases and HTTP suffix/clamped byte ranges.

