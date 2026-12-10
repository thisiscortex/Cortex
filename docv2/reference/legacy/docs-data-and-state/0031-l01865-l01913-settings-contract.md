## Settings contract

`lib/settings.ts` owns normalization and backward compatibility. Current fields:

- `autoReplyEnabled`: derived legacy/convenience boolean;
- `autoReplyProviders`: provider enablement, normalized to at most one active;
- `whatsappSystemPrompt`: the persona/system prompt the WhatsApp bot answers
  with (its "soul"), edited from the WhatsApp bot's settings modal (gear icon
  in the sidebar section); falls back to
  a built-in default when blank or missing, capped at 4000 characters;
- `resumeSubscriberEnabled` and `resumeSubscriberProviders`;
- `resumeSubscriberRegistered`;
- `defaultProvider`;
- `permissionMode` (`default`, `plan`, `full`);
- `autoUpdateEnabled`: defaults to true when missing; an explicit false is
  preserved. Controls release checks and the offer banner, not unattended
  installation. About broadcasts an ephemeral same-origin change notification
  after a successful save; the workspace rereads `/api/settings` rather than
  trusting notification data, and reconciles again on focus/visibility;
- `promptSuggestionsEnabled`: defaults to true when missing; false stops the
  Claude flag, the Codex `thread/sample` call and the composer request;
- `agentModelByProvider`;
- `agentReasoningByProvider`;
- `agentFastModeByProvider`: a complete canonical-provider boolean map owned by
  Cortex global `settings.json`; only Claude and Codex may persist `true`, all
  other providers normalize to `false`, and missing/legacy values default off.
  A saved supported-provider preference remains present when the selected model
  or live capability becomes unavailable, but route-time eligibility fails
  closed until support returns. This field never writes Claude
  `~/.claude/settings.json` or Codex `~/.codex/config.toml`;
- `localLlm` (base URL, optional key, runtime/model cache and metadata);
- `installedProducts`;
- `fontScale`; and
- `knowledgeGraphInitialBuildDone`.

Readers tolerate missing/legacy values. Writers save a fully normalized object.
When adding a field:

1. add its type and default;
2. normalize untrusted disk input;
3. preserve backward compatibility;
4. validate route PATCH input;
5. decide whether any value must be withheld from the public GET response;
6. update bot/subscriber subset readers if they need it; and
7. update this document.

Local LLM API keys must never be returned verbatim to the renderer; public
settings expose only whether a key exists.

