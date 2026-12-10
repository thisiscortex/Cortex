## Documentation maintenance rule

Any code change must include a docs impact review. Update the maintained file
that owns the changed contract in the same patch. New routes and modules also
belong in `CODEBASE_MAP.md`; changed public/internal interfaces belong in
`INTERFACES.md`; a new work area may require an `AGENTS.md` routing row.

This rule deliberately makes documentation drift a completion failure, not a
future cleanup task.
