## Runtime and privacy boundary

The existing Cortex desktop process and its voice children were not stopped or
restarted. Backend probes used short-lived separate Python processes, a 250 ms
buffer of synthetic silence, cached models only and disabled model networking.
The UI fixture runs in a local Chrome tab with simulated native responses; it
does not open a microphone or call a provider. The real app was inspected by
computer use to confirm the composer still rendered after hot reload.

