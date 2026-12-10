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
    "strategy": "npm-pin",          // one of: npm-pin | git-pin | artifact | docker-compose | package-only
    "preflight": ["node>=22", "npm"], // or ["docker", "git"], ["bun"], ["python>=3"]
    // npm-pin:
    "npm": { "package": "yourapp", "version": "1.2.3", "bin": "yourapp", "env": {} },
    // git-pin (no block of its own — `sources` IS the configuration):
    // "sources": [{ "id": "app", "kind": "git", "repo": "https://...", "commit": "<full sha>", "into": "vendor" }],
    // artifact:
    // "artifact": { "descriptorRef": "runtime-descriptor.json" },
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
  **"Requires a newer Cortex"** in place of Install, before any of that.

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

