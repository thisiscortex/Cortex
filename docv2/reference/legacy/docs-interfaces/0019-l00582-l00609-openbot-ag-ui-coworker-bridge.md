## OpenBot AG-UI coworker bridge

`POST /api/openbot/ag-ui` accepts only `application/json` after validating
either `x-openbot-agent-token` or bearer `Authorization` against OpenBot's
installer-managed `MANAGED_AGENT_TOKEN`. Authentication happens before the body
is read. The body is capped at 1,000,000 bytes and the supported profile
requires bounded non-empty `threadId`, `runId`, and `messages`; it accepts at
most 100 text/system/developer/assistant/tool messages, 256 text parts per
message, 64 client tools, 16 tool calls per historical assistant message, 64
KiB per tool schema, and 256 KiB of tool schemas in aggregate. Text-only content parts are accepted; multimodal,
activity, and reasoning messages are not part of this OpenBot profile.

Pre-stream failures are no-store JSON `{ error, code }`: `401`
`openbot_ag_ui_unauthorized`, `415` `openbot_ag_ui_content_type`, `413`
`openbot_ag_ui_body_too_large` or `openbot_ag_ui_limit_exceeded`, `400`
`openbot_ag_ui_invalid_json` or `openbot_ag_ui_invalid_request`, and `499`
`openbot_ag_ui_run_aborted` when body transport is cancelled. A valid request
returns `text/event-stream` containing the supported standard subset:
`RUN_STARTED`, `TEXT_MESSAGE_START/CONTENT/END`,
`TOOL_CALL_START/ARGS/END`, `RUN_FINISHED`, and `RUN_ERROR`. Provider exceptions
never cross the boundary; the stream reports `openbot_ag_ui_provider_error`.

OpenBot resends the complete external thread and executes a frontend tool after
the tool-request run finishes. Cortex does not persist that thread as a native
session and does not emit provider-observed tools as executable frontend calls.
The HTTP request signal cancels only this ephemeral provider run; it does not
invoke the durable Cortex session Stop contract or persist a stopped session.

