### Pointer context

Pointer marks (screen point, window id/pid/bounds/title, time, source) live
only in Electron main memory: newest 50, 30 minutes, cleared on quit. Element
text and screenshots are produced only for a `pointer_context` call and are
returned in that response; nothing is written to disk. The per-session mode is
`pointerContext: 'auto' | 'on' | 'off'` in session settings (default `auto`,
which is on; only `off` disables it).
The route logs only flags (`pointer_context.resolved`), never titles or text.

