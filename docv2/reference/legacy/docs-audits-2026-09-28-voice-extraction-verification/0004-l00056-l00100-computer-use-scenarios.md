## Computer use scenarios

The first five cases used the production setup component mounted in a local
browser fixture, followed by two actual composer integration cases. AX state and
screenshots were inspected; the fixture contains no account or microphone data.

1. Missing both STT/TTS shows one accessible dialog, two independent actions,
   close control and text-chat continuation copy — pass.
2. Clicking STT setup shows its current step and accessible progress — pass.
3. TTS setup shows the updater-supplied estimated percentage and phase — pass.
4. Closing the dialog during STT work does not cancel it; the fixture reports
   STT ready afterward — pass.
5. Simulated TTS failure presents an alert and retry; retry resumes progress —
   pass.
6. In a mounted `ChatInput` fixture, clicking the actual continuous-voice button
   against a `model_missing` native response automatically opens the dialog with
   STT/TTS recovery actions — pass.
7. STT progress events from the existing preload contract update the composer
   popup; after STT completes, TTS installation remains available — pass.
8. The mounted composer also shows TTS updater phase and estimated percent — pass.
9. An explicit `runtime_download` event shows **75 of 300 MiB downloaded** and
   a 25% accessible progress value; model setup returns to stage labels — pass.
10. Dark/light contrast and Vietnamese labels were inspected. Missing-model
    recovery displays a Vietnamese explanation; buttons and progress remain
    visible without horizontal overflow at the tested desktop size — pass.
11. With an `installing` bridge status, the actual composer reopened the setup
    dialog and restored the current **210/300 MiB** stage instead of starting a
    second UI install — pass against isolated native-response fixtures.
12. After the TTS lease and progress-order change, the mounted Vietnamese
    composer was reloaded. Missing STT/TTS actions appeared together, native
    TTS setup showed **50/200 MiB**, then **70/175 MiB** with the correct
    accessible percentages; after success only the unfinished STT card remained
    — pass.
13. With STT unavailable, computer use observed the missing-model popup and
    one local-TTS lease release. With an in-progress STT install, it observed
    the progress popup, closed it, saw inline progress continue, and observed
    the same lease release — pass. This prevents a setup-only screen from
    keeping Pocket in RAM indefinitely.

The mounted UI uses deterministic simulated installer responses. A direct
public-release download into fresh isolated state now passes separately; a
physical microphone turn in packaged Electron remains a separate gate. The live
Cortex dev app still renders its provider/session/composer controls after hot
reload; it was not forced into a missing-model state by deleting user data.

