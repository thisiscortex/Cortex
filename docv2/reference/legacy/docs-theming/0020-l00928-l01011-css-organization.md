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

