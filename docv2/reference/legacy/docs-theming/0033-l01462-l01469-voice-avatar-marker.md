## Voice avatar marker

`components/voice-history/voice-avatar.module.css` wraps the existing 30px
avatar and places an 11px speaker glyph in a 16px circle at its lower trailing
edge. It uses existing background/muted-text tokens, logical positioning and
localized accessible labels for user/assistant speech. It adds no animation,
focus stop or playback action and preserves Brain avatar interactions. Live and
restored speech share the component; typed rows return the original avatar.
