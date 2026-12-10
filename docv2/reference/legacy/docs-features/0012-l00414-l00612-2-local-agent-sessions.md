## 2. Local agent sessions

Users can select one of seven providers, view projects grouped by cwd, open a
session, start a new session in a chosen/default directory, send attachments
whose inline image previews remain inside their message bubble at narrow widths,
and continue the persisted conversation. Internal `.goal-eval` projects are
excluded from these lists, including evaluator sessions left by an older
development or packaged state root.

The local-session sidebar publishes one metadata-only project-head response:
every visible project contains at most its five newest durable sessions and an
opaque cursor for that project. **Load more** reads at most five additional rows
for only that project; the renderer never drains every catalog cursor in the
background. Exact provider/home/project/session
duplicates are collapsed at scan, persisted-read, and renderer boundaries; the
newest metadata wins without deleting provider history. Warm snapshots receive one
watcher fallback grace interval, while real filesystem changes refresh
immediately. Every project list participates in viewport observation—even small
projects—so the aggregate sidebar stays DOM-bounded rather than applying the
limit independently to each project.

For every cwd-backed local turn, Cortex supplies the server-resolved working
directory as authoritative project context. A request that can reasonably be
fulfilled by inspecting or editing that project proceeds there without asking
the user to repeat which project, website, design file, or codebase they mean.
The agent may still ask when project inspection cannot resolve a materially
important ambiguity, such as multiple plausible in-project targets.

During a turn the UI streams:

- text deltas;
- assistant message boundaries;
- thinking blocks;
- tool calls with parsed inputs;
- approval cards;
- goal and steering status; and
- auth/setup errors.

After completion the app shows the effective model at the end of the assistant
turn, rereads the provider transcript, preserves live-only metadata where
appropriate, and refreshes Git/Knowledge Graph state. Model attribution comes
from the completed provider invocation and provider-owned transcript, so it
survives a session reload without becoming assistant-authored text.

Opening a fresh local-agent session claims a renderer-only conversation owner
and replaces its visible chat atomically. The previous session may keep running
in the background, but its history, live tail and late callbacks cannot appear
beside the new draft Welcome surface. The draft keeps that owner generation
when its first turn adopts the provider's canonical session ID, so its prompt
and composer survive without borrowing rows from the previous conversation.

Open local Codex and Claude sessions follow provider-owned transcripts even
when the writer is another app or CLI. This includes the Codex app/CLI and local
Claude Desktop Code sessions whose `cliSessionId` resolves into the configured
Claude projects store. Persisted text, reasoning/work and tools update without
reopening. Cortex labels read-only observation **Following external session**;
an observed busy turn disables Send/voice without borrowing Cortex Stop/steer
ownership. Local macOS Claude Desktop sessions automatically connect recognized
native controls when opened. Stop uses the ordinary composer button and needs
Accessibility and a qualified Desktop version. Tool permissions use the same
approval card as Cortex-owned turns and are answered through Claude Code's
`PermissionRequest` hook, without Accessibility or selecting Desktop's session.
**Always allow this action** returns only Claude Code's suggested allow rules,
which Claude Code saves; independent file checks can still prompt for shell
redirections. Pending input is shown as waiting for approval instead of a
trailing thinking bubble. Website consent, other Desktop-only dialogs and MCP
requiring explicit user interaction still need Desktop approval. Native dialogs
stay read-only with an "Open Claude Desktop" link to the exact session. The
About page switch installs or removes the Desktop-only global hook.
See [Desktop session controls](CLAUDE_DESKTOP_BRIDGE.md) for qualification status.
Updates follow the producer's persistence cadence (not guaranteed
per-token streaming). Each native source still needs separate live qualification;
Claude Desktop cloud/remote sessions without local JSONL are not implied.

Session context menus can copy the session ID, reveal the provider transcript,
export a redacted normalized transcript, or delete the session when the provider
exposes deletion. A project-group context menu can start a
new session in that project's unambiguous working directory; it reports an
error instead of guessing when that directory cannot be resolved. It can also
delete all conversations in the group, one at a time, after a single
confirmation; the group then disappears because it has no sessions left, and
the emptied provider store directory is removed on a best-effort basis. The
project's own working directory is never touched, so a group whose directory is
protected, ambiguous, or already gone deletes exactly like any other.
Conversations that fail to delete are reported and the rest still go.

Writable local session and project menus can also create an encrypted chat
lock with a fresh four- or six-digit PIN. The canonical provider-owned session
bundle is encrypted with chunked AES-256-GCM; project scope applies one policy
to the project's current sessions. Its dialog warns that an external provider
tool can create a new plaintext session that must be locked separately.
Unlock-to-read keeps provider files sealed
and serves a decrypted in-memory normalized snapshot. A resumed turn restores
the canonical bundle only for the provider write, then reseals it immediately.
Leaving every Cortex surface focused on that policy starts its selected
5/15/30/60-minute timeout (15 minutes by default); OS/app lifecycle also revokes
the in-memory lease. Packaged macOS can optionally use Touch ID, while PIN stays
available. Locked chats move to a generic **Protected chats** section and hide
their title/cwd/session metadata until authenticated.

