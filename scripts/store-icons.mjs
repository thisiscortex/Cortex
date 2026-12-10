// Store icons, direction B v2: "one light per icon".
// Dark #050706 tile. Each icon has a single glowing accent part — the app's key moment —
// which lights the background around it and tints the white geometry nearest to it.
// Glyph markup uses fill/stroke="W" for the white parts and "A" for the accent.
// Icons for the products bundled with Cortex (lib/appstore.ts `icon`). Remote-only listings
// get theirs from thisiscortex/scripts/store-icons.mjs, which uses the same renderer.
// See docs/NEW_APP_ICON.md for the spec.
//
//   node scripts/store-icons.mjs            render every icon into public/appstore-icons
//   node scripts/store-icons.mjs caveman    render only files whose name contains "caveman" (several allowed)
//
// Always prints the path of a 40px review sheet; look at it before committing.
import { writeFileSync, mkdirSync, mkdtempSync, copyFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const ASSETS = new URL("../public/appstore-icons", import.meta.url).pathname;
const OUT = mkdtempSync(join(tmpdir(), "store-icons-"));
const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BG = "#050706";

export const ICONS = [
  {
    // Messenger Auto-reply: the incoming bubble, and the reply arrow already on its way back.
    file: "messenger-autoreply.png", hue: "#3DDC97", light: [168, 150],
    white: `<path d="M128 40 C 176 40, 212 70, 212 110 C 212 150, 176 180, 128 180 C 116 180, 105 178, 94 174 L 52 198 L 62 158 C 50 146, 44 128, 44 110 C 44 70, 80 40, 128 40 Z"
             fill="none" stroke="W" stroke-width="18" stroke-linejoin="round"/>`,
    accent: `<path d="M150 92 L112 116 L150 140" fill="none" stroke="A" stroke-width="16" stroke-linecap="round" stroke-linejoin="round"/>
             <path d="M114 116 H176" stroke="A" stroke-width="16" stroke-linecap="round"/>`,
  },
  {
    // Cortex Reflex: the stimulus ring, and the bolt that fires the action.
    file: "cortex-reflex.png", hue: "#8B7BFF", light: [128, 128],
    white: `<path d="M214 128 A86 86 0 1 1 168 52" fill="none" stroke="W" stroke-width="18" stroke-linecap="round"/>
            <path d="M168 28 V56 H196" fill="none" stroke="W" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>`,
    accent: `<path d="M142 74 L98 138 H126 L114 184 L158 118 H130 Z" fill="A" stroke="A" stroke-width="8" stroke-linejoin="round"/>`,
  },
  {
    // WhatsApp Accountant: the group chat, with its ledger lighting up inside.
    file: "whatsapp-autoreply.png", hue: "#25D366", light: [128, 116],
    white: `<path d="M128 40 C 180 40, 216 74, 216 118 C 216 162, 180 196, 128 196 C 114 196, 101 194, 89 189 L 48 212 L 58 170 C 46 156, 40 138, 40 118 C 40 74, 76 40, 128 40 Z"
             fill="none" stroke="W" stroke-width="18" stroke-linejoin="round"/>`,
    accent: `<rect x="90" y="120" width="18" height="34" rx="6" fill="A"/>
             <rect x="119" y="100" width="18" height="54" rx="6" fill="A"/>
             <rect x="148" y="80" width="18" height="74" rx="6" fill="A"/>`,
  },
  {
    // Telegram Auto-reply: the plane already on its way, its trail glowing.
    file: "telegram-autoreply.png", hue: "#2AABEE", light: [70, 190],
    white: `<path d="M214 46 L44 116 L104 140 L126 206 Z" fill="W" stroke="W" stroke-width="10" stroke-linejoin="round"/>
            <path d="M104 140 L214 46" stroke="${BG}" stroke-width="10" stroke-linecap="round"/>`,
    accent: `<circle cx="84" cy="176" r="10" fill="A"/><circle cx="56" cy="204" r="13" fill="A"/>`,
  },
  {
    // Dopamine Trading: two candles, and the breakout one that lights the chart.
    file: "dopamine-hyperliquid.png", hue: "#F7C948", light: [182, 100],
    white: `<path d="M74 70 V206 M128 100 V196" stroke="W" stroke-width="10" stroke-linecap="round"/>
            <rect x="56" y="104" width="36" height="72" rx="9" fill="W"/>
            <rect x="110" y="124" width="36" height="52" rx="9" fill="W"/>`,
    accent: `<path d="M182 40 V180" stroke="A" stroke-width="10" stroke-linecap="round"/>
             <rect x="164" y="60" width="36" height="100" rx="9" fill="A"/>`,
  },
  {
    // Postiz: the calendar, with the one scheduled slot lit.
    file: "postiz.png", hue: "#FF5C9A", light: [164, 168],
    white: `<rect x="40" y="56" width="176" height="160" rx="24" fill="none" stroke="W" stroke-width="18"/>
            <path d="M40 98 H216" stroke="W" stroke-width="18"/>
            <path d="M86 40 V70 M170 40 V70" stroke="W" stroke-width="18" stroke-linecap="round"/>
            <rect x="72" y="126" width="30" height="26" rx="7" fill="W"/>
            <rect x="113" y="126" width="30" height="26" rx="7" fill="W"/>
            <rect x="154" y="126" width="30" height="26" rx="7" fill="W"/>
            <rect x="72" y="160" width="30" height="26" rx="7" fill="W"/>
            <rect x="113" y="160" width="30" height="26" rx="7" fill="W"/>`,
    accent: `<rect x="150" y="156" width="38" height="34" rx="9" fill="A"/>`,
  },
  {
    // Crucix: the radar, and the real-world event it just picked up.
    file: "crucix.png", hue: "#FF4D4D", light: [176, 80],
    white: `<path d="M128 128 m-82 0 a82 82 0 1 0 164 0" fill="none" stroke="W" stroke-width="16" stroke-linecap="round"/>
            <path d="M46 128 a82 82 0 0 1 82 -82" fill="none" stroke="W" stroke-width="16" stroke-linecap="round"/>
            <circle cx="128" cy="128" r="38" fill="none" stroke="W" stroke-width="16"/>
            <circle cx="128" cy="128" r="10" fill="W"/>`,
    accent: `<circle cx="184" cy="72" r="20" fill="A"/>`,
  },
  {
    // OpenBot: the container, with its own bot awake inside.
    file: "openbot.png", hue: "#5B8CFF", light: [128, 140],
    white: `<path d="M84 40 H56 Q40 40 40 56 V84 M172 40 H200 Q216 40 216 56 V84 M84 216 H56 Q40 216 40 200 V172 M172 216 H200 Q216 216 216 200 V172"
             fill="none" stroke="W" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>`,
    accent: `<path d="M128 76 V96" stroke="A" stroke-width="12" stroke-linecap="round"/>
             <circle cx="128" cy="72" r="10" fill="A"/>
             <rect x="80" y="100" width="96" height="80" rx="22" fill="A"/>
             <circle cx="109" cy="140" r="10" fill="${BG}"/><circle cx="147" cy="140" r="10" fill="${BG}"/>`,
  },
  {
    // Comp AI CRM: your contacts, with the one the agent is working on lit.
    file: "comp-crm.png", hue: "#2FE0B8", light: [128, 110],
    white: `<circle cx="62" cy="108" r="20" fill="W"/><path d="M34 176 Q34 144 62 144 Q82 144 88 158" fill="none" stroke="W" stroke-width="18" stroke-linecap="round"/>
            <circle cx="194" cy="108" r="20" fill="W"/><path d="M222 176 Q222 144 194 144 Q174 144 168 158" fill="none" stroke="W" stroke-width="18" stroke-linecap="round"/>`,
    accent: `<circle cx="128" cy="92" r="30" fill="A"/>
             <path d="M80 204 Q80 146 128 146 Q176 146 176 204 Z" fill="A" stroke="A" stroke-width="10" stroke-linejoin="round"/>`,
  },
  {
    // Call Assistant: the handset, and the live audio coming out of it.
    file: "call-assistant.png", hue: "#7BFF9E", light: [176, 84],
    white: `<g transform="translate(34 50) scale(7.4)"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" fill="W"/></g>`,
    accent: `<path d="M150 80 A 32 32 0 0 1 182 112" fill="none" stroke="A" stroke-width="14" stroke-linecap="round"/>
             <path d="M150 42 A 70 70 0 0 1 220 112" fill="none" stroke="A" stroke-width="14" stroke-linecap="round"/>`,
  },
  {
    // Chrome DevTools MCP: the performance gauge, and the needle it reads.
    file: "chrome-devtools-mcp.png", hue: "#E8FF5A", light: [128, 160],
    white: `<path d="M50 176 A 78 78 0 0 1 206 176" fill="none" stroke="W" stroke-width="20" stroke-linecap="round" stroke-dasharray="44 18"/>`,
    accent: `<path d="M128 170 L182 110" stroke="A" stroke-width="16" stroke-linecap="round"/>
             <circle cx="128" cy="170" r="20" fill="A"/>`,
  },
  {
    // Skool Social: the community around the member you are learning about.
    file: "skool-social.png", hue: "#FF8A6B", light: [128, 128],
    white: `<circle cx="128" cy="50" r="16" fill="W"/><circle cx="196" cy="90" r="16" fill="W"/>
            <circle cx="196" cy="166" r="16" fill="W"/><circle cx="128" cy="206" r="16" fill="W"/>
            <circle cx="60" cy="166" r="16" fill="W"/><circle cx="60" cy="90" r="16" fill="W"/>`,
    accent: `<circle cx="128" cy="128" r="30" fill="A"/>`,
  },
  {
    // AI Trader: the price line, and the point where it enters the trade.
    file: "ai-trader.png", hue: "#36D6FF", light: [190, 74],
    white: `<path d="M40 190 L88 142 L122 170 L170 96" fill="none" stroke="W" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>
            <path d="M40 216 H216" stroke="W" stroke-width="10" stroke-linecap="round"/>`,
    accent: `<circle cx="192" cy="72" r="24" fill="A"/>`,
  },
  {
    // W3I Earning Dashboard (sidebar launcher): the wallet, and the earning dropping into it.
    file: "w3i-earning-dashboard.png", hue: "#FFB020", light: [128, 70],
    white: `<rect x="40" y="120" width="176" height="96" rx="24" fill="none" stroke="W" stroke-width="18"/>
            <path d="M216 146 H180 Q160 146 160 168 Q160 190 180 190 H216" fill="none" stroke="W" stroke-width="16" stroke-linejoin="round"/>
            <circle cx="183" cy="168" r="8" fill="W"/>`,
    accent: `<circle cx="128" cy="68" r="34" fill="A"/>
             <circle cx="128" cy="68" r="25" fill="none" stroke="${BG}" stroke-width="4"/>`,
  },
  {
    // W3I Dopamine Mobile (sidebar launcher): the phone showing its pairing code, and the link going live.
    file: "w3i-dopamine-mobile.png", hue: "#FF4FD8", light: [196, 128],
    white: `<rect x="48" y="36" width="104" height="184" rx="24" fill="none" stroke="W" stroke-width="18"/>
            <rect x="76" y="72" width="20" height="20" rx="5" fill="W"/><rect x="104" y="72" width="20" height="20" rx="5" fill="W"/>
            <rect x="76" y="100" width="20" height="20" rx="5" fill="W"/><rect x="104" y="100" width="20" height="20" rx="5" fill="W"/>
            <rect x="84" y="178" width="32" height="12" rx="6" fill="W"/>`,
    accent: `<path d="M176 92 A 44 44 0 0 1 176 164" fill="none" stroke="A" stroke-width="15" stroke-linecap="round"/>
             <path d="M196 64 A 78 78 0 0 1 196 192" fill="none" stroke="A" stroke-width="15" stroke-linecap="round"/>`,
  },
];

const mix = (hex, t) => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s) => Math.round(255 + (((n >> s) & 255) - 255) * t);
  return `rgb(${ch(16)},${ch(8)},${ch(0)})`;
};

