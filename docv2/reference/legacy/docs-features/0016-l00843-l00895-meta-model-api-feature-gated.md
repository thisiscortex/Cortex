### Meta Model API (feature-gated)

Meta offers API-key and Muse Code subscription modes in its setup panel.
Existing installs stay on API key. API-key mode uses Muse models through the
installed Codex app-server. It remains unavailable until the Cortex host sets
`CORTEX_META_MODEL_API=1` and the user configures a key in the Meta setup panel
or provides one through the supported host environment. The real key is held by
a fixed-destination loopback proxy; its isolated `CODEX_HOME` owns Meta
rollouts, MCP/plugin configuration, and native skills. Meta turns receive the
same host-owned per-turn capability predicates as Codex, including CapForge,
Comp AI CRM, Builder, Browser/context, Computer, Obsidian, OpenMontage, AI
Trader, and Postiz. WhatsApp and Cortex Reflex deliberately remain unavailable
for Meta; their unattended-execution review is separate. The host-persisted
Meta model selection wins over a stale renderer payload, and Meta-specific
developer instructions prevent Muse responses from identifying the Codex
app-server transport as their model/provider.
Subscription mode runs the official Muse Code CLI with the user's Meta Account
sign-in. Cortex keeps the API key when the user switches modes and projects
Cortex-started Muse sessions into the Meta sidebar; Muse Code remains the
session authority. This backend supports typed chat, streaming, approvals,
Stop, and steering with Muse Code's own tools. Cortex's Codex-harness tools,
goal/compact/rename/delete actions, and direct import of external Muse Code
sessions are not yet available there. The setup panel shows installation and
recently observed subscription usage. **Install Muse Code** downloads and
verifies the official CLI in the app, shows estimated progress and retryable
errors, then enables **Sign in with Meta**. The setup dialog and connection gate
use the active app name (Cortex or Web3Intelligence). Muse tools that finish
late retain their start order and stay in the completed turn's work disclosure.
Post-answer tool activity also stays in that disclosure, with the final answer
kept intact after completion and transcript repair.
The composer shows Muse's last-observed 5-hour and weekly remaining quota,
marks an unchanged observation stale after 90 seconds, and hides the control
when no subscription windows are available (including API-key mode). Muse
sub-agent cards show status and result previews, with read-only child history
in the drawer. The parent keeps the original tool rows in chronological order.
Warm hosts are shared across workspaces; quota polling does not keep them
alive. Incomplete turns can rebuild Cortex's projection from Muse's retained
log, without adding a full-history read to successful turns.
The **Sign in with Meta** button starts the official Muse login inside Cortex,
opens its device page in Internal Browser, and shows the confirmation code and
Cancel control while waiting. After the CLI completes, Cortex closes the login
browser and refreshes Meta readiness and models automatically. The setup modal
is dismissed while the browser is open so it cannot hide the native view.
Meta is offered in the compact Chat HUD only after the main window confirms it
is enabled and connected; otherwise the HUD points the user back to the main
window instead of opening a draft that cannot send.
When a Muse Spark Contributor model is selected, the model picker shows its
data-use tradeoff: prompts, attachments, relevant tool results, and replies
from that lower-priced, rate-limited model are used to train and improve
Meta's AI; availability is limited to select countries and accounts. Standard
Muse models do not add descriptive or pricing text to the composer; pricing
remains available in the Usage view.

