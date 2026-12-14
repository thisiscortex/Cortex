# Adding a new App Store app

## Response-style add-ons (API 1.6)

An add-on may declare one `surfaces.responseStyles` item with `{id, title,
entry, activation:"installed"}` and `cortexApiRange: ">=1.6 <2"`. `entry` is a
bounded regular file in the package and is provider instruction content, so do
not also expose it as a skill. A first successful installation selects the
declared style; updates preserve the user's selection.

## File preview surfaces (API 1.8)

An app may declare one `surfaces.filePreview` —
`{title, service, openPath, extensions}` — with `cortexApiRange: ">=1.8 <2"`
and the `files:preview` permission, and Cortex will offer an **Open preview**
chip on transcript paths whose extension it claims. Six rules, all of which the
validator or the route enforces:

1. **The path you receive is already canonicalised and containment-checked. Do
   not re-resolve it.** Cortex has resolved symlinks, confirmed a regular file
   inside the home or temporary directory, and re-checked the extension on the
   canonical path. Re-resolving it in your own service can only weaken that;
   treat the string as final and open it.
2. **Answer `{openUrl}` fast, and on loopback.** The budget is 10 seconds, and
   the job is to mint a URL, not to finish rendering — the document streams into
   the window afterwards. The URL must be literal `127.0.0.1` on the port Cortex
   assigned your declared service; `localhost` is refused as `unsafe_open_url`,
   and any other port as `unsafe_preview_origin`.
3. **Every document must be addressable by URL.** Cortex may navigate the
   window it already opened to a new `openUrl`, so a page that renders "whatever
   the current document is" will show the wrong file. Put the document handle in
   the path.
4. **Reserved extensions cannot be claimed.** `.html`/`.htm` and the inline
   image and video formats are rendered by Cortex itself; claiming one is a
   manifest error, not a silent no-op.
5. **Extensions are lowercase, dot-prefixed, deduplicated, and at most 16.**
   `"docx"` and `".DOCX"` are both refused rather than normalised: what the
   manifest says must be what is matched.
6. **There is no app-facing API for this.** No host-bridge method opens a
   preview, and no bound IPC channel does either. Your app is told about a
   document; it cannot ask to be.

Keep a plain `surfaces.window` alongside it if you want the store card's Open
button to do something — the file-preview surface never becomes that button.

## Shared local models (API 1.9)

An app that uses local weights may declare `models` and request the smallest
matching permission. Every declaration is a pin and an allowlist entry: the
app later passes only `modelId` to the host, never a URL, repository, hash, or
destination path.

```jsonc
{
  "cortexApiRange": ">=1.9 <2",
  "models": [{
    "id": "whisper-large",          // app-local lowercase handle
    "store": "hf",
    "repo": "openai/whisper",
    "revision": "<40-character commit SHA>",
    "files": ["config.json", "model.safetensors"],
    "sizeBytes": 1550000000,
    "required": true                 // ensure before app services start
  }],
  "permissions": ["models:ensure", "models:ollama"]
}
```

`store:"ollama"` declares `{id,store,name,sizeBytes,required}`. Loose
`gguf`, `ggml`, and `whisper-pt` declarations instead pin
`{url,fileName,sha256}`; their URL hosts and extensions are allowlisted by
Cortex. A model is shared by its canonical store key, not the app-local id.
The host SDK exposes `host.models.ensure(id)`, `host.models.status(id)`, and,
with `models:ollama`, `host.ollama.lease()`/`release(leaseId)`. Required model
downloads happen before startup, but every required or optional declaration is
registered as this app's usage claim after the install qualifies. Uninstall
never removes shared weights automatically.

The stack environment includes `CORTEX_MODELS_HF_HUB_CACHE`,
`CORTEX_MODELS_OLLAMA_DIR`, `CORTEX_MODELS_GGUF_DIR`, `CORTEX_MODELS_GGML_DIR`, and
`CORTEX_OLLAMA_BASE_URL`. They are pointers, not credentials. Do not redirect
`HOME` or create a private model root; map the relevant pointer into your
runtime only when that runtime needs it. Direct writes to the shared Ollama
directory are reserved for an explicit, user-confirmed migration from a legacy
private app store; the migration must refuse collisions rather than overwrite
another consumer's files.

This is the checklist an agent (or engineer) follows to add a **new** product to
the Cortex App Store, and the release flow that ships updates to it afterward.
It documents the pattern GitNexus was migrated onto (`f08329e` and the four
commits before it) and that OpenBot already follows. **Do not add a new
product the old way** — see "Two systems" below.

For a worked example taken end to end — with the failures that actually fire and
the verification rungs that catch each one — see
[`NEW_APP_WALKTHROUGH.md`](NEW_APP_WALKTHROUGH.md). For the store icon every app
needs before it is published, see [`NEW_APP_ICON.md`](NEW_APP_ICON.md).

## Shared native libraries: do not vendor torch (host-provided uv cache)

Several apps need the same heavy wheels (`torch`, `numpy`, `scipy`, `mlx`,
`llvmlite`). Cortex keeps ONE copy on disk, so a new app must not ship its own:

- **Python apps use uv, and take the host environment as given.** The stack
  environment already sets `UV_CACHE_DIR=<data>/shared-libs/uv-cache` and
  `UV_LINK_MODE=hardlink`; `uv sync` / `uv pip install` then hardlink each wheel
  file from the one cache into your venv. Do not set your own `UV_CACHE_DIR`,
  `UV_LINK_MODE=copy`, `--no-cache` or `--link-mode copy`, and do not vendor a
  prebuilt venv or wheelhouse inside your release archive.
- **Pin versions that already exist when you can.** Sharing is by sha256 of the
  bytes, so the same `torch==` as another app costs nothing and a different one
  costs a second copy. Check `node scripts/audit-shared-libs.mjs` for the
  versions on a machine before choosing a pin.
