### Primary accent

| Token | Dark | Light | Intended role |
| --- | --- | --- | --- |
| `--cortex-accent` | `#19e08c` | `#0caf67` | Primary interaction/accent |
| `--cortex-accent-2` | `#22e89a` | `#16c982` | Gradient start |
| `--cortex-accent-deep` | `#0caf67` | `#0a9d5c` | Gradient end/strong accent |
| `--cortex-accent-soft` | `#5cf0b4` | `#0a9d5c` | Accent text/subtle icon |
| `--cortex-accent-grad` | `linear-gradient(#22e89a 0%, #0caf67 100%)` | `linear-gradient(#16c982 0%, #0a9d5c 100%)` | Primary gradient fill |

Green is the product accent, not a generic “success” color. Use the success
tokens for status semantics.

All selected navigation and tab controls use the primary green accent, including
provider/source tabs, sidebar navigation, terminal tabs, browser tabs, MCP
tabs, and segmented tab controls. Provider or feature colors may still identify
icons and inactive content, but they do not replace the selected-tab state.

The App Store paywall and subscription surfaces use the shared surface, line,
text, accent, warning, and danger tokens in both themes. The unsubscribed Store
header is an all-access offer hero with layered accent/warning gradients,
benefit chips, a Whop trust cue, and a stronger two-line CTA. It collapses to a
single-column layout below 560px. The subscribed header uses a matching Cortex
Pro membership-pass treatment with a live badge, neon check, explicit unlocked
message, and two-level Whop sync control. Its pulse/sheen/orb motion and the
existing refresh/progress animation honor the global reduced-motion rule.
Product-owned App Store icons may replace the default kind glyph and gradient;
the Cortex Builder card uses its bundled black-and-green application artwork.
The Crucix configuration surface uses the same semantic tokens with compact
pill navigation, a scan-friendly service-health row, and collapsed configuration
sections that expand into a two-column form on wider windows and one column
below 560px.

