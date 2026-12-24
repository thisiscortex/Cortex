# Windows x64 Skyreverse verification

Use a disposable project, an empty editor and a screen with no personal content.
Skyreverse controls real input and streams the screen to an internal service.
Review the [account warning](../../native/skyreverse/README.md) before testing.

1. Build the locked release crate on Windows x64. Run Cortex through
   `bun run electron:dev`, then repeat with a local unpacked build from
   `bun run dist:dir --win --x64 --publish never`. Check the running executable
   comes from the corresponding checkout or app resources.
2. In a saved Codex chat turn Computer on and select Skyreverse. Reopen the
   session. Confirm an explicit CUA choice sticks and a new session keeps CUA.
   Check that a missing binary hides the option and leaves existing settings intact.
3. Send one harmless text task to type a unique Unicode marker in the blank editor.
   Compare the actual text, screen-task transcript and completion report.
   A ready text1 ink annotation (or legacy label) carries the outcome. A done
   report also requires a desktop input action. Check pointer targeting at
   100% and scaled DPI, keyboard modifiers, scroll direction and clipboard safety.
   Read the editor's actual text through UI Automation after repeated offline
   replays. Successful input dispatch can still lose characters. Printable text
   in a focused Unicode Win32 Edit or RichEdit uses character messages with a
   focus check and no clipboard changes. Custom editors still use keyboard input.
4. Repeat using the Jarvis voice relay with an already authorized permission mode.
   Verify the captured utterance, `screen_task` row, report and visible output.
   Jarvis Live, a voice call through CUA, and View → Dive are separate checks.
5. Stop during startup and in the middle of a task. Verify no additional input,
   no stuck buttons, an idle daemon, no concurrent second task and a working retry.
   A missing pipe must never start an independent CLI screen task.
6. Close temporary windows and verify the test daemon exits on shutdown.
   Avoid changing the user's active sessions or permission settings.

Report device, revision, observed results and untested cases separately.
An offline transport test cannot qualify an authenticated voice turn.
