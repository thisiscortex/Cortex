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

