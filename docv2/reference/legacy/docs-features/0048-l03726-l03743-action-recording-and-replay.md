### Action recording and replay

Browser Tools can record click, scroll, navigation, URL/title, viewport, and
device state. Scrolls are coalesced and the action list is bounded. Stopping
creates a temporary context item that appears immediately in both Context and
Actions. Actions includes unsaved recordings with a Save button and a reminder
that Save keeps them after restart; saved items appear only once in the list.
Save persists the recording in Electron user data. Clear in Actions clears saved
recordings; removing an individual Actions card removes its context copy too.
Replay navigates and scales recorded
coordinates from the recorded viewport to the current viewport.

Agent hover, native-select, and drag actions are intentionally not added to the
recording/replay contract.

Cancel discards the active recording. Browser recording is separate from the
global desktop Action Macro recorder.