- **Weights go through `models[]` (the HF hub cache),** never into your app tree.
- **Never write to an installed library in place** (`open(path, 'r+b')`,
  patching a `.so`/`.dylib`). Installed libs may be hardlinked and read-only;
  an in-place write would change every app that shares the file. Replace by
  writing a new file and renaming (pip and uv already do).
- **Do not rely on the path of a native lib staying one inode.** Cortex may
  later swap a byte-identical copy for a hardlink (atomic rename; running
  processes are unaffected, signatures stay valid).
- Signed third-party bundles (`*.app`) are never rewritten or re-signed.

Verify with `bun run verify:shared-libs`; see `DATA_AND_STATE.md` (shared-libs row).

## Two systems — use the new one

Cortex currently carries two, unrelated ways a product can exist. Only one of
them is for new work:

| | Legacy catalog | Manifest-driven App Store (use this) |
|---|---|---|
| Declared in | `lib/appstore.ts` (`StoreProduct`, `installer: 'script'`) | its own `cortex-app.json`, discovered by `lib/appstore/registry.ts` |
| Install/runtime code lives in | Cortex core (`lib/<product>-*.ts`, bespoke `app/api/appstore/<product>-*` routes) | the product's own repo |
| Examples | Postiz, Call Assistant, Crucix | GitNexus (`cortex-app-gitnexus`), OpenBot |
| Status | Being migrated off, one product at a time | The only path for new products |

If you're building something new, it is a manifest-driven app, full stop. The
legacy path exists only because older products haven't been migrated yet —
see `docs/ARCHITECTURE.md` for what that migration involves for a given
product; it is materially more work than building new on the manifest system.

## Repo layout

A manifest app is its own git repo (sibling to Cortex core), pinned by Cortex
core's registry the same way an npm dependency is pinned. Mirror
`cortex-app-gitnexus`'s shape:

```
cortex-app.json          # the manifest — see schema below
control/server.mjs       # optional: an HTTP service Cortex spawns/manages
mcp/server.mjs           # optional: a stdio MCP server Cortex spawns per session
cortex/adapter.mjs        # optional: one-shot install-time hook
settings/index.html      # optional: settings page served by a managed service
package.json             # depends on @cortex/app-sdk if it talks to the host
scripts/
  bump-version.mjs
  build-release.mjs      # -> dist/<id>-<version>.tar.gz + .release.json + .release-notes.md
  publish-release.mjs    # tags, rebuilds, gh release upload
  release-notes.mjs
  cortex-core.mjs        # locates the Cortex checkout the harness imports
  verify-appstore.ts     # the install ladder — see step 6
  verify-session.ts      # optional: a real turn against the installed app
```

None of `control/`, `mcp/`, `cortex/adapter.mjs`, or `settings/` are required —
include only the surfaces your app actually needs (see `surfaces` below). A
pure background service with no UI and no agent tools needs none of them
beyond `run.managed.services`.

## `cortex-app.json` schema (validated by `lib/appstore/manifest.ts`)

```jsonc
{
  "schemaVersion": 1,
  "id": "yourapp",                 // lowercase, matches [a-z0-9-]+
  "name": "Your App",
  "kind": "app",                    // or "addon"
  "version": "0.1.0",               // MUST match package.json's version
  "cortexApiRange": ">=1.17 <2",    // Cortex API range you were built against; 1.17 is required below by portAllocation: "host"

  "install": {
    "strategy": "npm-pin",          // npm-pin | git-pin | artifact | docker-compose | bundled | package-only
    "preflight": ["node>=22", "npm"], // or ["docker", "git"], ["bun"], ["python>=3"]
    // npm-pin:
    "npm": { "package": "yourapp", "version": "1.2.3", "bin": "yourapp", "env": {} },
    // git-pin (no block of its own — `sources` IS the configuration):
    // "sources": [{ "id": "app", "kind": "git", "repo": "https://...", "commit": "<full sha>", "into": "vendor" }],
    // artifact:
    // "artifact": { "descriptorRef": "runtime-descriptor.json" },
    // bundled (API 1.4; runtime already inside the signed package archive):
    // "bundled": { "expectedInstalledPaths": ["control/server.mjs", "web/index.html"] },
    // docker-compose:
    // "compose": { "file": "deploy/compose.yaml" },
    // "sources": [{ "id": "upstream", "kind": "git", "repo": "...", "commit": "<full sha>", "into": "upstream" }],
    "adapter": "cortex/adapter.mjs" // optional one-shot post-install hook (see below)
  },

  "run": {
    "managed": {
      "services": [
        {
          "id": "control",
          "healthPath": "/health",
          "portRange": [4768, 4788],
          "portAllocation": "host",
          "portEnv": "YOURAPP_CONTROL_PORT",
          "start": { "cmd": "node", "args": ["control/server.mjs"] }
        }
      ]
    }
  },

  "surfaces": {
    "mcp": [{
      "name": "yourapp", "transport": "stdio", "cmd": "node", "args": ["mcp/server.mjs"],
      "activation": "installed", // API 1.18: installed | session
      "providers": [],            // empty = all seven local engines
      "startupTimeoutSec": 30, "toolTimeoutSec": 450
    }],
    "window": { "title": "Your App", "service": "control", "openPath": "/api/open" },
    "settings": { "entry": "settings/index.html", "title": "Your App Settings", "service": "control" },
    "skills": []
  },

  "subscriptions": { "events": ["turn.completed"] },
  "permissions": ["settings:read", "events:read", "dialogs:pick-directory"]
}
```

Field notes:

- **`portAllocation: "host"`** requires API 1.17 and places all managed
  services in a stable 16-port block owned by the active product and by
  local-checkout versus registry mode. `portRange` remains required as the
  manifest-declared fallback; read only `portEnv` and never hard-code either
  range in the app. Omitting `portAllocation` preserves the absolute-range
  contract for release tracks that still support older hosts.
