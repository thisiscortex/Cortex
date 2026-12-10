### Knowledge Graph canvas

`lib/knowledge-graph/colors.ts` provides:

- `ENTITY_TYPE_COLOR`: CSS-variable values used by ordinary HTML tags; and
- `ENTITY_TYPE_HEX`: literal palette used for canvas-rendered nodes.

The 2D graph reads its surface, link, and label colors from the active root
theme, while node fills use the semantic literal palette. Only the hovered
node's label is drawn, using the primary text token on a high-contrast canvas
background. Its canvas cancels the app-wide CSS `zoom` internally and expands
to the equivalent visual dimensions; this keeps the library's pixel-based
hover/click map aligned with rendered nodes at every supported font scale.

| Entity | CSS token | Canvas hex |
|---|---|---|
| technology | `--cortex-accent` | `#19e08c` |
| feature/API | `--cortex-info` | `#93c5fd` |
| component | `--cortex-accent-soft` | `#5cf0b4` |
| person | `--cortex-warning` | `#fde68a` |
| bug | `--cortex-danger` | `#fca5a5` |
| decision | `--cortex-warning-strong` | `#f5a623` |
| project | `--cortex-text-2` | `#cfcfcf` |
| file | `--cortex-text-muted` | `#999999` |

