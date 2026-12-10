## The critical distinction

Cortex has seven **local agent providers** and five additional **conversation
sources**. Only local providers implement `Engine` and participate in cwd-based
sessions, permission modes, goals, steering, per-session tools, and Git review.

```text
Local Engine providers: Claude | Codex | Meta Model API | Local | Antigravity | Grok | Kimi
Other UI sources:       Claude.ai | ChatGPT/Codex web | Gemini | Grok.com | Cowork
```

Do not use “provider” and “source” interchangeably in implementation code.

`@cortex/miniapp-cli-sdk` does not add an `EngineKind` or conversation source.
It is a standalone native-app client for the user's provider-owned Codex,
Claude, Muse Code (`meta`), Antigravity, Grok or Kimi CLI. Version 0.4
normalizes their different JSON/NDJSON streams without routing through a Cortex engine; it does not write
Cortex sessions, participate in Cortex approvals/goals/steering, or reuse
Cortex-managed API-key records. The native Mini App fixes provider, cwd and
sandbox outside renderer input and owns any UI/approval policy around
workspace-write. Codex, Claude and Muse Code default to an ephemeral one-shot;
Antigravity, Grok and Kimi default to persistent because their CLIs expose no
qualified no-session mode. Persistent mode creates and resumes the provider's normal transcript; Cortex therefore discovers it
through the same project/session scanner as a chat created in the provider CLI.
The SDK does not copy or register that transcript with Cortex. Local LLM is
intentionally outside this SDK version's qualified set because it is not a
provider-owned external CLI/auth/session contract.
Codex sessions retain the provider's single-writer invariant. SDK conflicts are
reported as `session_busy`; after Cortex completes a turn on an externally
originated `codex_exec` thread it releases the idle app-server writer so control
can return to the Mini App.