- **`lifecycle.beforeRemove`** is an optional relative Node script, requiring
  `cortexApiRange: ">=1.4 <2"`. Core executes the installed version's hook before
  uninstall or replacement, with a 30-second timeout and app-path/reason env only.
  Nonzero exit, timeout or a missing/linked script preserves the app root for retry.
  Apps that install outside their root must record ownership and remove those
  resources here; removing the app directory alone is insufficient. Ship core
  API 1.4 support before publishing a package that requires it.

- **`surfaces` is the only place your app becomes visible.** All four keys
  (`mcp`, `window`, `settings`, `skills`) are optional except that `settings`
  must be present or explicitly `false`. Only declare what you need — an app
  with no `mcp` entry simply contributes no tools (`lib/appstore/engine/mcp.ts`
  skips it silently); an app with no `window` needs `run.standalone` instead.
- **`surfaces.mcp` ignores `cmd`.** `installedAppMcpSpecs()`
  (`lib/appstore/engine/mcp.ts`) always spawns Cortex's own `findNodeBin()` with
  `args[0]` resolved inside the install, and silently drops a server whose path
  is missing. So `args[0]` must be a Node file your package ships — never a
  `node_modules/.bin` name. Wrapping an upstream binary means shipping a shim.
- **Your MCP server must accept `_meta`.** Codex sends `params._meta` (for
  example `progressToken`) on `initialize`, `tools/list` and `tools/call`, as MCP
  2025-06-18 allows on every request. A server that validates params strictly and
  answers `-32602 Invalid params` to a `_meta` key shows no tools in Codex while
  working in Claude. Ignore `_`-prefixed keys (or use the official SDK) and keep
  stdin open until you have answered. `bun run verify:appstore-registry-mcp`
  reproduces the Codex handshake against every installed app.
- **Declare your MCP surface honestly.** An app with no MCP says so with
  `"mcp": "none"` instead of silently omitting it; an app with MCP may list
  `"mcp": { "expectedTools": [...] }` (or `expectedTools` on a `surfaces.mcp`
  entry) so the registry probe fails when the real `tools/list` drifts from the
  manifest. `--require-none-declaration` makes the probe fail on an app that does
  neither.
  **This build's manifest validator does not accept either form yet**: a
  `surfaces.mcp` entry with `expectedTools` is refused as
  `manifest_unknown_property` (found shipping Gmail Auto-Reply, 2026-11-20).
  Until it does, assert the exact `tools/list` in your own harness.
- **Keep your `status` tool read-only.** A health/`status` call must not install,
  start, download or create a job; the probe and the Store may call it at any time.
- **An app MCP receives every host-allocated managed-service port.** Cortex
  projects the installed receipt's service id through that service's declared
  `portEnv` into the MCP child. Read that variable and connect only to literal
  loopback; never rediscover a port, accept one from tool input, or hard-code
  the manifest fallback range.
- **Large or sensitive MCP catalogs should use API 1.18 session activation.**
  Declare `cortexApiRange:">=1.18 <2"` and `activation:"session"`; Cortex then
  attaches the server only when the exact local session opted in. Optional
  `providers` is a deduplicated subset of canonical `EngineKind`; an empty list
  means all seven. Startup/tool timeouts are integer seconds from 1 through
  3600 and are emitted only by provider transports that support them. Existing
  manifests omit these fields and keep installed/all-provider behavior.
- **`surfaces.skills`** paths are also relative to the install, so a guide inside
  a `git-pin` checkout is addressed through it (`upstream/skills/x/SKILL.md`).
  A bundled Cortex guide wins a name collision, and app guides appear in the
  always-injected index as names only.
- **A guide you write yourself is split on `## Always` / `## Details`, and
  everything else is dropped.** `splitSections`
  (`lib/cortex-skills/registry.ts`) serves those two sections and only those:
  an intro above the first heading, a `## Never`, a `## Examples` — all silently
  discarded, while the guide still lists in the index and still looks fine on
  disk. The escape hatch is all-or-nothing: a guide with NEITHER heading is
  served whole, which is what keeps an unmodified upstream `SKILL.md` working.
  So either use the convention properly (put your prohibitions and tables
  *inside* those two sections, `###` subheadings are safe) or use none of it.
  Assert one line from each section in your harness — `renderCortexSkillBody`
  returning a body is not evidence it returned the whole body.
- **`surfaces.skills` is a guide surface, not a complete skill-package loader.**
  It returns one Markdown body and does not resolve adjacent scripts, references,
  or assets for the model. A larger or resource-rich catalog should declare one
  small router guide plus one read-only MCP with bounded search/load/resource
  tools. This also avoids the 16-guide manifest limit and the shared app-name
  index budget.
- **`surfaces.window`** is one of `{ route, title }` (a route Cortex itself
  renders), `{ service, openPath, title }` (POST `openPath` on the named
  service, which must answer `{ openUrl }` — this is the GitNexus pattern), or
  `{ service, launchPath, title }` (API 1.7, `cortexApiRange: ">=1.7 <2"`).
  Exactly one form.
- **An `openPath` that needs Docker reports it with a code.** The window is
  locked to the `openUrl` origin, so a loading page cannot hand over to a
  container's own port: wait for the stack inside the request (the surface
  route allows 30 s; start Docker Desktop yourself if you can), and when it is
  not up answer non-2xx with `{ error, code }`, `code` being `docker_missing`
  or `docker_not_running` (stopped, or launched and still starting). Cortex
  replaces those with its own Docker wording, so the Store card offers Install
  Docker or starts a stopped Docker itself and, once Docker answers, opens the app again rather than
  updating it. Any other `code` keeps your `error` text. 37Studio is the
  reference (`control/server.mjs`, `scripts/verify-docker-open.mjs`).
