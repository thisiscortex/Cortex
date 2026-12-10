## Responsive behavior

Git review is an inline-size container. Its Split diff removes intrinsic code
minimums, wraps full source text, reduces the file-list allocation at medium
widths, moves that list above the diff below 680 px, and stacks labelled
Before/After cells below 520 px. These thresholds follow the panel width rather
than viewport width because Browser, Terminal and other workspace panes change
the available canvas independently. The top-right close control is a fixed
32px token-based button with a visible keyboard focus ring and remains inside
the panel at every responsive width.

The desktop app is resizable and may be used with a browser dock and terminal
simultaneously. Existing breakpoints around 520, 560, 720, 760, and 860 pixels
adapt specific feature surfaces.

| Breakpoint | Current owner/behavior |
|---|---|
| `520px` | Compresses image-generation skeleton art/copy. |
| `560px` | Stacks Local LLM setup cards, runtime actions, and modal spacing. |
| `720px` | Stacks MCP policy cards and tightens usage legends. |
| `760px` | Makes the Action Macro popover a single-column, viewport-bounded panel. |
| `860px` | Stacks Usage header actions, quota strips, and KPI cards. |

The sidebar New session context menu reuses shared `.session-context-menu`
surfaces and adds only a co-located token-based keyboard focus style and viewport
width bound. Its body portal uses zoom-aware cursor clamping, focuses its action
when opened, restores trigger focus on Escape, and occludes native views.

Sidebar folder tags use `components/project-tags/project-tags.module.css` on
existing surface, text, line and accent tokens, with no new global token. The color
chip that opens a tag's picker (`.colorButton`) is a bordered button whose chevron turns
when expanded. Tag and
folder colors are user data stored as `#rrggbb`. Tag chips show the color as
stored. A colored folder's chevron and name use it through an `oklch()` relative color whose
lightness is clamped per theme, so a color too dark or too light for the current
surface keeps its hue and stays readable; uncolored names keep their normal text
color. Popovers occlude native views and account for
the application font zoom.

Sidebar drop targets use `sidebar-folders.module.css`: a shared accent outline
and surface token highlight the destination header without changing row sizes.
Empty folders keep their existing header geometry; a drop expands a collapsed
folder. The gesture adds no animation, global CSS token or viewport-fixed layout.
Keyboard Cmd/Ctrl+N and Cmd/Ctrl+Shift+N also have native File menu entries.
Each Local project header keeps its compact `+` action outside the collapse
control, uses the existing token-based hover/focus treatment, and yields label
width before overflowing at narrow sidebar widths or larger font scales.

New local-session drafts have a compact working-folder control on the left of
the footer row below the input shell. Optional account quota occupies the right
side of the same row; the send-key hint is no longer rendered. `composer-working-directory.module.css` uses shared surface,
text, accent and shadow tokens in both themes, truncates long folder names,
wraps full paths in the menu, and provides visible keyboard focus. It adds no
motion or global theme tokens. The menu opens upward with native-view occlusion.

The shared composer keeps a single primary row: +, Live voice, model and reasoning
on the left; dictation and Send/Stop on the right. Auxiliary tools live
inside +, retaining their labels at narrow widths. Scoped container rules
reduce primary model/reasoning widths and show the voice mark without its label
where needed. Full model and reasoning values remain in tooltips; transient
save errors remain accessible. `useComposerToolbarRail` still measures overflow,
anchors the + panel and Local LLM model popup, and provides horizontal scrolling
and edge fades as a fallback for legacy/custom primary content. The ordinary
primary layout fits the tested 360/600/900px columns at all three font scales.

`ComposerSubmitActions.tsx` owns Send/Stop presentation and its co-located
`composer-submit.module.css`. Send uses an upward arrow with dark accent ink on
a solid accent background when enabled; disabled Send is an opaque neutral
surface with a muted arrow and visible border, rather than a faded green button.
Stop keeps a separate square/danger treatment and remains usable during
steering. Accessible labels/tooltips live in `composerSubmit` translations.
The action group paints above rail fades. `useComposerToolbarRail` converts
zoomed DOMRects back into local CSS coordinates for both fades and popovers,
so the scroll edge cannot cover Send at 1.08/1.30 font scales. The mounted
composer regression checks overflow geometry and Send/Stop callbacks in both
themes and all supported font scales.

