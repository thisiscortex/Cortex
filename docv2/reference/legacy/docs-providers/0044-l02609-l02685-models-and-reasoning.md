## Models and reasoning

`lib/agent-config.ts` contains fallback model metadata and normalization.
`lib/agent-models.ts` is the live catalog layer. Catalogs are cached, with a
shorter TTL for error/fallback results.
A live catalog or verified Fast probe past its 5-minute cache age keeps answering
for up to an hour while one refresh runs behind the read; failures and the strict
AI Trader catalog never do. Claude probes pass `--strict-mcp-config`, because
starting MCP servers takes longer than the rest of the probe and the model list
does not depend on them (`--bare` would skip the OAuth login), and close stdin,
because `claude -p` otherwise waits about 3 s for piped input. Codex base, strict
and Fast discovery share one in-flight `codex debug models`.
Claude model discovery skips transcript scanning when its configured model is
present and enabled in the CLI catalog. Otherwise `lib/claude-model-history.ts`
scans file metadata asynchronously, retains the newest 20 candidates, and reads
complete JSONL records backward in 64 KiB chunks until the latest real model is
found. It preserves synthetic/corrupt-file fallback and UTF-8 record boundaries;
memory follows the inspected record size rather than a whole-file split/reverse.
The existing catalog cache and in-flight coalescing remain in effect.
Automatic picker discovery waits for the target conversation's existing
auxiliary-readiness signal, leaving cached choices visible while history loads.
It runs once per provider visit; changing sessions inside that provider does
not launch another discovery. Empty setup, new drafts and history errors still
release discovery, and explicit model refresh/configuration paths stay direct.

Claude Code's `/config` still lists credits-only models (Fable) for a Pro
account. When `~/.claude.json` reports `oauthAccount.organizationType` of
`claude_pro`, the catalog keeps Fable disabled with
`upgradeUrl: https://claude.ai/upgrade` unless `hasExtraUsageEnabled` is true
and the cached `tengu_usage_overage_included_models` entitlement names the
Fable family. An entitled family remains selectable through every provider
alias; an absent, stale or disabled Extra Usage signal fails closed. Disabled options are
never normalized into a selection; the composer's `ModelPicker`
(`components/session-workspace/ModelPicker.tsx`) shows them with an info icon
and **Requires upgrade**, and clicking one opens the upgrade page in the
external browser instead of selecting it.

The selected model and reasoning value are saved per provider in
`settings.json`. A provider may return a model newer than the static fallback;
Claude and Codex settings intentionally preserve non-empty live values rather
than replacing them with a stale fallback.

Fast capability metadata is added only by
`getSelectableAgentModelCatalog`, which serves Cortex chat pickers and chat
turns. Base and strict catalog consumers keep their existing rows and latency,
so AI Trader, CRM, council, App Store inference and other headless work neither
probe nor inherit Fast. Claude requires a bounded successful session-only Fast
probe and a reviewed supported Opus row; Codex requires both an enabled
`fast_mode` feature and one unambiguous provider tier named Fast. Probe timeout,
old client, malformed output, unavailable account/policy, fallback catalog, or
unknown model fails closed by omitting the capability without discarding the
otherwise valid model catalog. Fast probe results use their own bounded cache
and in-flight coalescing and are cleared with catalog invalidation.

The app-wide `agentFastModeByProvider` preference is stored independently for
Claude and Codex. A saved On value survives temporary capability loss or an
unsupported model selection, but execution remains Standard until the final
model is eligible again. Other providers always normalize to Off.

Successful engine results carry the effective primary model. Claude prefers the
model observed in its streamed message-start payload; Local returns the model
selected after endpoint probing; Codex, Antigravity, and Grok use an observed
protocol value when available and otherwise the validated model passed to the
provider. The local session routes add this value to each real provider
invocation's `done` event. Synthetic `/goal` metadata replies remain model-free.

Provider transcript readers copy model identity onto normalized assistant
messages even when usage is absent. Claude reads assistant JSONL model fields,
Codex and Local follow rollout turn-context metadata, Antigravity follows model
steps, and Grok prefers per-assistant model IDs with its session model as a
fallback. The UI uses usage-model metadata only as a non-estimated compatibility
fallback and never rewrites a provider reply to add the disclosure.

Provider-reported context usage drives the composer's indicator where available;
model context windows and visible-transcript estimates are the compatibility
fallback. Estimated values are display guidance, not provider billing truth.

