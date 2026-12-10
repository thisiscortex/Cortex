## Draft folder picker

`window.claudeSessions.pickDirectory(intent?: 'create')` invokes the existing
`pick-directory` IPC and returns an absolute selected path or `null` on cancel.
Both modes enable directory selection and native folder creation; `create`
adds a dialog title, **Use folder** button and New Folder guidance. Other values
retain ordinary selection behavior. No filesystem path is supplied by this IPC.
A draft with no remembered cwd sends none, so the existing `/api/session/new`
missing-cwd default remains authoritative; the folder menu has no action that
clears a chosen cwd.

