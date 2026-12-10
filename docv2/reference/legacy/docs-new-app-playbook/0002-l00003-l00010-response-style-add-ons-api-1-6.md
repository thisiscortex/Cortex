## Response-style add-ons (API 1.6)

An add-on may declare one `surfaces.responseStyles` item with `{id, title,
entry, activation:"installed"}` and `cortexApiRange: ">=1.6 <2"`. `entry` is a
bounded regular file in the package and is provider instruction content, so do
not also expose it as a skill. A first successful installation selects the
declared style; updates preserve the user's selection.

