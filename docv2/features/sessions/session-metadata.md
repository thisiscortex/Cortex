# Session directory metadata

Cortex records write-once provider/home/session metadata for cwd and origin
(create, continue, resume or fork). It can also follow a renamed/moved project
through a separate mutable directory-identity record. Metadata never becomes a
provider transcript and must not mutate provider-global stores.

Owners: `lib/session-metadata/`, `app/api/projects/[slug]/route.ts`, session
routes and provider-native capture adapters.

State: `STATE_DIR/session-metadata/`; fork lineage references immutable fork
archives. Path precedence and Windows/native resolution are security-sensitive.

Verify: `bun run verify:session-metadata`, fork/resume regressions, typecheck,
build and real Electron Open-with. Windows fixtures do not prove Explorer.
