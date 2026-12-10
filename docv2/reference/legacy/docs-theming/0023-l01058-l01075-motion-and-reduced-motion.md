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

