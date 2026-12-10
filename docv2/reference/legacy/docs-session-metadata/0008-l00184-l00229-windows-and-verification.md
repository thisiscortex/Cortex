## Windows and verification

Windows drive paths and UNC shares accept either slash spelling and normalize
through `path.win32`; the `\\?\` and `\\?\UNC\` verbatim prefixes are
removed and device namespaces (`\\.\`) are rejected. Drive-relative (`C:folder`) and rooted paths without a
drive (`\\folder`, `/folder`) are rejected. Directory comparison normalizes
case and trailing separators on Windows; POSIX retains case and literal
backslashes. JSON serialization preserves the path rather than manually
escaping or substituting slash characters.

Codex-format SQLite metadata is normalized before it can select a catalog
project. Catalog scanners, rollout readers and worker-page ownership checks
share `lib/engines/codex-project.ts`: ordinary and verbatim Windows spellings
produce the same slug, and sessions below `~/Documents/Codex` keep the existing
shared Chat project. Provider-owned SQLite databases and JSONL are not rewritten.
SQLite reads keep the `sqlite3 -readonly` CLI as a compatible first choice,
then use the host runtime's native read-only adapter: `bun:sqlite` with
`readonly` inside Bun, or `node:sqlite` with `readOnly` inside Node/Electron.
The Bun path never depends on a child `node` process. Windows therefore does
not require a separate system `sqlite3.exe` for Codex/Meta/Local cwd or
Antigravity workspace metadata.
Catalog generations predating this path policy are rebuilt before their rows
can become renderer URLs; persisted session settings retain their home identity.

`bun run verify:session-metadata` uses isolated HOME/provider/app state, all
seven native metadata layouts, 28 lifecycle combinations, JSON/multipart
continuation transport, authority conflicts, immutable creation, revision-aware
deep JSONL reads, Windows drive/UNC/verbatim/relative-path cases, rename/move
following, deleted folders, conflict candidates and Claude transcript
relocation (whole folder and single session). Existing fork source
adapter/service/stream and Electron Open with/standalone policy verifiers remain
regressions. These are fixture checks, not a physical Windows Explorer or live
provider inference certificate. The corrected Windows PowerShell lookup has not
yet run on a Windows machine; the nearby walk covers the same cases without it.

The main workspace also adopts `conversation.cwd` from the first readable worker
page, alongside its transcript projection. It does not wait for a later polling
snapshot to remember the active directory: opening a session and immediately
using New Session Here/Cmd+N must seed that directory, even after a sidebar-only
move. Legacy responses continue to use top-level `cwd` and then the open target's
cwd fallback.
The editable composer directory also accepts cwd props that arrive after the
draft's conversation key. This covers the separate owner/welcome commits when
opening a draft from an existing chat, without resetting realtime voice state.


