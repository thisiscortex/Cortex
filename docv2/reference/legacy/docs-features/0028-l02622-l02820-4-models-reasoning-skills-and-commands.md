## 4. Models, reasoning, skills, and commands

Each provider has a model catalog and saved active model. Claude, Codex,
Antigravity, and Grok prefer live provider discovery with cached fallback
metadata. Claude Pro models funded through Extra Usage remain selectable only
when the local account cache confirms both Extra Usage and the model-family
entitlement; otherwise the picker keeps its existing upgrade gate. Local models
come from the configured endpoint.

**ChatGPT Web models (GPT x Codex app).** With the GPT x Codex App Store app
installed and signed in once, the Codex picker also lists the ChatGPT Web models the
signed-in ChatGPT account offers (for example ChatGPT Web — Medium or Pro). A Cortex
chat on one of them runs as a normal Codex session: the app starts hidden in the
background, the transcript, Stop and compaction work, and `~/.codex/config.toml` is
not modified. The model answers from the task context only and cannot use local
tools. These models are available only in Cortex chats; App Store apps, AG-UI app
inference, AI Trader, CRM, council and voice delegation never use them. When the
ChatGPT session expires the turn fails with a sign-in error and the user opens the
app from the App Store once more.

Each successful local provider invocation reports its effective model in the
session stream. Transcript readers also normalize model metadata independently
of usage, so turns without token accounting and historical turns with a model
change can still show the correct model. Synthetic local `/goal` status, pause,
or clear replies omit the attribution because they do not invoke a provider.

Reasoning options depend on the selected model. Antigravity expresses reasoning
in model names. Local endpoint behavior may not honor every Codex harness
setting.

**Fast mode (Claude and native Codex).** When the selected live model has a
verified provider capability, the main composer and regular chat popup show the
same compact **Fast** control after Reasoning. The preference is app-wide but
stored independently for Claude and Codex, defaults off, and is applied to the
next request only. After provider support has been verified, switching to an
unsupported model hides the control and explicitly requests Standard without
discarding the saved preference; Cortex never switches models to make Fast
available. An older or unverified CLI receives no new transport field. The server derives the effective
mode again after final typed/voice model selection, so a renderer cannot supply
its own tier. Fast may cost more, and provider policy may fall back to Standard;
Cortex does not replay the turn because admission may already have consumed work
or billing.

Fast mode does not change reasoning, permissions, tools, MCPs, prompts, or
transcripts. It is absent from Meta, Local, Antigravity, Grok, Kimi, ChatGPT Web,
side chat, compaction, realtime speech/relay threads, error-fix, AI Trader, CRM,
council, AG-UI/App Store inference, automations, messenger/Cortex Reflex work,
and other unattended/headless calls. Voice model routing is separate and exposes
only Balanced or the exact Chat model; legacy voice `fast` values migrate to
Balanced.

The `/skill` picker scans provider-native system, personal, user, project, and
installed-plugin skill locations. Command skill definitions under
`scripts/command-skills/registry.json` can be installed lazily when their slash
command is first used.

CLI-backed composers except Kimi expose a Cortex-native **Ponytail** selector
with `off`, `lite`, `full`, and `ultra` modes. It is off for every new session
unless the user explicitly enables it, then persists with that conversation and
applies to typed turns and durable realtime voice executor work. Cortex bundles
a compact, MIT-attributed adaptation of Ponytail v4.9.0; it does not install or
run the upstream plugin, hooks, MCP server, marketplace, or provider
configuration. The guidance explicitly leaves the user request, repository
instructions, trust-boundary controls, architecture, documentation, and
verification authoritative. Kimi remains excluded until its ACP continuation
path can replace developer instructions reliably on an existing session, and
isolated business-call speech never inherits Ponytail.

