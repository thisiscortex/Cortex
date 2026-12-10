## Tool-call descriptions

Tool groups and standalone tool cards share `lib/tool-descriptions.ts`. A bounded
provider description wins and is shown as the model wrote it. Otherwise exact
known tool names with valid input fields produce a plain-language line in the
user's language (`toolDescriptions` in `messages/{en,vi,fr}.json`): files,
searches, URLs, images, skills, Claude desktop client tools, Codex harness tools
and batches (`3 steps: Click, Type text, Press keys`). Shell commands are
described by what they do for someone who does not read shell
(`lib/tool-command-meanings.ts`): `git status` reads "Check which files
changed" / "Voir quels fichiers ont changé" (French), `bun run verify:x` reads "Run checks
(verify:x)"; a command outside the table reads "Run command: <command>". Codex
code-mode `exec` scripts are described by their first recognised
`tools.<name>(...)` call plus "(+N more)". Unknown tools and scripts keep their
existing card preview. Descriptions are computed during rendering; provider
transcripts are unchanged.

