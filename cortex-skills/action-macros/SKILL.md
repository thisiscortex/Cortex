---
name: action-macros
description: Desktop action macros (system-wide click/keyboard recordings), distinct from internal-browser page recordings.
---

## Always

Desktop action macros are separate from Browser action recordings — do not treat internal-browser savedActionRecordings as their source of truth. To replay one, use the computer-control MCP tools, not this API.

## Details

If the computer-control MCP recording tools (list_recordings, get_recording, replay_recording) are not available, tell the user Computer control must be enabled for this session; use GET {{origin}}/api/action-macro only to check recorder status or saved macro names.

Desktop action macro API for this app: {{origin}}/api/action-macro.

Replay saved macros with the computer-control MCP replay_recording tool when Computer control is enabled.
