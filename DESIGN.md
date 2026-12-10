---
name: Cortex
description: A dark-first desktop workspace for running local coding agents, their sessions, browser, terminal, and voice.
colors:
  bg: "#080808"
  surface: "#0e0e0e"
  surface-2: "#161616"
  surface-3: "#1c1c1c"
  surface-4: "#2e2e2e"
  surface-5: "#3a3a3a"
  text: "#e5e5e5"
  text-2: "#cfcfcf"
  text-muted: "#999999"
  text-faint: "#777777"
  text-disabled: "#555555"
  on-accent: "#ffffff"
  ink: "#1a1a1d"
  accent-ink: "#04150d"
  accent: "#19e08c"
  accent-2: "#22e89a"
  accent-deep: "#0caf67"
  accent-soft: "#5cf0b4"
  danger: "#fca5a5"
  danger-strong: "#ef4444"
  danger-soft: "#fecaca"
  danger-bg: "#211313"
  warning: "#fde68a"
  warning-strong: "#f5a623"
  info: "#93c5fd"
  info-strong: "#2563eb"
  info-soft: "#bfdbfe"
  info-bg: "#1e3a6e"
  success: "#86efac"
  success-strong: "#22c55e"
  purple: "#c084fc"
  purple-strong: "#b06ef7"
  purple-bg: "#2d1f4a"
  teal: "#99f6e4"
  teal-strong: "#14b8a6"
  pink: "#f9a8d4"
  message-user-bg: "#1e3a6e"
  message-user-text: "#bfdbfe"
  message-meta: "#777777"
  claude: "#e8912d"
  whatsapp: "#25d366"
typography:
  display:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "34px"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "18px"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "normal"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "normal"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.65
    letterSpacing: "normal"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "normal"
  meta:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    fontSize: "11px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "normal"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "normal"
rounded:
  xs: "6px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  xl: "16px"
  composer: "18px"
  pill: "999px"
  circle: "50%"
spacing:
  hair: "2px"
  xs: "4px"
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "12px"
  "2xl": "14px"
  "3xl": "16px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    typography: "{typography.title}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-primary-hover:
    backgroundColor: "{colors.accent-2}"
    textColor: "{colors.accent-ink}"
  button-secondary:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
    typography: "{typography.title}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-secondary-hover:
    backgroundColor: "{colors.surface-4}"
    textColor: "{colors.text}"
  button-danger:
    backgroundColor: "{colors.danger-strong}"
    textColor: "{colors.on-accent}"
    typography: "{typography.title}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  chip-filter:
    backgroundColor: "{colors.surface-3}"
    textColor: "{colors.text-muted}"
    rounded: "{rounded.pill}"
    padding: "6px 11px"
  chip-filter-active:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.accent-ink}"
    rounded: "{rounded.pill}"
    padding: "6px 11px"
  card:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
    rounded: "{rounded.lg}"
    padding: "16px"
  list-row:
    backgroundColor: "transparent"
    textColor: "{colors.text-2}"
    typography: "{typography.title}"
    rounded: "{rounded.sm}"
    padding: "7px 10px"
  list-row-active:
    backgroundColor: "{colors.surface-3}"
    textColor: "{colors.text}"
  composer:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.composer}"
    padding: "10px"
  utility-pill:
    backgroundColor: "{colors.surface-3}"
    textColor: "{colors.text-muted}"
    typography: "{typography.meta}"
    rounded: "{rounded.xs}"
    padding: "0 9px"
    height: "26px"
  bubble-user:
    backgroundColor: "{colors.message-user-bg}"
    textColor: "{colors.message-user-text}"
    typography: "{typography.body}"
    rounded: "{rounded.xl}"
    padding: "11px 16px"
  bubble-assistant:
    backgroundColor: "transparent"
    textColor: "{colors.text-2}"
    typography: "{typography.body}"
    padding: "0"
---

# Design System: Cortex

## Overview

**Creative North Star: "The Instrument Panel"**

Cortex is a near-black surface you read the way you read a piece of measuring
equipment. The canvas (`#080808`) is darker than any panel that sits on it, so
every element that carries information is, literally, raised out of the dark.
Type is small and dense on purpose: this is an operator's surface where a
sidebar of sessions, a live transcript, a terminal, a browser dock, and a
provider row can all be true at once, and scanning beats admiring.

