### Text and fixed ink

| Token | Dark | Light | Intended role |
| --- | --- | --- | --- |
| `--cortex-text` | `#e5e5e5` | `#1a1a1a` | Primary text |
| `--cortex-text-2` | `#cfcfcf` | `#3a3a3a` | Secondary text |
| `--cortex-text-muted` | `#999999` | `#6a6a6a` | Metadata/muted copy |
| `--cortex-text-faint` | `#777777` | `#8a8a8a` | Low-emphasis text |
| `--cortex-text-disabled` | `#555555` | `#b0b0b0` | Disabled state |
| `--cortex-on-accent` | `#ffffff` | inherited | Text on saturated buttons |
| `--cortex-ink` | `#1a1a1d` | inherited | Dark ink on light status colors |
| `--cortex-accent-ink` | `#04150d` | inherited | Dark ink on green accent |

Fixed ink tokens are intentionally identical in both modes. Do not override
them in the light block unless the semantic contract changes.

