# Session metadata and working directories

Cortex records session directory metadata below
`STATE_DIR/session-metadata/`. `STATE_DIR` is the app's configured state/support
directory in packaged Electron and the configured checkout state directory in
development. This store is private runtime data, excluded from Git, Next
standalone tracing and release packaging.

## Capture

`getEngine()` wraps every local engine with
`lib/session-metadata/engine.ts`. Creating a session, sending a portable fork's
first turn, continuing a conversation into a new session and resuming an old
session all capture metadata without a feature flag. A known resumed identity
is captured before execution; new identities are captured when the provider
reports them resumable, with final-result capture as a fallback. Metadata
capture preserves the provider's lifecycle callbacks. Only a directory that
exists at capture time becomes a record. Opening or reading an existing session
does not create a record: provider metadata and transcripts are resolved on
demand instead, so an inferred path never becomes first-priority evidence.
Preparing a fork captures the verified source session as well as retaining the
immutable draft archive.

When resuming, an existing `cwd` supplied by the caller is used as is. The
resolved directory fills a missing or dead caller `cwd`; if nothing exists the
dead recorded path is passed so the provider fails clearly instead of a lossy
slug decoding choosing another folder.

A fork draft already has an immutable `session-forks/<forkId>/manifest.json`
with its source identity, creation time and source cwd; copying its folder adds
`folder-fork.json`. A draft has no provider child ID yet. The child receives the
general session record when its first send establishes that ID, recording
`origin.kind: "fork"` and the `forkId`. Existing durable fork target receipts
remain first-priority directory evidence for children created before this store.

Codex native Realtime bypasses `Engine.runTurn`; it captures resumed threads
after the matching native resume response and fresh threads at persisted draft
adoption. Ephemeral speech relays do not receive session records.

Records contain version, provider, provider-home identity, session ID, slug,
canonical absolute `cwd`, `createdAt` and origin (`create`, `fork`, `continue`
or `resume`, with a fork ID where applicable). `createdAt` is when Cortex first
captured the metadata, not a claim about an older external session's original
creation date. Prompts, transcript bodies, credentials and capability tokens
are not stored here. File names hash provider + provider home + session ID,
so identical session IDs in different providers/homes cannot share a record.

Creation uses a private staged file, file fsync and exclusive hard-link
publication. The parent directory is fsynced on POSIX; Windows uses the file
flush and owner-only ACL helpers without opening a directory handle. A record
that already exists is never overwritten, including concurrent attempts.
Storage failures are logged without making a completed provider turn fail or
requesting another send.

## Standalone Mini App CLI sessions

An opt-in persistent `@cortex/miniapp-cli-sdk` turn does not call
`getEngine()` and does not write this Cortex metadata store. It deliberately
uses the user's ordinary Codex, Claude, Muse Code, Antigravity, Grok or Kimi
CLI session store: the first persistent turn creates the provider transcript,
the SDK captures the provider ID, and later SDK turns use native resume. Cortex
discovers that external transcript through that provider's existing metadata/
transcript tiers exactly as it discovers a chat created in the CLI. Provider
session metadata establishes the project directory, so the chat appears under
the same provider/cwd without an import or duplicate Cortex metadata record. A Mini App may save the opaque ID in its
own native state for relaunch, but the renderer cannot choose it and the SDK
never posts it to Cortex. Opening or continuing the chat from Cortex may then
capture ordinary Cortex session metadata through the normal engine path.
The Codex rollout remains single-writer. Cortex identifies external
`codex_exec` originators from bounded header facts and disables its idle writer
hold after a Cortex turn on those sessions, allowing the standalone SDK to
resume the same provider ID again. A genuinely active writer is not preempted.

## Sidebar grouping is presentation only

Dragging a session between sidebar folders changes renderer preferences only.
The original provider slug/session ID and all directory-resolution tiers stay
unchanged. A custom sidebar folder's cwd is used only when explicitly starting
a new session there; it is never evidence for the cwd of a moved existing session.

