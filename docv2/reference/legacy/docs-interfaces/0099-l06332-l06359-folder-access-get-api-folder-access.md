### Folder access (`GET /api/folder-access`)

Same-origin, `runtime = 'nodejs'`, `force-dynamic`, `Cache-Control: no-store`.
`?cwd=<absolute path>` (400 otherwise) returns
`{ status: 'ok' | 'denied' | 'missing' | 'pending' | 'unknown', area }`, where
`area` is `desktop | documents | downloads | icloud | cloud-storage | volume`
or `null`; the path and folder contents are never returned. Only macOS folders
in a protected area are probed (open + read one entry, after `realpath`);
everything else is `ok` without disk access. The passive check returns
`pending` after 1.5 s if a macOS prompt is open; `wait=1` (Check again) waits
up to 60 s like a send. Concurrent checks of one folder share one probe on
`globalThis.__cortexFolderAccess`; results are not cached.

Send preflight: `POST /api/session/new` (after the directory stat) and
`POST /api/session/[slug]/[sessionId]` (before the stream starts) return
`403 { error, code: 'folder_access_denied', folderAccess: { path, area } }`
when the folder is denied. A turn that later fails with a bare EPERM in a
protected folder is re-checked and, if denied, its in-band `error` event carries
the same `code`/`folderAccess` fields. `lib/fixable-error.ts` never offers AI
repair for this code. `CORTEX_FOLDER_ACCESS_DENY_FILE` (a file of denied path
prefixes, re-read per probe) simulates a denial when `NODE_ENV` is not
`production`.

Electron: `open-files-and-folders-settings` takes an optional pane argument;
`'full-disk-access'` opens `Privacy_AllFiles`, anything else
`Privacy_FilesAndFolders`. The preload exposes it as
`claudeSessions.openFilesAndFoldersSettings(pane?)` on macOS only.

