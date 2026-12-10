### Realtime voice transcript rows

Realtime speech overlays deliberately reuse the ordinary `.msg.user` and
`.msg.assistant` hierarchy, including `--cortex-message-user-*`, surface, text,
line, and muted-text tokens. The spoken-user mic glyph replaces only the avatar;
it does not introduce a second bubble palette. `.realtime-voice-overlay` uses
`display: contents` so event-order insertion does not add a layout box or alter
chat-column alignment. Voice executor tools reuse the existing `turn-activity`
disclosure and add only muted/secondary icon states. Streaming dots inherit the
existing reduced-motion rule. Verify these overlays in both themes, at all font
scales, with long transcripts and the work chip open/closed.

The ordinary completed-turn `.turn-activity` disclosure is collapsed by
default and uses a 34px compact, single-line row. Its closed state shows only
duration and work counts; usage/cost, model attribution, reasoning, tools, and
progress appear after expansion. Keep the row within its 620px cap, preserve
ellipsis at narrow widths, and test both open and closed states at every font
scale.

Inline chat images that need the in-app lightbox use the transparent
`.msg-image-preview` button around the existing `.msg-image`. It adds no surface
or border token; keyboard focus uses `--cortex-accent`, and the pointer uses the
zoom cursor. The thumbnail flex item and image stay bounded by the message
bubble at narrow transcript widths instead of preserving a wider intrinsic
image size. The shared media-preview portal continues to own full-size layout,
backdrop, Escape and download styling in both themes. Its image viewport supports
double-click zoom between 100% and 200%: the clicked point is centered when the
image bounds permit, and the resulting scroll position is clamped to the viewport.
Pinch/trackpad zoom is anchored at the gesture point and preserves that visual
anchor across scale changes; min/max zoom and scroll clamping remain shared with
double-click zoom. A zoomed image uses `grab`, switches to `grabbing` during
pointer drag, and clamps drag-to-pan movement to the same viewport bounds. The
portal uses `AppOverlay`, keeping its z-index behavior coordinated with the
native-view occlusion count so the Internal Browser cannot cover the preview.

Message metadata may include a 20px transcript-export icon beside the timestamp.
It stays visually quiet until row hover or keyboard focus, remains available on
touch/hoverless devices, and uses the existing muted-text and surface tokens;
it does not add a new message palette or enlarge the completed-work row.

The session transcript has no loaded-history search pill/toolbar or older/newer
pagination buttons. Loaded content is continuously scrollable; reaching the top
loads older history without another control row. Prepend compensation preserves
the visible reading anchor and stops when the user intentionally scrolls.
Submitting a message waits for its optimistic user row to mount before snapping
to the live tail, so the viewport never exposes the previous turn as an
intermediate send position; an intentional reader gesture cancels that pending
follow. While that row is preparing, a height-only transcript resize from the
cleared composer preserves the exact reading position instead of applying the
ordinary bottom-edge compensation and producing an up/down pulse.
Global search retains its existing entry point and keyboard shortcut.

Absolute HTML paths in inline code or local Markdown links render a compact
20px-high `.chat-file-open` button labeled `Open HTML`; inline code keeps its
existing reveal control.
Both actions use `--cortex-accent-soft` and the existing
green translucent hover treatment, so the added action introduces no new color
token. Verify keyboard focus, both themes, narrow transcript widths, and all
font scales. The dedicated preview window renders file-owned HTML and therefore
does not inherit Cortex theme variables.

The shared composer toolbar is owned by `components/chat/composer/ComposerToolbar.tsx`
and `composer-toolbar.module.css`. +, voice, model and reasoning form the left
group; dictation and Send/Stop stay fixed on the right. Voice labels use the
capital-to-alphabetic font edges in `composer-voice-button.module.css`, so the
visible Cortex/Jarvis letters align with the icon centre instead of inheriting
unused descender space. Model/reasoning have
quiet surfaces and bounded, tooltip-backed labels. Scoped unnamed container
queries shrink them in narrow columns without changing global theme tokens.
The grouped + panel uses `composer-more.module.css`, existing surface/line/text/
accent tokens, section headings (without a redundant Model details/context-window block), 34px rows (44px on coarse pointers), bounded
scrolling and an enabled-tool dot. Empty sections disappear. Feature submenus
expand within the panel instead of clipping behind its scroll viewport; model
lists remain body portals clamped to the chat column with CSS zoom accounted for.
Action macro recording and saved Records share the token-based grouped card
in `components/session-workspace/action-macro-controls.module.css`; both buttons
retain their labels and callbacks within one block. Voice Mute/Deaf are labelled + actions; the direct voice surface retains its audio
controls and the text composer retains an always-reachable Live voice Stop.
Check both themes, all font scales, 360/600/900px columns and keyboard dismissal.

Per-session tool opt-ins (Computer, Obsidian, CapForge, REA) render as
`CapabilityToggleRow` (`components/session-workspace/`): one `role="switch"`
button per row with a tinted 24px icon chip (info/purple/warning/teal tokens, brighter
when on), the label, and a 30px accent switch. The + button's enabled-tool dot
observes `aria-checked` as well as `aria-pressed`. MCP servers and Plugins share
one two-column `composer-more-pair` row, and each section heading carries a small
tone-colored icon (`COMPOSER_MENU_SECTION_STYLE` in `composerMenu.ts`).
The Permissions and Ponytail option lists no longer expand inside the + panel: they
float (`position: fixed`, body portal) beside it, level with their trigger row, via
`useBesidePanelPlacement`, which divides the measured rect by the body zoom. The
Chrome DevTools target is a two-segment radiogroup, and Records opens
`ActionMacroRecordsModal` (portal + `AppOverlay`) with the saved-macro list and the
full step detail instead of an inline popover.

