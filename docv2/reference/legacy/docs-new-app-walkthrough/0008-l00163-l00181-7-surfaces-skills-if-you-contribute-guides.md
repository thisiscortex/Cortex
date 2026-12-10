## 7. `surfaces.skills`, if you contribute guides

Paths are relative to `current/`, so a guide inside a `git-pin` checkout is
addressed through it: `upstream/skills/caveman/SKILL.md`. They are read on
every turn by `lib/cortex-skills/registry.ts`, which means:

- A **bundled Cortex guide always wins a name collision** — an app cannot
  shadow core instructions by picking their name.
- App guides appear in the always-injected index as **names only** (the index
  runs near a tested byte ceiling). Their descriptions reach the model through
  `list_capabilities`, not the prompt.
- A guide the **user** names with a leading `/name` is inlined into the turn by
  `cortexSkillInlineForMessage`, so no discovery round trip is needed.
- Frontmatter descriptions may be YAML block scalars (`description: >`). Core
  parses those; if yours renders as a bare `>` you are on an old build.

Keep the set small. Three guides cost ~15 bytes in the index; thirty would
crowd a budget shared with every other app.

