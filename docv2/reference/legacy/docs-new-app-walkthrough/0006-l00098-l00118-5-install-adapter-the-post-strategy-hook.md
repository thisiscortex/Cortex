## 5. `install.adapter` — the post-strategy hook

Runs after the strategy, before services (`engine/index.ts`). Use it for work no
declarative block can express. Caveman uses it to pre-warm the signed binary
download so the *install* pays for it instead of the first session stalling
through an MCP handshake.

Two corrections to what you might assume:

- **It gets the full stack environment**, not just `CORTEX_APP_CURRENT_DIR`:
  also `CORTEX_APP_DATA_DIR`, `CORTEX_APP_RUNTIME_DIR`, per-source commit vars,
  generated secrets and port vars, merged over `process.env`. It does not get
  the host token — that is what keeps an install step from becoming an app with
  permissions.
- **stdio is `['ignore','pipe','pipe']`** — it has no stdin. An adapter that
  tries to drive something interactively will hang.

Fail loudly. An adapter that swallows a network error ships a store card that
installs "successfully" and then hangs every session — strictly worse than a
failed install.