Popover wrappers (`.composer-popover-root`, `.plus-menu-root`,
`.permission-picker`, `.agent-chat-local-picker`, `.action-macro-control`) are
`position: static` inside the rail. The + panel and Local LLM model menu therefore take the toolbar as their
containing block; the hook anchors them above their triggers and clamps them
to the chat column (`#chat-input`). Auxiliary feature menus expand inline
inside + and scroll with that panel, preserving their labels and avoiding
clipping. The body-portalled model list uses its own zoom-aware column clamp.
Live-voice install and error status renders as its own row below the tools
rather than inside the rail.

Dragging one or more files over an attachment-enabled composer uses the shared
accent and surface tokens for a dashed inset drop target. The hint overlays the
composer without taking pointer events, so nested controls do not destabilize
drag tracking; it is not shown for text-only sources or while attachments are
disabled.

The project sidebar has a dedicated 8px drag handle and a persisted 220–480px
width. Hiding it removes both the sidebar and its handle; the chat header keeps
an icon-only control on the left side available to restore it.

Local-session titles stay single-line and ellipsized at rest. On pointer hover,
an overflowing title begins moving after a short hover delay, scrolls at the
same pixel velocity regardless of title length, reveals its hidden end, and
returns. Short titles remain still, and reduced-motion mode keeps the ellipsis
plus the native full-title tooltip instead of starting the marquee. The motion
lives with the component in `components/session-workspace/HoverScrollTitle.module.css`,
not in `globals.css`, because the distance is a measured value rather than a theme token.

An active local-session row keeps that title geometry and its relative timestamp,
adding only a token-colored **Working** label with a small decorative spinner in
the metadata line. `SessionActivityIndicator.module.css` uses
`--cortex-accent-soft`; its spinner stops under reduced motion while the visible
text remains. The row must stay within the existing virtualized 50px layout at
every supported font scale and narrow sidebar width. A finished turn nobody has
viewed takes the same slot as an 8px dot in the same token
(`SessionFinishedIndicator.module.css`), so the row geometry does not change.

The project **Open with** submenu reuses `.session-context-menu` tokens and
adds only feature-local positioning/notice styles in
`components/session-workspace/project-context-menu.module.css`. Root and submenu
bounds are clamped in zoom-aware CSS coordinates; the submenu opens left when
needed and remains keyboard accessible. Popup composer controls reuse the same
label/icon/scroll rail behavior as the main chat; Live voice stays hidden.

The regular chat popup inherits the same origin's pre-paint theme and font-scale
state. Its small co-located shell uses shared `--cortex-bg` and
`--cortex-text` tokens only; the normal native titlebar/window frame stays
platform-owned. It does not add animation, so existing ChatView reduced-motion
behavior remains authoritative.

The popup fills the pre-scaled body's 100% height, not 100vh inside body zoom;
composer bounds are verified at 1.00, 1.08, and 1.30 font scales.
Live popup/HUD rows carry a stable request-and-position transcript identity so
immutable token-delta updates reuse the existing DOM row. The optimistic sender
keeps that identity when its provider-persisted row arrives. Stable history rows
skip the generic `.msg` entrance animation during reconciliation; active-tail
rows still animate once, and the dedicated user-send animation remains intact.

The notification-permission explanation is a keyboard-accessible modal with
co-located styles. It uses shared background, border, text, and accent tokens,
fits narrow windows, and does not rely on a native notification for its own
explanation. It traps keyboard focus and uses `AppOverlay` to occlude native
views. Settings → Notifications provides status, Allow,
fixed OS settings recovery, and Check again even after Not now.
The same feature owns co-located settings and toast styles. The settings
section (`NotificationSettingsSection` with its `SegmentedControl`,
`SettingSwitch`, and `SoundPicker` parts) derives its status tones from the
accent, warning, and danger tokens. It adds a `html.theme-light` override
only for its segmented track, which would otherwise read as a heavy grey slab.
Below 520px the segment labels wrap rather than widen the card, and the status
spinner and control transitions are removed under `prefers-reduced-motion`. Focused toasts use
only shared surface/text/line/accent tokens, stack at most three in the lower
right, fit the viewport on narrow windows, and remove their entrance motion
under `prefers-reduced-motion`. The shared folder/session inline editor likewise uses
shared input/surface/accent tokens and retains the existing virtualized project
row geometry in both themes and all font scales.

These are feature-local breakpoints, not a universal mobile grid. Add new rules
beside the owning feature instead of extending an unrelated breakpoint block
merely because its pixel value is convenient.

When adding UI:

- test the central workspace with the browser at its minimum width;
- test with the terminal open at minimum workspace height;
- verify dialogs and tables at narrow widths;
- avoid fixed widths that exceed the available center pane;
- preserve touch/click target usability at 1.30 scale; and
- check that scroll containers, not the body, own overflow.

