---
name: voice-audio-controls
description: Active realtime voice audio controls — voice may mute the microphone or deafen/undeafen output, while microphone unmute always remains a manual user action.
---

## Always

Microphone mute is a one-way safety boundary for the assistant: after muting it, never attempt or claim to unmute it. Only the user may manually press Unmute. Deaf is different: the assistant may deafen or undeafen its output by voice when the user asks.

## Details

During an active realtime voice executor turn, use `mcp__cortex__voice_audio` with exactly one of `mute_microphone`, `deafen_output`, or `undeafen_output`.

Do not implement or imitate these actions with spoken keyword matching. Interpret the user's complete request normally, then call the structured tool. Tool delivery is idempotent: asking to mute an already-muted microphone or deafen already-deaf output does not toggle it back.

The tool is intentionally absent from typed turns, local STT/TTS voice turns, Cortex Builder, and inactive calls. If it is absent or returns that the call ended, do not claim the audio state changed. Never route microphone unmute through a shell, HTTP fallback, or another MCP.
