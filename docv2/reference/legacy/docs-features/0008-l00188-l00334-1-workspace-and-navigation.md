## 1. Workspace and navigation

The main window is a multi-pane workbench:

- Left sidebar: provider selector and source-specific project/conversation lists.
  It can be resized from 220–480px, hidden from its header, and reopened from
  the chat header. Project context menus can rename a display label inline or
  reset it to the provider-derived name. Session context menus and title-row
  double-click use the same inline editor; clicking the title in the chat
  header opens it too (same save path, `requestSessionRename`; hidden for read-only sessions). An empty name resets Claude and
  Cortex-store providers; Codex/Meta keep their native source of truth and
  reject reset because their app-server rejects empty names.
  Claude session names append the provider's `custom-title` record, Codex and
  Meta use `thread/name/set`, and Local/Grok/Kimi/Antigravity use the Cortex
  display-name store. Writable Grok/Kimi/Antigravity sessions expose Rename;
  read-only Antigravity imports and the contact-keyed Auto-reply panel do not.
  Active sessions refuse rename until stopped. Local CLI session context
  menus also Pin/Unpin a session, modelled on the Codex desktop app's
  `pinned-thread-ids` list: pinned sessions show in a collapsible **Pinned**
  section above the project groups (with their project name), stay listed in
  their project with a pin glyph, reorder by drag, unpin from a hover button
  or the context menu, and are per provider. Pins live in Cortex's
  `session-pins.json`; nothing is written to provider transcripts or to the
  Codex app's own state. Deleting a session or folder prunes its pins. A
  metadata-only exact resolver keeps an older pinned session visible even when
  it is outside its project's loaded five-row page, without adding that row to
  the project cursor. Project context menus also Pin/Unpin a project: the
  owner-only `project-pins.json` preference keeps visible pinned projects above
  every unpinned project for that provider, while Chat Lock and missing-project
  filtering still hide the row. A New Folder row shares the pin of its
  directory's project, and offers Pin once that project has a session. Its
  Delete all conversations also removes the folder, unless a delete failed, and
  keeps rows the user moved to another sidebar group. Deleting a project, or
  its last session, also removes the project's pin. Pin/session-pin mutations are sequenced so rapid
  actions or provider switching cannot publish an older response. The Auto-reply panel has no pin controls.

  Folder names can carry a color, and folders one tag, from **Color and tag…** in
  the project context menu. The Recents heading's **Categories** dropdown ticks tags
  to narrow the folder list (any ticked tag matches; Uncategorized is one of the
  choices) and opens tag management (add, rename, recolor, delete). The same
  tag management opens from **Manage tags** at the bottom of the **Color and tag…**
  popover, with a back arrow to the folder's own settings. In tag management each
  tag's color chip carries a chevron that opens the color picker in place, and the
  **New tag** row has the same chip, so a tag can get its color when it is created
  (left alone, the next unused palette color is used). Colors come
  from swatches led by the app's primary color, the system color picker or a hex field. A folder's own color wins
  over its tag's. The filter also applies to pinned folders, leaves the Pinned
  sessions section alone, and keeps showing the folder of the open or requested
  conversation. Hovering or focusing a folder header names its tag. Tags are shared across providers; a folder's tag and color are per
  provider. This is Local CLI only and changes nothing about the conversations.

  Local CLI session rows (including pinned rows) can also be dragged onto another
  sidebar folder, including a collapsed or
  empty folder. While dragging, the list scrolls whenever the cursor nears
  its top or bottom edge or moves past it, faster with distance, so a folder out
  of view stays reachable. This changes only the sidebar grouping: the session keeps its
  provider, original slug, transcript, working directory and resume URL. Moves
  are remembered per provider in renderer `cortex.sidebar-folders` preferences.
  A move onto a native project also remembers that project's name and directory,
  so deleting its last own session keeps the header and the moved rows there.
  Pinned project headers reorder by dragging within the pinned group; other
  folders keep their activity order and refuse the drop. A divider separates the
  pinned group from the other folders.
  A custom folder owns its directory's native project from the moment it is
  registered, so a first turn still in progress never shows a second header.
  An exact metadata overlay keeps moved sessions visible after reload even when
  they lie outside the source folder's initial five-row page, without changing
  native page cursors or project pin order. Older pinned rows use their resolved
  canonical identities for drag/drop even before their first sidebar move.
  `Cmd/Ctrl+N` starts a fresh draft in the current working folder, preserving
  the current sidebar placement; `Cmd/Ctrl+Shift+N` opens the native New Folder
  dialog, registers the selected folder immediately (even empty), and opens a
  draft there. Each Local project header also exposes a compact accessible `+`
  action that opens the same blank draft scoped to that project without sending
  a message or expanding/collapsing the group. The native File menu exposes both actions. The sidebar **Folder** button beside
  **New session** runs the same folder-creation action, and right-clicking **New session**
  also offers **Create new folder**. Every provider names a project after its
  directory's last segment (`lib/project-label.ts`); projects with the same name in
  one provider gain only the parent folders that tell them apart (`a/app`, `b/app`),
  and a user rename wins. The session catalog owns the name, and engine lists read
  it from there so the sidebar, routes and agent folder tools agree. The control in the **Recents** heading collapses
  every visible folder, or expands them once all are collapsed. Each folder's open
  or collapsed state is remembered per provider across restarts.
  Shift+F10 or the keyboard Menu key opens that context menu. Cancel does nothing.
  Agents can use the existing turn-scoped Cortex MCP to list/create/rename/remove
  sidebar folders and move sessions using the same stored grouping as drag/drop.
  `session_draft_open` accepts a folder ID to open a new blank session in that
  group; first-send adoption retains it. Folder creation creates a directory or
  registers an existing one, while move preserves cwd and provider history.
  Receipts come from the desktop workspace after persistence; unavailable desktop
  or unknown outcomes are explicit errors. No first message is sent automatically.
  Custom sidebar folders can be renamed or removed from the sidebar; removal
  returns their members to their original groups and leaves filesystem folders
  and transcripts intact. Deleting conversations in a regrouped folder targets
  exactly its visible canonical members, reporting partial failures. Project-wide
  chat locking remains available on original groups; regrouped members retain
  their individual session-lock action. Claude
  derives a project's default label from the
  newest transcript's recorded cwd when available, so hyphens in a directory
  name are not mistaken for path separators. Claude Desktop chats created with
  **No folder** show `Claude / No folder` for their generated scratch project;
  separate scratch projects retain their own identities and native session titles.
  Deleting a session or whole
  project forces a post-mutation catalog reconciliation before the API returns,
  so focus/poll reads cannot restore the deleted row from an older snapshot.
  An already-missing provider artifact is an idempotent success that still
  prunes Cortex state. Codex child-agent JSONL rollouts are excluded from root
  listings and all child-agent rollouts are deleted transitively with their root
  session, so an orphaned active child cannot resurrect a manually removed parent row.
  Once Call Assistant is installed and its runtime is enabled,
  the inbound-call assistant appears below the WhatsApp controls with an Arm
  toggle and a **Call history** disclosure that
  opens saved private Markdown notes in a read-only Markdown viewer or
  reveals them in Finder.
