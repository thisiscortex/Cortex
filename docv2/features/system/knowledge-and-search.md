# Knowledge Graph and global search

The Knowledge Graph builds/syncs an Obsidian-backed conversation vault and
serves graph/entity/context search. Global search combines provider/session and
opened web-source results according to source capability and bounded indexes.

Owners: `lib/knowledge-graph/`, graph/search APIs/components,
`lib/obsidian-skills.ts`, `scripts/obsidian-skills/` and conversation search
modules.

Source transcript/page content is untrusted evidence. A generated vault/index
is derived state, not provider history authority.

Global session results now include date, matched excerpt and per-chat match
count with bounded **See more** paging. Selecting a hit opens the exact
conversation and jumps to the chosen message rather than only opening the chat.
Live provider/session display names are resolved without changing search keys.

Verify: typecheck, Obsidian skills, bootstrap/build/search/sync and vault-note
inspection; include web-source recent-window limits.
