## Inline visualization API

`POST /api/visualize` registers an absolute `.html` fragment path and `messageId` and optional `sessionCwd`
renderer identity, returning `{ id, stateKey }`. Registration reuses canonical file-preview
roots and rejects symlink escapes, non-regular files, complete HTML documents and
fragments outside Home/OS Temp; POSIX additionally allows user-owned `/tmp` files.
Windows guidance and rejection text name its native Temp/Home roots, without a
POSIX `/tmp` fallback. Registration also rejects
fragments over 1 MB. `GET /api/visualize/[id]` serves a sandboxed document with
`theme=light|dark` and `mode=regular|wide`; unknown ids return 404. The frame has
only `allow-scripts`, no referrer, no same-origin capability and no forms/popups.
The verified installed bridge uses a transferred MessageChannel rather than the
standalone export shell: measure/resize, theme, widget state, external links and
follow-up requests travel through that private channel. Unrecognized messages
are ignored; external links accept HTTP(S) only. See the implementation plan for
remaining runtime qualification and follow-up integration limits.

`GET /api/visualize/[id]/state?key=<stateKey>` reads widget state and
`PUT` with `{ state }` persists it after reference validation. The document
request carries `stateKey` to initialize the corresponding widget instance.
Document and state responses use `private, no-store`/`no-store` so mutable
state is refreshed. Cross-origin registration/state writes are refused.

