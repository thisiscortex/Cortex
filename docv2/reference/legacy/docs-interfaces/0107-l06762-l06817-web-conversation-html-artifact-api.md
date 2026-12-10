## Web-conversation HTML artifact API

`POST /api/web-artifacts` is a same-origin-only renderer registration boundary
for finalized assistant HTML documents from ChatGPT, Claude.ai, Gemini and
Grok.com popups. It accepts `{html,messageId,title?}`, requires a complete
`<!doctype html>`/`<html>` document, caps decoded HTML at 512 KiB and the JSON
request at twice that plus framing, and returns `{id,title}`. User messages and
streaming prefixes never call it. `GET /api/web-artifacts/[id]` serves the exact
snapshot with `private, no-store`, `nosniff`, same-origin resource policy and a
CSP sandbox: inline script/style are allowed for self-contained websites, while
network connections, objects, forms, base-URL changes and top navigation are
refused. The popup attaches one compact action card to the assistant turn that
produced the newest complete document within that turn; later turns retain
independent versions. **Preview** mounts a 220px sandboxed iframe and can
collapse it again. The URL is ordinary
loopback HTTP, so `SessionsApp` opens it through
the existing workspace-owned Internal Browser action rather than `data:`,
`blob:` or a system browser.

The ChatGPT sidechat and the main view opt into `GET /api/codex/conversation/[id]?inlineWidgets=1`
(the default reader and CLI/import consumers keep their existing projection).
This opt-in projects finalized `client_defined_widget`
references (`app_block`, HTML `index.html`, bundle version 1, inline variant).
It binds either a visualize marker to the metadata path, or an `AppBlock` ID
and body to the attached HTML bytes; the remote path never grants local file
access. Fragments receive a document shell. Each bound widget gets a
message-scoped display marker and renders at that position inside the ChatGPT
assistant boundary, including multiple widgets per answer. Paired `<box>` tags
around only a widget are display wrappers, not visible text. Unbound tags stay
inert. Limits are 512 KiB per document, 16 widgets/2 MiB per message and the
existing bounded process cache. Both views hydrate a newly completed reply from
the canonical conversation when it carries widgets or components the send stream
drops (videos, images, maps, citations, place names, links). The latest prompt
must match, and widget-only replies must also match the delivered prose; an
eight-second read bound, navigation and abort guards prevent stale updates.

Attached widgets open inline automatically. `GET /api/web-artifacts/[id]?inline=1`
adds size and local carousel-navigation reporters under the same CSP; the parent accepts finite
heights only from that exact opaque-origin iframe and snapshot ID, clamps them
to 120–760px, and scrolls taller documents. A known carousel variant change
resets the sandbox’s own scroll and asks its parent to reveal that iframe. The
parent accepts navigation only from the bound opaque child/ID while that iframe
is focused; unrelated messages cannot scroll the chat. No host data or privileged
API is exposed. Local arrow glyphs replace missing CDN-only carousel icons. Other artifact
cards keep their existing click-to-preview behavior and exact snapshot URL.
The ChatGPT sidechat’s top-left handle changes only local popup dimensions;
pointer capture keeps corner dragging reliable over sandboxed frames and
release/cancel/window blur restores iframe input. The iframe pointer shield
also requires an actively pressed handle, so a stale drag attribute cannot block
carousel clicks. Bottom/right stay anchored, dimensions
clamp to the available workspace, and double-click restores CSS defaults.
No widget registration, iframe navigation or provider mutation occurs on resize.
ChatGPT-bound message copy removes only its registered widget markers before
writing to the clipboard; the shared Copy button keeps the original bytes outside
that boundary.