- **Wrapping a native app? Use `launchPath`, not a status page.** An
  `openPath` app always gets a Cortex window, so a wrapped macOS app ends up
  with a second window in front of its own. With `launchPath`, Open POSTs it
  (start or focus the app, answer at once) and then GETs it every second until
  `state` is `ready` or `failed`. Answer
  `{ state: "starting"|"ready"|"failed", message, log?: string[], expectedSeconds? }`
  quickly; keep the slow part (a cold start) behind the poll, since each
  request has a 10s budget. `message` is the card's phase label, `log` its
  log, `expectedSeconds` paces the progress bar. Voicebox is the reference.
- **Native apps that should sleep until Open** may set
  `run.managed.services[].activation: "on-demand"` on the service backing
  `surfaces.window.launchPath` (App API 1.13). Cortex records its port at install
  but starts and health-checks the service only on Open. Use
  `cortexApiRange: ">=1.13 <2"`; the default remains eager for existing apps.
  A service used by another surface cannot opt into this policy yet.
- **`install.compose.images`** (digest-pinned Docker images) is accepted by
  the schema but **not yet implemented** by the engine —
  `lib/appstore/engine/strategy-docker.ts` currently throws
  `strategy_digest_pinning_unimplemented` if you set it. Until that lands, a
  `docker-compose` app must pin its origin via `install.sources` (a git commit
  pin) instead, or build its own image from a pinned source rather than
  pulling a pre-built one by digest.