This v1 protection level is explicitly **canonical**: Cortex also removes or
filters its own caches, Memory, Knowledge Graph, export/fork/rewind derivatives
and every Cortex reader of vendor-global indexes, but it never rewrites shared
Claude/Codex/Meta/Antigravity/Grok/Kimi history/search/log/memory databases.
Knowledge Graph cleanup removes exact per-session contribution ledgers under
the graph writer lock; legacy or edited notes whose ownership cannot be proven
fall back to the full privacy rebuild. PIN key derivation and RSA key generation
run asynchronously in Electron main, and lock-status events coalesce redundant
renderer refreshes so cryptographic work and catalog reconciliation do not
freeze the desktop UI.
The lock dialog discloses those provider-global residuals. Strict global-store
redaction remains provider-specific future work; only an isolated Local Codex
home may advertise it after proving no external writer and full recovery.

In desktop mode, the project context menu also has **Open with ▸**. Hover,
click, or press Right to open its submenu. On macOS it lists installed Visual
Studio Code, iTerm2, and Finder from the system/user Applications directories;
other platforms offer the system file manager. A sidebar folder opens its own
directory; a provider project resolves to its canonical directory. Opening
rechecks that directory and app, and reports an error if either is unavailable.
The submenu stays inside the window at all font scales. Opening an app does not change the project's files or Git branch.

Cortex captures private session directory metadata by default for creation,
fork first-send, continuation and resume, keeping an existing record unchanged.
Open with resolves each session through Cortex metadata/existing fork receipts,
then provider metadata, then complete JSONL cwd records without a first-64-KiB
cutoff. A renamed or moved folder is followed by its file identity (macOS and
Windows), a folder copied elsewhere and then deleted is found by its
`.config.cortex.json` project marker, a resumed Claude session's transcript follows it, a project spanning
several existing directories offers them as a one-click choice, and projects
left in deleted temp folders are hidden from the sidebar.
Windows drive/UNC paths normalize slash spelling before comparison. See
[Session metadata](SESSION_METADATA.md) for the provider inventory and state contract.

Local chat popups use the shared composer: attachments and dictation, model and
reasoning, permission/reset, Ponytail, response style, Computer, Obsidian,
CapForge, installed Chrome DevTools controls, Action macro, and supported
skills/MCP/plugin menus. Settings use the ordinary session/provider stores;
opening a popup does not enable tools. Live voice remains absent. The desktop
bridge supports dictation permission, macro permission help, file reveal and
HTML/Archmap preview without duplicating the workspace.

Session context menus also expose **Continue conversation…**
(`components/session-continue/ContinueSessionDialog.tsx`). The dialog picks any
of the seven local providers, downloads the session as JSONL
(`/export?format=jsonl`: the provider's raw transcript, or normalized lines when
there is no raw JSONL or it exceeds the 25 MB attachment cap), and opens a new
draft for that provider in the source project's directory. The transcript is
attached to the composer and the prompt asking the agent to read the attached JSONL
transcript and continue from where it left off is prefilled; nothing is sent until the user presses Send. Unlike a
fork, there is no lineage, capability or hidden history: the new session reads
the attached file like any other upload.

In a local Cortex window chat, the agent can call `cortex.session_handoff` to
queue the same fork or JSONL continuation for another local provider. Cortex
asks for one approval even in Full mode, then waits until the current turn
finishes before preparing the target draft. The default sends the first prompt
automatically; `autoStart: false` leaves it in the composer. A later handoff
call in the same turn replaces the earlier one, and Stop cancels it. A portable
fork carries completed visible text only, so the agent must put needed tool or
attachment context into the target prompt. Background and realtime voice turns
cannot queue this window-owned action.
After the tool reports a queued handoff, the agent gives a brief final reply;
the target opens after that reply ends the source turn.

Writable local-session context menus also expose **Fork conversation…**. The
dialog chooses any of the seven local target providers and prepares an immutable
completed-history draft without creating a child or sending a prompt. It opens
with a bounded inherited text window and an empty composer. The first new user
message carries a short-lived archive/cwd-bound capability; the server injects
whole-turn inherited history only as untrusted hidden context, claims exactly
one provider dispatch, proves provider readback, persists one canonical target,
and emits a nonterminal adoption event. The renderer consumes that event once
and subsequent sends use the ordinary target-session route. Inherited rows stay
as one display-only prefix outside the normalized child transcript. Antigravity
still sends the bootstrap inline because `agy -p` has no separate hidden-context
channel, but its normalized reader removes the host-owned runtime wrapper from
the user row, title, later portable forks, and normalized exports without
rewriting raw provider history or its token cost. The automatic upward-scroll
loader finishes child paging first, then reads older
inherited rows from the immutable archive in bounded 100-row pages, preserving
the scroll anchor. A header action opens the exact parent, including across a
provider switch; fork-of-fork links traverse one exact parent at a time. Old tools,
approvals, schedules, goals, attachments, usage and private reasoning are not in
the portable archive. New archives retain content-free category counts for all
such omissions; the child lineage tooltip and first hidden bootstrap disclose
those counts without exposing omitted content, paths, model IDs or credentials.
Preparation resolves the exact provider-owned source file and asks the engine
for its full history rather than the sidebar/UI slice. This includes writable
Antigravity CLI history and read-only imported Antigravity history as parent
sources; imported history does not become a resumable Antigravity target. A
parent with a turn owned or shutdown-quarantined by this Cortex process is
rejected even when its persisted transcript has not yet recorded the active turn.
The Antigravity runner independently rejects every `import:*` resume with a
stable read-only error before checking authentication or spawning `agy`, so a
direct API/engine caller cannot bypass the disabled composer.
Native provider fork modes remain disabled until separate
binary/cutoff/persistence certificates exist.

