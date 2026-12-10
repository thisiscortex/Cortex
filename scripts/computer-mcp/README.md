# computer-control MCP server

Gives local CLI agents (Claude **and** Codex) mouse / keyboard / screen control.
Cortex does **not** register this at machine/global scope by default. It injects
the MCP server only for sessions where the in-app `Computer` toggle is enabled,
so normal sessions never see these tools.

## Tools

`get_screen_size`, `get_cursor_position`, `screenshot`, `move_mouse`, `click`,
`double_click`, `drag`, `scroll`, `type_text`, `press_key`, `mouse_down`,
`mouse_up`, `hold_key`, `read_clipboard`, `write_clipboard`,
`open_application`, `get_active_window`, `wait`, `list_displays`.

Action recording (record the user, replay later): `start_recording`,
`stop_recording`, `list_recordings`, `get_recording`, `replay_recording`,
`delete_recording` — see [Action recording](#action-recording-record--replay).

Useful options:

- `screenshot` supports `region: {x,y,width,height}`.
- `click` supports `count` for double/triple-click without changing tools.
- `drag` moves smoothly with `fromX/fromY`, `durationMs`, and `steps`.
- `scroll` supports `axis: "vertical" | "horizontal"` and optional `x/y`.
- `type_text` supports `perCharDelayMs`.
- Key combos include letters/digits, e.g. `cmd+c`, `ctrl+a`, `win`.

## Backends — the agent picks per call

Every tool takes an optional `backend` argument so the agent chooses the best
tool for the job:

- **`nutjs`** (default) — native [`@nut-tree-fork/nut-js`]; fast, no extra
  process. Screenshots shell out to OS-native capture (`screencapture` on
  macOS, PowerShell/System.Drawing on Windows).
- **`pyautogui`** — Python [PyAutoGUI](https://github.com/asweigart/pyautogui),
  driven through a long-lived helper daemon (`pyautogui_daemon.py`). Heavier, but
  a useful fallback when nut.js misbehaves for a given app. Screenshots use
  PyAutoGUI/Pillow.

Both backends share identical coordinate, scroll, and key semantics, so a call is
interchangeable apart from the `backend` value.

### PyAutoGUI setup (one-time, per machine)

PyAutoGUI can live in a local venv next to the server; the daemon uses it
automatically when present. Recreate it with:

```sh
python3 -m venv scripts/computer-mcp/.venv
scripts/computer-mcp/.venv/bin/pip install pyautogui pillow
```

On Windows:

```powershell
python -m venv scripts\computer-mcp\.venv
scripts\computer-mcp\.venv\Scripts\python.exe -m pip install pyautogui pillow
```

Override the interpreter with `PYAUTOGUI_PYTHON=/path/to/python3` if needed. In
packaged builds the local venv is intentionally not copied, so the daemon falls
back to `python3`/`python` from the system path. If PyAutoGUI isn't installed,
only `pyautogui`-backend calls fail; the `nutjs` default keeps working.

## Action recording (record & replay)

The user can teach the agent a workflow by demonstrating it:

1. User: *"record what I do next"* → agent calls `start_recording {name}`.
   This spawns `recorder.mjs` as a **detached** process that keeps capturing
   global mouse/keyboard input after the agent's turn ends (uses
   [`uiohook-napi`](https://www.npmjs.com/package/uiohook-napi); macOS needs
   Accessibility/Input Monitoring on the spawning app — same grants as above).
2. The user performs the workflow by hand.
3. User: *"stop recording"* → agent calls `stop_recording`, which signals the
   recorder via a sentinel file and reports the saved step count.
4. Later — even in another session — *"repeat that"* → the agent calls
   `replay_recording {name}` (optionally `speed`, `fromStep`/`toStep`), or
   reads the steps with `get_recording` and re-executes them adaptively with
   its normal tools.

Raw input is coalesced into steps in the server's own tool-call shape
(`{ delayMs, tool: click|drag|scroll|type_text|press_key|hold_key, args }`):
multi-clicks merge into `count`, press-move-release becomes `drag`, wheel
spins become `scroll`, printable typing becomes `type_text` (US layout
assumed), and combos become `press_key` (e.g. `cmd+shift+s`). Recordings are
JSON files in the recordings dir (`CC_RECORDINGS_DIR`, default
`~/.cortex/recordings`), auto-stop after `maxMinutes` (default 15), and are
capped at 5000 steps.

Caveats: coordinates are absolute, so replay needs the screen laid out like it
was when recorded; the recording tail may contain the actions the user took to
come back and say "stop" (skip with `toStep`); replay aborts on the first
failing step, honors the stop sentinel/failsafe corner between steps, and
reports the failing step number so the agent can adapt.

## Cortex per-session use

In the Cortex session composer, enable `Computer` for the local CLI session that
should control the desktop. The next turn for that session gets a per-spawn
`computer_control` MCP server. Disable the toggle to stop injecting the server
on later turns.

The server receives:

- `CC_SESSION_ID` for audit log attribution.
- `CC_LOG_DIR`, where mutating calls are appended to `computer-control.jsonl`.
- `CC_STOP_FILE`, the current session's exact opaque stop-sentinel path, checked
  before every mutating call. Disabling one session does not block another.
- `CC_RECORDINGS_DIR`, where action recordings and the live recorder's
  state/sentinel files live (shared across sessions).

Mutating calls are rate-limited, audited, and blocked while that session's stop
sentinel is active. Moving the cursor to the top-left corner before a mutating
call writes the same scoped sentinel and aborts with
`user aborted via failsafe corner`.

## Manual global registration (CLI-only opt-out)

Use this only if you intentionally want every matching CLI session on the
machine to see `computer_control`, outside Cortex's per-session toggle.

Paths are absolute, so adjust `REPO`/`NODE` to the machine. `ELECTRON_RUN_AS_NODE`
lets the same entry work when launched by packaged Electron (where the "node"
binary is the Electron executable).

```sh
REPO="$(pwd)"; NODE="$(command -v node)"; SERVER="$REPO/scripts/computer-mcp/server.mjs"

# Claude (-e is variadic — keep -s after it so it doesn't eat the name)
claude mcp add -e ELECTRON_RUN_AS_NODE=1 -s user computer_control -- "$NODE" "$SERVER"

# Codex
codex mcp add --env ELECTRON_RUN_AS_NODE=1 computer_control -- "$NODE" "$SERVER"
```

Verify: `claude mcp list` / `codex mcp list` should show `computer_control`
connected. Then run:

```sh
node scripts/computer-mcp/selftest.mjs --server scripts/computer-mcp/server.mjs
```

It starts the MCP server over stdio and calls `get_screen_size`.

## macOS permissions (required)

The process that *spawns node* — the app (Electron) in production, or your
terminal/IDE in dev — needs, in System Settings → Privacy & Security:

- **Accessibility** — to move the mouse / send keys
- **Screen Recording** — for `screenshot`

Without them the tools run but do nothing / return a black frame.

## Windows caveats

Windows has no macOS-style Screen Recording prompt. The usual blockers are a
locked or RDP-disconnected desktop, a UAC secure-desktop prompt, or trying to
control an elevated Administrator window from a non-elevated app.

## Disable global registration

```sh
claude mcp remove -s user computer_control
codex mcp remove computer_control
```

## Safety

Combined with the engines' `--dangerously-skip-permissions` / `danger-full-access`,
a globally registered server lets a headless resume move the mouse, type, and
read the screen with no Cortex session toggle. Prefer Cortex per-session use;
remove the global server when you do not want that exposure.
