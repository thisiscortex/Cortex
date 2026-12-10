### Comp AI CRM desktop bridge

`window.claudeSessions.crm` is context-isolated and available only to the main
Cortex renderer. `status()` and `open()` take no URL or runtime authority;
`open()` rechecks App Store entitlement, starts through the existing config
route, retries only bounded transport failures to the fixed IPv4-loopback
subscription route with a per-attempt timeout longer than the route's hosted
refresh timeout, and accepts only the configured loopback port. Hosted
subscription rejection or an inactive/expired result still fails closed.
`startOauthSetup()` accepts
only `google | microsoft`, `auto-create | capture-existing`, a safe API port,
and explicit confirmation; Electron rechecks entitlement and requires that port
to equal the server-owned saved CRM configuration before opening provider pages.
Completion returns only allowlisted captured fields
as an unsaved renderer draft. `onWindowError()` reports sanitized native/runtime
failures to the Store panel. Product and setup login popups inherit only their
own scoped partition and sandbox settings. Nested popup creation is denied;
allowlisted federated `target=_blank` continuations navigate the existing
product login popup, while non-provider HTTPS links retain external-browser
behavior.

Electron also exposes a private ephemeral `127.0.0.1` lifecycle listener to the
Next process through process-only URL/token values plus a desktop-child marker.
The marker makes missing or invalid listener credentials fail closed in desktop
Next while preserving the intentional no-op fallback for web-only Next.
Prepare/complete/abort
are zero-body POSTs authenticated by a random token and bound to a server-made
UUID plus a fixed action enum. Renderer request bodies cannot provide any of
these values. The controller closes all CRM product/setup windows before a
runtime or install mutation and holds a single fail-closed transaction barrier.
Background install/deactivate/purge starters retain that barrier until the
installer's owning promise reaches `success` or `error`; returning the initial
polling status does not complete the native transaction. If Next disappears
after prepare, Electron retains the barrier until a bounded recovery check gets
fresh runtime or installer state. A running/starting operation is retried; a
matching post-prepare success may complete, while stale, idle, or failed evidence
can only abort. An unavailable proof never releases the barrier.