- **`cortexApiRange` gates the install; `minCortexApi` on the listing gates the
  CARD.** They are the same fact stated twice, deliberately. The manifest range
  is the authority and is enforced by `resolveRegistryPackage`
  (`lib/appstore/registry.ts`) — but only *after* signature verify, token mint,
  download and extraction, so on a Cortex that is too old the user pays for the
  archive and then gets `registry_package_incompatible`. Putting
  `"minCortexApi": "1.3"` (bare `MAJOR.MINOR`, matching your range's floor) on
  the app's entry in `thisiscortex/data/listings.json` lets the store card say
  **"Requires a newer W3I"** in place of Install, before any of that. This
  message uses the active product name (Cortex on `main`); the shared
  `minCortexApi` and `cortexApiRange` contract names stay unchanged.

  It is unsigned listing data, so it may only ever make the store more cautious,
  never less: a build that does not satisfy it still refuses at resolve time,
  and a malformed value is ignored rather than hiding a working app. Add it to
  the listing when you publish — it needs no registry re-sign and no version
  bump — and keep it in step with `cortexApiRange` when you bump either.

  Two things it does not do. It cannot help builds older than the one that
  introduced the field, which do not read it — for those, `"status":
  "coming_soon"` on the listing is the only lever that hides the Install
  affordance. `coming_soon` never hides an INSTALLED app's card actions, and a
  development build whose `/update` route reports `localSource` (the engine is
  on and `CORTEX_APP_SOURCE_<ID>` points at a checkout — `.env.local` works for
  `bun run electron:dev`) shows Install anyway, so an app can be exercised
  through the real Store card before its public listing opens. And an app already installed keeps its Uninstall regardless: a
  host that moved under an installed app is a reason to let someone remove it,
  not to trap it.

- **`subscriptions.events`** only has one event type today: `turn.completed`
  (`lib/appstore/manifest.ts`'s `APP_EVENTS`). If your app doesn't need to
  react to agent turns, omit `subscriptions` and the `events:read` permission.
- **The App Surface Controller window is a locked-down, single-origin
  `BrowserWindow`** (`electron/app-surface-main.js`) — no `<webview>`, no
  cookie/session API exposed to your app, cross-origin navigation and popups
  are denied. It's fine for a normal web UI your service serves at one origin.
  It is **not** a fit for a flow that needs a persistent signed-in browser
  session (e.g. driving OAuth against a third-party site) — there is no
  generic primitive for that today.

### Trusted native apps that need an extension wallet

Dedicated, reviewed Electron product controllers can reuse
`electron/wallet-backed-app-main.js` instead of rebuilding provider readiness,
persistent-partition validation, and approval-popup sender checks. Supply an
explicit wallet-host adapter (the built-in MetaMask adapter wraps the internal
browser owner), while keeping the app's IPC channels, preload surface,
BrowserWindow, runtime origin, and transaction logic product-scoped. This is
not a manifest permission and does not make wallet authority available to a
normal App Surface Controller window or MCP process.

For MetaMask, the normal adaptation is one factory call:

```js
const walletConnection = createMetaMaskBackedAppConnection({
  appName: 'Your App',
  errorCodePrefix: 'YOUR_APP',
  internalBrowser,
  dialog,
  getOwnerWindow,
});
```

Call `await walletConnection.ensureReady()` before creating the product window,
use `walletConnection.partition()` as its Chromium partition, and route the
product's fixed popup-only IPC handler to
`walletConnection.openApproval({ event, productWindow })`. The helper derives
stable product-scoped partition, unavailable-provider, and forbidden-popup
error codes from `errorCodePrefix`; the app still owns the channel name and
sender window.

## Talking to the Cortex host: `@cortex/app-sdk`

Add `"@cortex/app-sdk": "github:thisiscortex/cortex-app-sdk#9b2314c287133b15cd14991b51049541cf0a74a7"` (or
whatever the current pinned tag is) to `package.json` if your `control/` or
`mcp/` process needs to call back into Cortex. Two entry points:

- **Process-side** (`connectHost()` from the package root) — used from
  `control/server.mjs`/`mcp/server.mjs`. Talks over a Unix socket
  (`CORTEX_HOST_ENDPOINT` + `CORTEX_HOST_TOKEN` env vars, set by the engine
  when it spawns your process). Gives you `settings.{get,has,list,set}`,
  `llm.complete`, `session.startTurn`, `approvals.request`, `events.next`,
  `program.status`, `notify`, and a `call()` escape hatch.
  `session.startTurn` works from App API 1.12 and only with a
  `CORTEX_APP_SESSION_BINDING` your MCP received in the session to resume (see
  `docs/INTERFACES.md`, App API 1.12). `notify({binding, title, body?})` works
  from App API 1.13: it shows a Cortex notification that opens the bound
  session; older builds answer `host_function_unavailable`.
- **Browser-side** (`@cortex/app-sdk/browser`) — used from your
  `window`/`settings` HTML page, loaded via `globalThis.cortexAppHost` (set
  by `electron/app-surface-preload.js`). Today this only gives you
  `dialogs.pickDirectory()` — nothing else is exposed to the renderer.

Every host call is gated by the `permissions` array in your manifest;
requesting a capability you don't declare there fails closed.

### Cortex-provided inference (App API 1.4)

An app that needs an LLM should declare `llm:invoke` and target
`cortexApiRange: ">=1.4 <2"`. SDK 0.3.0 adds the process-only
`@cortex/app-sdk/ag-ui` entrypoint (`connectAgUi()`), using the existing
per-app private socket/token. It accepts AG-UI text/tool history and returns
text or application-tool requests; the app owns execution and readback.
The host selects Cortex's default provider/model/reasoning, with isolated
Claude/Codex/Grok/Muse/Antigravity adapters. Local and Kimi fail explicitly. No provider key,
browser tool, shell or host MCP is handed to the app's inference request.
`llm.complete` is also bound to this contract through JSON RPC.

API 1.19 MCP apps may request `errors:report`. Cortex then supplies an
app-scoped host bridge and accepts only `{ code, provider }`, with code limited
to `mcp_startup_failed` or `mcp_runtime_failed`. Use it only for fatal MCP
startup/process failures, never ordinary tool errors. Do not send messages,
stacks, stderr, paths, prompts, tool arguments/results or credentials; Cortex
does not provide a DSN. The host applies consent, redaction, rate limits and an
app-specific Sentry queue while keeping local self-debug evidence available
when reporting is disabled or offline.

For an upstream OpenAI-compatible client, an app-owned, authenticated loopback
gateway can translate to this AG-UI transport. Any generated local token is a
process capability, not an LLM account key; keep it out of renderer/provider
credentials. Vibe-Trading in `APPSTORE_FINANCE_APPS.md` demonstrates this.
Its Node wrapper carries a byte-recorded snapshot of SDK 0.3.0 so it does not
depend on an unpublished Git tag. Once published, pin the exact
SDK release normally.

### Cortex background browser (App API 1.9)

An MCP-only app that needs read-only access to a signed-in site may declare
`browser:background` and `cortexApiRange: ">=1.9 <2"`. The process-side host
socket exposes `browser.background` through the SDK's generic `call()` method.
Apps that need to open a public disclosure button can additionally declare
`browser:interact` with API `>=1.10 <2` and call `browser.backgroundClick` on
their existing page with exact `expectedUrl` and `buttonText`. This separately
granted interaction does not allow form submission, links, scripts or access
to other apps' pages; app-owned adapters must keep their actions within the
user's task. See `INTERFACES.md` for the bounded contract.
It supports bounded `navigate`, `read` and `release` operations on a hidden page
owned by that app/session key. It does not expose cookies, headers, raw CDP,
arbitrary JavaScript, clicks, form submission, uploads, user tabs or browser
history. Use it for source adapters that can navigate a URL and parse bounded
page text/links. Keep source-specific URLs, parsing and ranking in the app repo.
Uninstall/update closes the app's hidden pages but preserves the shared Cortex
Browser session and user tabs.

### Site bridge (App API 1.11)

An app that must act inside a site the user is signed into — call the site's
own authenticated API, or use a wallet the page holds — declares one origin and
one packaged page script, with `browser:site-bridge` and
`cortexApiRange: ">=1.11 <2"`:

```jsonc
"surfaces": { "siteBridge": { "origin": "https://example.com", "script": "bridge/page-script.js" } },
"permissions": ["browser:site-bridge"]
```

The script file is exactly ONE function expression (`async function main(op,
args) { … }`), no statements around it: Cortex evaluates
`(<file>)(<op>, <args>)` in the user's tab of that origin and returns its
JSON result. Call it with `host.call('browser.siteBridge', {operation: 'run',
op, args, timeoutMs})`; use `status` / `open` (same-origin path) to find or show
the tab. Rules the host enforces:

1. **The app never sends code.** Cortex re-reads the script from the installed
   package on every call; `script`/`origin` fields from the app are refused.
2. **User tabs only.** A missing tab answers `site_bridge_page_missing`; `open`
   creates a new tab rather than navigating another one away.
3. **Results are JSON, ≤480 KB.** Return no BigInt, functions or secrets —
   read tokens in the page only to call the site, never to return them.
4. **You own the money gates.** The script runs with the site's full signed-in
   authority. Prepare/confirm anything irreversible (App API 1.5 approvals for
   transfers, one-use plans, caps) in your app before calling `run`.

`w3i-fomo` is the reference: minified-site modules located by
behavioural fingerprint, typed operations, two-phase trades and approved
withdrawals.

Cortex prepares managed services for installed MCP apps with `llm:invoke`
before an engine turn. The app still owns native/worker startup on demand,
shutdown, first-run setup and useful readiness errors; do not require users
to open a settings window just to make MCP work.

Your install-time `cortex/adapter.mjs`, if you have one, gets the **stack
environment** — `CORTEX_APP_CURRENT_DIR`, `CORTEX_APP_DATA_DIR`,
`CORTEX_APP_RUNTIME_DIR`, per-source commit variables, generated secrets and
port variables, merged over `process.env` — but **no host token**, which is what
keeps an install step from becoming an app with permissions. It also runs with
stdio `['ignore','pipe','pipe']`, so it has no stdin. It exists for one job: doing
something to the installed files that a declarative `install:` block can't
express (see GitNexus's adapter for the canonical example: patching a
third-party prebuilt web bundle it doesn't control the source of). Don't put
app_sdk-reachable logic there.

Two rules for an adapter that DERIVES something from the installed tree — an
index, a manifest of what was fetched, a warmed cache:

- **Write it to `CORTEX_APP_DATA_DIR`, not into `current/`.** An update replaces
  `current/` wholesale, so a derived file left there describes the previous
  tree; `data/` is inside the app root, so uninstall still reclaims it. Write
  through a temp file and rename — a half-written index parses into a catalog
  missing half its entries.
- **Exit nonzero when the tree is not what your surfaces assume.** A bumped pin
  that moved a directory, or a guide whose frontmatter `name` stopped matching
  its own path, must fail the install. An adapter that swallows it ships an app
  that installs "successfully" and then answers nothing, which is the failure
  nobody goes looking for the cause of. Marketing Skills' harness spawns its
  adapter against an empty directory purely to prove it still refuses.

## Checklist for a new app

**The install log is automatic.** A manifest app needs no code for
`logs/install-<id>.log`: `installApp`, `uninstallApp` and
`recoverInterruptedUninstall` write it themselves, including every command the
engine runs and its output. Check that file first when an install misbehaves. A
product with its own installer in core must register in
`scripts/verify-appstore-install-log.ts`, which fails until it does.

> **Python / bun.** A user machine has neither. `bun` is bundled with the desktop app. `python` in `preflight`
> makes Cortex download its own pinned CPython 3.12 once (`<data>/runtimes/python/…`, shared by every app, one
> download even when several apps install at once) and put `python`/`python3` on the adapter PATH
> (`CORTEX_APPSTORE_PYTHON` names the binary). Declare `python>=3` instead of telling users to `brew install python`.
> `ffmpeg` in `preflight` does the same for FFmpeg + ffprobe (`CORTEX_APPSTORE_FFMPEG`): GPL static build with libx264, aac,
> loudnorm, ass and subtitles, downloaded once and shared. `uv` does the same for Astral's uv (`CORTEX_APPSTORE_UV`).
> Any of `python`, `ffmpeg`, `uv` in `preflight` requires `"cortexApiRange": ">=1.22 <2"` so an older Cortex never offers the app. It has no `rubberband`; an app that needs that filter must say so.

1. Decide `install.strategy` and confirm the `preflight` tools it needs are ones
   Cortex already knows how to check for. The strategy answers one question —
   **what does upstream publish?** — because that is where the pin lives:

   | Upstream publishes | Pin | Strategy |
   |---|---|---|
   | a package on the npm registry | `pkg@1.2.3` | `npm-pin` |
   | only source | a 40-char commit SHA (`git rev-list -n1 <tag>`, **not** `git rev-parse <tag>` — an annotated tag's own SHA fails the engine's `HEAD` check with `source_pin_mismatch`) | `git-pin` |
   | prebuilt binaries | `sha256` + exact byte count | `artifact` |
   | a multi-container stack | image digest *or* source commit | `docker-compose` |
   | a self-contained signed package | verified package archive + expected paths | `bundled` |
   | complete reviewed files already inside the signed app archive | registry archive digest | `package-only` |

   `bundled` and `package-only` both install from the signed app archive alone
   and differ in what they promise. `bundled` declares an `install.bundled`
   block, and the engine verifies every `expectedInstalledPaths` entry against
   the staged runtime. `package-only` declares no `sources`, npm, compose,
   artifact, or bundled block; the engine stages the verified package and
   performs no second network or package-manager action. Either way an optional
   adapter can validate the staged files.

   **`package-only` and `git-pin` both fit third-party content, and they differ
   in what you are doing legally and what you have to gate.** `package-only`
   puts upstream's files inside your signed archive: you are redistributing, so
   the licence has to permit it and its notice has to travel with the copy — and
   in exchange the archive IS the read boundary, since nothing you did not
   package can be read. `git-pin` fetches on the user's machine, so you
   redistribute nothing and your archive stays small, but there is **no partial
   checkout**: the whole upstream repo lands in `current/<into>/`, CI fixtures
   and workflows included, and the gating becomes yours to write. Marketing
   Skills moved from the first to the second and the review that mattered moved
   with it — from "what did we package" to "what can a tool reach".

   A manifest declares exactly ONE. Docker and npm are not mutually exclusive in
   practice — an `npm-pin` app can own a compose side-car from its own control
   service, which is what `cortex_app_test_app` does — but only one of them can
   be the thing Cortex verifies before running your code.
   **Upstream licences are never dropped.** Any upstream you copy, adapt or pin
   keeps its author's licence and copyright notice: `LICENSE` (and
   `THIRD_PARTY_NOTICES.md` / `UPSTREAM.md` when you redistribute files) ships
   inside the signed archive, unedited, and the upstream's own `LICENSE` stays in
   every copied or checked-out directory. Put every directory a release ships
   (including `licenses/`) in the build script's package paths, or the notice
   never reaches users. The private `thisiscortex/license-guard` repo checks every
   store app's latest release on a schedule; after a release, expect it to ask
   for a lock update.

2. Write `cortex-app.json`, keeping `surfaces` and `permissions` to the
   minimum your app actually uses.
3. If you need a long-running service, write `control/server.mjs` — model it
   on `cortex-app-gitnexus/control/server.mjs`: own config file under
   `CORTEX_APP_DATA_DIR`, `/health`, and whatever REST endpoints your
   `window`/`settings` surfaces call.
4. If you expose agent tools, write `mcp/server.mjs` as a stdio MCP server.
   If you're wrapping an upstream package's own MCP server, proxy it (see
   GitNexus's `mcp/server.mjs`) rather than reimplementing its tools —
   proxying also gives you a place to enforce policy (e.g. GitNexus's
   read-only mode filters a write tool the upstream server doesn't itself
   support disabling).
5. Write your own `scripts/bump-version.mjs` / `build-release.mjs` /
   `publish-release.mjs` / `release-notes.mjs` — copy GitNexus's, they're
   generic apart from the `id` and the list of packaged paths.
6. Write the verification harness **in your own repo**, not in Cortex core.
   Copy `cortex-app-humanizer/scripts/verify-appstore.ts` (and its
   `cortex-core.mjs`) for the shape: it installs into a scratch
   `CORTEX_APPS_ROOT` and exercises install → service start → surface open →
   uninstall end to end, importing core's real modules — the manifest
   validator, the install engine, the capability registry — rather than
   modelling them.

   It lives with the package because that is what it tests: a harness in core
   goes stale the moment the app changes, and nothing in core needs it to
   ship. `cortex-core.mjs` finds the checkout (`CORTEX_CORE_DIR`, else the one
   sibling directory that looks like one) and fails loudly on zero or several.
   Older apps — GitNexus, Caveman — still have theirs in core; do not add
   another.

   Run it at every rung of the ladder in
   [`NEW_APP_WALKTHROUGH.md`](NEW_APP_WALKTHROUGH.md), and make rung 4 (a real
   registry download) opt-in rather than skipped-and-forgotten: it is the only
   rung that exercises the signature, the token mint, the download and the
   archive-entry validation, and it is the one that fails after the other three
   pass.
7. Do **not** add your product id to `lib/appstore.ts`. A manifest app is
   discovered by the registry, not hardcoded into the legacy catalog.
8. **Draw the store icon** — see [`NEW_APP_ICON.md`](NEW_APP_ICON.md). It lives
   in `thisiscortex/public/assets/` and is wired by `logo_url` on the listing,
   so it needs no registry re-sign and no version bump; skip it and your card
   shows the same lucide glyph on the same accent tile as every other add-on.
   Nothing in the ladder can fail on a missing or bad icon, which is exactly why
   it is easy to forget.
9. **Write the store card copy for users, not reviewers** — see "Store card
   copy" below. Like the icon it is unsigned listing data: fixing it needs no
   re-sign and no version bump.

## Store card copy

The card's `tagline` and `description` in `thisiscortex/data/listings.json` are
read by someone deciding whether to click Install. They are not the place to
prove the wrapper was built carefully; the README, `UPSTREAM.md` and the release
notes are.

- **`tagline`: one line, at most ~60 characters.** Say what the user gets, in
  their words: "Cut long videos into vertical shorts".
- **`description`: 2–3 short sentences, at most ~300 characters.** What you can
  do with it, then only what the user must act on:
  - a requirement they have to satisfy themselves before installing (sign in to
    the Codex CLI, have Docker Desktop, bring your own image-service key);
  - a consequence they would not expect (uninstalling deletes their projects).
- **Leave out** anything that describes how the app is built or verified:
  pinned commits or "one reviewed upstream release", install strategies, API or
  SDK versions, runtimes and version numbers (Node, Python, FFmpeg), download
  or build sizes, model and provider lists, internal names, licences, how
  sandboxing or approvals work, "formerly known as". If a runtime is required,
  name the requirement ("Needs Docker Desktop") rather than the mechanism.
- **Say it once.** Do not restate the tagline in the description, and do not
  describe the failure path at length ("refuses to install, and if later
  signed out the window shows how to fix it") — the app itself tells the user
  when something is missing.
- **Platform limits go last and short**: "Mac with Apple Silicon only."

The storefront card and popup read four more optional listing fields, in the
same plain voice and with the same "leave out how it is built" rule:

- **`shortDescription`**: one line under the name, at most ~48 characters
  ("Your wallets. One clear picture."). The card falls back to `tagline`.
- **`category`**: the filter label (for example Trading, Research, Developer).
  Reuse an existing label before adding a new one.
- **`details`**: `about` (2–3 sentences), `highlights` (3–5 short bullets) and
  optional `notes` (requirements and consequences the user must know).
- **`preview_url`**: a screenshot of the app window, https or root-relative.
  Without one the store draws a generic window carrying the app's icon.

Before (what an agent tends to write):

> Installs OpenCreator (formerly KrillinAI), the open-source creator workspace,
> pinned to one reviewed upstream release and opened in a Cortex window:
> generate images and videos from templates, … Requires the Codex CLI 0.149.0
> or newer, signed in with codex login; without it OpenCreator refuses to
> install, … Needs a Mac with Apple Silicon and Node.js 22 or newer; the first
> install downloads and builds about 1GB of dependencies and media tools. …

After:

> Make videos, images, voiceovers and posts from templates, then tell Codex
> what to change and it edits your project for you. Requires the Codex CLI,
> signed in. Uninstalling deletes your OpenCreator projects. Mac with Apple
> Silicon only.

Check the length where it is actually read: open the card in the Store and make
sure the description fits without the card towering over its neighbours.

## Release flow (after the app already exists)

Every release after the first follows the same four-step loop GitNexus uses;
none of it touches Cortex core.

1. **Bump the version** — `node scripts/bump-version.mjs --patch|--minor|--major`
   (or `release:publish --bump ...`, see below) keeps `package.json` and
   `cortex-app.json`'s `version` in lockstep. Never rebuild or republish an
   existing version number.
   Anything the archive carries counts as a change, `README.md` included — if
   your package ships its README (most do), editing it changes the archive's
   bytes and needs a bump like any other change.
2. **Package deterministically** — `bun run release:package` runs
   `scripts/build-release.mjs`, producing:
   - `dist/<id>-<version>.tar.gz` (only the paths the manifest lists —
     `cortex-app.json`, `control/`, `cortex/`, `mcp/`, `settings/`, `LICENSE`,
     `package.json` for GitNexus's set; adjust to your own layout). List
     **directories**, not the files inside them: naming `cortex/adapter.mjs`
     alone produces an archive with no Directory entry for `cortex/`, and the
     installer rejects the directory tar creates implicitly with
     `registry_archive_unsafe`. A local-checkout install never touches the
     archive, so this only shows up on a real download,
   - `dist/<id>-<version>.release.json` (archive byte count + SHA-256,
     manifest SHA-256),
   - `dist/<id>-<version>.release-notes.md` (a copy-ready JSON block built
     from the above).
3. **Commit, tag, push** — commit the version bump, push `main`, then create
   and push the **immutable** tag `v<version>`. The tag is what CI/anyone
   re-verifies the package rebuilds identically from; it never publishes
   anything by itself.
4. **Publish the GitHub Release** — from the same clean checkout, once the
   tag is visible on GitHub: `bun run release:publish`. This refuses a dirty
   working tree or a tag not pointing at `HEAD`, rebuilds the archive locally
   (so what's uploaded is provably what's tagged), uploads it with `gh`, and
   uses the local `.release-notes.md` as the GitHub Release body.
5. **Update the registry** — copy the release's copy-ready JSON block into
   the `thisiscortex` App Store registry (a separate repo), sign the registry
   locally with the maintainer key (`lib/appstore/trusted-registry-keys.ts`
   holds the *public* key Cortex core trusts — never edited per release),
   verify the signature, then commit and push `thisiscortex`. The store card
   (`data/listings.json`) and the icon it points at live in that same repo and
   are unsigned, so a card or icon fix ships without touching the package —
   see [`NEW_APP_ICON.md`](NEW_APP_ICON.md).

Step 5 is the only step where Cortex core's trust boundary is involved, and
even there no code changes — the registry is signed data Cortex core already
knows how to verify (`lib/appstore/registry.ts`). A routine app release never
requires a Cortex core PR.

## Known gaps to design around today

These are current limitations of the shared engine, not per-app choices —
worth checking before you commit to a design that needs one of them:

- **No digest-pinned Docker images** (`strategy-docker.ts` — see above). A
  `docker-compose` app must pin via `install.sources` (git commit) instead.
- **`git-pin` has no build step.** The checkout is fetched and verified, and
  that is all. A tree that needs `npm ci`, `pip install` or a compile declares
  `install.adapter`, which runs right after the strategy in a child process with
  the stack environment. There is deliberately no `install.build`.
- **`git-pin` has no partial checkout either.** `gitFetchSource` is
  `init` → `fetch --depth 1 <sha>` → `checkout FETCH_HEAD`, so the app gets the
  entire repository at that commit — there is no sparse-checkout, path filter or
  ignore list. If only part of that tree should be reachable, an MCP that
  resolves reads inside one directory is not enough on its own: bound reads to
  the set your app actually indexed, and assert in the harness that the paths
  you excluded are refused. Otherwise "we only expose the skills" is a claim
  about your intent, not about your code.
- **`artifact` does not run a probe.** CapForge and cua-driver both execute the
  installed binary and compare its stdout digest; the engine strategy does not,
  because that means the install executes freshly-downloaded third-party code as
  the host. `expectedInstalledPaths` is the check; an app that needs more uses an
  adapter. The descriptor schema is `lib/appstore/artifact-descriptor.ts` — NOT
  CapForge's `runtime-manifest.ts`, which whitelists its own component ids.
- **Private release artifacts reuse the package source credential.** Artifact
  downloads are anonymous, except for one case (`lib/appstore/engine/artifact-source-auth.ts`):
  an install resolved from the signed registry whose entry carries
  `authorization: github-source-token` sends that app's short-lived GitHub token
  to release-asset API URLs of the *same* repository —
  `https://api.github.com/repos/<owner>/<repo>/releases/assets/<id>` — and to
  nothing else, including the pre-signed object-store redirect. Pin that API
  URL (not `browser_download_url`, which a private repo answers with 404) and
  allow `objects.githubusercontent.com` / `release-assets.githubusercontent.com`
  as redirect hosts. A local checkout install stays anonymous, so its harness
  primes the download cache. Verify with `bun run verify:appstore-artifact-source-auth`.
- **No embedded/cookie-bearing browser surface.** `window`/`settings` are
  single-origin, webview-less `BrowserWindow`s. To act inside a site the user is
  signed into, use the App API 1.11 site bridge below; there is still no
  primitive for an app to run its own OAuth flow in a browser.
- **Only one event type** (`turn.completed`). If your app needs a different
  host-side trigger, it doesn't exist — you'd be adding it to
  `lib/appstore/manifest.ts`'s `APP_EVENTS` and
  `lib/appstore/events-dispatcher.ts` as a prerequisite, not something you
  can request from inside your own app's code.

## Required native confirmation (App API 1.5)

An app that declares `approvals:request` can request mandatory desktop consent
through `approvals.request({requestId, tool, arguments, expiresAt})`. Require API
1.5 in its manifest. Prepare/normalize the operation first, display complete
effective arguments and account identity, then verify the returned fields before
consuming the prepared operation once. Caller booleans, model text, Full mode
and remembered session permissions are not a substitute. Cancellation must close
the host socket; expiry/denial/unavailable desktop must leave the operation
unexecuted. The exact contract is in `INTERFACES.md`. Fincept demonstrates native
preparation, one-use capabilities, account binding and durable readback.

### Messenger compatibility packages (API 1.15)

The WhatsApp/Telegram migration retains Core-owned UI/lifecycle routes and
legacy state paths while moving worker code/dependencies/browser to
`thisiscortex/cortex-messenger-runtime`. The install qualification harness belongs to that repo; Core keeps a thin
launcher for its existing verification command. Two artifact wrappers are required;
Telegram must not include the WhatsApp browser tree. Both require
`cortexApiRange >=1.15 <2` for receipt-bound launch, lifecycle draining and
private keyed session-map IPC. This is a first-party compatibility contract,
not a general app-facing messenger permission or provider command API.

### AI Trader native payload compatibility (API 1.16)

The existing native AI Trader product remains Core-hosted in this first pass.
Its separately shipped payload declares kind addon, package-only, a reviewed
runtime ABI/hash inventory and no duplicate window/MCP surface. The native
lifecycle/disclosure owns replacement and data cleanup; its private fixed-id
route invokes the generic engine. This is not a general native app framework.
The package owns its real installer/archive/native verifier, while Core retains
its native bridge and inference/financial permission contracts.
