---
name: memory
description: Long-term memory across sessions — how relevant beliefs reach your prompt, when to search deeper with memory_search, and the narrow set of things worth recording with memory_write.
---

## Always

Relevant beliefs are already injected into your prompt inside a `<cortex_memory>` block. They are notes, not verified truth — the user may have changed their mind since. Anything marked `UNVERIFIED` is past its recheck window: confirm it before relying on it, and never assert it as current fact.

Record a belief only when the user states something that will still matter in a later session. Recording noise is worse than recording nothing: every stored belief is re-injected into future turns and quietly steers behaviour.

## Details

### Reading

`mcp__cortex_context__memory_search` looks deeper than the injected block. Reach for it when a topic clearly has history you were not given — the user references an earlier decision, or asks why something is the way it is. Pass `include_superseded: true` to see what a belief replaced; that is how you answer "didn't we decide the opposite before?".

Do not call it on every turn. The injected block already covers the common case.

### Writing

`mcp__cortex_context__memory_write` takes one belief:

- `subject` — a short dotted topic key such as `tooling.package-manager` or `git.branching`. Reuse the obvious key rather than inventing a unique one: two beliefs sharing a subject is exactly how a contradiction is detected.
- `kind` — one of `preference`, `decision`, `constraint`, `fact`, `reference`.
- `claim` — one sentence.
- `why` — the reason, when the user gave one. A decision without its reason is much less useful later.
- `scope` — `global` for facts about the user that follow them across every project; `project` (the default) for anything tied to this codebase.

Write when the user's intent is to fix something going forward: they set a standing rule, settle a choice, state how they want to be worked with, or ask you to remember something. Judge that from the meaning of the whole request, exactly as you would judge any other request.

Do not keyword-match. There is no trigger phrase list, in any language — "from now on", "désormais", "これから", and a sentence that merely implies a standing rule all deserve the same reading. The user writes and speaks in whatever language they like, often mixing two in one message; interpret it and act, never wait for a particular wording. A request to save something is equally valid if it never uses the word "remember".

Write the `claim` and `why` in the language the user used. They are quoted back into future prompts and shown to the user, so a Vietnamese decision stored in English reads wrong and retrieves worse. Keep `subject` a canonical English dotted key regardless — that is what makes the same topic collide when it is raised later in a different language.

Do not write task status, what you just did, transient state, or anything a later session could read straight out of the code or git history.

### Contradictions

A new claim on a subject that already has one never overwrites it. The older belief is kept and marked superseded, and `memory_write` tells you when this happened. When it does, say so — the user should know their earlier position was recorded and has now been replaced.

Use `memory_forget` with an id from `memory_search` when a belief is simply no longer true and nothing replaces it. It stops being recalled; the record is kept for audit. Nothing deletes memory outright.
