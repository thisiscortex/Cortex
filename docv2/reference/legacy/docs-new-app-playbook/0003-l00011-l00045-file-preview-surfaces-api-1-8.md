## File preview surfaces (API 1.8)

An app may declare one `surfaces.filePreview` —
`{title, service, openPath, extensions}` — with `cortexApiRange: ">=1.8 <2"`
and the `files:preview` permission, and Cortex will offer an **Open preview**
chip on transcript paths whose extension it claims. Six rules, all of which the
validator or the route enforces:

1. **The path you receive is already canonicalised and containment-checked. Do
   not re-resolve it.** Cortex has resolved symlinks, confirmed a regular file
   inside the home or temporary directory, and re-checked the extension on the
   canonical path. Re-resolving it in your own service can only weaken that;
   treat the string as final and open it.
2. **Answer `{openUrl}` fast, and on loopback.** The budget is 10 seconds, and
   the job is to mint a URL, not to finish rendering — the document streams into
   the window afterwards. The URL must be literal `127.0.0.1` on the port Cortex
   assigned your declared service; `localhost` is refused as `unsafe_open_url`,
   and any other port as `unsafe_preview_origin`.
3. **Every document must be addressable by URL.** Cortex may navigate the
   window it already opened to a new `openUrl`, so a page that renders "whatever
   the current document is" will show the wrong file. Put the document handle in
   the path.
4. **Reserved extensions cannot be claimed.** `.html`/`.htm` and the inline
   image and video formats are rendered by Cortex itself; claiming one is a
   manifest error, not a silent no-op.
5. **Extensions are lowercase, dot-prefixed, deduplicated, and at most 16.**
   `"docx"` and `".DOCX"` are both refused rather than normalised: what the
   manifest says must be what is matched.
6. **There is no app-facing API for this.** No host-bridge method opens a
   preview, and no bound IPC channel does either. Your app is told about a
   document; it cannot ask to be.

Keep a plain `surfaces.window` alongside it if you want the store card's Open
button to do something — the file-preview surface never becomes that button.

