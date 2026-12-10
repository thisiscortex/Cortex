# Message reveal and turn-limit recovery

Message reveal progressively exposes newly arrived assistant content while
preserving selectable/copyable text and stable layout. Reveal state belongs to
the rendered message identity and must not rewrite provider transcript content.

Turn-limit handling classifies context/capacity failures and presents a focused
recovery notice instead of a generic fixable error. Recovery may compact or ask
the user to start a continuation only through the existing provider/session
owners; it does not silently resend a mutation or claim success.

Owners: `lib/message-reveal.ts`, `components/message-reveal/`, message-reveal
store slice, `lib/turn-limit/`, `components/turn-limit/` and chat body/shell.

Verify: `verify:message-reveal`, `verify:turn-limit`, streaming/copy/selection
regressions and real context-limit behavior on a disposable session.
