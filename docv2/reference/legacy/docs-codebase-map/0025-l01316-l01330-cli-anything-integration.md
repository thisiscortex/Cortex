## CLI-Anything integration

| Path | Responsibility |
|---|---|
| `lib/cli-anything/types.ts`, `trust-manifest.ts` | Public DTOs and compiled exact-source qualification manifest. |
| `lib/cli-anything/catalog.ts`, `request-security.ts` | Bounded fixed-origin registry projection/cache and loopback/Origin/body guards. |
| `lib/cli-anything/paths.ts`, `store.ts` | Contained managed paths, atomic receipts, active pointers and job snapshots. |
| `lib/cli-anything/lifecycle.ts`, `runtime.ts` | Plan/job state machine, isolated Python installs, verification, cancellation, activation, shims and uninstall. |
| `lib/cli-anything/skills.ts` | Receipted packaged-skill discovery and safe source lookup. |
| `app/api/cli-anything/{catalog,tools,operations}/route.ts` | Renderer lifecycle/readback HTTP surface. |
| `components/cli-anything/` | About-page catalog, explicit plan confirmation, progress, Stop and lifecycle controls. |
| `scripts/cortex-mcp/cli-anything-tools.mjs` | Active-turn read-only catalog/status tools. |
| `cortex-skills/cli-anything-builder/SKILL.md` | Safe builder/refine/test/validate guidance; no auto-publish/import authority. |
| `scripts/verify-cli-anything-integration.ts` | Static security/state verifier and optional live pinned install/use/uninstall proof. |

