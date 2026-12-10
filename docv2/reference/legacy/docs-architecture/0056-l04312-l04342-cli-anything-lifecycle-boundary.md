## CLI-Anything lifecycle boundary

`lib/cli-anything/` owns CLI-Anything catalog projection, trust pins, isolated
installation, receipts, command shims and installed-skill discovery. Hosted
registries are metadata only: their command, URL and package-manager fields do
not cross into lifecycle execution. The trust manifest currently pins three
Python harnesses to one exact upstream commit.

```text
About CLI Tools UI
  -> /api/cli-anything/catalog (explicit refresh only reaches upstream)
  -> /api/cli-anything/operations plan -> explicit UI confirmation -> start
  -> per-tool release/environment built at its final immutable path
  -> package version + entrypoint + help verification
  -> receipt.json -> active.json -> one shim in the shared shim directory
  -> /api/cli-anything/tools readback
```

Python console scripts embed absolute venv interpreter paths, so a release is
built at its final path and remains invisible until `active.json` switches; it
is not moved after verification. A failed release is removed before activation.
`instrumentation.ts` prepends only the Cortex-managed shim directory to the
server PATH. Provider configuration and provider-owned skill roots are not
rewritten.

Qualified packaged skills are merged by `lib/cortex-skills/registry.ts` after
bundled and installed-app guides, with collision rejection and the same compact
third-party name budget. The Cortex MCP module in
`scripts/cortex-mcp/cli-anything-tools.mjs` delegates only bounded catalog and
status reads to the host routes.