Depth is drawn with hairlines, not shadows. The six-step surface ramp and a
single translucent line channel do all the structural work; a drop shadow means
"this layer genuinely floats above the app" and nothing else. The result is a
system with almost no ambient decoration — which is what makes the one saturated
color in it carry so much weight.

That color is a spring green. It marks the primary action, the selected tab, and
the state that is currently alive, and it appears nowhere else. Seven semantic
families (danger, warning, info, success, purple, teal, pink) handle every other
meaning so the green never has to double as a status light. Both themes are
first-class — dark is the default and light is a complete token override — and
motion is fast, short, and always removable under `prefers-reduced-motion`.

**Key Characteristics:**
- Near-black canvas with a six-step surface ramp for structure
- Hairline borders via a single RGB line channel, not drop shadows
- One saturated accent (spring green), rarely used, always meaningful
- Dense 11–14px type; information density over whitespace
- Two complete themes (dark default, light override) driven entirely by tokens
- App-wide accessibility scaling by Chromium `zoom`, not root font-size
- Fast 0.12–0.16s transitions; all decorative motion removable

**Stated direction (not yet implemented):** the maintainer wants this system to
become more spacious over time. The density documented below is the current,
verified truth of `app/globals.css` — build to it. Loosening the scale is a
deliberate future pass, not a license to diverge screen by screen.

## Colors

A neutral achromatic base carrying one saturated brand accent and seven
semantic families. Dark values are normative in the frontmatter; every token has
a light counterpart under `html.theme-light`. The maintained both-theme table
lives in `docv2/features/system/theme-and-layout.md` — it is the maintained
source of truth for light values.

### Primary
- **Cortex Green** (`#19e08c`): the product accent and the only saturated color
  that appears at rest. Primary buttons, selected tabs, selected sidebar
  navigation, active state, and live indicators. It has a gradient sibling
  (`accent-2` → `accent-deep`) for filled hero controls, a lighter text variant
  (`accent-soft`) for accent-colored copy and icons, and a near-black ink
  (`accent-ink`) that is the only legal foreground on top of it.

### Neutral
- **Deep Slate** (`#080808`): the app canvas. Everything readable sits above it.
- **Surface ramp** (`#0e0e0e` → `#3a3a3a`): sidebar and raised panels (1),
  cards (2), inputs and chips (3), hover and active fills (4), strong fills and
  dividers (5). The number is a semantic separation level, not a brightness — in
  light mode the same ramp runs darker, not lighter.
- **Text ramp** (`#e5e5e5` → `#555555`): primary, secondary, muted metadata,
  faint, disabled. Five steps, and they must stay distinguishable in both themes.
- **Fixed inks** (`on-accent`, `ink`, `accent-ink`): identical in both themes by
  contract. They exist because a saturated button keeps its foreground when the
  theme flips.

### Secondary — semantic families
Danger, warning, info, success, purple, teal, and pink each carry a base, and
some carry `-strong`, `-soft`, and `-bg` variants. Purple marks connector,
provider, and tool categories; teal marks browser and context; info owns the
user-message palette. Light-mode values are darkened to hold contrast on light
surfaces.

### Tertiary — provider brands
`claude` (`#e8912d`) and `whatsapp` (`#25d366`) are fixed brand colors in both
themes. Other providers are identified by their bitmap or SVG marks under
`assets/`, not by a color token.

### Named Rules

**The One Green Rule.** The accent is the product's voice, not a status light.
An operation that succeeded uses the success family; only interaction, selection,
and liveness use the accent. A green that means two things means neither.

**The Channel Rule.** `--cortex-line` and `--cortex-shadow` are RGB triplets,
never colors. Consume them only as `rgba(var(--cortex-line), α)` so one opacity
scale spans both themes. `color: var(--cortex-line)` is invalid.

**The Two-Theme Rule.** Every new color decision is made twice. A value tuned
only against `#080808` is half a decision; verify it against `#ffffff` before it
ships.

## Typography