export function iconSvg({ hue, light: [lx, ly], white, accent }) {
  const fillA = (s) => s.replaceAll('"A"', `"${hue}"`);
  const fillW = (s) => s.replaceAll('"W"', '"url(#lit)"');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
  <defs>
    <radialGradient id="room" gradientUnits="userSpaceOnUse" cx="${lx}" cy="${ly}" r="190">
      <stop offset="0" stop-color="${hue}" stop-opacity="0.42"/>
      <stop offset="0.55" stop-color="${hue}" stop-opacity="0.1"/>
      <stop offset="1" stop-color="${hue}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="lit" gradientUnits="userSpaceOnUse" cx="${lx}" cy="${ly}" r="150">
      <stop offset="0" stop-color="${mix(hue, 0.45)}"/><stop offset="1" stop-color="#fff"/>
    </radialGradient>
    <filter id="bloom" x="-50%" y="-50%" width="200%" height="200%">
      <feGaussianBlur in="SourceGraphic" stdDeviation="11" result="wide"/>
      <feGaussianBlur in="SourceGraphic" stdDeviation="3" result="tight"/>
      <feMerge><feMergeNode in="wide"/><feMergeNode in="wide"/><feMergeNode in="tight"/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
  </defs>
  <rect width="256" height="256" fill="${BG}"/>
  <rect width="256" height="256" fill="url(#room)"/>
  ${fillW(white)}
  <g filter="url(#bloom)">${fillA(accent)}</g>
</svg>`;
}

function render(html, png, w, h) {
  const file = join(OUT, "tmp", png.split("/").pop().replace(/\.png$/, ".html"));
  writeFileSync(file, html);
  execFileSync(CHROME, [
    "--headless", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
    "--allow-file-access-from-files", `--window-size=${w},${h}`, `--screenshot=${png}`, `file://${file}`,
  ], { stdio: "ignore" });
}

