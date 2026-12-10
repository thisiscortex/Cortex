## 5. Permission modes and approvals

Permission mode has four states. A session row owns the effective mode; the
global setting is only the default captured by a new or first-opened legacy
conversation:

- Default: protected operations request approval.
- Plan: provider operates in a read-only planning phase until the plan is
  approved.
- Approve all: all approval requests in this conversation are accepted while
  the provider's normal sandbox remains enabled.
- Full access: approvals are skipped and the provider's highest supported
  filesystem/network sandbox is selected.

Pending approvals and questions appear inline in both the selected main chat
and its popup, including when a turn started in another window or the user
reopens the session. Both read the live approval registry; a decision or Stop
clears the card in the other window on its next successful readback, polled every second while that
window is focused (every 3 s when it is only visible, 30 s when hidden, with an immediate read on focus
or when it becomes visible again).
Readback never grants approval and does not replace the Live voice approval owner.

Approvals display the operation type, title, command/path/reason, and plan body
when present. The user can deny, allow once, allow the stable action signature,
or approve every request in the conversation. Stable signatures exclude
provider request IDs, turn IDs, timestamps, display titles, and transient MCP
metadata. Command signatures (`lib/approval-signature.ts`) unwrap provider
shell wrappers (`zsh -lc`, `powershell -Command`, `cmd /c`) and key a simple
command by its normalized working directory plus program, adding the subcommand
for multi-action tools (`git status`, `npm run test`); compound, redirected,
substituted, interpreter, destructive, network-transfer, and path-relative
commands stay keyed by exact text. Path keys and the Claude hook's
inside-workspace check treat Windows paths case-insensitively with either
separator. Permission mode persists through restart and follows draft-to-canonical
session adoption. A new session's first turn keys its grants by turn ID until the
provider reports a resumable session ID; the route then rebinds the turn, so a
grant remembered in that first turn applies to the session's later turns.

The permission menu exposes **Reset remembered approvals** in Default and an
explicit **Reset to Default** from elevated modes. Reset clears action-scoped
grants, updates active approval ownership, and makes future protected requests
prompt again; it never rolls back work that was already approved.

Internal Browser actions are trusted after action-schema, caller-exposure, and
product-specific credential validation. The host-injected Cortex MCP uses a
process-local, origin/session-bound capability and a fixed
`/api/internal-browser` endpoint; ordinary browser work (navigate, read, act)
emits no approval cards. Actions that run code or change page state on the
user's behalf always raise a mandatory card, even in Full mode: script
injection (`inject-run`, `inject-register`, `inject-register-css`),
`devtools-evaluate`, `devtools-emulate`, `fill-form`, `upload-file`,
`handle-dialog`, and `devtools-profile` other than `metrics`. This
trust does not extend to arbitrary shell, localhost network, filesystem, or
external-network operations. The exact session-injected
`computer_control.computer_use` tool also skips the duplicate provider MCP
approval card after the user has enabled Computer for that session; its calls
remain subject to CuaDriver target scoping, action policy, destructive-operation
blocks, and OS accessibility/screen-recording permissions. No other
computer-control tool inherits that exception.

Changing Default and Approve all updates an active Realtime executor in place.
Changing to or from Full access persists immediately but requires restarting
the active voice call because its sandbox is fixed when the provider thread is
started.

The same approval experience works on the first message because the new-session
route also streams NDJSON and gives the in-progress session a turn-scoped
approval identity.

Stop, steering, disconnect cleanup, or turn failure denies outstanding
approvals. Direct provider capability differs; Full mode is high trust and may
combine with computer control or shell access.

A card raised for a waiting HTTP requester (the Cortex Browser approval-gated
actions, `/api/appstore/approvals`, and the Claude permission hook) is bound to
that request: when the requester stops waiting, for example when the Cortex MCP
gives up after 55 seconds, the card is withdrawn with `approval_resolved` and
the request resolves as deny, so a late click can never look accepted. The MCP
then tells the agent that the card timed out and nothing ran. In the main
window, a steering message typed while a command, file, or tool permission card
is open waits for that card to be answered before it is sent (the composer says
so), instead of silently denying the card. Questions and plan reviews keep the
steer-dismisses behavior. Each new card is scrolled into view even when the
transcript is no longer following the tail.