- Center: transcript, composer, setup/auth states, Git review, or App Store.
- Right workbench: a resizable, session-keyed tab strip for Browser, Terminal,
  File preview, Side chat and Mobile Emulator. `+` opens or focuses Browser
  **New page**; its Search and History sections are followed by the existing
  Workbench tool menu. Switching
  conversations hides the previous owner's tabs and returning restores them.
  `Cmd/Ctrl+1` through `Cmd/Ctrl+9` activate the corresponding ordered tab.
  `Cmd/Ctrl+W` closes the active tab only while Workbench or its native Browser
  page has focus; elsewhere it asks before closing the Cortex window.
  Every surface fills the complete active workbench panel. Terminal tabs start
  a shell when none is running and remove ended sessions. Each local send adds
  bounded hidden workbench metadata (active/open tabs, terminal shell/cwd and
  file-preview path/line) so the provider can resolve “this terminal/file”. It
  never adds terminal output or file contents without an explicit read.
- Session header actions are consolidated behind one anchored **Session tools**
  trigger. Passive App Program and Goal status remain visible; Workbench tools,
  contextual actions, Background Tasks/Subagents and the former overflow items
  keep their existing handlers and nested panels inside the mounted hub.

The Electron View menu mirrors the active session's Terminal and Browser tabs,
plus Git Changes, WhatsApp, and Cortex Reflex visibility. Renderer state is
authoritative and reports checkbox state back to the main process. Terminal uses `Cmd/Ctrl+J`, Browser uses
`Cmd/Ctrl+Shift+B`, and Git Changes uses `Cmd/Ctrl+Shift+G`. Panel visibility
is process-local per session; shared sizes remain in browser local storage and
app-wide settings use `settings.json`.

On macOS, the packaged View menu uses the system-provided Toggle Full Screen
item; the unpackaged development app and Windows/Linux use Electron's fullscreen
menu role.

HTML overlays register with the native-view occlusion provider so the embedded
browser does not cover modals.

