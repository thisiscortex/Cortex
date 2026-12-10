## CLI-Anything managed state

`<CORTEX_DATA_DIR>/cli-anything/` is the Cortex-owned CLI harness root:

- `catalog/snapshot.json`: last valid projected upstream metadata, content hash
  and fetch time; no install commands are stored in the projection;
- `tools/<id>/releases/<receipt-id>/`: immutable per-tool Python environment,
  normalized skill and mode-0600 receipt;
- `tools/<id>/active.json`: atomic pointer to the active receipt;
- `jobs/<operation-id>.json`: bounded sanitized lifecycle snapshot;
- `shims/`: one generated entrypoint per active tool.

The target application's projects, libraries, credentials and processes remain
outside this root. Harness processes inherit ordinary provider execution policy;
the CLI-Anything manager does not store target credentials. Installer output
redacts common credential assignments, query-bearing URLs and the home path,
keeps only the newest 80 lines, and never stores provider prompts or tool args.

Hosted registries and packaged SKILL files are untrusted external metadata until
joined with the compiled trust manifest. Active skill bodies are read only from
the exact receipted release and disappear from the guide cache immediately on
uninstall.