**Body Font:** `-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
**Mono Font:** `ui-monospace, SFMono-Regular, Menlo, monospace`

**Character:** One system stack, no webfont, no display face. The personality
comes entirely from size and weight discipline — the type recedes so the data
reads. Monospace appears only where content is genuinely code, a path, or a
terminal.

### Hierarchy
- **Display** (600, 34px, 1.1, -0.02em): the welcome greeting only. One per app.
- **Headline** (650, 18px, 1.3): hero panels, paywall headers, empty-state leads.
- **Title** (600, 14px, 1.4): section and panel titles, sidebar brand, button labels.
- **Body** (400, 14px, 1.65): the chat transcript and composer text. The only
  place in the app with generous line-height.
- **Label** (600, 12px, 1.4): control labels, chips, badges, table headers. The
  single most common size in the app.
- **Meta** (500, 11px, 1.4): metadata, timestamps, counts, secondary rows.
- **Mono** (400, 12px, 1.5): inline code, paths, terminal, diff bodies.

### Named Rules

**The Zoom Rule.** The UI is sized in pixels, so a root `font-size` will not
cascade. App-wide accessibility scaling is Chromium `zoom` on `body` at
`1.00 / 1.08 / 1.30`, with width and height pre-divided by the scale. Never add
a second zoom or transform over a full-screen overlay or native-view bounds
without re-checking coordinates.

**The 11–14 Rule.** Chrome lives between 11px and 14px. Anything larger is a
deliberate hero moment and needs a reason; anything smaller than 10px is
unreadable at 1.00 scale and must not carry meaning alone.

## Layout

A three-zone desktop shell: a resizable sidebar, a central workspace, and
optional docked panels (browser, terminal, change review) that compete for the
same center. The sidebar is a persisted 220–480px with a dedicated 8px drag
handle and defaults to 260px. The central chat column caps at
`min(100%, 1120px)` and centers.

Spacing runs on a 2px-based scale: 2, 4, 6, 8, 10, 12, 14, 16px, with 8px and
6px carrying most of the load as flex gaps. Control padding is tight and
horizontal-dominant (`7px 10px`, `8px 10px`, `8px 14px`); vertical rhythm is
achieved by row height, not margin. Rows are 26px (compact utility), 34px
(standard utility and menu rows), and 44px (headers that must contain a fixed
control).

The chat transcript is the one surface with a **reading column**: `#chat-body`
centers a 900px column with symmetric auto padding
(`max(32px, calc((100% - 900px) / 2))`), falling back to the plain 32px inset
whenever the stage is narrower. Inside it, prose and containers are separate
measurements — the turn's final text caps at 540px (about 80 characters at 14px)
while the work a turn did keeps more room: a completed turn's activity
disclosure caps at 620px, so a tool card inside it lands near 594px, and a tool
card in a live turn (a direct child of the bubble) takes 760px. Exchanges are
separated by a 20px break (`.msg.assistant + .msg.user`); rows inside one
exchange are not. An assistant row is shrink-to-fit, so a completed turn whose
final text is short pulls its whole disclosure in with it.

In that column the list is the primary region and the control panels below it
are secondary: the list keeps a floor of 140px (about three rows) and the panels
cap at 45% of the column and scroll, rather than the list yielding all of its
height to whatever the panels happen to need. Those panels query their own
inline size rather than the viewport — the sidebar is a user-resized 220–480px,
so the window says nothing useful about them. Below 260px a panel's action
button drops its word and keeps its icon and `aria-label`, and its title and
status truncate rather than wrapping, so the header row stays one line at every
width.

The sidebar list uses proximity as its only grouping signal, so the intervals
carry meaning: 2px between sessions of the same project, 10px between one
project group and the next, and none at all between a project label and the
sessions it owns. `RECENTS` is the one uppercase label in the column — it scopes
the whole list — while project labels keep their real directory casing.

Breakpoints are feature-local, not a universal grid. Each is owned by the
feature that introduced it: **520px** compresses image-generation skeletons;
**560px** stacks setup cards and modal spacing; **720px** stacks MCP policy
cards; **760px** collapses the macro popover and Builder rail; **860px** stacks
usage headers and KPI cards. The composer additionally uses its own **680px**
inline-size container query, because the browser dock can shrink the center pane
independently of the window.

### Named Rules

**The Two-Measure Rule.** A reading measure and a container measure are not the
same number. Prose caps near 80 characters; a card that holds a table, a diff,
or an embedded page takes the column. Giving both the same max-width makes the
prose unreadable to buy the card nothing.

**The Collapse-Before-Wrap Rule.** A control strip that collapses its labels at
narrow widths must do it *before* the strip wraps, not after. Measure what the
labelled row actually needs and set the threshold there; a value picked by eye
leaves a band where the labels are still shown and the row wraps anyway. The
browser tools strip sat in that band at every panel size it could reach.

**The Container-Query Rule.** A surface whose width is controlled by a dock, not
the window, uses a container query on its own inline size. A viewport media
query is a lie there.

