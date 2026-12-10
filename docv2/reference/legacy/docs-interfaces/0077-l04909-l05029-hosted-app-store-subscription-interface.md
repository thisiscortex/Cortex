### Hosted App Store subscription interface

`GET https://www.thisiscortex.com/api/appstore/registry/v1` is the public,
cacheable signed install-authority index. It accepts no parameters or
credentials. The `thisiscortex` repository stores both the reviewed unsigned
release pins and signed deployment JSON; Cortex desktop verifies the Ed25519
signature, archive/manifest hashes, byte count, redirect allowlist, identity,
and API compatibility locally. Hosted listing metadata does not grant install
authority.

An entry may additionally carry `archive.authorization`
(`{ "scheme": "github-source-token", "appId": "<app id>" }`) when its release
assets live in a private repository. Cortex then calls
`POST https://www.thisiscortex.com/api/github/source-token` with the stored
Whop license and that app id, and sends the returned read-only installation
token as a bearer credential on the archive request alone. The hosted service
maps app id to repository from its own listing data (`repository_id`), so the
desktop app never names a repository and never holds a long-lived GitHub
credential. Cortex permits one first-hop 301/308 repository-transfer redirect
from the signed GitHub release asset URL to the same HTTPS API origin's numeric
repository URL for the identical asset ID, with no query. Every desktop
platform applies this one-hop exception. All other redirects drop the header,
including the object-store hop. A nested artifact may use that numeric asset
URL only when its repository ID matches the repository ID returned by the
hosted credential.

The local `/api/appstore/subscription` route proxies to the external hosted
boundary below. `licenseId` is the Whop membership's software license key,
stored only by the local backend and never returned to the renderer. Every Store
drawer mount calls local `GET ...?refresh=1`; renderer-cached active state is not
shown or accepted by renderer actions before that request settles.

`POST /api/appstore/subscription` action `license` is the purchase-recovery
boundary. It accepts one license-key candidate, supplies `productType` from the
active product profile rather than renderer input, calls hosted `status`, and
persists the candidate only after the returned public status validates. It
accepts no account id, membership id, hosted origin, selector, URL, or filesystem
path. A failed or wrong-product candidate leaves any existing saved key intact.

```text
POST https://www.thisiscortex.com/api/appstore/subscription
content-type: application/json

{ "action": "checkout", "productType": "cortex" | "w3i" }
{ "action": "receipt", "receiptId": "pay_...", "productType": "cortex" | "w3i" }
{ "action": "status", "licenseId": "<Whop software license key>", "productType": "cortex" | "w3i" }
```

Renderer-only `start-whop-purchase-restore` accepts exactly
`{ action, productId: "cortex" | "w3i" }`. Electron reads its existing Browser
partition's live root-scoped secure/HttpOnly access and UID cookies and opens
Whop sign-in if required. Cookie events and one-second polling hand off to the
license target once both cookies are ready. No cookie/token/identity value is
returned; start immediately acknowledges its minted cancellable scope while
cookie reads/navigation continue. Snapshots carry only optional
`whopPurchaseRestore: { id, pageId,
phase, error? }`, with phase `checking-session`, `waiting-for-login`,
`opening-license`, `license-ready`, `cancelled` or `failed`. Renderer-only
`cancel-whop-purchase-restore` accepts `{ action, restoreId }`; stale ids cannot
cancel another attempt. Both reject extra fields and require desktop Electron
(HTTP 409 without a native bridge); they are not agent actions. A 15-minute
timeout, page destruction/unrelated navigation, Stop/data-clear and shutdown
release watchers. Authentication readiness never grants App Store access.

After preflight, the desktop recovery command opens the active product's fixed Software-app
experience. Cortex opens whop.com's host page (`/cortex-b811/<experience>/app/`) and reads the
license from Whop's framed `https://software.apps.whop.com/<experience>/app` document, which
404s when opened directly; W3I still opens Whop's `/core/app/launch/` endpoint with its redirect
pinned to that experience. Electron action
`capture-whop-license` accepts only the active `cortex` or `w3i` id and previously
rejected candidates. Capture runs only on that product's exact final experience path, uses
fixed product labels/selectors, and may perform a native pointer click on an
allowlisted Reveal/Copy control.
It returns at most 16 license-shaped candidates; it exposes no arbitrary URL,
selector, page-eval, cookie, storage, or general clipboard-read capability. The
renderer immediately submits candidates to the local `license` action and keeps
rejected values out of later scans. Browser snapshots for the active recovery
flow are not attached to chat context; Whop sign-in and the fixed license page
remain excluded after cancellation or timeout too. Capture waits for the same
owned scope to reach `license-ready`.

`checkout` returns a `purchaseUrl` whose configured redirect is the hosted
checkout-complete page. `receipt` resolves payment → membership → license key
and returns the key only across the hosted-to-local-backend boundary; the local
route persists it mode `0600` and forwards only public status to the renderer.
`status` returns `{ ok: true, status: { subscribed, status, expiresAt,
cancelAtPeriodEnd, manageUrl, checkedAt, ... } }`. The hosted deployment owns
Whop credentials and plan selection; desktop callers cannot supply either.
For Cortex, `status` and receipt membership validation resolve the configured
product/company without requiring a currently purchasable plan; plan discovery
belongs only to `checkout`. A hosted `invalid_license_id` or
`membership_product_mismatch` response is a definitive inactive verdict that
replaces the local process cache rather than being treated as a transient
service outage.
The local client independently treats a present invalid or elapsed `expiresAt`
as inactive before returning/caching the public status or authorizing an action.

For Cortex Builder source access, the local server calls a second hosted
server-to-server boundary with that same saved Whop license:

```text
POST https://www.thisiscortex.com/api/github/source-token
content-type: application/json

{ "licenseId": "<Whop software license key>", "app_id": "cortex-builder" }
```

Only an active hosted subscription receives
`{ ok: true, credential: { token, expiresAt, repositoryId, permissions:
{ contents: "read" } } }`. Both success and error responses use
`Cache-Control: private, no-store`; callers cannot supply a repository,
installation, permission, or token lifetime. The hosted service resolves
`app_id` through its server-owned `data/listings.json` repository mapping; it
does not accept a repository ID from Cortex. The local App Store/renderer API
never forwards this response.

Callbot is deliberately absent from this source-token interface. Its App Store
install child receives only Cortex-selected distribution repository/tag,
expected app/bundle identity, qualification policy, and Cortex's packaged
JavaScript runtime path; it receives no GitHub token or source repository URL.

