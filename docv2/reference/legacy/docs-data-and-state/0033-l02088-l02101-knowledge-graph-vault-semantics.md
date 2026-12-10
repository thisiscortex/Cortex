## Knowledge Graph vault semantics

`obsidian/` is a real Obsidian vault; `Knowledge Graph/` is a content folder.
Graph rebuilds write source/entity notes, and reads reparse those notes. The
vault—not an in-memory JSON artifact—is the source of truth. Manual note edits
can affect search.

Full rebuild may replace derived graph content. Full and incremental writes use
per-doc entity-count ledgers to make repeated whole-conversation sync
idempotent and to attribute exact session contributions during encrypted chat
locking. Missing, corrupt or user-edited ownership metadata causes chat lock to
leave the vault untouched and use the full privacy rebuild. Changing note
schemas requires parser/writer compatibility or a migration.

