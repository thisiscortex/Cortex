# UI, Design System & Theming Architecture

> **Wikilinks**: [[INDEX]] | [[architecture_and_runtime]] | [[internal_browser]]  
> **Tags**: `#core/ui` `#core/theming` `#css` `#design-system` `#layout-math`

## 1. Overview & Purpose
Cortex features a state-of-the-art, premium user interface supporting dual Dark/Light themes, 3 font scaling levels, and tight integration with embedded browser views and terminal windows.

This document details the Design Token system in [`app/globals.css`](file://<repo-root>/app/globals.css), theme state management in the Renderer, layout math calculations, and non-CSS theme consumers (xterm.js, HTML5 2D Canvas, Native Titlebars).

---

## 2. Core Design System & Theme Tokens

The design token system is managed exclusively via **Vanilla CSS Variables** inside [`app/globals.css`](file://<repo-root>/app/globals.css):

```css
/* Excerpt of HSL Token System in app/globals.css */
:root {
  --background: 0 0% 100%;
  --foreground: 224 71.4% 4.1%;
  --card: 0 0% 100%;
  --card-foreground: 224 71.4% 4.1%;
  --popover: 0 0% 100%;
  --popover-foreground: 224 71.4% 4.1%;
  --primary: 220.9 39.3% 11%;
  --primary-foreground: 210 20% 98%;
  --muted: 220 14.3% 95.9%;
  --muted-foreground: 220 8.9% 46.1%;
  --accent: 220 14.3% 95.9%;
  --accent-foreground: 220.9 39.3% 11%;
  --destructive: 0 84.2% 60.2%;
  --destructive-foreground: 210 20% 98%;
  --border: 220 13% 91%;
  --input: 220 13% 91%;
  --ring: 224 71.4% 4.1%;
  --radius: 0.5rem;
}

.dark {
  --background: 224 71.4% 4.1%;
  --foreground: 210 20% 98%;
  --card: 224 71.4% 4.1%;
  --card-foreground: 210 20% 98%;
  --popover: 224 71.4% 4.1%;
  --popover-foreground: 210 20% 98%;
  --primary: 210 20% 98%;
  --primary-foreground: 220.9 39.3% 11%;
  --muted: 215 27.9% 16.9%;
  --muted-foreground: 217.9 10.6% 64.9%;
  --accent: 215 27.9% 16.9%;
  --accent-foreground: 210 20% 98%;
  --destructive: 0 62.8% 30.6%;
  --destructive-foreground: 210 20% 98%;
  --border: 215 27.9% 16.9%;
  --input: 215 27.9% 16.9%;
  --ring: 216 12.2% 83.9%;
}
```

### Font Scaling System:
Cortex supports 3 typography scales (Default, Medium, Large) driven by the HTML attribute `data-font-scale` on the document root:
- **Default**: Standard 14px/16px font sizing for desktop.
- **Medium**: 1.1x scaling for enhanced code readability.
- **Large**: 1.25x scaling optimized for high-DPI (4K / Retina) displays.

---

## 3. Dynamic Multi-Pane Layout Structure

```text
+-----------------------------------------------------------------------------------+
| Top Header Bar: Global Search | Knowledge Graph | Theme Toggle | Panel Toggles    |
+-------------------+---------------------------------------+-----------------------+
| Left Sidebar      | Center Main Area                      | Right Dock            |
| (Resizable        | - Chat Transcript View (ChatView.tsx) | (Optional Internal    |
|  220px - 480px)   | - Composer & Controls                 |  Browser)             |
| - Provider List   | - Git Review / App Store Panel        |                       |
| - Session History |                                       |                       |
+-------------------+---------------------------------------+-----------------------+
| Bottom Dock: Multi-tab Terminal PTY (QuickTerminal.tsx, Resizable Height)         |
+-----------------------------------------------------------------------------------+
```

### Dynamic Layout Rules:
1. **Resizing Storage**: Panel widths and dock visibilities are automatically stored in browser `localStorage`.
2. **Dynamic Math Calculation**: Container bounds are calculated dynamically from wrapper element bounding rects; hardcoded pixel offsets (such as `+ 12px`) are strictly avoided.
3. **Reduced Motion**: Full support for CSS media query `@media (prefers-reduced-motion: reduce)` to disable micro-animations when OS reduced motion is enabled.

---

## 4. Primary Implementation Files & Symbol Map

| Module | Absolute Path | Key Symbols & Responsibilities |
|---|---|---|
| Global Styling | [`app/globals.css`](file://<repo-root>/app/globals.css) | Defines CSS Variables, design tokens, utility classes, and keyframes. |
| Main Layout Shell | [`components/SessionsApp.tsx`](file://<repo-root>/components/SessionsApp.tsx) | Manages panel dock states (Sidebar, Terminal, Browser) and localStorage. |
| Terminal Renderer | [`components/QuickTerminal.tsx`](file://<repo-root>/components/QuickTerminal.tsx) | Integrates xterm.js instance with active Cortex Dark/Light theme colors. |
| Theming Manual | `docv2/features/system/theme-and-layout.md` | Maintained semantic design-token and visual-system contract. |

---

## 5. Non-CSS Theme Consumers

Beyond CSS variables, specific non-DOM components require direct JavaScript color synchronization:
1. **xterm.js Terminal**: Receives explicit `theme` color objects (background, foreground, cursor, selection, ANSI colors) upon initialization in [`components/QuickTerminal.tsx`](file://<repo-root>/components/QuickTerminal.tsx).
2. **Knowledge Graph 2D Canvas**: Consumes Hex/RGB color mappings from [`lib/knowledge-graph/colors.ts`](file://<repo-root>/lib/knowledge-graph/colors.ts) to render node entities and edge lines on HTML5 Canvas.
3. **Electron Native Window Titlebar**: Synchronizes window titlebar overlay background colors on macOS/Windows when switching themes.

---

## 6. Verification & Styling Checks

```bash
# 1. Typecheck TypeScript
bunx tsc --noEmit

# 2. Verify CSS syntax in globals.css
bun run build
```
