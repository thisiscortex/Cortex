## Store card copy

The card's `tagline` and `description` in `thisiscortex/data/listings.json` are
read by someone deciding whether to click Install. They are not the place to
prove the wrapper was built carefully; the README, `UPSTREAM.md` and the release
notes are.

- **`tagline`: one line, at most ~60 characters.** Say what the user gets, in
  their words: "Cut long videos into vertical shorts".
- **`description`: 2–3 short sentences, at most ~300 characters.** What you can
  do with it, then only what the user must act on:
  - a requirement they have to satisfy themselves before installing (sign in to
    the Codex CLI, have Docker Desktop, bring your own image-service key);
  - a consequence they would not expect (uninstalling deletes their projects).
- **Leave out** anything that describes how the app is built or verified:
  pinned commits or "one reviewed upstream release", install strategies, API or
  SDK versions, runtimes and version numbers (Node, Python, FFmpeg), download
  or build sizes, model and provider lists, internal names, licences, how
  sandboxing or approvals work, "formerly known as". If a runtime is required,
  name the requirement ("Needs Docker Desktop") rather than the mechanism.
- **Say it once.** Do not restate the tagline in the description, and do not
  describe the failure path at length ("refuses to install, and if later
  signed out the window shows how to fix it") — the app itself tells the user
  when something is missing.
- **Platform limits go last and short**: "Mac with Apple Silicon only."

The storefront card and popup read four more optional listing fields, in the
same plain voice and with the same "leave out how it is built" rule:

- **`shortDescription`**: one line under the name, at most ~48 characters
  ("Your wallets. One clear picture."). The card falls back to `tagline`.
- **`category`**: the filter label (for example Trading, Research, Developer).
  Reuse an existing label before adding a new one.
- **`details`**: `about` (2–3 sentences), `highlights` (3–5 short bullets) and
  optional `notes` (requirements and consequences the user must know).
- **`preview_url`**: a screenshot of the app window, https or root-relative.
  Without one the store draws a generic window carrying the app's icon.

Before (what an agent tends to write):

> Installs OpenCreator (formerly KrillinAI), the open-source creator workspace,
> pinned to one reviewed upstream release and opened in a Cortex window:
> generate images and videos from templates, … Requires the Codex CLI 0.149.0
> or newer, signed in with codex login; without it OpenCreator refuses to
> install, … Needs a Mac with Apple Silicon and Node.js 22 or newer; the first
> install downloads and builds about 1GB of dependencies and media tools. …

After:

> Make videos, images, voiceovers and posts from templates, then tell Codex
> what to change and it edits your project for you. Requires the Codex CLI,
> signed in. Uninstalling deletes your OpenCreator projects. Mac with Apple
> Silicon only.

Check the length where it is actually read: open the card in the Store and make
sure the description fits without the card towering over its neighbours.

