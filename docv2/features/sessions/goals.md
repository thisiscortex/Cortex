# Goals and automatic continuation

`/goal` creates or manages a bounded objective loop. Claude keeps its native
slash command; other supported engines use Cortex goal state/evaluation and
resume the same session for continuation. Stop and budget/usage limits end or
pause continuation without starting a new chat.

Owners: `lib/goals.ts`, `lib/goal-loop.ts`, `lib/goal-evaluator.ts`, provider
goal adapters and session routes.

Verify: typecheck and exercise set/status/pause/resume/clear, successful
completion, Stop and usage/budget termination on a disposable session.
