## Core File viewer

`components/file-viewer/file-viewer.module.css` owns a desktop-inset, resizable
viewer drawer, filename-first document header, friendly metadata, secondary
action disclosure, segmented Markdown and HTML UI/Code controls, the opaque
inline HTML preview stage, sticky source search, line
gutter/current-line treatment and a non-dimming context menu. It uses existing
surface/text/line/status tokens and reuses
Markdown syntax token colors, so syntax highlighting remains visible in both
themes. The drawer becomes edge-to-edge at 640 px; fonts inherit the selected
scale and coarse-pointer controls retain 44 px targets. Entry/spinner motion is
removed under reduced motion. The viewer coordinates native-view occlusion
through AppOverlay, restores prior focus on close, traps parent focus, and
supports keyboard context menus, the More disclosure, and resize controls.
Image and PDF pages add one compact token-based zoom group to the command bar.
Images reuse the lightbox's fitted-size zoom, pointer-centered pinch and
`grab`/`grabbing` pan feedback inside the drawer's scroll viewport. PDF pages
keep the native plugin and mirror its host-validated percentage zoom in the
drawer controls. Native toolbar discovery is supplementary: if it is not ready,
the PDF remains visible and the drawer zoom controls stay disabled instead of
turning that synchronization failure into a document-render error.
Image bytes and decoding show the same reduced-motion-aware loading treatment
until the image is actually ready; stale media is cleared when the file changes.
Pointer anchoring is applied in the committed layout rather than a deferred
animation frame, so hidden or minimized Electron windows cannot lose the point
under the pinch cursor.

The session project bar (Mini App and Cortex Builder) sits in the footer row
below the composer, first in line before the working folder and quota. It uses
the Builder-style surface and one accent outline without adding theme tokens.
Both kinds use one button set (`ProjectRunBar`): the run state as a dot after
the name, then Run as the labelled primary (Reload in its place once the
project runs), icon-only Stop, Code and Debug with tooltips, and labelled
Release last (it opens Builder on the project). The
footer stays on one line: when the full bar does not fit beside the quota,
`useProjectBarFit` marks it compact, which drops the kicker, badge text (the
badge becomes a dot), button labels and note, keeping every accessible name.
Past that the project name truncates, then the actions scroll sideways with a
hidden scrollbar. The 680/430 px composer breakpoints still remove labels, then
the identity.
Unsupported Build/Publish controls are not rendered. Verify both themes,
keyboard focus, narrow composer, File viewer coexistence and an undocked
DevTools window.
For a ready Electron runtime, the Debug icon opens a portaled modal rather than
expanding the dock. It uses existing surface/line/accent/success/error tokens,
keeps process metadata in a responsive three/two-column grid, and gives the
monospace redacted log its own bounded scroll region. The modal remains above
native-view occlusion, exposes Refresh/Copy/Start/Restart/Stop with visible focus
and never makes the floating dock horizontally scroll.
HTML UI mode deliberately owns its page styling instead of inheriting Cortex
tokens. The surrounding stage uses `--cortex-bg`; the sandboxed page receives no
theme variables or bridge and may render its own light/dark behavior.
Large-file byte/context diagnostics sit under Details while the primary footer
shows a friendly page number. PDF pages use Chromium's
native PDF plugin inside an owned Blob iframe; plugin appearance is separate
from source/Markdown token styling.

