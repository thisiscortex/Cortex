## Filtered error-reporting state and egress

Sentry reporting state belongs to product Electron `userData/observability/`, not
the Cortex project root. App Store app failures use a separate `queue-apps/`
(sent to the same `cortex` project unless an apps DSN is configured), with only
host-owned app id/version/lifecycle metadata. Only projected error events are queued; owner-only
preferences, a bounded signed queue/integrity key and generation-owned launch
marker stay out of source/release/support archives. Packaged configured Cortex
defaults on with Settings opt-out; dev defaults off and W3I has no Cortex DSN.
The EU Sentry destination receives code locations/types and fixed operation/build
metadata, with free-form error values, request data, conversations, credentials,
user/session identifiers, media and dumps excluded. The build-only upload token
and private host grant are scrubbed from provider/sidecar environments. Detailed
fields, limits, cancellation and network boundaries: [OBSERVABILITY.md](OBSERVABILITY.md).
