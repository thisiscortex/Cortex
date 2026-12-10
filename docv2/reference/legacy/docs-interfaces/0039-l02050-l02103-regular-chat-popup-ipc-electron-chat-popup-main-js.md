### Regular chat-popup IPC (`electron/chat-popup-main.js`)

The main workspace preload exposes
`window.claudeSessions.chatPopup.open({provider,slug,sessionId})`. Electron
accepts it only from the live workspace top frame, validates the canonical
bounded identity, and returns `{open:true,target}` after creating or focusing
that identity's regular window. The popup's dedicated lifecycle bridge exposes
`window.chatPopup.ready(target)`, `window.chatPopup.close()`, a closed
approval/question focus enum, and the bounded Continue bridge below, each bound
to the exact popup top frame and identity. A separate small `claudeSessions`
bridge exposes dictation microphone permission, Action macro permission help,
file reveal/viewer, HTML/Archmap and installed-document preview, plus native
clipboard read/write. Because the popup preload is sandboxed, clipboard calls
use `chat-popup:clipboard-read` / `chat-popup:clipboard-write`; Electron accepts
only a currently registered popup top frame and caps writes at 2,000,000
characters. HTML/file preview retains its canonical file/root restrictions and
sandboxed viewer. Terminal, browser, wallet and Live voice bridges are absent.
Composer settings/attachments use existing same-origin HTTP routes. Popup URLs contain only `cortexWindow=chat-popup`, provider,
slug, and session id; navigation is confined to the exact app origin/path and
HTTP(S) window-open/navigation attempts are handed to the external shell.

The separate private session-open host binds IPv4 loopback only. `POST /open`
requires its per-launch bearer, rejects Origin, enforces one 16-KiB JSON body and
accepts only `{provider,slug,sessionId,surface}`. `workspace` delegates to the
existing task-notification cold-open activation; `popup` delegates to the
one-window-per-identity controller. Only the coordinated Next process receives
`ELECTRON_SESSION_OPEN_URL/TOKEN`; no preload or provider process receives them.

For the low-quota Switch action, `window.chatPopup.continueTo(targetProvider,title)`
invokes `chat-popup:continue`. Electron accepts only a registered ready popup
top frame, a different canonical engine destination, and a title of at most 512
characters. Source provider/slug/sessionId come from the native window record,
never a caller-supplied identity. It emits `chat-popup:continue-requested` to
the workspace with `{requestId,source:{provider,slug,sessionId,title},targetProvider}`.
The workspace preload's `onContinueRequest(callback)` subscribes to that event;
`continueActive(requestId)` (`chat-popup:continue-active`) and
`resolveContinue(requestId,{ok,code?})` (`chat-popup:continue-result`) accept only
the live workspace top frame. The latter consumes an exact pending request once
and returns false for stale/foreign ids. Known error codes are switchFailed,
switchSourceBusy, switchSourceUnavailable and switchTargetUnavailable.

The coordinator revalidates target sign-in/quota, idle source runtime and exact
metadata cwd, calls the existing `prepareContinuation` attachment pipeline, and
checks the pending request/workspace navigation again before opening the draft.
`prepareContinuation` now accepts optional `{signal,cwd}`; existing callers keep
their unchanged default behavior. Success returns `{ok:true}`, focuses/restores
the workspace and closes only the source popup. Failure returns `{ok:false,code}`
and retains that popup. One pending request per popup deduplicates the same
destination, rejects a conflicting destination, times out after 60 seconds and
is cancelled by popup closure. IPC carries no transcript/file/credential bytes,
arbitrary route, cwd override or provider-send authority; the new draft still
requires the user to press Send. Older preloads lacking this optional bridge
keep the popup action disabled.

