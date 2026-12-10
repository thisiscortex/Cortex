## The verification ladder

Each rung catches a class the one below it cannot. v0.1.0 passed rungs 1–3 and
failed rung 4 for every user.

**1. Manifest parses.** `readCortexAppManifest()` against your file. Catches
schema and `cortexApiRange` mistakes in a second.

**2. Install from a local checkout.**

```bash
CORTEX_APPSTORE_ENGINE=1 CORTEX_APP_SOURCE_<ID>=<checkout> bun run dev
```

Drive it with the real bindings, not the stubbed ones
`verify-appstore-dev-install.ts` uses — everything that can go wrong here lives
inside `run` and `fetchSource`. Assert what landed on disk, that the MCP reaches
`installedAppMcpSpecs()`, that the guides reach `listCortexSkills()`, and that
uninstall withdraws **both** surfaces and the disk.

Does **not** exercise: the archive, the signature, the token, the download.

**3. Install from the extracted tarball.** Same harness, `CORTEX_APP_SOURCE_<ID>`
pointed at a directory extracted from `dist/`. Catches a path missing from
`build-release.mjs`.

Does **not** exercise: archive-entry validation, since you extracted it yourself.

**4. Install through the registry.** The only rung that runs
`resolveRegistryPackage` → signature verify → token mint → GitHub download →
digest check → `inspectAndExtractArchive`. Against production, or locally:

```
APP_STORE_PACKAGE_REGISTRY_URL=http://127.0.0.1:3200/api/appstore/registry/v1
SHOP_WEBSITE_URL=http://127.0.0.1:3200
CORTEX_APPSTORE_REGISTRY_ALLOW_LOOPBACK_HTTP=1
```

Copy a real `appstore-subscription.json` into the test `CORTEX_DATA_DIR` — the
source-token route checks the licence before it mints. Note the route body field
is `app_id`, not `appId`.

**5. A real session.** Build the spawn config the way the engine does
(`codexAppMcpArgs` / the `--mcp-config` object) and drive an actual agent. This
is what proves the model can see and call your tools, as opposed to the spec
merely existing.

**6. The Store card, in the app.** Everything above drives the engine directly.
Nobody installs that way: a user opens the Store, searches, and clicks Install.
Run the DEV build — `bun run electron:dev`, never the released `.app`, which does
not carry your core changes — and do the whole loop by hand: search, Install,
Uninstall, Install again. A listing still marked `coming_soon` becomes
installable on the dev card when `CORTEX_APPSTORE_ENGINE=1` and
`CORTEX_APP_SOURCE_<ID>=<checkout>` are set (for example in the gitignored
`.env.local`, which Next reloads without a restart).

This is the only rung that exercises the card itself: that the listing renders,
that the search finds it, that the progress and version chips update, and that
Uninstall is reachable and honest. Check it against disk rather than the UI's own
word — a manifest app installs to
`$CORTEX_DATA_DIR/appstore/<id>/` (NOT `apps/`, which is the legacy
script-installer namespace), with `install-state.json`, `current/`, `data/`,
`runtime/` and `logs/` inside it. After an uninstall that whole directory should
be gone, and `GET /api/skills?provider=<p>` on the active dev-server port
should no longer list your guide — a file removed while the capability index
still serves the body is a bug this rung catches and rung 2 does not.

Then send one real message. For a router-plus-MCP app, the failure mode that
matters is the model reading your router and answering from its own knowledge
without loading anything, which looks exactly like success. The provider's own
transcript is the evidence: Codex writes `~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-*.jsonl`,
where an MCP call appears inside a `custom_tool_call` as
`mcp__<app_id_with_underscores>__<tool>`. Marketing Skills' first real turn shows
`load_skill({name:"pricing"})` followed by
`read_resource({skill:"pricing", path:"references/tier-structure.md"})` — the
adjacent-resource read being the whole reason the app has an MCP at all.

---

