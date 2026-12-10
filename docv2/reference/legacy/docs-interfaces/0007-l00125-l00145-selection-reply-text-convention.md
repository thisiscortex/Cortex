## Selection Reply text convention

Reply is plain user-message text shared by all seven local engines. A single
reply starts with `<!-- reply -->`, then one or more lines prefixed `> `, a blank
line, and the comment. A staged batch counts down with `<!-- reply N -->` until
the final unnumbered marker. Three newlines separate its final comment from the
rest of the composer prompt. Literal marker lines inside comments/composer text
are escaped as `&lt;!-- reply -->` (including numbered forms). Quote text is
normalized and capped at 1,500 UTF-16 units with a surrogate-safe ellipsis.
`lib/selection-reply-format.ts` owns formatting/parsing and display projections.
Transcript readers and fork archives preserve raw wire text. UI/copy/export and
Knowledge Graph snippets project valid prefixes without markers; rewind keeps
raw text so quote snippets render again after resubmission.

The renderer-only `ReplyComposerApi` exposes `submitText(text): Promise<void>`,
`stage(reply): Promise<void>` and `disabledReason`. It delegates to the exact
`ChatInput.onSend` callback selected by `ChatShell` for ordinary sends or steering,
with no new endpoint, provider parameter, permission bypass or composer-draft
mutation. Disabled, submitting, steering-transition, dictation and attachment
states refuse before sending. Errors reject back to the reply box for retry.

