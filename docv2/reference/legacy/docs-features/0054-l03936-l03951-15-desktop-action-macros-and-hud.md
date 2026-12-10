## 15. Desktop Action Macros and HUD

Users can record global mouse/keyboard demonstrations outside an agent turn,
then list, inspect, rename, delete, attach, and replay them. The recorder
coalesces low-level input into computer-control tool steps. Recordings are JSON
and shared across sessions.

The Electron macro HUD is a compact always-on-top status window for recording
or replay. It polls shared live/state files, shows action and step counts, can
stop recording, remembers its screen position, and avoids leaving the main app
minimized incorrectly.

macOS requires Accessibility then Input Monitoring; screenshots additionally
require Screen Recording. Recorded coordinates are absolute, so replay assumes
a compatible display/application layout.

