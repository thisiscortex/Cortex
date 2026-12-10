### ChatGPT/Codex web

The source lists conversations with pagination, reconstructs the active branch,
streams sends, uploads attachments, proxies generated files, and transcribes
voice with the signed-in Codex/ChatGPT account. Its side-chat **Plus** control
can select files directly; they are uploaded with the next sent message.
Its side-chat search uses ChatGPT's account-wide index rather than only the
loaded recent-conversation page, and each result shows the matching excerpt plus
its conversation date when the backend supplies them. The search spans chats and
library files behind an **All / Chats / Images / Documents** filter row: chats
open in the side chat; library images show a thumbnail; and documents show a
file icon. Clicking
an image or document opens a reusable preview lightbox (`MediaPreviewModal`) —
images render inline, documents show a placeholder with a download action
(inline document rendering is deferred) — and every media/document row also has a
direct download action. Image thumbnails and file bytes are proxied through the
fast chatgpt.com path (`/api/codex/library-thumb`, `/api/codex/library-file/[id]`).
ChatGPT automation tool results render as scheduled-task chips. Their detail
sheet reads live run state and can pause, resume, or edit the recurrence through
ChatGPT; ChatGPT remains the execution and persistence owner.

**Lock chat.** Right-clicking a ChatGPT row in the sidebar Chat tab or the
side-chat popup offers **Lock chat**, the same account-level lock as the ChatGPT
desktop app (server-side, protected by the account's 4-digit PIN). It is not
Cortex's own encrypted local chat lock and shares no state with it. A locked
chat disappears from ChatGPT's recent list and search and cannot be read without
the PIN. A **Locked chats** group sits at the top of the list whenever the
account has a PIN (the server cannot say whether any chat is locked without the
PIN); it stays collapsed until the user
enters the PIN (**Show locked chats**); it then lists the locked chats' titles,
matches them against the popup's search box (ChatGPT's own search never returns
them). Clicking a locked row opens the chat in place and it stays locked: it can
be read and continued, and does not move to the recent list. **Remove lock** per
row (ChatGPT's "unlock permanently") is the only action that returns a chat to the
normal list. The PIN is typed per action, kept only in renderer memory
(`lib/locked-chats-session.ts`; about a minute of idle time, renewed by each
request of an opened locked chat), sent to Cortex's own conversation route in the
private `x-cortex-locked-chats-pin` header for those chats only, and never stored,
logged or put in a URL. Images inside a locked chat are not loaded (an `<img>`
request cannot carry the header). A wrong PIN, a PIN lockout (`pin_locked`), a missing account PIN or any
server refusal is reported inline as "Lock failed" / "Unlock failed"; there is no
fallback. Only ChatGPT rows get the menu (`serverChatLock` in
`lib/ui-conversation-sources.ts`). Opening or sending to a locked chat returns a
typed 423 "This ChatGPT chat is locked" instead of a generic error.

