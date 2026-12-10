### Session folder access (macOS privacy)

macOS gates Desktop, Documents, Downloads, iCloud Drive, cloud-storage folders
and external/network volumes per app: Cortex and W3I share provider sessions
and folders, but each app needs its own grant. Without it a CLI started in such
a folder used to fail late with a bare "Operation not permitted (os error 1)".

- Every send (a new session and the first send from this app into an existing
  session, including one created in the other app) checks this app's read
  access to the session folder before starting the CLI. An undecided area shows
  the macOS prompt and the send waits for the answer. Other folders are not
  touched.
- Opening a session whose folder is blocked shows a banner above the composer
  with the exact System Settings path (Files and Folders toggle, or Full Disk
  Access for iCloud/cloud/volumes), **Open Privacy settings** (desktop macOS)
  and **Check again**, which confirms "Access granted" once allowed.
- A refused send into an existing session keeps the draft and shows a short
  notice with **Send again**; a refused new session shows the same guidance as
  its error card. A late bare EPERM from a CLI is re-checked and, when macOS is
  the cause, reported the same way. None of these offer AI repair: only the
  user can grant the permission. Nothing is cached or persisted, so another
  app's grant never counts and a new grant applies on the next send.

