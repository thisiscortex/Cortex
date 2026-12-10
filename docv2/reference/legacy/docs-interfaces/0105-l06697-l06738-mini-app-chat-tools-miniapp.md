## Mini app chat tools (`mini_app_*`)

The `cortex` MCP of every ordinary turn that holds host capability and approval
authority (not live voice, not a delegated subagent) lists eleven tools. They
call `POST /api/mini-apps/agent` with `X-Cortex-Capability` bound to this
loopback origin and the matching active `X-Cortex-Turn-Id` (otherwise `403
mini_app_capability_invalid`). The body is exactly `{tool, arguments}`, at most
8192 characters, with a per-tool field allowlist (`lib/mini-app-agent/contract.ts`).

| Tool | Arguments | Notes |
| --- | --- | --- |
| `mini_app_list` | none | Apps (`gen:<id>` / `app:<installedId>`), Builder, GitHub and Builder Pass state. |
| `mini_app_get` | `key` | App plus release state; job log tail capped at 4000 characters. |
| `mini_app_create` | `template`, `idea` | Needs Builder. Returns the folder and the brief. |
| `mini_app_add` | `path` | Needs Builder. Adopts an existing app folder. |
| `mini_app_repositories` | `key?`, `fullName?` | Lists, or selects (`"new"` = a new private repository). |
| `mini_app_check` | `key`, `kind?`, `signed?`, `macArch?`, `buildWindows?` | Preflight and candidate. |
| `mini_app_release` | `action` (`sync`, `publish`, `stop`, `retry_windows`), `key`, `overwriteRemote?`, release options | All but `stop` wait for an approval card. `publish` requires a Builder Pass, preflights first and refuses `candidate_changed` if tag, commit or repository moved while waiting. |
| `mini_app_install` | `path`, `title?` | Approval card. Provider, slug and session id come from the live turn (or the app's recorded origin), never from arguments. |
| `mini_app_manage` | `action`, `key`, `level?` | `open`, `close`, status reads, `check_update`, `update`, dev run, native prepare/install/build, `set_permission`, `uninstall`, `delete`. `update` and `delete` show an approval card; native steps, permissions and uninstall show the same Electron dialog as the click (`not_confirmed` when cancelled). Desktop only (`desktop_required`). |
| `mini_app_operation` | `operationId`, `waitMs?` (≤25000) | `awaiting_approval`, `running`, `succeeded`, `failed`; readable only by the session that started it, kept one hour in memory. |
| `mini_app_open_builder` | `key?` | Shows Builder's Mini app studio. |

Refusals return an MCP tool error carrying the reason. Approval cards are
mandatory in every permission mode.

Desktop transport: the private bridge action `mini-app-agent` `{operation,
input}` requires `X-Cortex-Appstore-Token` (`ELECTRON_APP_APPROVAL_TOKEN`).
`electron/installed-app-agent.js` runs only an allowlist of the `installed-apps:*`
workspace handlers, with a private event object the handlers accept as the
workspace; `operation: "notify"` sends `mini-apps:agent-event`
`{type: "changed"|"removed"|"open-builder"|"approval", path, entry, sessionId,
pending}` to the main window (preload `installedApps.onAgentEvent`). `approval`
brackets each card: an open Builder overlay of the chat on screen closes while
the card waits and reopens on the same app once answered.

The `cortex_builder` MCP additionally offers `retry_cloud_build` /
`cancel_cloud_build` (`platform`), `get_actions_usage`, `get_publish_channel`,
`get_submission`, `get_builder_pass` and `cancel_github_sign_in`. Submitting an
app, switching the publish channel and entering a Builder Pass or GitHub token
remain studio clicks.

