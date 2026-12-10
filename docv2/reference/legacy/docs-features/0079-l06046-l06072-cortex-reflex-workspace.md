### Cortex Reflex workspace

In the Cortex Reflex section, **Set up workspace** asks for a name (and a
provider when more than one is on) and a required parent folder through the native picker (no default; Create stays disabled until one is chosen) and creates `reflex-<name>` in
the chosen folder as a project named `reflex <name>` with three sessions, titled and iconed in the
sidebar (accent-coloured, 15 px, at the right edge of the row): **Settings** (gear), **Stimulus** (bolt) and **Action** (activity). The
Stimulus and Action sessions start first, each with one short priming turn; the
Settings session then starts with a prompt carrying both session ids, the folder
and the `cortex_reflex_*` tools. It interviews the user one question at a time
(what wakes the Action session, what it should do, and how it fires: a Cortex
schedule attached to the Stimulus session, launchd on macOS, Task Scheduler on
Windows, cron/systemd on Linux, or an outside caller), shows a plan for
confirmation, then applies it. The Stimulus session is "updated" through
`STIMULUS.md` in the workspace folder, which Cortex creates with a
not-configured template and which Stimulus reads whenever it is woken; the
Settings session rewrites it with the conditions and the exact webhook `curl`.
A native scheduled task is bound to the session that creates it, so the Settings
session creates the schedule for Stimulus with the `cortex_reflex_schedule_status`
and `cortex_reflex_schedule_set` Cortex MCP tools, which write the same task
record the Electron scheduler runs. Only Stimulus sessions of workspaces can be
targeted, at most 10 schedules are kept, a MINUTELY rule needs INTERVAL of 5 or
more (each fire is a real turn), and every change shows an approval card. A scheduled Codex turn runs sandboxed without network and cannot be approved, so the webhook `curl` needs the Stimulus session at Full access, which the tool's `fullAccess` option sets after the user approves it. Settings
asks before turning Reflex on, sending a test or creating a system job. The links are Cortex display state (`reflex-workspaces.json`) saved only
when all three sessions exist; a failure leaves ordinary sessions and no icons.
Creating a workspace uses one short turn on each of three sessions of the chosen
provider.