**The Local-Breakpoint Rule.** Add a responsive rule beside the feature that
owns it. Never extend an unrelated breakpoint block because its pixel value
happened to be convenient.

## Elevation & Depth

Flat by default, hairline first. Depth is expressed by two mechanisms that are
not shadows: the six-step surface ramp, and translucent borders drawn from the
line channel at 0.04–0.12 alpha. A card is a card because it is one ramp step
above its parent and carries a `1px solid rgba(var(--cortex-line), 0.09)` edge.

Drop shadows are reserved for layers that genuinely float above the application
— overlays, popovers, menus, dropped panels — and are drawn from the shadow
channel so they survive a theme flip. Accent-colored glows exist, but only on
the small number of controls that are deliberately advertising themselves
(the App Store launch button, live indicators).

### Shadow Vocabulary
- **Popover lift** (`0 8px 24px rgba(var(--cortex-shadow), 0.45)`): menus,
  dropdowns, composer popovers.
- **Overlay lift** (`0 12px 32px rgba(var(--cortex-shadow), 0.5)`): modal
  surfaces and side sheets.
- **Deep overlay** (`0 24px 70px rgba(var(--cortex-shadow), 0.42)`): full-screen
  scrim-backed dialogs.
- **Inset hairline** (`inset 0 1px 0 rgba(var(--cortex-line), 0.06)`): the top
  highlight on a raised filled control.
- **Accent glow** (`0 2px 10px rgba(25, 224, 140, 0.28)`): accent-filled marks
  and launch controls only.

### Named Rules

**The Flat-At-Rest Rule.** A surface that does not float gets no shadow. If it
needs separation, raise it one step on the surface ramp or give it a hairline.

## Shapes

A soft-but-not-round form language on a shallow radius scale. 8px is the default
corner for rows, panels, and small containers; 10px for buttons and forms; 12px
for cards; 16px for message bubbles; 18px for the composer shell — the radius
grows with the surface, so the largest interactive object in the app is also its
softest.

Two shapes sit outside the scale: `999px` pills for filters, tags, badges, and
status chips, and `50%` circles for avatars and round icon buttons. The user
message bubble breaks its own corner (`border-bottom-right-radius: 4px`) to
point at its sender — the one place in the system where a corner carries meaning.

Borders are always `1px` and always drawn from the line channel. There are no
2px borders, no dashed borders except the composer's file-drop target, and no
decorative dividers where a surface step would do.

## Components

### Buttons
- **Shape:** gently rounded (10px), `inline-flex` with a 6px icon gap.
- **Primary:** accent fill with accent ink (`#04150d`), 600 weight, `8px 14px`,
  transparent border. Hovers to `accent-2`.
- **Hero primary:** the same fill as a gradient (`accent-grad`) with an
  `accent-soft` border at 0.6 alpha and an accent glow — reserved for the single
  most important action on a surface.
- **Secondary:** `surface-2` fill, hairline border, primary text. Hovers to
  `surface-4`. This is the default button; primary is the exception.
- **Danger:** `danger-strong` fill, white text, `filter: brightness(1.08)` on hover.
- **Disabled:** `opacity: 0.5` and `cursor: default`. Never a separate color.
- **Focus:** `outline: 2px solid var(--cortex-accent)` with a 2px offset
  (or -2px inset where the control is flush).

### Chips / Filters
- **Style:** pill (999px), `6px 11px`, 11.5px/600 muted text on a
  `rgba(line, 0.04)` fill with a hairline border.
- **Active:** accent gradient fill with accent ink and an `accent-soft` border.
- **Transition:** `color, background, border-color 0.14s ease`.

### Cards / Containers
- **Corner:** 12px.
- **Background:** a very low-alpha vertical line-channel gradient
  (`0.035 → 0.012`) over the parent, not a flat surface fill — this keeps a card
  legible on any ramp step.
- **Border:** `1px solid rgba(var(--cortex-line), 0.09)`.
- **Shadow:** none at rest (see Elevation).
- **Padding:** 16px.
- **Hover:** border-color and transform shift over 0.16s ease.

### Inputs / Composer
- **Composer shell:** the app's signature container — 18px radius, `surface-2`,
  hairline border at 0.11, 10px padding, capped at 1120px and centered.
- **Text area:** transparent background, no border, 14px/1.5, 38px min height
  and 160px max, `outline: none` (the shell carries the focus affordance).
- **Placeholder:** `text-disabled`.
- **Drag state:** accent border plus
  `color-mix(in srgb, var(--cortex-accent) 8%, var(--cortex-surface-2))`.
