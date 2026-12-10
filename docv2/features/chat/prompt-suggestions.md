# Prompt suggestions

Supported providers can emit a bounded next-prompt suggestion after a completed
turn. Suggestions are optional UI assistance, not provider transcript authority
or an automatic send. Late/idle events are scoped to the exact session/turn and
cleaned before display.

Owners: `lib/prompt-suggestions.ts`, provider suggestion adapters, prompt-
suggestion API/settings components.

Verify: prompt-suggestion verifier, late event/session isolation, disable state
and real provider suggestion where supported.
