## Usage-limit continuation

The two subscription-backed local providers have a shared recovery boundary.
Claude errors such as `You've hit your weekly limit` / `out of usage credits`
and Codex's `You've hit your usage limit ... try again at ...` are classified as
plan exhaustion, not generic upstream throttling. Cortex refreshes the same
authenticated live quota data used by Usage, takes the latest reset when more
than one exhausted window blocks work, emits a non-terminal `usage_limit`
stream event, parks the turn (the renderer and sidebar treat it as done while
the route keeps waiting; the badge checkbox stays wired to Stop, and a new user
message supersedes the wait), and retries up to three reset cycles. The wait UI exposes an enabled-by-default auto-continue
checkbox; clearing it interrupts the registered turn and cancels the pending
retry. Reopening the durable session reads the process-owned wait registry and
restores the same turn control while the wait is still live. Provider activity
before the failure switches the retry to a state-aware continuation prompt on the identified durable session; a failure
before any activity can safely retry the original prompt. No wait is scheduled
from local token estimates or from a clock string when a future instant cannot
be established.