## Directory resolution

Open with, the project-directory API, fork and session metadata readback use:

1. Cortex session metadata, then compatible existing fork target receipts.
2. Provider-owned metadata.
3. Explicit `cwd`/`working_directory` fields in complete transcript records.

Tiers are evaluated lazily. Each candidate path goes through
`locateDirectory()` (`lib/session-metadata/location.ts`): an existing directory
is used and its identity (volume, file ID, birth time) is remembered under
`session-metadata/directories/`; a path that no longer exists is followed by
that identity. macOS opens `/.vol/<dev>/<ino>` and reads the descriptor's
current path with `lsof`; Windows maps the volume serial to a drive and uses
`OpenFileById` plus `GetFinalPathNameByHandle` through PowerShell, passed with
`-EncodedCommand` (a script piped to `-Command -` is read line by line and its
C# here-string never runs) and returning the path as Base64 UTF-8 so non-ASCII
names survive any console code page; failures are logged. Every answer is
re-verified against the stored identity, so inode reuse cannot redirect a
project, and failed lookups are not retried for a minute. Linux has no lookup;
`CORTEX_SESSION_METADATA_OS_LOOKUP=0` disables it elsewhere.

When the OS gives no answer, one bounded walk (`lib/session-metadata/search.ts`)
looks for a folder with the same identity or the same project marker: every
folder Cortex or Codex already knows, then up to three levels below each of up
to four ancestors of the old path. A Windows UI run of `d0a3a55e` (before this
change) showed rename, same-drive move and a Unicode rename all returning
`reason: "missing"` because the PowerShell lookup produced no output.
A path that cannot be followed falls through to the next tier. Identity covers
a rename or move within one volume.

A copy gets a new identity, so a folder copied elsewhere and then deleted is
found through a project marker instead. When Cortex captures a session in a
folder it writes `<folder>/.config.cortex.json` (`lib/session-metadata/marker.ts`)
with a random `projectId`, the folder path and a creation time, and adds the
name to the repository's `.git/info/exclude` (the worktree's common dir for a
linked worktree); the project's `.gitignore` is not edited. Home, filesystem
roots, temp folders, Cortex state and hidden folders directly under home are
never marked. The directory location record stores that `projectId`. When the
recorded folder is gone and identity lookup fails, folders carrying the same ID
are found by that same walk (stopping at home, skipping hidden folders,
`node_modules` and OS folders, bounded to 1.5 s and 20,000 folders; a miss is
not retried for a minute, about 0.3 s on a real home folder). One match is adopted: its marker is repointed to it and its
identity recorded, so later renames are followed again. Several matches become
the Open with one-click choice. A copy made while the original still exists is
given its own ID the first time Cortex captures a session in it, so live
duplicates are not confused. Spotlight is not used because it does not index
dotfiles. A deleted folder with no surviving copy, or a fresh `git clone`
(which does not carry the excluded marker), is not followed.

When a resumed Claude session's project has moved, its transcript follows into
the new slug folder (Claude only resumes from the slug of its cwd): the whole
`~/.claude/projects/<old-slug>/` folder is renamed when the new one does not
exist, no other session there has a live turn and all its transcripts belong
to the old directory; otherwise only that session's `.jsonl` and sidecar folder
move. The Claude engine finds a moved transcript by session ID when an open
view still holds the old slug. Other providers do not key storage by cwd.

The third tier reads in chunks but assembles complete UTF-8 JSONL lines. It can
read metadata after 64 KiB, in a line larger than 64 KiB or at EOF without a
newline. There is no first-window or record-count cutoff. Plain-file results
are cached against file identity, size and timestamps. Compressed JSONL uses
the existing `zstd` executable, decoding to an owner-only temporary file that
is removed after scanning; unavailable/failed decoding yields no directory.
Tool arguments, quoted prompt paths and lossy slug decoding are not directory
authority.

