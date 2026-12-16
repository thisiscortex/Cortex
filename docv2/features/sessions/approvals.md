# Permission modes and approvals

Default, Plan and Full configure provider execution. Approval requests are
registered against the active turn/session and rendered as explicit cards.
Stop, foreign clients and terminal cleanup resolve outstanding prompts safely.

Independent mandatory app/product/native confirmations are not bypassed by
Full or approve-all. “Allow always” is scoped only where the owning policy says
it is durable.

Owners: `lib/approval-registry.ts`, `lib/approvals.ts`,
`scripts/permission-hook/`, provider adapters and session routes.

Verify: approval verifier, new/existing-session smoke, Plan exit review, Full
mode and Stop/timeout/foreign-response denial.

The Browser card's `allow_session_injections` decision is offered only for
[one-shot scripts](../browser/internal-browser.md#script-approval). It never
changes the chat permission mode or writes grants to disk. Switching to Full
leaves pending mandatory confirmations unanswered.
