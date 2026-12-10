## Error reporting ownership

Electron owns Sentry consent, the filtered durable queue and private Next reporting
bridge. Separate main/preload/browser/Next capture owners share one event policy;
API/IPC/handled logging/worker boundaries cover failures that global exception
handlers cannot see. Process-health observation does not enable native dumps.
See [OBSERVABILITY.md](OBSERVABILITY.md) for the runtime call path, safeguards and
qualification gaps.
