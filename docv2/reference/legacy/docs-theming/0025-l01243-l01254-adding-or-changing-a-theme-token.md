## Adding or changing a theme token

1. Define the semantic purpose before choosing the literal.
2. Add the dark value under `:root`.
3. Add the light value under `html.theme-light`, unless intentionally fixed.
4. Replace repeated literals in the affected component with the token.
5. Review xterm, WebGL, Electron/native HTML, and SVG consumers that cannot
   inherit it.
6. Verify contrast for normal, hover, active, focus, disabled, and error states.
7. Test dark/light at 1.00, 1.08, and 1.30 scales and with reduced motion.
8. Update this file if the token contract or exception list changed.

