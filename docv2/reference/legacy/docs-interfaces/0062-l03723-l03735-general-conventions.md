### General conventions

- Routes are dynamic Node handlers because they read local mutable state,
  processes, or provider data.
- Ordinary failures return JSON `{ error, ...optional fields }` with a useful
  4xx/5xx status. Once an NDJSON response has started, failures are stream
  events instead.
- Provider selection is an `EngineKind` in a body or `provider` query. Missing
  provider falls back to `settings.defaultProvider`; invalid values must not
  silently create a sixth provider kind.
- Local filesystem and process routes are not designed as an internet-facing
  multi-user API. Loopback binding is part of the trust model.

