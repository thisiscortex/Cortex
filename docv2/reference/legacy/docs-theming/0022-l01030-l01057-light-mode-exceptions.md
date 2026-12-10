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

