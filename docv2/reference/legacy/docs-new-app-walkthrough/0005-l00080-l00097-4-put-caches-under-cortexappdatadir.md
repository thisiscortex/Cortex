## 4. Put caches under `CORTEX_APP_DATA_DIR`

`uninstallApp` does `fs.rmSync(paths.root)`, and `data/` is inside `root`. Any
cache you place there is reclaimed automatically; anything you put in `$HOME`
outlives the uninstall.

Caveman's binary is ~27MB, so the shim and the adapter both derive
`CAVEMAN_HOME` from `CORTEX_APP_DATA_DIR` — one shared helper, because if the
two disagreed the adapter would warm a cache nothing ever reads.

Two non-obvious details, both found by running it:

- The Go server opens its recovery store under that directory and **does not
  create it**. Pointed at a missing path it dies mid-MCP-handshake with `open
  recovery store`, which reaches a session as a server that simply never
  answers. Create the directory yourself.
- Measured: uninstall reclaimed 49.6MB and left nothing in `~/.caveman`.

