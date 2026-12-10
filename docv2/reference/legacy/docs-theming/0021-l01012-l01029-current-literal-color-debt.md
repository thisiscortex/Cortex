### Current literal-color debt

The token block is the intended contract, but `globals.css` still contains
legacy literal `rgba(...)` families for translucent green, blue, teal, warning,
and error effects. Some are optical variants that a single opaque token cannot
express; others are migration debt. Therefore:

- do not treat an existing literal as permission to copy it into a new feature;
- first check whether `rgba(var(--cortex-line), alpha)`, a semantic token, or a
  new documented RGB-channel token can express the role;
- when replacing a literal, verify both modes because many old values were tuned
  only against the dark surface; and
- keep genuinely fixed brand/canvas colors explicit and document why they do not
  theme.

The theme audit should search both `#...` and `rgb/rgba(...)`; checking only
`var(--cortex-...)` usage will miss these exceptions.

