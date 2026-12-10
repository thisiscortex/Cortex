## 24. App Store and add-ons

The four pre-manifest products Cortex Builder, Dopamine Trading, Crucix and
Call Assistant do not treat `settings.installedProducts` as installation proof.
Their card, initial renderer state, App Store lifecycle tools and feature gates
require the flag plus product-owned evidence respectively: a prepared Builder
workspace, the complete Dopamine runtime and install record, the pinned Crucix
runtime, or the Call Assistant guard/setup receipt. A stale flag therefore
renders **Get**, stays out of **My apps**, exposes no Builder MCP and grants no
calling capability; reinstalling recreates the missing evidence.

Packaged Cortex carries one architecture-specific official Node.js 24.22.2
distribution for manifest App Store products. Preflight, install adapters,
`npm-pin`, managed Node services, contributed MCP servers and before-remove
scripts use that exact Node/npm/npx toolchain instead of a GUI launch's shell
`PATH`. Development without the packaged runtime retains the system-Node path.
The runtime is verified by pinned archive SHA-256 before packaging and by a
signed resource manifest before first use; a missing or changed runtime asks the
user to update/reinstall the desktop app rather than install developer tooling.
Provider CLIs, the terminal and non-App-Store features do not inherit this
selection. Windows installers launch npm/npx through the selected Node CLI with literal arguments.

Installed App Store cards and their details show **Size**, measured as the
recursive total of regular files inside that app's `appstore/<id>` folder.
Symbolic links are skipped; folders outside that app directory are not counted.
The scanner walks directory batches and reads file metadata with bounded
parallelism without traversing symlinked directories. Its result is cached in
owner-only JSON without a time expiry and reused across Cortex restarts; a
changed install-state revision (install, update or repair) invalidates it
immediately. Opening the Store returns that cache without waiting and starts a
single background refresh; an uncached app shows Calculating until the renderer's
bounded poll observes the new value. Large totals remain exact safe integers and
are shown with the appropriate GB, TB or PB unit; unavailable measurements alone
are shown as a dash.

Windows pinned app source checkouts retain LF bytes for integrity checks and reviewed
adapter patches. Crucix and OpenMontage use native Windows setup commands;
OpenMontage still requires Python 3.10+ and Node/npm. Chrome DevTools MCP waits
for its isolated browser probe to exit before activating the runtime. Builder
preserves Windows runtime environment fields and rejects an incomplete `.git`
directory as a usable checkout. Use the source project's pinned Bun version.
These host fixes do not add Windows artifacts to apps whose releases support
only macOS/Linux, or remove account and hosted-download requirements. CRM
rejects Windows before entering its macOS runtime cleanup.
These compatibility changes are gated to Windows. macOS retains its current
installer commands, Git line-ending policy, replacement cleanup, service
shutdown, Chrome probe completion and AI Trader label behavior. Callbot is
excluded from this installation repair.

Private-package downloads on macOS, Windows and Linux handle GitHub's permanent
repository-transfer redirect for the same signed release asset. The token is
retained only for a first 301/308 hop from the named GitHub API asset to the
same asset under its numeric repository ID, and is removed before the release
storage host. Nested private artifacts accept that exact canonical numeric
repository URL only when the hosted credential reports the matching repository
ID. This repairs transferred-repository packages such as I Have ADHD and the
GPT x Codex launcher without broadening credentials to another asset host.

AI Trader's Windows native UI resolves each exchange field's associated label before
relabeling it. This prevents repeated DOM mutations from keeping the Windows
login screen on Loading. Account login and trading remain separate setup steps.

Agents can manage the Store through six first-party `cortex` MCP tools:
`appstore_list`, `appstore_status`, `appstore_install`, `appstore_update`,
`appstore_uninstall`, and `appstore_repair`. Discovery returns exact app IDs,
installation state and each product's supported actions. Mutations require an
active host-authorized turn and a one-shot approval, including Full mode, then
use the same entitlement checks and installers as the Store. A returned
operation ID means queued, not installed; status distinguishes approval pending,
running, succeeded, failed, and unknown. Update and repair retain their actual
action; update requires an installed receipt both before approval and when the
installer is admitted. An unsupported update is never replaced with install.

