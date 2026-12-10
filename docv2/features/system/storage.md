# Storage management

Settings → Storage reports usage, deletes only selected Claude/Codex sessions
using provider-owned identity tokens and clears supported web cache. Requests do
not accept arbitrary filesystem paths; activity is rechecked at delete time.

Owners: `lib/storage/`, `lib/session-delete.ts`, storage APIs/components and
`electron/storage-main.js`.

Verify: `bun run verify:storage`, typecheck, Electron syntax and real dev UI in
both themes. Test active-session refusal and symlink/path boundaries.
