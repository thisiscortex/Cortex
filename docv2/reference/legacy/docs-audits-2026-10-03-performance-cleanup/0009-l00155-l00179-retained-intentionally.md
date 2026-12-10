## Retained intentionally

The 88,956-byte Windows scratchpad diff was intentionally preserved by
`ee13ba21` as historical Local Concierge investigation evidence; it is not an
unused executable module. Retain it alongside historical plans. Packaged
installers under `dist/` are release assets. The ignored W3I subtree contains
generated `node_modules`, which the add-on copy policy excludes; its 191 MiB
is not a demonstrated package-size saving and user-owned generated state was
not deleted.

Final local standalone smoke passed after source deletion and asset copying:
HTTP `/` returned 200 (105,783 bytes; startup plus first response
2,234.272875 ms). All four VAD/ORT assets returned 200 with exact copied bytes
and SHA-256; individual request times were 13.068583, 3.596041, 17.028125 and
4.000000 ms. These are single functional-smoke observations, not A/B latency
improvements. No microphone, Python model or provider turn ran. The temporary
server was stopped and its port closed. Asset copy again verified 313 CapForge
and five CUA descriptor assets; parser artifact integrity and diff whitespace
passed. `main` remains at `9781dcd6`; the index is unchanged. No commit or push.

Documentation impact: updated `AGENTS.md`, `docs/CODEBASE_MAP.md` and
`docs/DEVELOPMENT.md`. No active API/provider/state/theme behavior changed, so
FEATURES/INTERFACES/DATA_AND_STATE/THEMING contracts remain unchanged. Native
Windows execution, notarized release and complete fresh app/provider/Python
installation are not certified by these local fixtures.
