## Chat-popup state

Popup window handles, ready timers, and the `provider + slug + sessionId`
window map are Electron process memory only. Geometry is intentionally not
persisted. The popup has no second session/transcript store: it reads the same
provider transcript/page routes and bounded live-turn broker as the workspace;
its local React state, observer cursor, and pending direct request disappear
when the window closes. Popup lifecycle URLs and identity records never contain
cwd, prompt, response, approval body, token, or credential data. Composer
controls read/write existing session settings and global provider model defaults;
attachments use the existing uploads store. Approval prompt snapshots remain in
the process-global pending registry only until resolved, and runtime readback
returns the selected active turn's prompt. The narrow desktop composer bridge
may carry a cwd/file path for Archmap detection or file/HTML preview. HTML
preview captures bounded bytes and same-folder assets into Electron process
memory and serves them from a per-window custom-protocol ID; it persists no
source path or snapshot. Its dedicated non-persistent Chromium partition shares
no workspace/browser cookies or permission state; the snapshot drops when the
window closes. Project Open
with also carries canonical cwd to Electron but persists no app choice.

The optional file-tail opening preview is transient and never written to disk;
its read is bounded to 1 MiB and its output to 512 KiB. If the user boundary is
outside the tail, one complete standalone assistant text record can be shown;
it is not a complete-turn claim. A changing file, missing safe preview or
compressed source uses canonical readback instead.
Claude observation snapshots are process-memory only, keyed by exact transcript
path and dev/inode/size/mtime/ctime. At most four files, charged against a 32 MiB
source-byte budget, are cached; this is not a measured total-heap ceiling. No
observation path appends to or repairs a Claude-owned transcript.

