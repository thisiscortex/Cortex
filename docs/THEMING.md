# Theming and visual system (legacy omnibus)

> Use [`../docv2/features/system/theme-and-layout.md`](../docv2/features/system/theme-and-layout.md)
> for the maintained theme/layout contract.

The transcript's Install as app dialog portals its existing overlay to
`document.body`. Its trigger stays inline, but dialog headings and controls are
never nested inside a Markdown paragraph or link. Styling, native-view
occlusion, grant disclosures and close behavior keep their existing owners.

## Tool description copy

Tool progress and card previews use the same bounded description rules, in the
user's language (`toolDescriptions` messages, en/vi/fr).
Provider copy takes precedence over exact input templates; unknown calls keep
existing previews. This adds no theme tokens, layout, persistence or animation.
Expanded tool inputs retain their original content.


The session workbench tab strip and Workbench tool menu use the co-located
`components/session-workbench/session-workbench.module.css`. They consume only
existing Cortex surface/text/line/accent tokens, inherit Chromium font zoom,
keep visible focus for tab/add/close/tool/site controls, collapse the tool grid
at narrow widths and remove scroll motion under `prefers-reduced-motion`. The
host fills the dock in both axes while the active panel stays a bounded flex
container, so Browser, Terminal, File preview and Side chat consume the full
available workbench area. The host owns responsive inline-size containment;
placing containment on the child panel would remove its intrinsic width and
collapse the workbench to the tab strip.
Browser **New page** places the same tool menu below its bounded History grid.
The page scrolls vertically from a responsive top inset, while the named
workbench container collapses cards from two columns to one at narrow dock
widths. Its accent-backed icon tiles, layered token surfaces and hover depth use
only semantic Cortex colors and disable transforms under reduced motion.
Native Browser content remains clipped to the active tab panel; home UI and
non-browser tabs unmount that view so it cannot paint or intercept input above
renderer UI. The terminal surface uses the panel's full width and height; its
header remains fixed while the xterm host consumes all remaining space.

Selection Reply styles are co-located in
`components/chat/selection/selection.module.css` and
`components/chat/selection-reply/selection-reply.module.css`. Toolbar and reply
box consume existing surface/text/line/shadow/focus tokens, with a one-pixel
accent quote edge and `cortex-reply-selection` Custom Highlight (no-highlight
fallback when unsupported). The `::highlight()` selector is emitted by
`SelectionReplyLayer` with the CSS module's generated scope class because the
Windows production Turbopack parser rejects the valid Custom Highlight selector
inside CSS modules; the selector, tokens and macOS rendering are unchanged.
Popovers measure their chat-stage coordinate space
and Chromium zoom, flip below when necessary, and clamp to the transcript.
Staged replies group the muted quote and comment in a compact surface chip,
with a trailing icon-only remove button retaining a localized tooltip and
accessible name. Textarea, buttons and errors retain visible keyboard focus;
there is no animation. The mounted verifier covers dark/light and narrow windows
at ordinary and large font scales.

