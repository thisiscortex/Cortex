### Native scheduled local turns

The desktop sidebar contains a **Scheduled** entry whenever native scheduling is
available. It opens a manager for every native task across projects and
providers, with All/Active/Paused filters, search, next/last-run and error
status, the provider that set up each task, pause/resume, deletion, and the
same recurrence editor used by schedule chips in a conversation.

Existing local CLI sessions expose a calendar control in the chat header in the
macOS and Windows desktop app. A user can persist a prompt and recurrence, then
pause, resume, edit, or delete it. Electron main owns the timer and sends due
prompts through the ordinary existing-session NDJSON route, so provider auth,
turn locking, approvals, and transcript persistence keep their normal behavior.
A blank local-provider draft exposes the calendar as **Set up a scheduled task**.
Selecting it starts an ordinary CLI conversation titled **Set up scheduled
task**, sends a setup prompt, and has the agent interview the user one question
at a time. New Codex threads register Cortex's `codex_app` dynamic-tool
namespace; new Meta threads receive the equivalent provider-neutral
`cortex_app` namespace so Muse is never given Codex identity copy. Both expose
`list_projects` and `automation_update`. Claude local turns receive the scoped
`cortex_automations` MCP server and call its `create_scheduled_task` tool. Both
paths persist a task instead of leaving the user with only a proposed schedule.
Each task created during a new setup conversation starts a fresh provider
session when it fires, matching standalone cron behavior. Manually attached
schedules, or tasks created from an existing provider session, continue that
selected session.
Provider availability and setup instructions come from the shared capability
registry rather than UI provider-name branches. Claude, Codex, Meta, Local LLM,
Antigravity, and Grok are enabled conversational adapters today; future
providers can add their adapter without changing the setup action or draft
routing.
An unattended run never grants a new approval: Full mode and remembered
session allowances retain their normal semantics, while a newly requested
approval is denied so the headless turn cannot wait forever.
The scheduler re-arms after system wake and app relaunch. If Cortex was closed
at a due time, it runs one catch-up occurrence after relaunch; an occurrence
already dispatched before a crash is not submitted twice. Web-only Next mode
does not expose native scheduling, and Cortex must be relaunched before a missed
occurrence can run.

