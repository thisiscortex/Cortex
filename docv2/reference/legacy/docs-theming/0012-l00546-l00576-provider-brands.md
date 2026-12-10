### Provider brands

`--cortex-claude` (`#e8912d`) and `--cortex-whatsapp` (`#25d366`) are fixed in
both modes. OpenAI/Claude SVG marks and the Codex, Gemini, Grok, and Kimi bitmap
marks live under `assets/`. Codex provider controls and the ChatGPT/Codex
side-chat launcher use the dedicated Codex app tile; ChatGPT assistant avatars
keep the OpenAI mark. Other provider distinctions currently use semantic/icon
styling in components and CSS rather than a complete provider token family.
In the Chat HUD, assistant avatars follow the selected `EngineKind` rather than
the generic local CLI source: switching a draft to Codex therefore renders the
Codex mark, while Local retains the OpenAI mark and Claude retains its own.
In the ordinary workspace, supported Claude/Codex assistant avatars become the
Brain picker trigger. Normal renders the provider mark. A selected
YouTube-created Brain with a stored avatar replaces that mark with the
channel's circular image and retains the small accent badge; switching back to
Normal restores the provider identity. Failed avatar loads fall back to the
provider mark rather than leaving a broken image. Transcript rows resolve this
appearance from the Brain selection timeline at the preceding user
message timestamp. A selection made during a live answer therefore leaves that
row and all completed rows unchanged and starts rendering on the next turn.
Successful Brain changes render a persistent inline history divider, with a
fixed 24 px circular avatar, visible Brain name and **Applies from the next
message** caption between subtle separator lines. It uses co-located theme-token
styles, wraps at narrow widths/large fonts, and has no timed disappearance or
entrance animation. A missing portrait uses a monogram; Normal uses the provider
mark. Decorative portraits have empty alt text. Existing history is not repeatedly
announced when polling or restoring the session. Failed changes add no divider.

If a new provider color becomes repeated visual language, add a named token in
both the docs and token block rather than duplicating literals.

