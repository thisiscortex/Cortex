## Chat HUD transparent window (`CORTEX_CHAT_HUD`, behind a flag)

The chat-hud window (plans/cortex-chat-hud) is a second, same-origin
Electron renderer, transparent by default. `app/layout.tsx`'s pre-paint
script sets `html[data-cortex-window="chat-hud"]` before React hydrates —
purely from `?cortexWindow=chat-hud` in the URL, so the window never flashes
opaque before turning transparent. The root element deliberately suppresses
hydration warnings for these pre-paint appearance attributes, while the page
passes the server-validated HUD target into the first client render so the HUD
content itself remains hydration-stable. Theme (`cortex.theme`) and font scale
(`--font-scale`) come from the same origin's existing `localStorage`/style
mechanisms; the HUD does not fork them.

`app/globals.css`'s scoped `chat-hud-` block (search for
`data-cortex-window="chat-hud"`) is the only place HUD-specific theming
lives: root/body transparency, token-derived composer/transcript surfaces in
both themes, 110/180/270ms reveal/fade/dim timings (removed under
`prefers-reduced-motion`), and a `min(152px, 42vh)` transcript band cap. It
pins that band open while a reply is pending or streaming so the newest user
message and loading/streaming state remain visible, while detailed tool
timelines and Git change cards stay in the main window rather than consuming
the glanceable band. It
must never use a selector broader than `[data-chat-hud-shell]` — anything
wider risks leaking into the ordinary workspace window, which shares the
same CSS bundle.

Native macOS vibrancy for the HUD is optional and not yet implemented; per
the architecture plan it may only be enabled once measured to fully fill the
native window's visible backing, not applied speculatively.

The optional Computer Use preview uses a co-located CSS module rather than the
HUD block in `globals.css`. In the workspace it is capped at 420px wide; inside
`html[data-cortex-window="chat-hud"]` it is capped at 192px/44vw and puts both
mode and status over the frame so it does not enlarge the native HUD or consume
extra transcript-band height. Its surfaces use semantic Cortex tokens in both
themes and declare no motion under `prefers-reduced-motion`.

