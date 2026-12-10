# AI Council

Council sends the same question to selected local providers, blind-ranks
answers and lets a chairman synthesize the result. It is not delegation of
different subtasks.

Owners: `lib/council/`, `lib/cortex-tools/council.ts`, `app/api/council/`,
`components/CouncilView.tsx`, shared child-turn leases.

Operations are idempotent and stoppable; model/provider availability is
resolved by the host. Result receipts must distinguish real provider output
from fixture/synthetic failures.

Verify: `bun run verify:council`, child-turn/core-tools/MCP/session-metadata
checks, typecheck and one live multi-provider run.
