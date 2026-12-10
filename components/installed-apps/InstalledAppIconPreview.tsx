import type { InstalledAppIcon } from '@/lib/installed-apps/types';

function symbol(icon: InstalledAppIcon) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 4, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (icon.symbol === 'spark') return <path d="M32 9 37 26 54 32 37 38 32 55 27 38 10 32 27 26Z" fill="currentColor" />;
  if (icon.symbol === 'wallet') return <><rect x="10" y="17" width="44" height="32" rx="8" {...common} /><path d="M39 27h15v13H39a6.5 6.5 0 0 1 0-13Z" {...common} /><circle cx="43" cy="33.5" r="2" fill="currentColor" /></>;
  if (icon.symbol === 'chart') return <><path d="M12 51V36h9v15M28 51V25h9v26M44 51V13h9v38" {...common} /><path d="m12 29 14-10 12 5 15-13" {...common} /></>;
  if (icon.symbol === 'orbit') return <><ellipse cx="32" cy="32" rx="23" ry="11" transform="rotate(-28 32 32)" {...common} /><circle cx="32" cy="32" r="7" fill="currentColor" /><circle cx="51" cy="20" r="4" fill="currentColor" /></>;
  if (icon.symbol === 'grid') return <><rect x="11" y="11" width="17" height="17" rx="5" fill="currentColor" /><rect x="36" y="11" width="17" height="17" rx="5" fill="currentColor" /><rect x="11" y="36" width="17" height="17" rx="5" fill="currentColor" /><rect x="36" y="36" width="17" height="17" rx="5" fill="currentColor" /></>;
  if (icon.symbol === 'pulse') return <path d="M7 34h13l6-16 10 31 7-15h14" {...common} />;
  if (icon.symbol === 'shield') return <path d="M32 8 51 16v14c0 12-7 20-19 26C20 50 13 42 13 30V16Z" {...common} />;
  if (icon.symbol === 'code') return <><path d="m25 18-13 14 13 14M39 18l13 14-13 14M36 12 28 52" {...common} /></>;
  return <text x="32" y="40" textAnchor="middle" fontSize="24" fontWeight="800" fill="currentColor">{icon.glyph}</text>;
}

export default function InstalledAppIconPreview({ icon, className }: { icon: InstalledAppIcon; className?: string }) {
  return <span className={className} style={{ background: icon.background, color: icon.accent }} aria-hidden="true">
    <svg viewBox="0 0 64 64" width="72%" height="72%" focusable="false">{symbol(icon)}</svg>
  </span>;
}
