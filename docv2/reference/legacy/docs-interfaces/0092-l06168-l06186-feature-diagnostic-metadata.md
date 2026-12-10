### Feature diagnostic metadata

The central App Store install/status responses echo
`x-cortex-feature-incident` (host UUID) and `x-cortex-feature-target` (validated
JSON app target). Existing manifest engine operation status additionally has
`diagnosticIncidentId`. App Store MCP lifecycle status may include
`operation.diagnosticContext`, a metadata-only version-2 record bound to its
app/job. Acceptance, job completion and runtime health remain distinct.

Browser POST action failures retain their status/error and add those same
headers plus `diagnosticContext:{version:2,incidentId,target,capturedAt,action,
state,timeline}`. The target is the original page and ref epoch; safe stages
include before/after epoch, status/timing, filtered network request metadata and
console levels. Invalid capability/action exposure produces the original error
without diagnostic reads. Read-summary actions do not recurse. Both native
Electron and fallback page summary DTOs now include an optional `epoch` matching
DOM refs. The Cortex MCP preserves error semantics and appends the host's bounded
context to browser errors; it never retries the action automatically.