Cortex contains a separate `cua-driver` background computer-use lane, outside
the App Store: installed state is derived only from a verified on-disk receipt
and active version pin, never a subscription or `installedProducts` setting.
Normal Electron startup asynchronously provisions or repairs that one shared
driver from the bundled pinned descriptor. The app remains responsive while it
downloads; a Computer-enabled new or existing turn waits for the same
single-flight operation before provider dispatch. All local providers therefore
reuse one install and Electron daemon rather than provisioning per provider.
An explicit completed Uninstall or Cancel suppresses later startup provisioning;
enabling Computer is the explicit retry. Web-only startup and packaged release
smokes do not auto-download.
The host conditionally registers one consolidated `computer_use` MCP tool for an
opted-in session only when the current driver receipt, pin, and expected files
all validate synchronously. Its base actions are `status`, `doctor`,
`list_apps`, `list_windows`, `capture`, and `wait`; an eligible opted-in HUD
turn additionally receives `click`, `type`, `key`, `scroll`, and native
window-local `drag`. `type`, `key`, and `scroll` can target a semantic element
from the latest capture directly; a text field does not need a preceding AX
click. Bounded capture results prioritize actionable browser tab controls over
passive page text, and AX frames are normalized to the delivered window-local
PNG coordinates. If Cortex downsizes a Retina capture, it retains and applies
the inverse scale before a later pixel action, so the selected pixel still maps
to the same point in the driver's original image. The provider receives a short-lived,
host-minted session capability rather than a reusable host secret. Until the
authenticated Electron driver service is reachable, capture/list/action calls
fail closed — they never fall back to foreground desktop control. Non-image
providers are constrained to AX mode.

Meta Muse subscription chats use the same explicit per-session Computer toggle.
On the first turn after session load, Cortex supplies `computer_control` through
Muse Session Protocol alongside the management-only Cortex MCP. The provider
config contains only a fixed launcher and one-use handoff path; the scoped CUA
session key and bridge token are consumed from that owner-only temporary file
and are never retained in Muse's session configuration. Changing the toggle
retires the warm Muse host so the next turn reconstructs the exact tool set.

With `CORTEX_COMPUTER_USE_PREVIEW=1`, a running `computer_use` call also shows
one compact live preview in the shared active-turn row used by the workspace and
Chat HUD. It displays only the latest `vision`/`som` image block already
returned to the provider; Cortex never starts a second capture for presentation.
Later click/type/key/scroll/drag calls retain that evidence while showing their
current status, and a fresh capture replaces it. AX-only calls show status
without an image. The frame is held only in a bounded six-minute process-memory
cache and the NDJSON/live-turn broker carry an opaque reference, never screenshot
base64. The preview disappears with the active turn; completed transcript image
rendering remains provider-owned and unchanged. A failed visual capture or
pre-expiry image-load failure exposes the existing compact read-only Diagnose
flow with metadata-only capture/cache stages; it never replays capture. Invalid
image/cache exceptions independently enter filtered Sentry reporting when
enabled, while normal expiry/eviction remains an expected local outcome.

Computer use installs and runs on macOS (arm64, x64), Linux (x64) and Windows
(x64, arm64). The Windows targets install from the upstream `.zip` artifact
through the same pinned-descriptor lane as the other platforms, and the daemon
listens on a per-launch named pipe rather than a filesystem socket.

When the authenticated CuaDriver service is available, the Chat HUD's Computer
popover also shows Cortex's own macOS Accessibility and Screen Recording
grants — the driver runs as a child of Cortex and acts under them, so there is
no separate driver grant. The check is read-only and never opens a system
prompt; an unavailable probe is displayed as unknown rather than denied. This
row appears only where the OS actually has grants to give: the doctor result
reports `permissions.model`, which is `macos-tcc` on macOS and `none`
elsewhere, and the popover omits the controls entirely for `none` rather than
offering buttons that cannot do anything. Windows has no TCC equivalent — the
driver reports process integrity level and UIA availability there, which
describe privilege rather than a grant a user can give.

One input nuance is platform-specific rather than Cortex-specific: on Windows a
modifier combination (`ctrl+a`) only takes effect when the target *control*
holds keyboard focus. Raising the window is not sufficient, and a combo sent
after only background-delivered input is accepted and reported delivered while
having no effect. Plain keys and typed text apply in either delivery mode.

The daemon can additionally be confined to a reviewed set of applications by
placing a `session-policy.json` in the cua-driver state root
(`<data>/apps/cua-driver/`), e.g. `{"apps":[{"bundleId":"com.apple.finder"}]}`.
Cortex then starts the driver in its `bounded` authorization mode, and the
driver itself refuses any window outside those apps and any tool outside the
native tools `computer_use` maps to. Without that file the driver runs in its default
`standard` mode. Adding or removing an app takes effect on the next driver
start, because bounded scopes are pinned to live process ids. Application
identity resolves per platform: an `executable` identity works everywhere,
while `bundleId` is macOS-only and contributes no process ids on Windows —
which narrows the bounded scope rather than widening it.

