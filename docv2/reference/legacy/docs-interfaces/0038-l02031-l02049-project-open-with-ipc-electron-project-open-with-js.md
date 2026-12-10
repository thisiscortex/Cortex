### Project Open with IPC (`electron/project-open-with.js`)

`window.claudeSessions.projectOpenWith.list()` returns installed allowlisted
`{id,label}` entries; `open({cwd,app})` returns `{ok:true}` or rejects with an
actionable error. Both require the live workspace top frame. The renderer
resolves cwd through `GET /api/projects/[slug]?provider=…`; Electron requires an
absolute existing directory, resolves symlinks and rechecks the app at launch.
The route resolves each member through Cortex session metadata/legacy fork
receipts, provider metadata and finally complete transcript cwd records; each
recorded path is first followed by directory identity when it moved, and a dead
path falls through to the next tier. Success returns `{cwd, relocatedFrom?}`.
409 carries `reason: "conflict"` with existing `candidates` (the menu offers a
one-click choice), `reason: "missing"` with the deleted `missing` paths, or no
reason when nothing usable was recorded. Catalog-only archive groups require a regular
provider transcript even when the legacy engine list omitted their group.
macOS launches fixed `/usr/bin/open` argv for `vscode`, `iterm2`, or `finder`;
no shell command or caller-supplied executable is accepted. Other platforms
expose `file-manager` using `shell.openPath`.

