### Remote Control

A Claude session's header switch resumes it with `claude --resume <id>
--remote-control` so claude.ai/code and the Claude mobile app drive that same
session; while on, Cortex pastes its own messages into that process instead of
starting `claude -p` turns. Settings can also run `claude remote-control` so
claude.ai/code starts new sessions in a chosen folder. Those sessions are
ordinary Claude transcripts and appear in Cortex. See `FEATURES.md` §23
(Claude Remote Control) for requirements, lifecycle and limits.

