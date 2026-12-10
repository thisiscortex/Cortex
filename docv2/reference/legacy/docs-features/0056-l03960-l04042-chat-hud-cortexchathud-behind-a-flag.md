### Chat HUD (`CORTEX_CHAT_HUD`, behind a flag)

`Cmd/Ctrl+Shift+H` (or the View menu's "Chat HUD" item, visible only when the
flag is on) moves the currently focused local-agent session — one of the six
canonical providers (Claude, Codex, Local, Antigravity, Grok, Kimi), existing
cwd-backed sessions only — into a compact, frameless, always-on-top window so
the user can keep working in another app while reading replies, sending
prompts, steering, stopping, and resolving approvals. It mounts the real chat
surface (`ChatView`), not a lookalike composer, backed by a live-turn broker
so entering or leaving mid-turn never starts a second normal POST or loses
event order. If no eligible session is focused, the shortcut opens a blank HUD
draft for the active local provider instead of reopening an unrelated recent
conversation; the empty draft shows only the composer, without a redundant
"No messages found" placeholder. Its first send uses the canonical new-session route, then the
same HUD window adopts the durable session identity returned by that turn.
Inside the HUD, a provider pill opens a cross-provider recent-session list and
retargets the singleton window. The Hermes-inspired spotlight shell keeps the compact
composer visible, reveals a capped transcript band while focused, awaiting
input, waiting for/streaming a reply, or briefly after new content. While a
turn is responding, the band keeps the newest user message and the ordinary
thinking/streaming indicator visible until the reply settles; detailed tool/Git
work stays in the main window, including the composer Archmap shortcut. Each
HUD-originated turn receives volatile,
host-authored surface context that uses
`mcp__computer_control__computer_use` as the only Computer tool. HUD turns
with Computer enabled run a CUA-only MCP server: it neither imports nor
advertises the legacy Nut.js cursor/keyboard tools, and CuaDriver
click/type/key/scroll/drag actions run in the isolated driver lane. Before each
action Cortex calls CuaDriver's exact-window `bring_to_front(pid, window_id)`
and requires its focus verification; only then does it reveal the cursor and
deliver the action in foreground mode. A focus failure leaves the cursor hidden
and refuses the action. For Chrome-style auxiliary widget windows, Cortex accepts
the driver's partial result only when its independent readback still proves the
requested window is the focused window, the target process is frontmost, and the
target remains a visible ordinary window. These actions share one Cortex-owned synthetic cursor
identity per provider session. Cortex starts that cursor hidden with the built-in theme before the first action, enables it
explicitly, uses a 280 ms glide, keeps click feedback visible for 700 ms, and
keeps it visible across the live computer-use sequence instead of hiding it
between adjacent actions. A 15-minute driver idle timeout is only a stale-session
backstop; normal toggle-off, release, eviction, or teardown ends the cursor. Every
action also re-enables it defensively. Every click/type/key/scroll/drag carries the
same opaque cursor session, so actions no longer alternate accidentally between
visible and cursor-less delivery; releasing or evicting the driver session ends
the cursor too. The public cursor label is a short hash and never exposes the
project slug or provider session id. Window actions and AX/SOM captures carry
the `pid` and `windowId` returned by `list_windows`;
their coordinates are window-local capture pixels from a fresh target capture,
never guessed desktop/title-bar positions. Any host-side image downscale is
tracked and reversed before delivery to the native driver. AX/SOM capture records a bounded
semantic snapshot; the model uses `element=N` with click/type/key/scroll and
Cortex attaches the opaque token from that exact pid/window snapshot so stale
or cross-window elements fail closed. Actionable browser tabs and their
Close/New Tab controls are ranked ahead of passive web content in bounded
results, allowing tab lifecycle operations to remain semantic. Drag uses start/end coordinates from the
same fresh window capture. Vision capture is also window-scoped rather than a
whole-desktop screenshot. The adapter preserves the driver's `confirmed`,
`unverifiable`, or `suspected_noop` evidence. Only `verdict=done` is completion. Unconfirmed delivery is explicitly
reported as not-success, requires fresh evidence for the exact requested
effect, and must remain reported as unverified when that evidence cannot prove
it.
When the latest browser snapshot exposes both Close and New Tab controls,
`CMD+W` is refused before it reaches the driver; the agent must select the
matching semantic Close element so the exact tab remains explicit.
An unsaved-work or
permission dialog stops the agent for user direction. Driver rejections are
surfaced as tool errors rather than
presented as verified state. Opening the
HUD clears retained In-app Browser context, and HUD typed/voice turns discard
browser runtime memory and suppress automatic internal-browser navigation.
Opening or
retargeting the HUD enables the per-session Computer capability by default: a
draft carries it into its first turn and an existing session persists it through
the ordinary settings route. The HUD icon can turn it off again; closing the HUD
does not disable it. Main-window turns do not inherit the HUD-only tool
preference. Empty window space is transparent/click-through,
and a long press on the composer moves the native HUD without introducing an
Electron drag region. See plans/cortex-chat-hud/README.md for the full design and its
current, honestly-tracked implementation/verification status — this is not
yet a shipped, default-on feature, and its screen-capture-exclusion and
click-through behavior have not been proven on a real desktop. Web sources
(Claude.ai, ChatGPT/Codex web, Gemini, Grok.com) and Cowork are explicitly out
of scope for this feature.