Manifest and legacy script apps use the existing lifecycle route. Flag add-ons
support install/uninstall; Builder also prepares or repairs its source workspace.
AI Trader install/uninstall reuse its native disclosures and cleanup; updating
that bundled app is part of updating Cortex, not a separate app action. Install
does not enable unrelated automation, select newly installed tools in an already
running provider, or restart Cortex. Call Assistant's restart requirement is
reported to the user. Uninstall retains each product's existing data policy,
which may delete managed data. Lost or malformed responses remain unverified and block an
automatic duplicate mutation. MCP results exclude installer logs, credentials,
private filesystem paths and service tokens.

The same entitlement also gates the whole app: `CortexAccessGate` (mounted in
`ModalsContainer`) shows a non-dismissible "Unlock your Cortex." overlay: a lock
mark, headline and two side-by-side plan cards (stacked below 680 px) — **Cortex
Pass** ("For everyone", $9/month, 7-day free trial CTA) and **Builder Pass**
("For creators", $99/month, "Become a Builder" CTA, "Best value" badge; it
includes Cortex Pass) — each card has its own compact Restore purchase link that looks for that plan's pass only (Builder's requires a Builder license) — then a "Secure checkout · Cancel anytime" footer. The App Store itself (install/open, its "Pro" status) needs the **Builder Pass**; a Cortex Pass only opens Cortex. Buying, checking and restoring it use the shared checkout dialog, and a successful purchase or check shows a congratulation popup. The server folds both into
`getAppStoreSubscriptionStatus`: an active Builder Pass counts as Cortex access
everywhere that status is read (the gate, App Store install/open, private app
source download, which then sends the Builder key with `productType: "builder"`).
Checkout runs **inside a dialog of its own** (`PassCheckoutDialog`: an embedded
`InternalBrowser` on a separate browser workspace, not the app's browser pane, so
the app behind it is never usable for free): Cortex Pass via
`/api/appstore/subscription` receipt redemption, Builder Pass via
`/api/builder/pass` `{action:"checkout"|"receipt"}` (the pass route works before
Cortex Builder is installed), Restore via the purchase-restore capture. There is
no license-key entry: a purchase is redeemed from its receipt. The access gate and
every Builder Pass entry use that one dialog. The overlay re-checks on focus, every
five minutes and when a pass changes, and fails open (no overlay) when the service
is unreachable or checkout is not configured. Builder Pass is a separate Whop
product (hosted `BUILDER_PASS_PRODUCT_ID`/`_ROUTE`, optional `BUILDER_PASS_PLAN_ID`).
Its entries: the project bar's **Activate Pass** (opens the checkout dialog through
`BuilderPassHost`) and opening Cortex Builder, which needs an active pass —
`openBuilderWithPass` shows a "Builder Pass required" offer instead when the service
says there is none (an unreachable service lets the studio open). Inside Cortex
Builder itself nothing is locked or labelled; publishing is still refused
server-side without a pass. Redeeming a Builder Pass receipt also stops a Cortex Pass this Mac holds from
renewing (`stopCortexPassRenewalForBuilderPass` → hosted `cancel_cortex_renewal`, which
calls Whop `POST /memberships/{id}/cancel` with `cancel_at_period_end: true`): access
on the Cortex Pass runs to the end of the period already paid, nothing is refunded,
and a failure here never undoes the purchase. The hosted action refuses unless the
Builder key is an active Builder Pass membership, the Cortex key a Cortex Pass
membership, and (when Whop names the member on both) they are the same person. The
hosted Whop API key needs the `membership:cancel` (or `member:manage`) scope.
Keys are verified by `POST /api/builder-pass` against
the membership; they are case-sensitive Whop license ids.

**Settings › License** (`components/settings/license/`) lists the Cortex Pass / W3I Access and the Builder Pass / W3I Builder Pass with status, masked key and a confirmed **Remove** (local only, no Whop cancellation), plus one **Add a license key** box. A key is offered to the Cortex Pass, then the Builder Pass (`redeemPassLicense`), so the user never picks the right field; an expired or canceled membership is reported as inactive, never as success. The same `LicenseKeyForm` is on the access gate ("Have a license key? Enter it") and, as a fallback strip, inside the Restore purchase dialog. While a restore waits, the renderer re-reads the Whop page every 2.5 s and the native capture scrolls the license panel to load more rows. Every gate re-reads through `BUILDER_PASS_CHANGED_EVENT`/`PASS_REMOVED_EVENT`.

