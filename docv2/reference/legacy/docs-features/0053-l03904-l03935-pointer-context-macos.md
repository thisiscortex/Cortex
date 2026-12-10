### Pointer context (macOS)

The agent can see what the user's mouse pointer was on when they sent a
message ("change the text where my mouse is to CLI", "what does this button do?").

- **Recording.** Right before the composer sends (typed or dictated, not while
  steering), the renderer asks Electron main to record the pointer position and
  the window under it. Only coordinates, the window id/pid/bounds/title are
  kept, in main-process memory (30 minutes, at most 50). A voice turn uses the
  position at speech start. Nothing is recorded when the pointer is over the
  composer or over a Cortex overlay (Chat HUD, pet). A small "Pointer position
  recorded" chip confirms it.
- **Reading.** Only when the agent calls the `pointer_context` tool of the
  `cortex` MCP does Cortex read the accessibility element under that point
  (role, title/value, up to 4 ancestors, up to 8 nearby texts; password fields
  are redacted) and capture that one window with ScreenCaptureKit (a crop
  around the point plus a downscaled window image, a red ring marking the
  point). The mark used is the one recorded for the calling turn.
  `fresh:true` reads the current pointer instead (to confirm a change).
- **Switch.** Tools → **Pointer context** per session, on by default in every
  session (recording keeps coordinates only; nothing is read or captured
  without a tool call). Turning it off stops recording and makes the tool
  answer `disabled`; the check happens per call.
- **Builder.** The result says whether the window is Cortex (`isCortex`) and
  whether it is the Builder development app (`isBuilderDevRun`, by its recorded
  process tree). The Builder prompt then has the agent find the element in the
  Develop checkout, edit it, let it reload, and confirm with `fresh:true`.
- **Permissions.** Accessibility for the element, Screen Recording for the
  images; with one missing the other part still works, and Cortex never opens
  System Settings for it. Chromium/Electron apps build their accessibility tree
  about 2 s after it is first requested, so the first call for an app is slower.

