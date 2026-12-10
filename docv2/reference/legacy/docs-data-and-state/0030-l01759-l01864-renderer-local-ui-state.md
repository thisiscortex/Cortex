## Renderer-local UI state

Selection Reply drafts and staged composer replies are module-memory maps keyed
by the complete conversation identity, scoped to the renderer process. They
survive chat navigation and component remounts, never write quotes/comments to
localStorage or the filesystem, and disappear on relaunch. Pending reply sends
retain their original session/mode ownership so late completion cannot erase
another session's draft. Only an ordinary send/steer persists the formatted user
message in the provider transcript. Missing or ambiguous row anchors do not
redirect a saved draft to another entry.

Session side chats are in memory only. The server keeps one handle per
provider/session on `globalThis.__cortexSessionSideChats` (fork process or
app-server connection, bounded replay history of ≤20 user messages / 80k chars
/ 8k per entry); the renderer keeps messages in a module map keyed by
provider/session. Panel-open and selection-prefill state is likewise held in a
renderer-memory map keyed by provider/slug/session, so navigation never moves
one session's side-chat UI onto another. Claude forks run with
`--no-session-persistence` and Codex
forks are `ephemeral: true`, so no transcript, rollout, `thread/list` entry,
sidebar row or usage record is created. Everything is lost on close, idle
timeout (30 min), session delete, or app restart.

The renderer stores non-secret presentation preferences in Chromium
`localStorage`. These values are profile-local, are not synchronized through
`settings.json`, and may disappear when browser/Electron site data is cleared.

Session Workbench tab topology, owned terminal PTYs and file-preview targets are
also process-memory only. Mobile Emulator uses one deduplicated tab per
Workbench owner, while its device attachment retains the separate bounded
mobile owner format required by Electron IPC.
Terminal sessions carry a bounded provider/session conversation-owner key inside Electron and
all PTY mutations require the same key; file-preview targets use a renderer map
with explicit draft adoption and owner cleanup. Neither map is written to
`localStorage`, provider transcripts or settings, and relaunch drops both.
The next local turn receives only bounded hidden metadata for these resources;
terminal output and file contents remain excluded. Values are JSON-escaped and
labelled untrusted; Browser URLs come from native context/MCP rather than the
possibly stale renderer tab label.
Native Browser pages retain the shared product profile/cookies, but their
workbench owner scopes page visibility, bounds and actions. Selected elements,
unsaved recordings and diagnostic events carry the same owner and are filtered
before snapshot/prompt readback or clear. Saved recordings and browser history
remain explicit profile-wide data. Browser capabilities contain the exact
provider-qualified workbench owner, so identical provider session IDs cannot
resolve to another provider's pages.
Each live page also owns Chromium's visual pinch scale (100–300%, initially
100%). It follows the page's existing `WebContentsView` into and back from a
detached window, but Cortex does not write it to settings, history, or the
browser partition; closing the page or relaunching the app resets it.

