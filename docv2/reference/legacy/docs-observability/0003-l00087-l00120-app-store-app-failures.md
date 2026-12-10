## App Store app failures

Installed App Store apps are observed by the host; an app writes nothing and
receives no DSN or SDK. Electron reports an app window's render-process crash,
unresponsiveness and main-frame load failure (`app-surface-main.js`). Next
reports an unexpected exit or spawn failure of a supervised service and a health
timeout (`lib/appstore/engine/process-supervisor.ts`, `runtime-manager.ts`), via
the private listener's `/app-event`. A Cortex-initiated stop and a clean exit
(on-demand services may idle out) are not failures. MCP servers are spawned by
the provider CLI, so Cortex cannot observe their process exit directly. API 1.19
instead lets a permissioned MCP report only the fixed `mcp_startup_failed` or
`mcp_runtime_failed` code through its app-scoped host bridge. The app receives
no DSN and cannot submit messages, stacks, paths, prompts or tool arguments.

`electron/observability/app-policy.js` rebuilds each app event from host-owned
metadata only: app id and installed version from the install record, the signed
manifest's service id, surface/operation/reason enums, a bounded exit/load code
and the observing Cortex release. Messages, stacks, logs, URLs, ports, paths and
arguments are never carried, and an app event cannot be labelled as Cortex or the
reverse. Windows NTSTATUS crash exits are classified as crashes.

App events share the `cortex` project and keep the Cortex release; the app version
is the `app_version` tag, so app versions never enter Cortex's release ordering or
"resolved in next release". Filter them with `runtime:app` / `app_id:<id>`; alert
rules meant for Cortex defects should exclude `runtime:app`. An `apps.dsn` in the
product observability config (or `CORTEX_SENTRY_APPS_DSN` for staging) moves them
to a separate project with release `<appId>@<version>`. A product reports app
failures only if it reports at all, to its own project (W3I has none today). App
events carry the `product` tag and use the same consent and
opt-out, their own signed queue, and a per-app limit of 30 events a minute with a
content-free drop summary. The initial `errors.report` surface is deliberately
limited to the two MCP fatal codes above; general app-authored error events and
app stack frames remain unimplemented.