Every App Store drawer open performs a fresh hosted check of the saved Whop
software license before cached active state is shown or reused by a renderer
Install/Open action. A rejected, inactive, expired, or wrong-product key locks
the Store and surfaces the hosted reason; a temporarily unavailable check also
stays locked rather than letting the renderer cache grant access. Purchase
receipt redemption and browser-based purchase recovery both save the license
only through the local backend, and the next Store open revalidates that saved
key.

Opening an Internal Browser page from the App Store closes the drawer as
navigation starts. Slow or timed-out navigation therefore cannot leave the
Store overlay covering the webview.

Manifest API 1.4 adds an optional before-removal cleanup step for apps that
install native files outside their app root. Uninstall and replacement await
cleanup; failures retain files/receipts and report an error instead of claiming
success. Native skill caches are invalidated after lifecycle operations.
The `cortex-app-impeccable` wrapper is published as v0.1.0 in the signed hosted
registry and requires App API 1.4 (older clients reject it). It fetches pinned
upstream source, builds and stages the original
Claude/Codex package, and installs skills/agents with ownership receipts. It
contributes no custom MCP/catalog and does not enable project hooks. Independent
project hook/live setup is not owned by that receipt.

Manifest apps declaring `llm:invoke` can use Cortex's configured provider
through the App API 1.4 AG-UI host bridge without their own LLM API keys.
Claude, Codex, Grok, Muse and Antigravity have isolated app-inference adapters;
Local and Kimi fail explicitly. Installed HTML miniapps call the exact same
gateway through their Electron IPC adapter. Their managed MCP services start before a Cortex turn, so
the user need not open an app first. App tools still enforce their own data,
account and action requirements.

Manifest apps may also declare App API 1.9 local models. Required declarations
are verified and shared from the machine-wide Hugging Face, Ollama or
Cortex-owned loose-model stores before the app starts; optional declarations
can be ensured later through the app's permission-scoped private host socket.
Both kinds become ledger usage claims only after the install qualifies, so an
optional model already on disk is not mislabeled unclaimed. Apps receive store
pointers and can lease the shared loopback Ollama, but cannot request arbitrary
download URLs. Removing or updating an app only reconciles its model ledger
claims and leases—model files remain until the user confirms a delete in the
Models panel.

Manifest API 1.9 adds `browser:background` for read-only App Store MCPs that
need Cortex's signed-in Internal Browser session without controlling the user's
visible tab. The app receives only the ordinary host socket method
`browser.background`; Cortex owns an app/session-keyed hidden page and returns
bounded page text and links for `navigate` or `read`. Cookies, raw headers,
debugger access and the Electron bridge URL never enter the app process.
`release` closes one app page, and uninstall/update releases every page owned by
that app while preserving shared browser cookies and user tabs. The permission
does not authorize clicks, form submission, arbitrary JavaScript or challenge
bypass.

API 1.10 separately grants `browser:interact` to apps that need to open a public
disclosure button on their own background page. The host checks the exact URL
and button label, rejects ambiguous/disabled/form buttons, and returns a fresh
document without focusing the user tab. Existing read-only grants cannot click.

API 1.11 adds the site bridge (`browser:site-bridge`) for apps that must act
inside a site the user is already signed into. The app declares one HTTPS origin
and one page script shipped in its signed package; Cortex runs only that script
in the user's own Internal Browser tab for that origin, which stays visible, and
the app can pass only an operation name and JSON arguments. The store card shows
the permission before install. The W3I-only fomo add-on provides trading and
thesis research on fomo.family.

Cortex Design 0.1.1 is an external, app-owned native design studio in
[thisiscortex/cortex-design](https://github.com/thisiscortex/cortex-design).
It uses the existing manifest window and AG-UI bridge for complete HTML/CSS
pages, exact-component alternatives with toggle previews, sidebar chat,
local revisions/undo, static source redraw, export and MCP. The English UI
shows app execution activity; model/reasoning selection and provider thinking
are not exposed by this bridge. Its runtime and verification belong entirely
to the app repository. The hosted listing/download is prepared in thisiscortex
and remains pending the maintainer's registry signature; local install and
live inference evidence do not imply production availability.

