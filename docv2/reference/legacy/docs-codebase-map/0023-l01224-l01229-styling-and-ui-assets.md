## Styling and UI assets

`app/globals.css` contains theme tokens first and component-specific sections afterward. `THEMING.md` owns the semantic token contract. Icons come primarily from `lucide-react`; static art and app icons live under `public/` and `assets/`.

Before adding more CSS to an already large section, search for the owning selector and light-theme override. Prefer a semantic token over another literal color.

