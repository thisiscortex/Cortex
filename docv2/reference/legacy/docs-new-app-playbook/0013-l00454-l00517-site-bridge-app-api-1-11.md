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

