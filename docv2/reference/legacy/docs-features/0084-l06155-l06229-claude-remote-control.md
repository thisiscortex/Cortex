### Claude Remote Control

Two ways to reach this computer from claude.ai/code and the Claude mobile app,
both run by the Claude Code CLI with the user's own claude.ai login (no Cortex
backend):

**Per-session switch (like Claude Desktop).** The Remote Control button in a
Claude session's header (`components/claude-remote-control/RemoteControlSessionButton.tsx`)
opens a switch. On, `lib/claude-remote-control/session-manager.ts` resumes that
session in an interactive CLI, `claude --resume <id> --remote-control <title>`,
in a pty in the session's folder. The CLI mirrors the session with its history to
claude.ai/code (`/remote-control is active · … claude.ai/code/session_…`) and runs
turns sent from there on this machine; Cortex shows them through its normal
external-transcript observation. While on, that one process owns the session: a
message typed in Cortex is pasted into it (bracketed paste, then Enter) by the
existing-session turn route instead of starting a `claude -p --resume` turn, so the
transcript never has two writers. For the same reason the start route
(`app/api/claude-remote-control/session/route.ts`) refuses with 409
`session_owned_elsewhere` while a Cortex turn runs in the session or another live
Claude Code process holds it — Claude Desktop, a terminal `claude`, or a session the
folder server spawned — read from the CLI's `~/.claude/sessions/<pid>.json`
registry (`lib/claude-remote-control/session-owner.ts`). The switch is independent
of the folder server: it needs neither its toggle nor its folder, and the folder
server's spawn and permission settings do not apply to it. Tool approvals for those turns are answered on
claude.ai. In a folder Claude Code has not trusted yet, the TUI first shows
an arrow-key trust menu (cursor on "No, exit" by default); Cortex shows it as
*Needs confirmation* and Yes sends Down + Enter. The popover's log shows the
CLI screen while connecting, for diagnosis. Nothing is persisted or restarted — the switch is off after an app
restart or a CLI exit, as in Claude Desktop — and the pty hangs the CLI up if the
server dies. Other Cortex automation that starts its own Claude turns (voice,
goals, error-fix) is not routed through it yet.

**Folder server (Settings).** Settings → Remote control → **Claude Remote Control** makes this computer reachable from
claude.ai/code and the Claude mobile app, the way Claude Desktop is. Cortex adds
no backend: it supervises the Claude Code CLI's own server mode,
`claude remote-control --spawn <same-dir|worktree> --permission-mode <mode>`,
which registers the machine as an environment on the user's claude.ai account
(the environments bridge Claude Desktop also uses: register, poll for work,
stream session events over HTTPS). Sessions started from the web run here as
ordinary Claude Code sessions under `~/.claude/projects`, so Cortex lists them
like any other local Claude session.

- **Requirements.** Claude Code CLI signed in with a claude.ai subscription
  (`claude auth login`); API-key logins are refused by the CLI. Windows is not
  verified.
- **Process.** `lib/claude-remote-control/manager.ts` runs the CLI in a pty (it
  exits silently without a terminal) in the chosen folder. Turning the toggle
  off sends Ctrl+C so the CLI deregisters, then escalates to SIGTERM/SIGKILL of
  the process group. The pty closing on server exit hangs the CLI up; exit
  cleanup and `.claude-remote-control.pid` reaping cover the rest, as for the
  messenger sidecars.
- **Questions are the user's.** First-run consent ("Enable Remote Control?
  (y/n)") and folder trust ("Trust <dir>? [y/N]") surface as *Needs
  confirmation* with the CLI's own text and Yes/No buttons; Cortex never answers
  them itself. Answering No is final: the CLI exits, Cortex turns the toggle
  off and explains, instead of restarting into the same question. `--spawn` is
  always passed so the CLI never stops at its spawn-mode question.
- **Lifecycle.** The enabled flag persists in `claude-remote-control.json` and is
  honoured at server boot (`instrumentation.ts`). An unexpected exit restarts
  with backoff (5 s doubling to 5 min, reset once Ready); login, subscription,
  missing-CLI, missing-folder and pty errors stop instead and are explained.
  Changing folder, spawn mode or permission mode restarts the server.
- **Permission modes offered:** Ask (`default`), Accept edits, Plan.
  `bypassPermissions`, `dontAsk` and `auto` are deliberately not offered for
  sessions driven from another device.
- **Not covered:** the claude.ai *chat* "device" picker (Claude Desktop's
  computer/files connection). That uses Claude Desktop's signed device identity
  and cannot be reproduced by Cortex.

Verification: `bun run verify:claude-remote-control` (parser on recorded CLI
strings, config normalization, and the manager end to end in a real pty against
`scripts/claude-remote-control/fake-claude.mjs`). The live registration is a
manual check: enable it, confirm the status reaches *Connected*, and see the
machine listed under "Choose environment" on claude.ai/code.