Product sidebar launchers (W3I's Earning Dashboard and Dopamine Mobile) live in
`components/product-nav/product-nav.module.css`: compact tiles in a two-column
grid above the App Store call to action. Each tile is lit in its entry's own hue
(`accent` on the product's `navigationEntries`, applied as `--entry-rgb` and
falling back to the theme accent) and carries the 22px store-style icon rendered
by `scripts/store-icons.mjs`, the entry's `shortLabel` over a muted
`shortDescription` (both one line, truncated) and a small corner arrow that
fills with the hue on hover. The full `label` and `description` are the tile's
tooltip and accessible name rather than visible text, so two launchers share
one ~46px row. They stay secondary to the filled
App Store button, keep visible keyboard focus, enlarge for coarse pointers and
drop motion under `prefers-reduced-motion`.

Gmail Auto-Reply lives in the sidebar Auto-reply card (a `MessengerRow`, so it
inherits that card's tokens and narrow-width behaviour); its gear opens a
`webhook-modal` dialog. The dialog body and
co-located CSS module use Cortex surface, text, line and accent tokens, wrap
controls at narrow widths, and expose visible keyboard focus. Rule labels,
connection status, and reply activity are localized for EN/VI/FR.
The panel reuses the Google Account connection action when Gmail permission
is missing. Connected users see one free-form text field per rule; on/off and
the provider buttons are on the row. The dialog presents setup progress and any
required user action without exposing implementation terms or credentials.
The connected Google Account row uses an accent-token circular initial avatar;
it does not request the Google Profile scope or load a remote profile image.

The Error reporting section is a separate feature panel under Settings → Privacy.
`components/observability/observability.module.css` reuses existing settings controls,
text and accent/focus tokens; it adds wrapping and an accessible switch without
new theme tokens or animations. Labels and failure/recovery copy are localized
for EN/VI/FR; both themes and all font scales retain the settings surface's model.

Claude Desktop controls reuse the ordinary approval-card and composer Stop
styles, with co-located `components/external-session/external-session.module.css`
only for fallback/error notices. Existing `--cortex-*` tokens, Chromium font zoom,
visible keyboard focus and coarse-pointer targets apply. No Connect-controls
banner, separate toolbar, animation or global theme token is added.

The Directory modal uses scoped refinements in
`components/mcp-manager/directory.module.css`: a bounded 1000px-wide, 720px-high
frame, separated header/navigation, and content-height MCP rows with truncated
monospace commands and visible health labels. Below 720px, navigation becomes
horizontal and content uses a single column. My MCPs uses co-located
`components/user-mcps/user-mcps.module.css` for divided rows, semantic registration
chips, and an underline source-tab selector with keyboard focus. All surfaces
consume existing theme tokens and inherit the application font zoom.

Antigravity's MCP modal uses `components/mcp-manager/antigravity.module.css`,
existing MCP overlay tokens and the same keyboard source tabs/My MCPs panel.
It bounds its frame to the viewport, wraps server names and uses text labels
for configured/disabled state rather than connection-health indicators.
The provider view switches between Store and configured servers. Store uses a
full-width search field, wrapping title/description rows, Installed text badges
and setup links, with internal vertical scrolling and visible keyboard focus.

The "Voice for Cortex" prompt (Codex sign-in or offline-voice download) lives in
`components/voice-model-gate/` with a co-located CSS module that uses only
`--cortex-*` surface, text, line, accent, danger and shadow tokens (no literal
colors, so both themes follow). It shows determinate byte progress (or an
indeterminate bar for engine-install stages), honours `prefers-reduced-motion`,
stacks its two cards under 560px, enlarges buttons for coarse pointers, traps
focus, closes on Escape, and sits above native views through `AppOverlay`.

The local voice setup dialog lives in `components/voice-setup/` and uses shared
surface, text, accent, line and shadow tokens. It stays within narrow desktop
windows, exposes stage/estimated progress in text, and occludes native browser
views through the shared overlay boundary. It has no decorative animation.
The two voice download tracks use actual received/total MiB; later installer
stages are labeled by step or as estimated progress. Mounted fixture checks
cover both themes, Vietnamese copy and setup after switching conversations.

The sub-agent cards, Team control, and read-only activity drawer use the shared
Cortex surface, text, line, accent, and semantic status tokens in their
co-located CSS module. Rows can show one bounded task line; nested drawers use
separate Back and root Close controls. The drawer stays within the viewport at
narrow widths, uses 44 px coarse-pointer targets, and removes its existing
status motion under reduced motion. In the Chat HUD it explicitly restores
pointer hit-testing inside the otherwise click-through shell, so the drawer and
its controls remain interactive.

## Web3 Intelligence branch branding

The `w3i-main` product branch retains Cortex's established asset paths so it
can continue to merge changes from `main` without adding branch-only branding
conditionals throughout the renderer and Electron shell. On this branch,
`public/cortex-logo.png`, `public/cortex-mark.png`, `app/icon.png`,
`assets/icon.png`, `assets/icon.icns`, `assets/cortex-logo.png`,
`assets/cortex_logo.png`, `assets/logo-source.png`, `public/logo.png`, and the
two legacy `cortex-logo-full.jpeg` files contain the Web3 Intelligence W³
artwork sourced from
`https://web3intelligence.vercel.app/w3-logo.jpg`. These cover the sidebar,
welcome screen, Settings/About surfaces, voice badge, browser metadata,
Electron tray, package icons, and installer artwork. The legacy filenames are
intentional compatibility paths, not the displayed product identity.

Every branding surface uses the same bold, tightly framed mark. Renderer,
browser, and tray assets keep a genuinely transparent background so the mark
can sit directly on both themes without rendering a square tile. The packaged
platform application icon instead centers that same undistorted mark on an
opaque pure-black rounded square with transparent exterior corners, giving the
macOS Finder/Dock and Windows shell a deliberate dark backdrop. The unused
JPEG compatibility copies flatten it onto the dark app canvas because JPEG
cannot preserve alpha.

The workspace sidebar, Live voice control, document/window titles, and About
surface use `Web3Intelligence`. Below 320px sidebar width its brand controls
wrap below the name so the full name and controls remain visible.
Feature and compatibility identifiers that are part of existing Cortex runtime
contracts are not renamed by this visual branding rule.

The App Store storefront (`components/appstore/appstore.module.css`) is the one
surface that carries the mockup's own palette instead of `--cortex-*` surface
tokens: its `--as-*` custom properties on `.root` are the Web3 Intelligence kit's
dark values, with a `html.theme-light` counterpart defined beside them. Card
screenshots stay dark in both themes because they depict the apps rather than
the store. Layout responds to the store's own width through a container query
(3 / 2 / 1 columns at 1100px and 700px), not the viewport, because the store
lives in a resizable overlay. The details popup is a native modal `<dialog>`
(top layer, backdrop blur) that re-applies its own `margin: auto` because the
global reset zeroes dialog margins. Accent tones per card come from
`productTone()` in `appStoreView.ts`.

The Store's Call Assistant reboot notice lives in
`components/appstore/CallAssistantSetupNotice.tsx` with co-located
`call-assistant-setup.module.css`. It reuses the storefront's `--as-border` and
`--as-text` tokens and existing action buttons, inherits font scaling, wraps
instructions/actions at narrow widths, and has no animation. Pending or
unverified Windows reboot states are accessible alerts; confirmation is a
status message. A Cortex restart action is absent while a machine reboot is
pending or unverified.

## Integrated macOS toolbar

The session header exposes one token-based **Session tools** trigger instead of
a row of quick-action icons. Its existing mounted overflow panel groups primary
tools and secondary actions, clamps to narrow windows, scrolls internally and
expands nested details/dialogs inside the panel. Passive program/goal status stays
in the header. The trigger, panel and nested controls remain inside the existing
`no-drag` boundary, use native Tab order and visible focus, restore trigger focus
on Escape, inherit every font scale and remove child motion under reduced
motion.

The primary macOS workspace removes the separate native title strip. Its
`data-cortex-titlebar="integrated-macos"` marker comes from the preload's explicit
main-window launch argument, never user-agent detection. The root
`WindowChrome` client component reapplies it in a layout effect after hydration:
Next can replace the pre-paint HTML attributes while hydrating, so the inline
appearance script alone is insufficient. `app/globals.css`
places sidebar tools beside native traffic lights, hides the duplicate sidebar
brand, and aligns the workspace chat header to a minimum 52px row. Native safe
insets divide by `--font-scale`; with the sidebar hidden the chat header owns
that inset instead. Non-workspace routes reserve a matching draggable top strip.
Buttons, menus and action groups use `no-drag`; full-height overlays that cover
the header, such as the sub-agent drawer, declare `no-drag` themselves; the App
Store overlay instead pads its frame below the toolbar row. Existing surface tokens cover
both themes; no motion is added. Web, Windows/Linux and auxiliary windows keep
their existing layout.

## Theme model

Chat lock UI lives in `components/chat-lock/chat-lock.module.css`. The modal and
Protected chats cards use existing surface/text/line/accent/danger tokens in
both themes, keep PIN fields and actions usable at 1.00/1.08/1.30 font scales,
stack below 520 px, and remove entry/hover motion under reduced motion. The
blurred modal backdrop uses `AppOverlay` so Electron native views are occluded;
the feature adds no global color token.

The Browser Actions unsaved-recording hint uses the existing muted text token
and inherited font scale in `components/internal-browser/browser-recordings.module.css`.
Context and Actions share `ActionRecordingCard` and the existing browser card styles.

Muse Code account sign-in uses the shared setup-dialog controls and a compact
status card in `components/provider-onboarding/muse-code-login.module.css`.
The card uses existing Cortex surface, text, line, shadow and accent tokens,
wraps its actions at narrow widths, and has no animation. The in-modal Muse
installer reuses its action styling and adds a bounded, wrapping install log. It remains outside
the modal occlusion boundary while the native sign-in browser is visible.

Typed assistant work uses `components/chat/work/work.module.css`: live status
and chronological prose sit on the chat surface, reasoning has a quiet labeled
left rule and full readable text. Consecutive tools share one 32px counted
disclosure row; opening it reveals compact 38px tool rows. Both targets are at
least 44px on coarse pointers. A closed group shows its latest tool-owned
description as ordinary progress text above the row; opening it shows all
descriptions in order. Shell/input previews and metadata stay inside the details.
Completed work retains the existing outer
`Worked for ...` disclosure and final-result styling; reopening it expands prose
only, with tool groups closed. Existing formatted reasoning/progress nodes are memoized across later
stream updates. The mounted `verify:chat-work-ui` check covers both themes, all
font scales, narrow columns and EN/VI/FR labels.

Usage quota components live in `components/usage/`, retaining existing shared
`usage-*` styles. Their co-located `usage.module.css` adds token-based Spark
bucket separators and wrapping quota rows. Live quota bar fill represents
**remaining** percentage, matching its text and accessible progress value.
All providers, including Antigravity model groups, share the accent green and
warning/danger tokens at 30%/10% remaining. Remaining estimates use these same
solid colors; unknown remaining has an empty track, without a percentage or
the token-estimate gradient. Labels use actual
window durations, and resets longer than a day use compact day/hour text.
Burn headers and the compact composer quota footer omit Live/Outdated badges;
source/observation details remain available on hover or in the detail popover.

`DiskSpaceBanner` (`components/disk-warning/disk-warning.module.css`) also uses
the `composerNotice` slot, with the same grid, container-query and 44px
coarse-pointer rules as the quota banner. Low uses `--cortex-warning`; critical
switches `--disk-tone` to `--cortex-danger` with a stronger border and tint and
`role="alert"`. Both themes and all font scales come from existing tokens
and `--font-scale`; no global tokens are added.

The folder access notice (`components/folder-access/folder-access.module.css`)
is used both as a `composerNotice` banner and inside the new-session error
card. It tints with `--cortex-warning` while blocked and `--cortex-success`
after **Check again** confirms access, and switches its actions under the text
below a 520px container width. Existing tokens and `--font-scale` only.

The optional composer quota footer lives in `components/composer-quota/` with
co-located `composer-quota.module.css`. It sits below the rounded input shell,
outside both the primary toolbar and + panel. The shared
`composer-footer.module.css` row places the working-folder selector on the left
and a trailing Context → Quota metrics group on the right; the keyboard hint is
omitted. Context is a fixed circular SVG progress with no inline text; its token
count, percentage, provider/estimate status and errors appear in a noninteractive
tooltip on hover or keyboard focus. The circle retains the existing compression
action when supported, has a 44px coarse-pointer target and danger-colored error
state without widening the row. Below 390px the quota
text keeps only the most constrained window. Visibility-driven polling follows the composer,
independently of whether + is open. The popover stays within the composer,
uses the native-view occlusion boundary, and supports click-away, Escape and
restored trigger focus. Remaining bars use success/warning/danger tokens
(30%/10% remaining thresholds); outdated data is identified in the detail
popover and does not retain a live warning color. Both themes, 1.00/1.08/1.30
font scales and narrow windows are covered by `verify:composer-quota`.

Running App Store program badges share a bottom-right row with the floating
side-chat launcher. At rest each badge shows only its pulsing green indicator;
hover or keyboard focus reveals the program name, running state, and
subscription count in a pill that expands left of the fixed launcher. The full
status remains available as its accessible label and title.

`QuotaSwitchBanner` uses the optional `composerNotice` slot immediately above
the rounded input. Its compact wrapping row, warning icon/border/tinted surface
and dismiss control use existing theme tokens in `composer-quota.module.css`;
no global tokens or animation are added. Text scales with the font preference,
the dismiss button has visible keyboard focus and a 44px touch target on coarse
pointers, and the message is a polite status region. The mounted quota verifier
checks placement and overflow in English/Vietnamese/French, both themes, all
three font scales and 360px/1100px windows.
Its provider dropdown and **Switch** control wrap onto their own row in narrow
composers, use existing surface/text/line tokens, and retain keyboard focus and
coarse-pointer target sizes. Preparation disables the controls and shows a
translated busy label; errors appear in the same banner as an alert. Send remains
independent of the banner.
When no alternative is connected, the same layout changes the action to
**Log in** and mounts the existing compact provider login card directly below
the notice. The Cortex Browser stays visible during authorization; the login
surface adds no modal backdrop, new color token or animation.

Cortex has two modes:

- **Dark** is the default and is defined on `:root`.
- **Light** is an opt-in override defined on `html.theme-light`.

The primary implementation is the token block at the top of
`app/globals.css`. Components should consume those tokens instead of introducing
new theme-specific literal colors.

Theme preference is stored under `cortex.theme` in a cookie and in browser local
storage, not in `settings.json`. The cookie is authoritative: local storage is
scoped to the origin including its port, and the packaged app moves to the next
free port when its first choice is busy, while a cookie is shared by every port
on the host. Local storage is the fallback for choices saved before the cookie
existed. `lib/theme-preference.ts` owns both stores. `app/layout.tsx` injects its
pre-paint snippet to add `theme-light` before the body renders, avoiding a dark
flash for light-theme users. `SessionsApp.tsx` then restores, toggles, and
persists the React state, and does not persist until the restore has run.

Dark mode is represented by the absence of `theme-light`; there is no
`theme-dark` class and no automatic OS color-scheme following.

The in-app Cortex Builder overlay is owned by
`components/cortex-builder/builder.module.css` and consumes the shared Cortex
theme tokens in both dark and light mode. Its release-studio presentation uses
layered token-derived gradients, a connected five-step rail, raised guided
cards, and short eased transitions for overlay entry, step changes, selection,
and progress. Below 760 px the rail becomes a horizontally scrollable step bar;
below 520 px the overlay becomes edge-to-edge and controls wrap for the narrow
window. The titlebar and release rail use the original Builder application mark
from `public/cortex-builder-icon.png`; the rail keeps its steps and workspace
controls deliberately compact so it remains usable at larger Cortex font
scales. The healthy Cortex source card gives the conversation launcher the
primary accent treatment; download/repair replaces it only when the checkout is
unavailable. Inside each step the card is icon-first, with parts in the
co-located `studio.module.css`: one short heading whose explanation sits
behind an ⓘ toggle (`InfoTip`), release sizes as tiles that show the version
each would publish, and what the release builds as one card per platform with
a one-line hint, an on/off switch and the full explanation as its tooltip (the
main platform is marked always built; the DMG installer and Developer ID
signing are sub-rows inside the macOS card, signing's setup checklist opening
there from its status button; the Windows app card shows a compact
Actions-minutes line when on). Sync shows
the checkout and the repository side by side with one push arrow and a status
line. Tiles and sync nodes stack below 520 px.
When the Builder add-on is installed, the default `CortexDev/Cortex-AI` local
project group in the main sidebar carries a quiet trailing Builder badge that
opens the Builder overlay without collapsing the group. Any
local project group whose session is open in ChatView (including a new draft
with that folder as its working directory) receives the restrained accent
highlight, identifying the current project context without making Builder a
special navigation state. Its conversation list has a small top gap so the
active-folder treatment and the first conversation card stay visually distinct.
Builder's Windows Rust setup panel uses existing Cortex background/text/line
tokens, a determinate download bar when size is known, an indeterminate install
bar otherwise, polite live status, and bounded wrapping logs. Its styles remain
local to `mini-app/windows-rust-setup.module.css`; macOS renders no panel.
When a Builder-workspace conversation is active, its transcript owns a compact
status bubble for Builder's background state. It stays pinned at the top of the
scrolling transcript, uses the Builder mark and accent/warning/success/error
semantic treatments for its phase, while its sticky slot paints a token-derived
fade constrained to the card's local width, rather than the full ChatView, so
scrolling transcript text cannot show through the card and reduce legibility.
It directs a pending release to the conversation for text or voice
confirmation; opening the larger release-studio
overlay is still optional and provides no approval button. Its running indicator and hover motion stop under
`prefers-reduced-motion`.
Realtime/Jarvis work chips reserve a 44px header when Stop is present; the
fixed-size Stop control is vertically centered inside that header so its border,
icon, and label remain unclipped at every supported font scale.
All decorative motion is removed by `prefers-reduced-motion`.

The experimental inbound-call assistant is a compact sidebar section directly
below WhatsApp. It uses existing surface, line, text, success, and warning
semantic tokens in both themes, exposes the Arm switch and caller-ended action,
and expands a bounded call-history list whose Markdown entries can be read in a
viewport-bounded Markdown overlay or revealed in Finder. The reader uses the
standard scrim, token-derived surface and line, a dedicated scroll viewport,
rendered headings/lists/task boxes/frontmatter, and safe text-node-only
Markdown (no raw HTML). It introduces no new color token and never overlays the
side-chat launcher.

The dedicated Accountant window loads the normal local `/accountant` route, so
it shares the same origin, pre-paint theme preference, font scale, and semantic
tokens as the workspace. Its dashboard styles in `app/globals.css` use the
existing surface/text/line/shadow tokens, while Accountant-specific compact
stats, phone chips and progress wrappers are co-located in
`components/accountant/accountant-polish.module.css`. The normal window keeps
all four health signals in one row; narrow windows fall back to two columns.
Check both themes, full account labels, long Google state copy and the
narrow-window breakpoints when changing that surface.

The Cortex Builder Ask Jarvis side-sheet is a deliberately dark, product-owned
surface inside the Builder window. Its compact header uses two levels: the
context strip owns workspace, live turn status, and permission state; the chat
row owns New chat, source/title, provider, and Close. Development builds reserve
space in both levels for Next's floating indicator, and the status label
collapses to its live dot below 430 px. The side-sheet composer is an explicit
stacking layer above the transcript. Its icon-only permission control retains
the shared Default/Plan/Approve all/Full semantic colors while an invisible native select
owns the Electron popup and interaction. The DOM permission menu uses
content-sized rows for optional descriptions, separates reset actions from mode
choices, and bounds its width and height to the visible viewport.

## Token reference

### Surfaces

| Token | Dark | Light | Intended role |
| --- | --- | --- | --- |
| `--cortex-bg` | `#080808` | `#ffffff` | App canvas |
| `--cortex-surface` | `#0e0e0e` | `#f6f6f7` | Sidebar and raised panels |
| `--cortex-surface-2` | `#161616` | `#eeeef1` | Cards |
| `--cortex-surface-3` | `#1c1c1c` | `#e6e6ea` | Inputs and chips |
| `--cortex-surface-4` | `#2e2e2e` | `#dadade` | Hover/active fills |
| `--cortex-surface-5` | `#3a3a3a` | `#cccdd3` | Strong fills/dividers |

Use the numbered hierarchy semantically. A higher number means stronger
separation in both modes; it does not always mean “lighter.”

### Text and fixed ink

| Token | Dark | Light | Intended role |
| --- | --- | --- | --- |
| `--cortex-text` | `#e5e5e5` | `#1a1a1a` | Primary text |
| `--cortex-text-2` | `#cfcfcf` | `#3a3a3a` | Secondary text |
| `--cortex-text-muted` | `#999999` | `#6a6a6a` | Metadata/muted copy |
| `--cortex-text-faint` | `#777777` | `#8a8a8a` | Low-emphasis text |
| `--cortex-text-disabled` | `#555555` | `#b0b0b0` | Disabled state |
| `--cortex-on-accent` | `#ffffff` | inherited | Text on saturated buttons |
| `--cortex-ink` | `#1a1a1d` | inherited | Dark ink on light status colors |
| `--cortex-accent-ink` | `#04150d` | inherited | Dark ink on green accent |

Fixed ink tokens are intentionally identical in both modes. Do not override
them in the light block unless the semantic contract changes.

### Messages

Chat Markdown is owned by `components/markdown/markdown.module.css`. It uses
semantic headings (20/17/15px), 1.4em list indents, muted quote rules and
container-bounded tables/code. Ordinary final prose keeps its 540px measure;
messages with tables/code can use the full conversation column. Code/table
surfaces use `--cortex-surface*`, text and line tokens in both user and assistant
messages. Highlight colors reuse purple, success, warning, info and muted-text
tokens; no fixed light/dark code theme is imported. Single newlines render as
breaks.
ChatGPT attached HTML widgets use the existing web-artifact surface/toolbar,
open inline at the bound content position, and report only their height to the
parent. Heights clamp to 120–760px with internal scrolling; the toolbar stacks
at narrow widths. The ChatGPT popup’s top-left resize handle appears on hover
or keyboard focus, uses the diagonal resize cursor and existing surface/accent
tokens, and supports drag, arrow keys and double-click reset. Its temporary iframe
pointer shield ends on release/cancel/blur and only applies while the handle is
actively pressed. Carousel arrows have local glyph fallbacks under the existing
CSP; a slide change reveals the new slide’s start in both scroll containers. Manual dimensions
clamp to the workspace (320×240px minimum when space permits); HTML turns use
the widened column while ordinary prose retains its reading measure. Authored HTML owns its colors inside an opaque-origin sandbox;
no host theme, filesystem or native bridge is exposed to it.

ChatGPT web assistant markup (`cortex-markdown-box` panels and the `cortex-gpt-*`
rows, grids, cards, chips, video card, place list and charts in
`markdown.module.css`) uses the existing surface, line and muted-text tokens in
both themes. Charts and graphs take series colours from `--gpt-series-1…8`, one
fixed hue order stepped separately for dark and light. CLI chats, other
providers, user text, inline code and fenced examples are not transformed.
Mermaid diagrams use the same bounded surface and line/text tokens,
re-render for the current dark/light theme, and keep responsive SVG content
inside the conversation width. Their source-code fallback retains the existing
code toolbar and focus behavior. The portal-based full-screen viewer uses the
same surface tokens, occludes native views, bounds zoomed content to its
viewport and adds no animation. The compact variant bounds heading sizes for
work and auxiliary text.
File-reveal labels use the same accent token as Markdown links, including plain
labels without an inline-code child. The separate-window and sub-agent renderer
checks assert their theme color and container bounds, including Mermaid SVG
bounds.
Copy/wrap/expand/raw controls are keyboard accessible and translated into
EN/VI/FR; coarse pointers receive 44px control targets. There is no added motion.
The shared reveal already bypasses animation when hidden or under reduced
motion. `verify:chat-markdown` mounts real message/turn components in Electron,
checks 36 theme/scale/width/locale layouts and writes dark/light screenshots.
Windows streaming keeps a per-message cache of completed token/inline-repair
prefixes for inputs with `String.length <= 1_048_576`, while reparsing the mutable tail. Reference
definitions, HTML and display-math documents retain the whole-document path;
rewinds/replacements invalidate mismatched prefixes. Repair and token arrays
are compared with the original parser across fixture prefixes. This changes no
stored text, DOM styling or reveal cadence; macOS keeps its existing parse path.


The completed-turn “Fork from here” action reuses the download control's shared
`msg-export-btn` treatment: 20×20px target, a 12px branch icon, metadata color,
hover/focus reveal and touch visibility. It is icon-only with a title/aria-label,
sits beside download in `msg-meta`, and introduces no new color or motion token.

| Token | Dark | Light | Intended role |
| --- | --- | --- | --- |
| `--cortex-message-user-bg` | `#1e3a6e` | `rgba(51, 65, 85, 0.07)` | User-message bubble |
| `--cortex-message-user-text` | `#bfdbfe` | `#334155` | User-message text |
| `--cortex-message-meta` | `#777777` | `#6a6a6a` | Message timestamps |

Message text and its surface are paired tokens rather than generic info colors.
This lets light mode use deep slate text on a translucent cool-gray bubble while
dark mode keeps its existing blue treatment. The neutral light treatment avoids
competing with accent and semantic status colors. Timestamps use a dedicated readable muted color
instead of borrowing a surface-fill token.

### Lines and shadows

`--cortex-line` and `--cortex-shadow` are RGB triplets, not complete colors.
They are consumed as `rgba(var(--cortex-line), alpha)` so one opacity scale can
work across themes.

- Dark line channel: `255, 255, 255`.
- Light line channel: `22, 22, 26`.
- Shadow channel: `0, 0, 0` in both modes.

Do not write `color: var(--cortex-line)`; it is invalid for that use.

### Primary accent

| Token | Dark | Light | Intended role |
| --- | --- | --- | --- |
| `--cortex-accent` | `#19e08c` | `#0caf67` | Primary interaction/accent |
| `--cortex-accent-2` | `#22e89a` | `#16c982` | Gradient start |
| `--cortex-accent-deep` | `#0caf67` | `#0a9d5c` | Gradient end/strong accent |
| `--cortex-accent-soft` | `#5cf0b4` | `#0a9d5c` | Accent text/subtle icon |
| `--cortex-accent-grad` | `linear-gradient(#22e89a 0%, #0caf67 100%)` | `linear-gradient(#16c982 0%, #0a9d5c 100%)` | Primary gradient fill |

Green is the product accent, not a generic “success” color. Use the success
tokens for status semantics.

All selected navigation and tab controls use the primary green accent, including
provider/source tabs, sidebar navigation, terminal tabs, browser tabs, MCP
tabs, and segmented tab controls. Provider or feature colors may still identify
icons and inactive content, but they do not replace the selected-tab state.

The App Store paywall and subscription surfaces use the shared surface, line,
text, accent, warning, and danger tokens in both themes. Its full-width Apps/Web3
selector uses the standard selected-tab accent treatment above the existing
search and secondary filters, remains a two-column control at narrow widths,
and keeps the product grid's existing two-to-one-column breakpoint. The unsubscribed Store
header is an all-access offer hero with layered accent/warning gradients,
benefit chips, a Whop trust cue, and a stronger two-line CTA. It collapses to a
single-column layout below 560px. The subscribed header uses a matching Cortex
Pro membership-pass treatment with a live badge, neon check, explicit unlocked
message, and two-level Whop sync control. Its pulse/sheen/orb motion and the
existing refresh/progress animation honor the global reduced-motion rule.
Product-owned App Store icons may replace the default kind glyph and gradient;
the Cortex Builder card uses its bundled black-and-green application artwork.
The three curated Web3 cards use their dedicated square artwork under
`public/web3-app-icons/`: `hedgefund.jpeg` for W3I Hedge Fund,
`web3accountant.jpeg` for Web3 Accountant, and `sweetwallet.jpeg` for Sweet
Wallet Dashboard. These card images are bundled local assets rather than remote
catalog logos, so development, offline fallback, and packaged releases render
the same product identity.
The Crucix configuration surface uses the same semantic tokens with compact
pill navigation, a scan-friendly service-health row, and collapsed configuration
sections that expand into a two-column form on wider windows and one column
below 560px.

File-preview images keep a native Ctrl+wheel/pinch gesture anchored to the
pointer while the fitted image grows. The Electron file-viewer verifier sends
that input through `webContents.sendInputEvent`, checks the same image point
stays within three CSS pixels, and then resets zoom; a DOM-dispatched wheel
event is not accepted as evidence for this interaction.

### Semantic colors

The system provides families for danger, warning, info, success, purple, teal,
and pink. Light-mode values are darker to preserve contrast on light surfaces.

| Token | Dark | Light | Typical meaning |
|---|---|---|---|
| `--cortex-danger` | `#fca5a5` | `#dc2626` | Error text/icon |
| `--cortex-danger-strong` | `#ef4444` | `#b91c1c` | Destructive action/strong error |
| `--cortex-danger-soft` | `#fecaca` | `#fca5a5` | Soft error emphasis |
| `--cortex-danger-bg` | `#211313` | `#fdecec` | Error surface |
| `--cortex-warning` | `#fde68a` | `#b45309` | Warning text/icon |
| `--cortex-warning-strong` | `#f5a623` | `#92400e` | Strong warning/action |
| `--cortex-info` | `#93c5fd` | `#2563eb` | Informational text/icon |
| `--cortex-info-strong` | `#2563eb` | `#1d4ed8` | Strong info/action |
| `--cortex-info-soft` | `#bfdbfe` | `#93c5fd` | Soft information |
| `--cortex-info-bg` | `#1e3a6e` | `#e8f0fe` | Informational surface |
| `--cortex-success` | `#86efac` | `#16a34a` | Success/healthy state |
| `--cortex-success-strong` | `#22c55e` | `#15803d` | Strong success/action |
| `--cortex-purple` | `#c084fc` | `#7c3aed` | Connector/provider/tool category |
| `--cortex-purple-strong` | `#b06ef7` | `#6d28d9` | Strong purple category |
| `--cortex-purple-bg` | `#2d1f4a` | `#f1eafe` | Purple category surface |
| `--cortex-teal` | `#99f6e4` | `#0d9488` | Browser/context category |
| `--cortex-teal-strong` | `#14b8a6` | `#0f766e` | Strong teal category |
| `--cortex-pink` | `#f9a8d4` | `#db2777` | Pink category/accent |

Use semantic names by meaning. An error should not borrow Claude orange or the
primary accent merely because the literal looks appropriate in dark mode.

### Provider brands

`--cortex-claude` (`#e8912d`) and `--cortex-whatsapp` (`#25d366`) are fixed in
both modes. OpenAI/Claude SVG marks and the Codex, Gemini, Grok, and Kimi bitmap
marks live under `assets/`. Codex provider controls and the ChatGPT/Codex
side-chat launcher use the dedicated Codex app tile; ChatGPT assistant avatars
keep the OpenAI mark. Other provider distinctions currently use semantic/icon
styling in components and CSS rather than a complete provider token family.
In the Chat HUD, assistant avatars follow the selected `EngineKind` rather than
the generic local CLI source: switching a draft to Codex therefore renders the
Codex mark, while Local retains the OpenAI mark and Claude retains its own.
In the ordinary workspace, supported Claude/Codex assistant avatars become the
Brain picker trigger. Normal renders the provider mark. A selected
YouTube-created Brain with a stored avatar replaces that mark with the
channel's circular image and retains the small accent badge; switching back to
Normal restores the provider identity. Failed avatar loads fall back to the
provider mark rather than leaving a broken image. Transcript rows resolve this
appearance from the Brain selection timeline at the preceding user
message timestamp. A selection made during a live answer therefore leaves that
row and all completed rows unchanged and starts rendering on the next turn.
Successful Brain changes render a persistent inline history divider, with a
fixed 24 px circular avatar, visible Brain name and **Applies from the next
message** caption between subtle separator lines. It uses co-located theme-token
styles, wraps at narrow widths/large fonts, and has no timed disappearance or
entrance animation. A missing portrait uses a monogram; Normal uses the provider
mark. Decorative portraits have empty alt text. Existing history is not repeatedly
announced when polling or restoring the session. Failed changes add no divider.

If a new provider color becomes repeated visual language, add a named token in
both the docs and token block rather than duplicating literals.

## Typography and app-wide scaling

The body font stack is:

```css
-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif
```

Most of the existing UI uses pixel sizes. App-wide accessibility scaling is
therefore implemented with Chromium `zoom`, not root `font-size`.

`lib/settings.ts` defines the server-side allowed values:

```text
1.00 | 1.08 (default) | 1.30
```

`app/layout.tsx` applies the persisted value to `--font-scale` during server
render. `SessionsApp.tsx` mirrors the option list for the About UI and writes
changes through `/api/settings`. `body` pre-divides its width/height by the
scale, then applies `zoom`, preventing the scaled `100vh` layout from being
clipped. Any full-height page inside the zoomed body (the standalone About
window's `.about-page`) must use `calc(100vh / var(--font-scale, 1))`, not a bare
`100vh`, or its bottom is clipped and unreachable (body is `overflow: hidden`). The main chat's 360px readability floor is capped by its available
logical flex width, so a 360px physical window at 1.30× does not expand into a
450px horizontal overflow.

When changing the options, update all of:

1. `FONT_SCALE_OPTIONS` and default/normalization in `lib/settings.ts`;
2. the mirrored labels/options in `SessionsApp.tsx`;
3. this document; and
4. layout verification at every scale.

Avoid applying a second zoom/transform to full-screen overlays or native-view
bounds without checking coordinates. Browser dock bounds are reported from the
scaled DOM and consumed by Electron.

The Internal Browser's native pinch zoom is separate from the workspace font
scale and does not add renderer controls or consume dock toolbar width. It
changes only the page `WebContentsView`; moving that same view into a detached
window preserves the gesture without a second UI surface.

## Special renderers that cannot use CSS tokens directly

### xterm

`components/QuickTerminal.tsx` renders to a canvas and defines explicit
`XTERM_DARK_THEME`/`XTERM_LIGHT_THEME` palettes. A `MutationObserver` watches
the root class and updates open terminal instances.

Any change to base surfaces/text/status colors should include a review of these
palettes. CSS variables alone will not recolor xterm.

Core palette:

| Role | Dark | Light |
|---|---|---|
| Background | `#090909` | `#fbfbfc` |
| Foreground | `#e6e6e6` | `#1a1a1a` |
| Cursor | `#99f6e4` | `#0d9488` |
| Selection | `#264f78` | `#bcd6f5` |

ANSI palette (`normal / bright`):

| Channel | Dark | Light |
|---|---|---|
| Black | `#111111 / #525252` | `#1a1a1a / #8a8a8a` |
| Red | `#f87171 / #fca5a5` | `#dc2626 / #ef4444` |
| Green | `#4ade80 / #86efac` | `#15803d / #16a34a` |
| Yellow | `#facc15 / #fde047` | `#b45309 / #a16207` |
| Blue | `#60a5fa / #93c5fd` | `#1d4ed8 / #2563eb` |
| Magenta | `#c084fc / #d8b4fe` | `#7c3aed / #9333ea` |
| Cyan | `#2dd4bf / #5eead4` | `#0d9488 / #0f766e` |
| White | `#e5e5e5 / #ffffff` | `#555555 / #1a1a1a` |

### Knowledge Graph canvas

`lib/knowledge-graph/colors.ts` provides:

- `ENTITY_TYPE_COLOR`: CSS-variable values used by ordinary HTML tags; and
- `ENTITY_TYPE_HEX`: literal palette used for canvas-rendered nodes.

The 2D graph reads its surface, link, and label colors from the active root
theme, while node fills use the semantic literal palette. Only the hovered
node's label is drawn, using the primary text token on a high-contrast canvas
background. Its canvas cancels the app-wide CSS `zoom` internally and expands
to the equivalent visual dimensions; this keeps the library's pixel-based
hover/click map aligned with rendered nodes at every supported font scale.

| Entity | CSS token | Canvas hex |
|---|---|---|
| technology | `--cortex-accent` | `#19e08c` |
| feature/API | `--cortex-info` | `#93c5fd` |
| component | `--cortex-accent-soft` | `#5cf0b4` |
| person | `--cortex-warning` | `#fde68a` |
| bug | `--cortex-danger` | `#fca5a5` |
| decision | `--cortex-warning-strong` | `#f5a623` |
| project | `--cortex-text-2` | `#cfcfcf` |
| file | `--cortex-text-muted` | `#999999` |

### Jarvis voice canvas

The Live voice popup in `components/ChatView.tsx` promotes the particle-sphere
animation from `voice-jarvis-mvp/` into the shipped composer. Its modal surface,
text, borders, and controls use Cortex theme tokens. The Canvas 2D particles
retain a fixed cool blue/purple glow so their additive depth rendering remains
consistent across themes; listening and working states vary the surrounding
token-aware glow. Speaking is the only state that changes the particle geometry:
the orb's existing dots morph into one continuous sculpted head surface while
speaking-only detail particles fade in; the original 900-dot non-speaking orb
remains unchanged. The speaking targets in `lib/voice/face-points.ts` encode the
approved straight-on reference's dot placement and luminance, while a curved depth map adds
subtle yaw and perspective around a level, face-to-face resting pitch. A sharper white-blue particle sprite preserves the
brow, eye sockets, nose, cheeks, mouth, jaw, ears, and neck; no separate neon
feature outlines are drawn. Narrow upper- and lower-lip bands articulate
independently for the duration of PCM playback while the chin remains fixed.
Elapsed-time exponential easing smooths the mouth, yaw, pitch, and geometry
transition consistently across display refresh rates. The animation draws a
stable frame and stops scheduling frames when
`prefers-reduced-motion` is enabled.

When Live voice needs its local speech model, the composer replaces the error
copy with a compact, token-based progress bar. Its width is driven by the
allowlisted installer milestone, while the text label and percentage stay
readable on narrow composer rails and in both themes.

The composer Live voice control follows the selected personality: Cortex uses
the bundled mark at `public/cortex-logo.png` with the active product's full
marketing name, while
Jarvis keeps `public/jarvis-live-voice.png` and `J.A.R.V.I.S`. On narrow composer
rails the label collapses and the control becomes an icon-only 36px button. Its
accessible label and tooltip continue to expose the current personality and
action; loading and listening states remain visible as overlays on the mark.

Settings presents Cortex/Jarvis personality as a two-option radio-style
segmented control rather than an on/off switch. Active state uses the primary
accent border and a token-mixed surface; both options remain legible in light
and dark themes. The section remains mounted without an active voice/session;
there it labels the choice as the default for new voice sessions and hides the
session-only transport and voice-name controls. Selecting Cortex reveals a resizable monospace prompt editor,
bounded character counter, Reset and Save actions, and a narrow-window
single-column layout. Jarvis hides the editor because its cinematic personality
is fixed. The output-treatment row is read-only and explains the automatic
mapping: Cortex uses original provider audio and Jarvis uses metallic robot DSP;
the realtime voice-name picker remains independent.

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

HTML paths in inline code or local Markdown links render one accent-colored
file target; the former second `Open HTML` chip is not shown. The target opens
the existing File viewer with an **UI / Code** segmented control. UI mode fills
the viewer content area with an opaque-origin `sandbox="allow-scripts"` iframe;
Code mode retains the existing search, wrapping, highlighting and pagination.
The command bar adds one icon-only expand control using the existing focus,
hover and coarse-pointer rules. Verify keyboard focus, both themes, narrow
transcript widths, and all font scales. The expanded preview window renders
file-owned HTML and therefore does not inherit Cortex theme variables.
The sandboxed UI document owns a bounded 50–300% CSS zoom inside its exact
iframe. It opens at a real 100% layout viewport, so media queries respond to the
panel width; direct animation-frame zoom then magnifies that chosen layout
without changing the media-query viewport. The expanded BrowserWindow also
measures visible semantic/painted content at 100% on mount or resize, after
responsive CSS resolves against the real viewport, then applies one visual fit
transform without changing that layout. Chromium
native visual pinch zoom runs after that
within the same limits and never invokes layout or fit. Page zoom is manual
there, preventing scale from leaking through the
`file://` origin into another preview. Neither surface changes Cortex's selected
font scale or workspace zoom.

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

### Electron windows and native pages

The main `BrowserWindow` background and standalone macro HUD/native browser
content have their own HTML/Electron styling. They do not automatically inherit
the renderer's root variables. Treat them as separate consumers when changing
the visual system.

The main window uses a fixed `#111111` creation background before the renderer
paints. The macro HUD is intentionally a fixed dark glass
surface with macOS-style red/blue/green/orange state colors and does not follow
`cortex.theme`. Native web pages and extension content own their own themes.

W3I Hedge Fund retains its original pale-blue, white, and royal-blue product
palette. Its compact portfolio layout uses a subtle blue ambient grid, a
restrained glass header, dense fund cards, and a two-column action/vault
workspace without inheriting the larger dark dashboard treatment. Connected
funds remain four separate responsive cards—wallet funding, Hyperliquid account value,
withdrawable balance, and selected-vault equity—rather than a synthetic total.
The compact origin-style vault catalog uses a desktop data grid and mobile
summary cards, keeps protocol and user vault headings distinct, and reveals
additional user rows in bounded groups instead of rendering the full catalog.
The wallet-session surface owns Refresh and Disconnect, while the transaction
surface keeps amount, available balance, three-step review flow, and final
wallet approval in one reading path. At narrow widths the hero, fund cards,
action controls, and vault statistics stack without horizontal page scrolling;
long addresses remain inside bounded inputs or shortened labeled rows.

The Web3Intelligence Earning Dashboard is one such product-owned dark page. Because the
shared renderer body is height-bounded and globally hides overflow, its root
`.shell` owns the full available body height and the vertical scroll viewport.
It uses an isolated graphite-and-mint visual system with a restrained ambient
grid, raised data surfaces, and app-specific icons. The Invite Friend dialog presents a locally generated QR beside a selectable link and remains usable at narrow widths. The
Sweet/Donut/Dopamine/Make selector becomes horizontally scrollable when
space is constrained; the active app has both a semantic current-page state
and a visible mint indicator, while app-switch loading disables the whole tab
set. Period, account, and network controls reuse that mint selection treatment.
The extracted sign-in card uses `.authActions` for its Cancel sign-in control.
Browser waiting can become a non-animated pending message on return focus; a
callback being verified shows a separate finishing indicator. Both Google and
Apple use the same layout and existing graphite/mint tokens.
The earnings overview gives the available balance a two-row hero surface,
provider/reward sections use explicit empty states, and initial loading does
not render zero-value metric cards that could be mistaken for real data. Its
placeholder geometry mirrors the final metric, two-column, and activity layout
to prevent large reflow. A compact mint progress rail reports completed real
sources; refresh preserves existing content beneath that rail, while activity
loads use table-local row placeholders. Below `640px`, placeholders collapse to
one column and transaction table rows become labeled cards instead of forcing a
wide horizontal table. Focus rings remain visible, state changes are announced,
and all ambient/loading motion is suppressed under `prefers-reduced-motion`.
Opening Configure scrolls that viewport to the form; do not move scrolling back
to `body`, or short Electron windows will clip the RPC override fields and Save
action. Service, account, token, address, and managed-RPC credential controls
are intentionally absent from this form.

## CSS organization

`app/globals.css` is a large, sectioned global stylesheet. Existing major
regions correspond to product areas such as sidebar/provider selection, Store,
About/update, local setup/auth, macros, chat/composer, browser, Git review, MCP,
usage, scheduled-task sheets, and Knowledge Graph. Scheduled-task controls use
the shared surface/text/line/purple tokens and the standard fixed overlay;
native and ChatGPT-owned tasks intentionally share that visual language.

The Settings dialog's `.about-overlay` layer stays above chat-header popovers
and the Team drawer, but below permission prompts, notification toasts, chat
lock, and the file viewer. Settings is the only owner of that class; preserve
this stacking order when adding another full-screen surface.

Rules for new styles:

- Reuse a feature prefix (`browser-`, `mcp-`, `usage-`, etc.) and keep the new
  block near that feature's existing section.
- Consume tokens for colors and line/shadow channels.
- Avoid broad element selectors that leak into extension/browser/tool output.
- Reuse state suffixes such as `.active`, `.disabled`, `.error`, and ARIA state
  when the component already follows that pattern.
- Keep overlay z-index and native-view occlusion behavior coordinated.
- Prefer a responsive rule in the feature section over a one-off inline style.
- Use inline styles only for genuinely data-driven geometry/value, such as graph
  colors, progress width, or resizer dimensions.

Git turn-change cards use their own inline-size container. At 420px and below,
the header keeps icon/title together and moves Review/Undo plus the compact
close action onto a second row; button labels remain unbroken at
1.00/1.08/1.30 zoom. The close action uses the same token-based hover and
focus-visible treatment as the other card controls. This rule is shared by
historical inline, active-tail, voice-turn and standalone cards, so verify all
surfaces before changing it.

The Postiz configuration modal keeps operational errors in its fixed action
footer so they remain visible while the provider list scrolls. The error area
is independently height-bounded and scrollable to preserve access to the Open,
Save, and Restart controls in short windows.
When a verified Postiz guide exists, its provider header has a compact accent
chip in a fixed right-side action column, aligned with the optional capture
button. It has an external-link icon, stronger accent hover fill, and an accent
focus ring. The summary and trailing actions wrap below 560px rather than
overflowing the card.

Provider web-chat launchers and popups are absolutely positioned inside
`.chat-stage`, not against the viewport. Their percentage-based width and
height therefore respond to the actual main-chat canvas and remain clear of the
composer, terminal, and native Browser dock without hard-coded panel offsets.
Terminal resizing preserves a 360px workspace where the window allows it, and
adds a 340px allowance while Change Review is open. A floating-control stage
also keeps a 300px floor and compacts the adjacent review to a 180–280px range;
the popup transcript body may shrink to zero before scrolling, so the launcher,
header, and composer remain reachable at the terminal's maximum practical
height.

The iOS Simulator reuses the Browser dock's persisted width and resizer but
renders entirely in `components/ios-simulator/ios-simulator.module.css`. Its
device chrome, setup/empty/error states and input strip use existing semantic
tokens in both themes; it adds no root token or global feature selector. The
live frame keeps its device aspect ratio within the available dock, and direct
input uses the rendered image box rather than the surrounding letterbox.
While a provider tool owns the device action lease, the device subtitle shows
the localized agent-use state and every human mutation control is disabled;
the frame remains visible without adding animation or a new theme token. A
semantic-token-only status strip reports the bounded background build phase and
its terminal success/failure/cancel state; a failed build never opens the dock,
while the verified launch event does.

`components/mobile-emulator/` adds only a semantic-token backend switcher above
the shared dock. It appears only when both iOS and Android bridges exist on
macOS; Windows Android uses the full dock without the switcher. The Android
panel reuses the established device-frame proportions and semantic controls,
supports PNG frames, build status, light/dark themes, font scaling and reduced
motion without adding root tokens or feature-local rules to `globals.css`.
Clicking either device frame focuses a visually hidden keyboard capture
primitive; the frame gains an accent-token focus ring while computer keyboard
input is forwarded. The existing visible Type field remains as a fallback.

The inline Local LLM setup gate caps itself at 45% of the chat workspace and
owns its vertical scroll. Long runtime, connection, and model inventories stay
reachable without pushing the transcript out of the window; the settings modal
continues to own its separate modal scroll.

### Current literal-color debt

The token block is the intended contract, but `globals.css` still contains
legacy literal `rgba(...)` families for translucent green, blue, teal, warning,
and error effects. Some are optical variants that a single opaque token cannot
express; others are migration debt. Therefore:

- do not treat an existing literal as permission to copy it into a new feature;
- first check whether `rgba(var(--cortex-line), alpha)`, a semantic token, or a
  new documented RGB-channel token can express the role;
- when replacing a literal, verify both modes because many old values were tuned
  only against the dark surface; and
- keep genuinely fixed brand/canvas colors explicit and document why they do not
  theme.

The theme audit should search both `#...` and `rgb/rgba(...)`; checking only
`var(--cortex-...)` usage will miss these exceptions.

## Light-mode exceptions

Most components theme entirely through variables. There are currently a small
number of explicit `html.theme-light` component rules, including Local LLM
cards and usage scan state. These exist where transparency/compositing needs a
mode-specific correction.

Before adding another exception, determine whether the correct fix is a missing
semantic token. Explicit mode selectors are appropriate for optical/compositing
differences, not for every new component color.

The `/builder-assistant` page is a deliberately fixed dark companion surface:
it is loaded as an embedded side-sheet inside Cortex Builder rather than the
theme-bearing Cortex main window. Its scoped `.builder-assistant-*` rules use Builder's near-black and
spring-green palette and do not read or write `cortex.theme`. The flush-right
400–560px sheet uses a compact context bar, a title-first header with restrained
CLI badge, icon-labelled provider control, quiet panel-close action, Full access/tool-policy chips,
avatar-led Markdown message hierarchy, compact human-readable tool activity,
starter actions, and a seamless minimal composer with right-aligned voice/send controls.
The sheet fills the app-wide font-scale-compensated `body` height rather than
declaring a second viewport height; this keeps the composer visible when the
saved font scale is above 100%.
Its only ambient
animation is the busy status dot and it is disabled for reduced motion. Test
the minimum width, close/toggle behavior, Builder-owned publish confirmation,
MCP action-policy chip, microphone states, narrow layout, and keyboard focus
separately from the main light/dark matrix.

## Motion and reduced motion

The UI uses animation for Store effects/progress, update and login indicators,
macro state, chat arrival, image generation skeletons, composer feedback, voice,
welcome hero, MCP spinners, and other small transitions.

Feature sections include `@media (prefers-reduced-motion: reduce)` overrides.
Any new non-essential animation must be disabled or reduced there. Loading
state must remain understandable without animation; do not encode status only
through movement.

WhatsApp account tabs use existing surface/line/text/accent tokens, scroll
horizontally rather than wrapping, expose tablist/arrow-key semantics and retain
visible focus. Start/QR/stop use an indeterminate bar; WhatsApp sync uses a
clamped monotonic determinate bar. Both stop animating under reduced motion while
retaining status text and the same next action. Conversation reply badges and
retry popovers use existing accent/error surfaces in both themes.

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

## Adding or changing a theme token

1. Define the semantic purpose before choosing the literal.
2. Add the dark value under `:root`.
3. Add the light value under `html.theme-light`, unless intentionally fixed.
4. Replace repeated literals in the affected component with the token.
5. Review xterm, WebGL, Electron/native HTML, and SVG consumers that cannot
   inherit it.
6. Verify contrast for normal, hover, active, focus, disabled, and error states.
7. Test dark/light at 1.00, 1.08, and 1.30 scales and with reduced motion.
8. Update this file if the token contract or exception list changed.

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

## Desktop pet transparent window

`?cortexWindow=pet` is marked by the same pre-paint script as the Chat HUD, but
uses the separately scoped `html[data-cortex-window="pet"]` rules. Root/body
remain transparent and overflow-hidden; the one sprite surface fills the native
window when idle, uses the v2 atlas at `background-size: 800% 1100%`, and
preserves the 192:208 cell ratio at every native size. No Cortex light/dark
palette is applied to the character art. The default Cortex Orbit artwork uses
a pearl-white shell, dark visor, mint eyes, and an overlapping-circle Cortex
chest emblem. The transparent atlas stays in the existing v2 layout under
`public/pets/cortex-orbit/`. With active turns, the native window
expands around a fixed centered sprite and adds a dark translucent Running card
below it. The card uses compact 36px rows, provider artwork from the shared
brand marks, a semantic green activity pulse, bounded ellipsis, and an overflow
count after four rows. It intentionally keeps one high-contrast neutral surface
across app themes because it floats over arbitrary third-party applications.

Activity animation is timer-driven in `DesktopPetWindow.tsx`. Under
`prefers-reduced-motion: reduce` it holds the first activity frame and disables
the 16-direction pointer-following sweep and stops the Running pulse/spinners.
The native window remains a `-webkit-app-region: drag` outside its visible
surfaces. The sprite and Running card opt into `no-drag` pointer handling so a
short press can recover the workspace and a press-drag can move the pet through
its restricted Electron bridge; the pet itself remains non-focusable and has no
workspace API. Right-click (or macOS Control-click) opens a native **Close Pet**
menu; Control-click is excluded from workspace-opening presses. Transparent
pixels outside the sprite/card remain click-through.
Verify transparency/no flash, apparent scale, click-to-restore, drag target,
provider-mark legibility, list expansion/collapse, and reduced motion at all
three sizes on a real display.

## Theme verification checklist

- No flash of the wrong theme on reload.
- Theme icon/title and `cortex.theme` remain consistent.
- Primary/secondary/muted/disabled text remain distinguishable.
- Focus rings and selected tabs are visible in both modes.
- Status colors communicate the same meaning in both modes.
- Transparent borders/fills use the correct `--cortex-line` channel.
- xterm recolors without recreating a terminal.
- Knowledge Graph labels/nodes remain legible.
- Native browser bounds and overlays remain aligned at every font scale.
- Motion-reduced mode removes non-essential animation without hiding progress.

## CLI-Anything tools panel

`components/cli-anything/cli-anything.module.css` uses only the shared Cortex
surface/text/status/accent tokens and the `--cortex-line` RGB channel. The
catalog becomes a bounded internal scroll region, rows stack below 640 px, and
progress animation is disabled under reduced motion while preserving numeric
and textual state. Verify plan confirmation, lifecycle errors, long requirement
text and installer output in both themes and every font scale.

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
HTML adds a matching UI/Code segment and expand icon. Its inline UI iframe fills
the owned content area without inheriting the Cortex origin, theme or preload;
oversized files show a bounded fallback instead of executing partial markup.
Gesture zoom stays inside that iframe and is animation-frame coalesced. Live
movement commits CSS zoom directly for crisp text and never changes the real
iframe viewport, so responsive breakpoints remain the layout selected at the
current panel width. The surrounding viewer header, toggle and expand action
remain fixed and readable.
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

### Inline visualization frames

`components/visualize/visualize.module.css` owns responsive frame layout and
hover controls. Regular frames fit the message column; wide mode is bounded to
1024 px and the available viewport. The frame receives light/dark updates and
reports height clamped to 120–1600 px. The installed visualize kit supplies its
own semantic tokens; the Cortex-owned fallback supplies matching background,
foreground, card, muted, primary, border and six series variables. Frames remain
unframed and transparent, with an accessible title and streaming status skeleton.

The frame toolbar may also contain the Install as app action. Its dialog and
Settings panel are owned by `components/installed-apps/installed-apps.module.css`:
they consume the existing surface/text/line/accent/danger tokens, participate
in native-view occlusion, keep visible focus rings and stack rows below 760 px.
The generated app icon uses a user-selected or AI-designed background/accent,
one bounded motif and fallback glyph. The preview and native PNG/ICNS/ICO
renderers consume the same descriptor; model-authored SVG/CSS is never used and
the colors are app data, not new theme tokens. Artifact windows render their
own snapshotted HTML and do not inherit Cortex theme variables. Their native
creation background remains fixed dark until the page paints; app authors own
any light/dark behavior inside the snapshot.

## Featured sidebar sections

The collapsible Auto-reply and Cortex Reflex sections use the same lit-card
treatment as the W3I product launchers: a 22px store-style icon from
`scripts/store-icons.mjs` (`messenger-autoreply`, `cortex-reflex`), plus a border
and corner glow tinted by `--section-rgb`. The header is a single line — name,
then a status dot and short label that truncates before the name does, with
`data-active="true"` on `.control-state` turning the dot and label green. `components/sidebar-section/` owns
the CSS and the `featuredSection(hex)` / `SectionFeatureIcon` helpers; the
section still uses `.control-section` for layout and container queries.

YouTube Brain source entry uses the co-located `YoutubeSourcePane` and
`useYoutubeSource` state helper. Its seed card/scope buttons use existing semantic
surface/accent tokens; a responsive source-action row wraps at narrow widths.
Original seed and twenty-source limit remain visible and keyboard accessible.
No global theme tokens or animations were added.

YouTube build progress uses the feature-owned `BrainBuildProgress` and
`BrainBuildPopup` with co-located CSS, semantic surface/accent tokens and native
progressbar labels. Unmeasured stages are indeterminate; reduced motion disables
the moving fill. The compact popup follows updater placement conventions, avoids
the updater and native views, and uses native occlusion as a visible fallback.
Manager progress lives in a bounded fixed dock above the Build footer, outside
the library scroll. Progress children retain full-width grid layout; legacy
operation-row flex styles must not override the progress track.

Brain Editor uses `components/perspectives/editor/brain-editor.module.css`.
Its file navigation and content pane stack in a narrow window; text controls use
inherited font settings and existing foreground/surface/border/accent tokens.
Markdown preview uses the existing safe renderer. Dirty/conflict/rebuild budget
states are inline and labelled; no global tokens, fonts or animations are added.

Brain Manager keeps a 1080px maximum dialog width bounded by the font-scaled
viewport; only its library/name column is capped at 280px. It uses icon-only
editor/clone actions with descriptive
aria-labels and tooltips. Brain names retain space before controls wrap; narrow
layouts stack according to the dialog's actual available width.

## Voice avatar marker

`components/voice-history/voice-avatar.module.css` wraps the existing 30px
avatar and places an 11px speaker glyph in a 16px circle at its lower trailing
edge. It uses existing background/muted-text tokens, logical positioning and
localized accessible labels for user/assistant speech. It adds no animation,
focus stop or playback action and preserves Brain avatar interactions. Live and
restored speech share the component; typed rows return the original avatar.