The composer Archmap action now lives under **+ → Project**. Its
missing state uses muted text and remains disabled; its available state reuses
the HTML preview green accent treatment. At narrow widths the label collapses
and the `Network` icon plus accessible name remain.

The native Ponytail session selector is presented under **+ → How the agent works**
and uses the same 34px utility geometry. Off stays neutral; active
levels use the primary accent tokens in both themes. Its custom P-with-tail mark
is intentionally distinct from the shared Lucide/provider icons. The options expand
inside the + panel, expose each level as a menu-radio item, and replace a
reserved detail line with that level's explanation on pointer hover or keyboard
focus. Labels remain visible within the + panel at narrow widths.

The response-style selector is also under **+ → How the agent works**, using the same 34px utility geometry and
the existing accent, surface, text, border, shadow, and warning tokens. Its
effective installed style receives the accent treatment, while Normal remains
neutral. The options expand inside the + panel and use menu-radio items for the
conversation override and Cortex default. The panel retains the style label and effective value at narrow widths,
with scrollable options contained inside the chat column. No feature-local response-style rule is
added to `app/globals.css`.

Brain Manage build activity uses the same co-located surface/text/line/accent
tokens, wrapping phase/status labels, and focused Cancel/Use Brain buttons.
Error copy retains its semantic error color. Initial manager loading is named
instead of showing a zero-Brain library, and Build stays disabled until loaded.
Status is exposed through polite
live regions; no new animation or global token is introduced. The existing
single-column narrow layout and bounded dialog scroll contain recovered jobs.

The Brain picker and manager use a co-located CSS module. The picker is a
300px token-derived floating menu anchored to the 30px provider avatar and lists
the user's pinned Brains in their chosen order, preceded by the current Brain
when it is unpinned. That row uses the existing selected-row surface, checkmark
and **Current · Not pinned** metadata; it never duplicates a pinned entry.
Initial keyboard focus follows the selected option. The manager is a
bounded native dialog with a non-shrinking header/footer and one flexible,
shrinkable scrolling body, a searchable library, a pinned
list with grip handles, and one create area. Pin controls reuse the accent only
for the active interaction state; drag order also has an arrow-key path and the
native drag image clones the complete persona row rather than showing only the
grip. Clicking the modal backdrop closes Manage while clicks inside the card do
not. The picker and manager use the same avatar-aware Brain mark as chat:
a stored channel image replaces the letter monogram, with the monogram retained
only as a load-failure or no-avatar fallback. Bundled defaults render their
packaged portrait. Each 28px persona mark in Manage is also the file-picker
target and carries one small image-edit badge; this avoids adding a fifth row
action beside reorder, pin and delete. Persona copy is a single non-wrapping
line with end ellipsis; pointer hover or keyboard focus held for 500 ms opens a
contained tooltip with the complete name, source count and all documented
domains. The tooltip never changes row height or crosses the dialog boundary. It uses
existing surface/text/accent/semantic tokens, logical properties, explicit
focus rings, reduced-motion handling and a 620px local stacking breakpoint. The
native dialog owns its fixed centering and, under the
integrated macOS titlebar, starts below the shared `--window-toolbar-height`
safe area so traffic lights cannot cover its title. The body uses the remaining
dialog height rather than a separate viewport estimate, so the last library row
and create fields stay reachable above the footer at every font scale and on
narrow or short windows. No new global color or
typography token is introduced.
Below search, one compact two-option segment switches between List and
Categories. Categories renders token-derived accordion rows with count readback;
the source-backed groups stay collapsed until chosen, so the 68-entry library
does not reappear as one long initial surface. The YouTube review step uses the
existing field geometry for its required category select and a full-width
confirmation control; Build remains disabled until confirmation. Before
confirmation the control uses the semantic success-green fill, a check tile,
and the selection summary;
afterward it becomes a non-interactive **Ready to build** status card showing
channel, video count, and category. Brain Manage uses the shared
`AppOverlay` native-view occlusion owner, so an open Electron browser is hidden
under the dialog rather than painting over it.
The footer persistently labels the selected identity as AI-simulated and states
that voice is not cloned; ordinary chat answers do not repeat that disclosure.
Manual Brain creation keeps the 200-character transcript requirement visible
below the textarea with a tabular count. Partial input uses the warning token and
an explicit recovery message; valid input uses the success token and a ready
message. The textarea references this copy with `aria-describedby`, and an
incomplete non-empty value also sets `aria-invalid`.

The composer `@` file/folder menu shares the slash-command menu's token-derived
surface, border, shadow, 320px scroll cap, active row, and match-highlight
treatment in both themes. File and folder icons use muted text; long parent
paths preserve their meaningful tail with start-side ellipsis. Loading,
no-results, no-cwd directory selection, partial-permission, truncation, and
folder-access recovery stay inside the menu and introduce no modal or new color
token.

The find-in-session bar (`components/chat/find/session-find.module.css`) floats
at the top-right of the chat stage on `--cortex-bg` with the shared line/shadow
tokens. Matches use `--cortex-warning-strong` at 38% and the active match solid
`--cortex-warning-strong` with `--cortex-ink` text, through `::highlight()`
rules scoped to the transcript; no new color token.
The valid `::highlight()` rules are emitted by `SessionFindBar` with the CSS
module's generated scope class rather than parsed inside the module, preserving
the exact selector and theme tokens across webpack and Turbopack. File Viewer
uses the same compatibility pattern for its find/location highlights.
Global Search marks query matches in its results with the same 38%
`--cortex-warning-strong`, on `--cortex-text` so muted excerpts stay readable.