const filters = process.argv.slice(2);
const selected = filters.length ? ICONS.filter((i) => filters.some((f) => i.file.includes(f))) : ICONS;
if (selected.length === 0) throw new Error(`No icon matches "${filters.join(" ")}"`);

const dir = join(OUT, "before");
mkdirSync(join(OUT, "tmp"), { recursive: true });
mkdirSync(dir, { recursive: true });
mkdirSync(ASSETS, { recursive: true });
for (const icon of selected) {
  try { copyFileSync(join(ASSETS, icon.file), join(dir, icon.file)); } catch { /* new icon */ }
  const html = `<style>html,body{margin:0;background:${BG}}svg{display:block}</style>${iconSvg(icon)}`;
  render(html, join(ASSETS, icon.file), 256, 256);
}

// Review sheet: a Store-like list at the real 40px tile, then a 96px grid, old vs new.
const name = (f) => f.replace(/(-icon)?\.png$/, "");
const card = (src, f) =>
  `<div class="card"><img class="tile" src="file://${src}"><b>${name(f)}</b></div>`;
const sheet = `<!doctype html><style>
  body{margin:0;padding:24px;background:#0b0d0c;color:#e8ece9;font:12px -apple-system,system-ui,sans-serif}
  h2{font-size:13px;color:#9aa39e;margin:0 0 10px;font-weight:600}
  .list{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin-bottom:22px}
  .card{display:flex;gap:10px;align-items:center;padding:9px 10px;background:#121614;border:1px solid #1e2421;border-radius:12px}
  .tile{width:40px;height:40px;border-radius:10px;box-shadow:0 3px 14px rgba(25,224,140,.2)}
  .grid{display:flex;flex-wrap:wrap;gap:10px}.grid img{width:96px;height:96px;border-radius:24px}
</style>
<h2>New · 40px store tile</h2><div class="list">${selected.map((i) => card(join(ASSETS, i.file), i.file)).join("")}</div>
<h2>Before · 40px</h2><div class="list">${selected.map((i) => existsSync(join(dir, i.file)) ? card(join(dir, i.file), i.file) : "").join("") || "none"}</div>
<h2>New · enlarged</h2><div class="grid">${selected.map((i) => `<img src="file://${join(ASSETS, i.file)}">`).join("")}</div>`;
render(sheet, join(OUT, "sheet.png"), 1240, 880);
console.log(`Rendered ${selected.length} icon(s) into public/appstore-icons`);
console.log(`Review sheet: ${join(OUT, "sheet.png")}`);
