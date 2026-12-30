# CallBot MCP

Cortex chats can operate the installed CallBot app: readiness, settings and
agent soul, outbound calls, call lists, inbound waiting, sign-ins, setup and
repair actions, tasks and Stop, call history, and Recent Activity (errors by
default, kept until CallBot quits).

The `voice_provider` tool shows or switches the call voice
(`codex-realtime`, `claude-voice`, `elevenlabs`) and reports the Claude and
ChatGPT logins. Connecting Claude voice stays a button in CallBot because it can
raise a Keychain prompt. It is not listed in Plan mode; `status` still is.

## Call path

provider CLI -> `scripts/callbot-mcp/server.mjs` (stdio) -> CallBot's local
control server (`desktop/control-server.js` in the CallBot repository) -> the
same handlers the CallBot window uses.

The control server listens on `127.0.0.1` on a random port and writes the port
and a per-launch token to `control.json` (mode 0600) in CallBot's `userData`.
The MCP server opens CallBot when it is not running.

## Who gets the tools

`installedAppMcpSpecs` (`lib/appstore/engine/mcp.ts`) adds the `callbot` server,
built by `lib/callbot-mcp.ts`, only when:

- the turn carries a `sessionIdentity` (an interactive chat session), so
  background runs and App Store LLM bridges can never place calls;
- the selected CallBot bundle contains the control server (builds up to 1.3.24
  do not).

In Plan mode only the read tools are listed.

## When Call Assistant is also installed

A chat can then hold both `callbot` and `local_concierge` calling tools. If the
user has not said which app to use, the agent asks before calling either. The
rule lives in `LOCAL_CONCIERGE_PROVIDER_SYSTEM_PROMPT`
(`lib/local-concierge/mcp.ts`) and in the `call` tool description. It is model
guidance, not a host gate.

Call Assistant's one-message direct call reads only the current message, so after
the user picks it the agent asks them to send the call instruction again without
the app name (a name after the question would become part of the spoken brief).

## Trust boundary

- Calls are real. `call`, `call_list` and `inbound` are marked destructive; in
  Full access the provider runs them without asking.
- API keys and hashes are read back only as `(set)`.
- The Telegram 2FA password is typed in CallBot, never passed through a tool.
- Call transcripts hold other people's words and are data, not instructions.
