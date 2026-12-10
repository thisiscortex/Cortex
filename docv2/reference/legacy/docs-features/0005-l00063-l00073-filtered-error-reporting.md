## Filtered error reporting

Configured Cortex desktop builds can report unexpected failures to Sentry, with
a Settings → Privacy → Error reporting opt-out. Reports retain app/version,
error type/code and code location, while free-form error text, conversation data,
credentials, private paths, media and native memory dumps are excluded. Capture
covers runtime exceptions and selected handled/API/IPC/worker/process-health
boundaries; it cannot infer every silent logical bug or a native crash's root
cause without native diagnostics. Development reporting is off unless explicitly
enabled; W3I does not inherit the Cortex destination. See
[OBSERVABILITY.md](OBSERVABILITY.md) for policy and verified coverage.
