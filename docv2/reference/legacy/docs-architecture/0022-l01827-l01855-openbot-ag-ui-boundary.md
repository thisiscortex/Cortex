### OpenBot AG-UI boundary

OpenBot's optional full app runs outside the Cortex Next process and can dial
the host coworker route through Docker's host bridge:

```text
OpenBot remote_ag_ui coworker
  -> managed-token POST /api/openbot/ag-ui
  -> lib/openbot-ag-ui bounded contract + prompt/tool projection
  -> getEngine() -> current canonical EngineKind
  -> provider process -> bounded AG-UI SSE readback
```

The route is intentionally not a local-session route. OpenBot owns and resends
the external thread; Cortex owns the provider credential, process, and sandboxed
`OPENBOT_DIR/agui` cwd, while the selected provider owns any transcript created
by that invocation.
External messages, context, tool descriptions/schemas, IDs, and tool results are
untrusted context, never host authority. The engine's own browser is disabled,
and the unattended turn keeps Default-mode sandboxing with no approval callback.
Only a tool offered by the current OpenBot run can be projected as an executable
frontend request; OpenBot remains the sole execution/audit owner for that call.

Transport cancellation aborts the ephemeral engine invocation but never enters
the durable local-session Stop registry. JSON failures occur before SSE with
stable codes; provider errors are replaced after stream start rather than
leaking CLI messages, paths, or credentials. This adapter remains OpenBot-only;
the internal local-session NDJSON protocol and `EngineKind` union are unchanged.

