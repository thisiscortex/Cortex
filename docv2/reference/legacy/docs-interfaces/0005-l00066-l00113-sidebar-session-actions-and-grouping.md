## Sidebar session actions and grouping

`window.claudeSessions.onSessionAction(callback)` subscribes to Electron's
`session:action` channel and returns an unsubscribe function. Its allowlisted
values are `new-session` (File → New Session Here, Cmd/Ctrl+N) and `new-folder`
(File → New Folder, Cmd/Ctrl+Shift+N). The focused workspace owns the current
provider/cwd; the main process sends no session identities or paths. Web mode
handles the same keyboard combinations through `useWorkspaceKeyboardShortcuts`;
folder creation requires the existing desktop directory picker.

`window.claudeSessions.onShowSettings(callback)` subscribes to the payload-free
`settings:show` channel and returns an unsubscribe function. The native
Settings menu item restores the workspace before sending it; web mode handles
the same `Cmd/Ctrl+,` combination in `useWorkspaceKeyboardShortcuts`. Both paths
only open the existing renderer-owned Settings modal.

`window.claudeSessions.onShowKeyboardShortcuts(callback)` subscribes to the
`keyboard-shortcuts:show` channel and returns an unsubscribe function. Help →
Keyboard Shortcuts restores the workspace window, then sends `{chatHud}`: whether
`CORTEX_CHAT_HUD` is on, which only the main process knows. There is no web-mode
entry point because the menu is native.

The explicit Window menu routes `Cmd/Ctrl+1…9` and `Cmd/Ctrl+W` through
`session-workbench:shortcut`. Renderer focus reports use
`session-workbench:focus {ownerKey, focused}` from the trusted main preload.
An owned native Browser page is resolved in Electron by its focused
`webContents` ID, never by caller text. Number shortcuts activate the indexed
tab. A focused Workbench close returns to `SessionWorkbenchHost.close()` so
Browser/Terminal/File/Side-chat/Mobile cleanup remains authoritative; outside
Workbench Electron shows a cancel-default confirmation before closing the main
window.

Sidebar HTML drag uses `application/x-cortex-sidebar-session` with
`{provider,slug,sessionId}`. Targets accept only the same provider and a loaded,
identified session, and update renderer presentation preferences. Original
slugs remain authoritative for open, resume, pin, rename, export, popup, fork,
continue, lock and delete. There is no provider move/cwd mutation endpoint.
The existing per-session DELETE route is used once per displayed member when a
regrouped folder's conversations are deleted; hidden native-group members are
never included and remaining deletions continue after an individual failure.

Electron sends validated durable completion/approval/question metadata to the
main renderer on `task-notifications:session-activity`, independently of native
notification preferences. The preload exposes only `onSessionActivity(callback)`;
its payload is `{kind,activation,body,emittedAt}` and omits action tokens,
approval prompts, commands, paths and credentials. Renderer-local unread state
is cleared when the exact provider/source/slug/session row becomes active.