Installed response-style add-ons apply automatically to supported ordinary
typed local conversations. A successful installation selects its declared
style as Cortex’s default, so existing and new Claude or Codex chats inherit it
on their next provider turn without a slash command. The compact **Style**
control reads the effective state back from Cortex, offers **Use Cortex
default** or a conversation-specific **Normal** override, and lets the user
change the global default. A change made while a turn is active is marked for
the next provider turn. Unverified providers remain visibly unavailable with a
reason and receive no partial response-style activation. Native same-name
skills remain separate from the Cortex-managed style metadata, so a slash
command cannot invoke both owners.

Assistant avatars in ordinary typed Claude/Codex chats are also the entry point
for **Brains**. The picker, manager, accessibility labels, errors and agent
guidance all use the Brains name. Internal `perspective` API routes, storage
paths and preference keys remain stable so existing profiles, pins and session
selections continue to work. A Brain models evidence-backed problem framing,
decision heuristics, transfer limits and uncertainty, and uses the selected
persona as an explicit AI-simulated conversational identity without cloning the
person's voice. It answers identity, background, strength, belief and approach
questions in first person from the selected evidence instead of falling back to
the provider identity. It never invents private memories, current access,
endorsement or off-source actions. The Manage footer persistently discloses that
the identity is AI-simulated; ordinary identity answers do not add provider or
roleplay disclaimers. Persona labels are normalized to one line, reject
instruction-shaped content, and enter host guidance only as delimited data.
Users can paste a public YouTube channel or a single video URL (`watch?v=`,
`youtu.be`, or `/shorts/`). Channel input keeps its existing scan/review flow
and newest-ten default. Video input starts with only the pasted video;
**Choose more from this channel** explicitly discovers other candidates,
selecting none automatically and retaining the original even outside the latest
thirty. Users can select at most twenty total videos, choose a category and
confirm before building. A channel discovery failure leaves video-only creation
available. Metadata resolution does not promise public captions. Users can also provide a transcript/local
audio or video source; Cortex builds one bounded Markdown artifact and keeps its
source provenance under private local state. Manual creation keeps its
200-character minimum visible below the transcript field, shows the remaining
character count while incomplete, and confirms when the source is ready. The
selected Brain is scoped
to the exact provider/home/session, applies on the next turn, and can be cleared
with **Normal**. Domains describe evidence coverage rather than locking the
agent into a profession. Voice, Chat HUD, Builder, web conversations and
unqualified providers do not receive this layer. Cortex includes 68 alphabetical
default Brains derived from the pinned `VicPitic/the-brains` corpus. They
are read-only and clearly labelled **Default**; user-built Brains stay
deletable. The avatar picker shows pinned Brains in the user's saved order. If the current
Brain is not pinned, it appears once above those entries with **Current · Not
pinned**, including when no Brains are pinned. Selecting a Brain does not
automatically pin it; choosing Normal removes that temporary entry. The current
selection stays visible during loading, receives initial keyboard focus, and is
marked as selected. The 68-entry library never floods the chat surface.
The picker footer has a single **Manage** action that opens the Brain manager,
where Brain creation is available.
YouTube creation shows a labelled progress bar while resolving sources and building.
Transcript progress counts processed selected videos, including failures; compilation
and saving use an indeterminate bar rather than an estimated overall percentage.
Closing Brain Manager does not cancel an accepted build: a compact in-app popup
continues showing the same job progress and can reopen Manager. Terminal results
remain available until acknowledged. Progress sits in a fixed dock above Manager's
Build footer, outside the library scroll. A workspace-level observer retains
YouTube jobs discovered or started in this window and keeps their popup visible
across conversation switches. Open returns to the owning session's Manager;
background completion never selects a Brain into another chat. These process-memory jobs
do not survive a server/app restart. Transient status-read failures retain the last
known progress and mark it unavailable until polling recovers.
After the server accepts a Brain change, the ordinary Claude/Codex chat shows a
persistent **Changed to [Brain] · Applies from the next message** divider with a
24 px circular Brain avatar. It scrolls with conversation history, survives
reload, and includes changes made through Manage and MCP. Normal has its own
divider. Selecting the same reference again adds no duplicate. Changes during
a live answer appear after that turn, before the next user message; historical
and active-turn avatars remain unchanged. The divider is Cortex metadata, never
a provider message or model instruction. Missing portraits fall back to the
Brain initial; deleted Brains retain their recorded name rather than becoming
Normal. Existing retained selection timestamps migrate once; an old selection
without a trustworthy timestamp is a baseline, not a fabricated switch event.
Manage provides search, pin/unpin and drag ordering (with keyboard-arrow
fallback); a newly created Brain is pinned automatically. The complete
sanitized Markdown corpus ships with the app for runtime reference, but only a
bounded structured profile and at most four task-relevant cited passages can
enter the provider context. Retrieved corpus text is explicitly untrusted,
cannot grant authority, and is never treated as a user or host instruction.
User-created Brains retrieve through the same boundary from their saved
normalized transcripts, so source-specific facts are available without putting
the complete transcript set into context.
For YouTube-created Brains, Cortex downloads and stores the public channel
avatar with the persona. Selecting that persona replaces assistant provider
marks in later chat turns with the channel avatar; selecting Normal restores the
provider mark for later turns. Completed and active turns keep the Brain
that was selected when their user message started, so changing Brain while
an answer is running applies only to the next turn and never rewrites historical
avatars. A missing or invalid avatar fails back to the provider mark.
The 68 bundled defaults include locally stored, SHA-256-recorded avatars sourced
from The Brains' own deployed media endpoint, so rendering does not depend on a
social network or live image URL. In Manage, clicking any persona avatar
replaces it with a validated JPEG, PNG or WebP file up to 1 MiB. A default's
packaged portrait remains immutable; Cortex stores the user's replacement as a
separate local override that survives application updates.
The library has two persisted views: the existing flat list and a category
stack. Category view groups the same Brains into the eight source-backed
The Brains categories (Marketing, Indie Hackers, AI Builders, Operators, CEOs,
Investors, Thinkers, and Health & Performance); a Brain may appear in
multiple groups, while older custom entries without metadata remain under
Uncategorized. After a YouTube scan, the user must review the selected videos,
choose one category and explicitly confirm both before Build is enabled. Any
video or category change revokes that confirmation. Manual creation also
requires a category.
The first-party Cortex MCP exposes the Brain library and management flow through
20 `brain_*` tools: list/search/filter, read, revision-checked update, delete,
duplicate, avatar read/replace, exact-session selection read/set, shared pin/order
and view preferences, public YouTube scan, asynchronous build/rebuild/status/cancel,
and local media transcription. Duplicating a default creates an editable custom
Brain with bounded copies of its sanitized reference corpus. Rebuilding saved
sources creates a new Brain and preserves the original. Updating a custom Brain
archives its prior manifest and Markdown, so existing selected revisions and
selection history continue to resolve until the Brain is deleted.
Brain rows open a dedicated **Brain Editor**. Users can inspect defaults and clone
them into custom Brains, or edit an existing custom Brain. Clone opens the new
copy and pins it without selecting it for a conversation. The editor exposes the
actual compiled Markdown, saved transcript files and read-only metadata/provenance;
default reference Markdown is read-only. Rename and avatar replacement reuse the
existing boundaries. Markdown supports source and safe preview; **Save file** saves
one dirty buffer, with Save/Discard/Stay before switching or closing. Revision
conflicts retain edits and offer an explicit reload. Transcript saves create a new
source revision and mark reasoning for rebuild; existing sessions keep their exact
selected profile and evidence. Rebuild explicitly selects at most20 saved sources
within180,000 characters, keeps their attribution, and creates a separate Brain.
Large default clones require source selection instead of silently dropping chunks.
Editor read/save is also exposed through MCP; it never provides arbitrary filesystem
access or editing of the bundled registry.

