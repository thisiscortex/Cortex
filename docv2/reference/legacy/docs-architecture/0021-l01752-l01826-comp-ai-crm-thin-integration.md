### Comp AI CRM thin integration

Comp AI CRM remains an external upstream runtime rather than a new
`EngineKind` or conversation source. The packaged app carries only the overlay
manifest/patches and `scripts/crm-mcp`; installation materializes a replaceable
checkout under the Cortex data root and rejects any base/output hash or exact
diff drift.

```text
Store card -> /api/appstore/install + /api/appstore/crm-config
           -> lib/comp-crm/{installer,environment,runtime}
           -> Bun Next app + Nest API + Eve process group
           -> Cortex-provisioned native Postgres process + managed data dir

Store Open -> fixed sender-checked comp-crm:open IPC
           -> electron/comp-crm-main.js -> existing crm-config start/read
           -> validated localhost runtime -> sandboxed singleton BrowserWindow

runtime/install mutation -> lib/comp-crm/electron-lifecycle.ts
                         -> token-authenticated ephemeral loopback transaction
                         -> close product/setup windows -> complete or abort

Eve AI SDK model -> loopback bearer /api/appstore/crm/llm/v1/chat/completions
                 -> headless structured inference
                 -> ephemeral Claude | Codex | Grok process

provider turn -> turn capability -> crm stdio MCP
              -> /api/appstore/crm/mcp -> approval registry for writes
              -> authenticated Nest /internal/cortex/rpc -> existing services/Zod
```

The CRM product window contains no preload, Node integration, webview, or Cortex
renderer authority. It uses `persist:cortex-comp-crm`; federated login popups
share only that product partition and must return through the exact CRM callback
paths. A provider-allowlisted `target=_blank` continuation, including Google's
phone-confirmation handoff, is collapsed into the existing login popup instead
of being sent to the default browser or creating a third window.
Provider-console setup uses the separate
`persist:cortex-comp-crm-oauth-setup` partition. The controller owns fixed
navigation/origin policy and accepts no renderer URL. Restart may reopen a
previously open product window after a successful lifecycle transaction; Stop,
Deactivate, Purge, Install, or an aborted transaction leave it closed. Closing
the product window alone does not stop the CRM process group.
Long-running installer actions return polling status to the renderer while a
server-owned completion promise keeps the native barrier held through the real
terminal state, so a starter response cannot race Open against source/runtime
replacement.

The two private Cortex routes are loopback-only and use owner-generated bearer
tokens. LLM requests are bounded, text-only, cancellable, schema-validated, and
cannot inherit shell, browser, web-search, MCP, skill, plugin, filesystem, or
session authority. Signed model ids prevent callers from forging a different
provider/model/reasoning selection; a bounded FIFO gate limits active and queued
inference. Each MCP capability binds token/session/turn/origin, expires
after a crash window, and is revoked when the turn becomes terminal. The Nest
overlay delegates to existing domain services; it does not introduce a second
Prisma business-rule implementation.

The manager starts and health-checks native Postgres plus app/API/Eve, owns all
four detached process groups, and reaps them on Stop or Cortex exit. Replacement
waits for both listener enumeration and TCP unreachability before spawning the
next generation, including a bounded kill-and-recheck fallback for late child
processes. The pinned
Postgres binary runtime and cluster data live below the exact managed CRM root;
the data directory is retained across ordinary shutdown and Deactivate. Only
the exact human-confirmed purge path may remove that data and the managed root.
A manifest-verified overlay pins all three Eve sandbox definitions to its
bundled `just-bash` backend. This keeps the local CRM runtime independent of
Docker and of a separately provisioned microsandbox VM while retaining Eve's
session-scoped virtual workspace.
A signed receipt makes a verified checkout eligible for fast reactivation;
startup rejects source, diff, build-marker, or runtime drift. Antigravity and
Grok serialize their temporary MCP-config mutation and restore the exact prior
bytes before releasing the next turn.