| Key | Value/default | Owner |
|---|---|---|
| `cortex.sidebar-folders` | Version 1: per-provider custom folders `{id,cwd,label,nativeSlug?}` and placements `{slug,sessionId,folderId,folderLabel?,folderCwd?}`. The optional pair remembers a native target, so an emptied project keeps its header while moved rows remain. Native session identities/cwd are unchanged. Empty custom folders persist; first-send adoption records a native-slug alias to avoid a duplicate empty header (when that native project already exists, the folder header absorbs all of its rows and the native header is dropped, so a reused directory renders once), and removing a folder drops its placements. Missing/corrupt preferences show original groups. Writes commit before UI publication and storage failure preserves prior grouping. Agent folder/move MCP tools reach this same main-workspace store over the private Electron host/IPC and require persisted readback; there is no server-side replica. | `useSidebarFolders`, `sidebarFolders.ts` |
| `cortex.last-active-working-directory` | Last opened local session cwd, shared across local providers; unsent drafts do not replace it. Missing/unavailable storage falls back to the in-memory last folder or the server default. | `useLastActiveWorkingDirectory` |
| `cortex.theme` | `dark` by absence; `light` when set. Also written to a host-scoped cookie of the same name, which wins on read because this table's storage is lost when the packaged app moves to another port. | `lib/theme-preference.ts`, pre-paint script and workspace theme toggle |
| `cortex.sideChatByProvider` | JSON partial `Provider -> side chat` map; defaults come from the current provider's seeded pairing | floating side-chat selector |
| `cortex.sessionAppsToolbar.collapsed` | `1` when the session apps toolbar under the composer is folded to the left; absent or `0` means open. | `useToolbarCollapsed` |
| `cortex.sidebar-collapsed-projects` | Version 1: `{version,providers:{<provider>:[slug,...]}}`, the sidebar folders the user closed, for at most 2000 slugs per provider (oldest evicted). Absent means open. Deleting or locking a project drops its slug. Missing/corrupt preferences show every folder open; a failed write still toggles until reload. | `useSidebarCollapsedProjects` |
| `cortex.sidebar-tag-filter` | Version 1: `{version,providers:{<provider>:[tagId or "untagged",...]}}`, the tags ticked in that provider's sidebar Categories filter. Holds no project path. Ticks that no longer name a tag are ignored. |
| `cortex-perspective-preferences-v1`, `cortex-perspective-library-view-v1` | Version 1 ordered `{version:1,pinnedIds:[id,...]}` for at most 100 Brains plus the profile-local `list` / `categories` Manage-library view. Only pinned entries appear in the chat picker; Manage owns pin/unpin and drag/keyboard ordering. A missing pin value migrates existing user-created Brains as pinned, while bundled defaults remain unpinned; a missing/invalid view falls back to List. Legacy migration input only after host-owned `brain-preferences.json` initialization; subsequent UI/MCP changes use host state. Contains no prompt, transcript, path or active-session selection. | `components/perspectives/{preferences,usePerspectiveState}.ts` |
| `cortex.sidebar-width` | pixel width, default 260; clamped 220–480 | main project sidebar |
| `cortex.browser-dock-width` | pixel width, default 560 | main workspace browser dock |
| `cortex.terminal-height` | legacy pixel height retained for downgrade compatibility; the tabbed right workbench does not consume it | legacy terminal dock |
| `cortex.view.sidebar-open` | boolean, default true | project sidebar visibility |
| `cortex.view.terminal-open` | legacy boolean reported by older builds; ignored on startup so it cannot attach a terminal to the wrong session | View menu compatibility |
| `cortex.view.browser-open` | legacy boolean reported by older builds; ignored on startup so it cannot attach browser pages to the wrong session | View menu compatibility |
| `cortex.view.changes-open` | boolean, default false | View menu/workspace |
| `cortex.view.whatsapp-visible` | boolean, default true | sidebar section |
| `cortex.view.remote-resume-visible` | boolean, default true | sidebar section |
| `cortex.browser-tools-size` | pixel width, default 250 | Browser Tools split pane |
| `cortex.browser-device` | device preset key, default `responsive` | browser viewport toolbar |
| `cortex.browser-device-rotated` | boolean, default false | browser viewport toolbar |
| `cortex.deleted-projects.<provider>.<source>.<scope>` | JSON array of up to 200 project slugs whose folders were successfully deleted or whose protected groups the user explicitly hid | local/WhatsApp Recents lists |
| `cortex.usage.settings.v1` | JSON range/group/metric/chart preferences | usage dashboard |
| `cortex.appstore-subscription.v1` | last successful hosted subscription status, with expiry but no Whop credential or account email | App Store stale-while-revalidate presentation cache; fallback metadata only, never Store-open validation authority |
| `cortex.session-fork-targets.v1` | Bounded newest-128 target→fork links containing IDs, source display label and inherited count only; no capability, prompt, archive body, tool data or credential. Every restore revalidates durable server target/source and rereads bounded history; stale links are removed. | Fork lineage presentation recovery |
| `cortex.session-fork-prepared.v1` | Bounded newest-16 prepared-fork hints containing fork ID, selected target provider, source display identity, inherited count and update time only. Capability, cwd, request ID, inherited body and credentials are never persisted. Relaunch revalidates host status/history; `ready_draft` mints a fresh short-lived capability, `adopted` opens the canonical target, and `reconciliation_required` never sends or mints again. Adoption removes the prepared hint. | Prepared-fork relaunch recovery |

Browser Tools visibility is renderer-only state: each browser mount starts with
the tools closed, while the saved `cortex.browser-tools-size` is reused when the
user opens them.

Panel dimensions are clamped again when used; storage is a preference, not a
trusted layout input. Theme is restored before paint, while other values are
restored after mount to avoid Next.js hydration mismatch.

Successfully deleted projects remain hidden across app restarts because their
provider-owned transcripts may still exist. The permanent-delete action removes
the resolved working directory recursively but does not delete those transcript
stores. Older `cortex.removed-projects.*` presentation-only preferences are not
used by this destructive workflow, so previously hidden folders become visible
for explicit path confirmation.

The App Store subscription cache is loaded when the Store drawer opens, but its
active state remains hidden and cannot satisfy a renderer Install/Open action
until that open's forced hosted check settles. A successful check replaces the
display; an unavailable check may reuse only non-authorizing metadata and error
copy, while an invalid, inactive, expired, or wrong-product license becomes an
authoritative locked result. The saved cache is not overwritten by a transport
failure, so a later open can retry, but it never grants access. Install routes,
paid-product launch routes, and native window Open IPC independently force
server-side entitlement validation and do not trust renderer storage. The local
validator also fails closed on an invalid or elapsed hosted `expiresAt`, even
when the accompanying boolean is stale.

