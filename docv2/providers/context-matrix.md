# Provider context matrix

Status: current merged code, re-audited 2026-12-09; Muse guide-only row
updated 2026-12-14. “Present” means the engine wires the field; it is not
live-provider proof.

## Stable and volatile text delivery

| Backend | Stable Cortex guidance | New turn | Resumed turn | Volatile hidden context |
| --- | --- | --- | --- | --- |
| Claude | `--append-system-prompt`; snapshot disabled when supported | current | current | prompt on stdin |
| Codex | app-server `developerInstructions` | current | developer-role `thread/inject_items` before turn, only when the thread's newest Cortex guidance differs | separate user-role injection when supported; inline fallback |
| Meta API | Codex app-server developer instructions plus Meta identity | current | same as Codex | same as Codex |
| Local | isolated Codex app-server developer instructions | current | same as Codex | same as Codex |
| Antigravity | no native system channel; wrapped as hidden runtime memory | current, user trust tier | current, user trust tier | same prompt block |
| Grok | CLI `--rules` or ACP `_meta.rules` | current | current on ACP load | prompt/prompt file |
| Kimi | `<system-reminder>` prefixed to ACP prompt | current | **not reapplied** | prompt |
| Muse subscription | concatenated before prompt in one MSP text item; `displayText` stays clean | current, user trust tier | current, user trust tier | same text item |

The delivery role matters. Antigravity, Kimi and Muse do not currently provide
the same native authority boundary as Claude/Codex/Meta API/Local/Grok.

## Tool and guide attachment

| Backend | `cortex_context` | action `cortex` | Computer | Obsidian | installed App MCP | automation transport |
| --- | --- | --- | --- | --- | --- | --- |
| Claude | yes | yes | opt-in | opt-in | yes | `cortex_automations` MCP |
| Codex | yes | yes | opt-in | opt-in | yes | dynamic tools on new thread; MCP on resume |
| Meta API | yes | yes | opt-in | opt-in | yes | dynamic tools on new thread; MCP on resume |
| Local | yes | yes | opt-in | opt-in | yes | `cortex_automations` MCP |
| Antigravity | yes | yes | opt-in | no engine wiring | yes | `cortex_automations` MCP |
| Grok | yes | yes | opt-in | no engine wiring | yes | `cortex_automations` MCP |
| Kimi | yes | yes | opt-in | no engine wiring | yes | **not wired** |
| Muse subscription | guide-only (list/read) | management-only subset | opt-in | no | no | no |

Surface/product/turn predicates can still remove a listed capability. Builder
uses its own action MCP; messenger profiles deliberately strip ordinary Cortex
capabilities; voice has its own routing.

`cortex_context: yes` means the provider receives the shared server, not a
guide-only reader. Its baseline surface is `list_capabilities`,
`read_capability`, `memory_search`, `memory_write` and `memory_forget`.
`ask_user_question` appears only with valid route-scoped question routing.

## Verification coverage

On 2026-12-09 both `verify:system-prompts` and
`verify:cortex-capability-context` passed. The first directly proves:

- Claude stable guidance on new/resumed turns;
- Codex developer guidance and hidden-context injection/fallback;
- Grok CLI `--rules`;
- shared workspace and installed-app-authoring prompt builders.

It does **not** directly exercise Local, Meta API, Muse subscription,
Antigravity, Grok ACP, or Kimi. The capability verifier checks static attachment
anchors for Claude, Codex, Meta API, Local, Antigravity, Grok, Kimi and Muse,
then executes the real context server's allowlist, size/timeout, memory-tool
inventory, question-routing and guide-only-profile contracts, plus the
Muse-specific core/index rendering. It does not start those provider engines
or prove the complete text + MCP matrix above.

## Known gaps, not documentation ambiguity

1. Kimi resumed turns do not receive the current `systemPrompt` because
   `lib/kimi-acp-runner.ts` applies it only when `!resumeId`.
2. (Fixed) Muse subscription now attaches a guide-only `cortex_context`
   profile and receives backend-specific guidance that omits unavailable
   tools. See [`meta-muse.md`](meta-muse.md).
3. Kimi receives no native automation server even though other typed engines
   have a scheduling transport.
4. The main system-prompt verifier does not cover six backend paths listed
   above.

Remediation is tracked in [`context-plan.md`](context-plan.md).