- **Utility pills** inside the composer are 26px or 34px tall with a 7px radius
  and collapse to icon-only below the 680px container query, keeping their
  accessible names.

### Modals
- **Overlay:** fixed, `rgba(shadow, 0.7)` with a 4px backdrop blur, 16px inset.
  It sizes itself as `calc(100vh / var(--font-scale))` so it stays correct under
  the app-wide zoom.
- **Card:** 16px radius, `surface-3`, capped at 520px wide.
- **Scroll ownership:** a modal card bounds itself to the overlay and owns its
  own scroll; the overlay never scrolls the card. The head and foot are sticky
  to the card's edges, so the title and the way out stay reachable no matter how
  tall the content grows.
- **Head / foot:** separated by a hairline, `surface-3` behind them so scrolling
  content cannot show through.
- **Groups:** a dialog holding more than a handful of sections organizes them
  into named groups. Sections inside a group sit 8px apart; groups sit 22px
  apart, with an uppercase 11px group label in `text-2` above each. The label is
  scanned to find a group, so it takes a token that clears 4.5:1 in both themes
  rather than one of the quieter greys.

### Navigation / List rows
- **Style:** `7px 10px`, 8px radius, 1px bottom margin, transparent at rest.
- **Hover:** `rgba(var(--cortex-line), 0.06)`. **Active:** `0.1`, with the title
  stepping from `text-2` up to `text`.
- **Title:** 13px, single line, ellipsis. **Meta:** 11px, `text-disabled`.
- **Selected tabs everywhere** — provider, sidebar, terminal, browser, MCP,
  segmented — use the primary accent, regardless of what color the feature's
  icons use.

### Message bubbles
- **User:** `message-user-bg` fill with `message-user-text`, 16px radius with a
  4px bottom-right corner, `11px 16px`, right-aligned, max-width 82%.
- **Assistant:** no bubble at all — transparent, no padding, `text-2` on the
  canvas. The asymmetry is the point: the agent's output is the page, the user's
  input is a card on it.
- **Avatar:** 30px circle, `info-bg`/`info` for the user, `purple-bg`/`purple`
  for the assistant, replaced by the provider's brand mark where one exists.
- **Arrival:** 240ms `cubic-bezier(0.22, 0.75, 0.3, 1)` rise; the optimistic
  user bubble uses a 280ms variant with `transform-origin: bottom right`.

## Do's and Don'ts

### Do:
- **Do** consume tokens for every color, and consume `--cortex-line` /
  `--cortex-shadow` only through `rgba(var(--token), α)`.
- **Do** raise a surface one ramp step or add a hairline when you need
  separation, before you reach for a shadow.
- **Do** give every new feature's CSS a feature prefix (`browser-`, `mcp-`,
  `usage-`) and keep the block beside that feature's existing section in
  `app/globals.css`.
- **Do** put decorative motion behind
  `@media (prefers-reduced-motion: reduce)`, and keep progress understandable
  without it — status must never be encoded in movement alone.
- **Do** verify every visual change in both themes, at 1.00 / 1.08 / 1.30 font
  scale, and at the narrow-window breakpoint the feature owns.
- **Do** review the non-CSS consumers when a base color changes: the xterm
  palettes in `components/QuickTerminal.tsx`, the canvas hex palette in
  `lib/knowledge-graph/colors.ts`, and the Electron window backgrounds.

### Don't:
- **Don't** use the green accent to mean "success". It is the brand and the
  interaction color; the success family exists for status.
- **Don't** copy an existing literal `rgba(...)` out of `globals.css` into a new
  feature. Those are migration debt. Check for a semantic token, the line
  channel, or a new documented token first.
- **Don't** add an `html.theme-light` component override for an ordinary color
  difference. Mode selectors are for optical and compositing corrections; a
  color that differs by theme wants a token.
- **Don't** add a new UI block to `components/SessionsApp.tsx` or
  `components/ChatView.tsx`. New components go in `components/<feature>/` with a
  co-located `<feature>.module.css`, per `AGENTS.md`.
- **Don't** introduce a webfont or a second sans stack. One system stack, sized
  and weighted.
- **Don't** apply a second `zoom` or transform to a full-screen overlay or a
  native-view bound without re-checking coordinates against `--font-scale`.
- **Don't** use a viewport media query for a surface the browser dock or
  terminal can resize independently — use a container query.
