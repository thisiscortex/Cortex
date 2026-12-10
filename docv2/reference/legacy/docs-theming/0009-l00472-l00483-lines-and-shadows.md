### Lines and shadows

`--cortex-line` and `--cortex-shadow` are RGB triplets, not complete colors.
They are consumed as `rgba(var(--cortex-line), alpha)` so one opacity scale can
work across themes.

- Dark line channel: `255, 255, 255`.
- Light line channel: `22, 22, 26`.
- Shadow channel: `0, 0, 0` in both modes.

Do not write `color: var(--cortex-line)`; it is invalid for that use.

