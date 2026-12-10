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
the bundled mark at `public/cortex-logo.png` with the `C.O.R.T.E.X` label, while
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

