# Projects, pins and tags

Projects group provider sessions by resolved cwd/slug. Pins and tags are
Cortex-owned presentation metadata; they do not rename/move provider sessions
or grant filesystem access. Project open resolves through session metadata and
native path policy.

Owners: project/session pin/tag APIs, `lib/session-open/`, project-tag modules/
components and session workspace grouping.

Verify: provider/home collision, rename/move/open, pin/tag persistence, missing
folder recovery and real Electron open.