Project resolution applies the priority to each session and accepts a single
distinct existing directory across the resolved members. A saved session record
wins over conflicting lower-priority metadata for that same session; members
resolving to different existing directories return 409 with those
`candidates`, which the Open with menu offers as a one-click choice. A project
whose recorded folders are all gone returns 409 `reason: "missing"`. Missing/corrupt metadata
may fall through. A catalog-only project, such as a compressed archive with SQLite
metadata, must still have a regular provider transcript before directory
resolution. Electron subsequently verifies that the directory exists,
canonicalizes symlinks and opens the selected installed application.

## Stale temporary projects

`readProviderCatalogProjects()` drops projects left behind in OS temp folders
that no longer exist (`lib/session-metadata/temp.ts`): realtime voice relays,
scratch checks and test runs. Only projects whose slug starts with a temp
root's slug (`/tmp`, `/var/folders`, `os.tmpdir()`, their `/private` spellings,
`%TEMP%`) are resolved, so the cost stays small (about 35 ms over 147 Codex
projects). A temp project whose folder still exists stays listed, and a project
whose recorded folder is outside the temp roots stays even if its slug looks
similar. Provider files are not deleted; the project reappears if its folder
does.

## Provider metadata inventory

| Engine | Provider metadata | Transcript fallback / limitation |
| --- | --- | --- |
| Claude | Optional `~/.claude/projects/<slug>/sessions-index.json`, matching `entries[].sessionId` and `projectPath`/`cwd` | Project JSONL records carry `cwd`. The index is absent in some current installations; complete-line scanning handles those sessions. |
| Codex | Read-only newest `~/.codex/state_<n>.sqlite`, `threads.id` / `cwd` | `session_meta.payload.cwd` and subsequent explicit cwd fields in rollout JSONL or JSONL.zst. |
| Meta | Its isolated `STATE_DIR/.meta-model-api/codex-home/state_<n>.sqlite` | Codex-format rollouts under the same isolated home. |
| Local | Its isolated `STATE_DIR/.local-llm/codex-home/state_<n>.sqlite` | Codex-format rollouts under the same isolated home. |
| Antigravity CLI | `~/.gemini/antigravity-cli/cache/last_conversations.json` maps cwd to the latest ID; durable `<id>.db` also contains `trajectory_metadata_blob.data` with protobuf workspace URIs | Older IDs absent from the latest cache can recover from the DB. Current layout uses field 7 for the current workspace URI and 1.1 for workspace roots; length-delimited decoding avoids consuming adjacent tags as path text. Complete brain JSONL records are the final fallback. |
| Antigravity imported agent/IDE | DB trajectory workspace metadata first, then the existing imported DB/PB parser | Import IDs remain read-only; no resumable session or directory is invented if metadata cannot establish one. |
| Grok | `summary.json`, `info.cwd`, beside the session's `chat_history.jsonl` | Explicit cwd fields in transcript JSONL; encoded workspace names are not used as authoritative paths. |
| Kimi | `kimi.json`, `work_dirs[].path` plus optional `kaos`, matched to the workspace's MD5 identifier | `wire.jsonl`/`context.jsonl` explicit cwd fields, when present. The hash uses the provider's original path string before separator normalization. |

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


## Realtime voice session binding

Realtime capability/start/prewarm resolve the selected session independently
through `locateMetadataSessionCwd`. A group spanning several directories does
not make its individual sessions unavailable. Provider membership or exact
catalog identity proves the stored slug; an exact resolved-directory slug is
also accepted for a sidebar alias. Voice normalizes to the provider-readable
canonical slug. This grants no authority to an arbitrary other project, missing
session, locked transcript or renderer-provided cwd. No metadata record is
created merely by opening voice. Identity failures stay visible instead of
being reported as a missing offline speech model.

### Voice archive on moves and deletion

Voice-history identity uses product/provider/home/session ID, independent of
project slug or cwd. Exact session deletion removes that archive and scoped
realtime continuity. Saved speech remains an app-owned derivative; it never
adds synthetic provider records or shifts Fork/Rewind/Export indices.
