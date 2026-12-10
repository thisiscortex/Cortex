### Inline visualization fragments

Assistant-only standalone `visualize{"path":"/absolute/chart.html"}` directives
render sandboxed interactive HTML fragments after streaming settles. Code fences,
inline code and user messages remain literal. Invalid directives and unavailable
files retain a readable fallback. Regular/wide layouts, auto-height and theme
updates belong to `components/visualize/`. Hovering a visualization reveals one
small expand icon in its top-right corner that opens the assembled page (fragment
plus kit, wide mode) in the session's Cortex Browser dock; the frame reports pointer enter/leave
to the host because `:hover` never reaches the transcript over an iframe.
Source registration freezes the first bytes seen for a message reference; later
turns can register updated bytes without changing an earlier cached snapshot.
Widget state is bounded to 16 KiB and is not injected into model prompts.

