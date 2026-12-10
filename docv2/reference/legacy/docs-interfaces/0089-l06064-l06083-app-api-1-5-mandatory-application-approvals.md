## App API 1.5: mandatory application approvals

On the existing private app socket, `POST /v1/call` accepts method
`approvals.request` with `{requestId, tool, arguments, expiresAt}`. It requires
`approvals:request`; `appId` is injected from the authenticated grant. IDs are
16–100 ASCII letters/digits/underscore/hyphen; tool names are at most 160
letters/digits/underscore/dot/colon/hyphen. Arguments are an object, limited to
8,000 JSON characters for a complete native review; params remain within the
16 KiB host-method limit. Expiry must be in the next five minutes. Unexpected
fields, expired/replayed IDs, bidi control characters and concurrent native
prompts are rejected. The dialog defaults to Cancel.

A positive result is `{approved:true, requestId, tool, arguments, expiresAt}`.
The app must match it to its immutable prepared operation; denial/cancellation
is never permission to run. This does not set a session/remembered/Full-mode
grant. Web-only builds return `approval_desktop_required`; unavailable or
cancelled desktop requests fail closed. HTTP caller disconnect and host shutdown
abort the native dialog. SDK 0.3.0's generic method can invoke the host contract;
clients that need Stop must propagate socket cancellation.

