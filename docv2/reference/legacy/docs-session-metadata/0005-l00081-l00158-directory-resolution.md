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

