# Session directory metadata

Cortex records write-once provider/home/session metadata for cwd and origin
(create, continue, resume or fork). It can also follow a renamed/moved project
through a separate mutable directory-identity record. Metadata never becomes a
provider transcript and must not mutate provider-global stores.

Owners: `lib/session-metadata/`, `app/api/projects/[slug]/route.ts`, session
routes and provider-native capture adapters.

State: `STATE_DIR/session-metadata/`; fork lineage references immutable fork
archives. Path precedence and Windows/native resolution are security-sensitive.
When the same provider project resolves to several existing directories, New
Session presents those server-authorized candidates in an in-app chooser rather
than collapsing the conflict into a native alert or silently selecting a path.
The captured directory also remains a valid catalog/page-route identity when a
long-lived or reverted Codex-family thread later runs from another working
directory. Page parsing still returns the provider's current cwd for Send; the
alias only preserves navigation from the immutable catalog row.

Verify: `bun run verify:session-metadata`, fork/resume regressions, typecheck,
build and real Electron Open-with. Windows fixtures do not prove Explorer.
