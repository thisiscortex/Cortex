## Turn control, safety, and automation

| File | Role |
|---|---|
| `lib/approval-registry.ts`, `lib/approvals.ts`, `lib/permission-mode.ts`, `lib/provider-permission-policy.ts` | Indexed pending approvals, stable remembered grants, four canonical modes, and total seven-engine policy mapping. |
| `lib/internal-browser-actions.ts`, `lib/internal-browser-capability.ts`, `lib/internal-browser-trust.ts` | Canonical browser action inventory, process-local Cortex MCP provenance, and strict legacy curl compatibility parser. |
| `scripts/verify-approvals.ts`, `scripts/verify-cortex-mcp.ts` | Approval/voice policy and trusted-browser manifest/capability regression gates. |
| `scripts/verify-internal-browser-dom-targeting.ts`, `scripts/fixtures/internal-browser-dom-targeting.html` | Internal Browser target-contract regression gate plus deterministic live fixture: live-viewport clamp, ref format/limits, shared DOM-operation safety anchors, navigation invalidation, focus forwarding, fallback ownership, type-limit parity, route validation before the Electron proxy, and real query/type/select/hover/click/drag/wait/occlusion/stale-ref smoke coverage. |
| `lib/interrupt-registry.ts` | Active-turn interrupt callbacks. |
| `lib/turn-control-registry.ts`, `app/api/session/running/route.ts` | Shared active-turn lookup/control state plus the metadata-only, no-store running-turn snapshot consumed by passive desktop status surfaces. |
| `lib/steering-api.ts` | Validates and dispatches mid-turn steering. |
| `lib/goals.ts`, `lib/goal-loop.ts`, `lib/goal-evaluator.ts` | Goal persistence, continuation loop, and completion evaluation. |
| `lib/action-macro.ts` | Recorder facade and non-Electron fallback. |
| `lib/computer-control.ts`, `lib/computer-control-actions.ts` | Desktop-control bridge and action definitions. |
| `lib/fixable-error.ts` | Diagnosable error model and automated repair workflow. |
| `scripts/permission-hook/hook.mjs` | Provider permission-hook integration. |

Changes here are protocol changes as well as implementation changes. Read `INTERFACES.md` and preserve the confirmation boundary for dangerous operations.

