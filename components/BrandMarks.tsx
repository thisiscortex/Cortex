// Brand marks for the providers whose logos ship as bitmaps rather than SVG.
// (The Claude and OpenAI/ChatGPT marks remain hand-tuned SVGs imported through
// SVGR; see next.config.mjs.) A static image import resolves to a hashed URL under
// /_next/static/media, which the Electron standalone server serves like any
// other build asset, so these work in the packaged app too.
import CodexLogo from '@/assets/codex.png';
import GeminiLogo from '@/assets/genemi-logo.webp';
import GrokLogo from '@/assets/grok.png';
import KimiLogo from '@/assets/kimi-icon.png';

interface MarkProps {
  size?: number;
  className?: string;
}

function markClass(...parts: (string | undefined)[]): string {
  return parts.filter(Boolean).join(' ');
}

// Full-colour marks render as plain images. Gemini is a gradient star on
// transparency; Kimi is an app icon that carries its own dark tile, so it is
// clipped to a rounded square instead of sitting on the host background.
export function GeminiMark({ size = 16, className }: MarkProps) {
  return (
    <img
      src={GeminiLogo.src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={markClass('brand-mark', className)}
    />
  );
}

export function KimiMark({ size = 16, className }: MarkProps) {
  return (
    <img
      src={KimiLogo.src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={markClass('brand-mark', 'brand-mark-rounded', className)}
    />
  );
}

// Codex and Grok ship as self-contained app tiles. Keep their native colours
// instead of tinting them with the surrounding tab state.
export function CodexMark({ size = 16, className }: MarkProps) {
  return (
    <img
      src={CodexLogo.src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={markClass('brand-mark', 'brand-mark-rounded', className)}
    />
  );
}

export function GrokMark({ size = 16, className }: MarkProps) {
  return (
    <img
      src={GrokLogo.src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={markClass('brand-mark', 'brand-mark-rounded', 'brand-mark-optical', className)}
    />
  );
}

/** Official Meta glyph supplied for the Meta Model API provider. */
export function MetaMark({ size = 30, className }: MarkProps) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 150 100"
      width={size}
      height={size * 2 / 3}
      className={markClass('brand-mark', 'brand-mark-meta', className)}
    >
      <path
        d="M107.654 0c-12.3 0-21.915 9.264-30.618 21.032C65.076 5.802 55.073 0 43.103 0 18.698 0 0 31.76 0 65.376 0 86.41 10.177 99.679 27.223 99.679c12.268 0 21.092-5.784 36.778-33.203 0 0 6.539-11.547 11.037-19.501a514.1 514.1 0 0 1 4.98 8.227l7.356 12.374c14.329 23.977 22.312 32.103 36.778 32.103C140.758 99.68 150 86.23 150 64.757 150 29.56 130.88 0 107.654 0ZM52.039 59.051C39.322 78.987 34.922 83.455 27.841 83.455c-7.287 0-11.617-6.397-11.617-17.804 0-24.404 12.167-49.359 26.672-49.359 7.855 0 14.42 4.537 24.474 18.93-9.547 14.645-15.33 23.83-15.33 23.83Zm47.999-2.51-8.795-14.667c-2.38-3.87-4.66-7.428-6.862-10.689 7.927-12.234 14.465-18.33 22.241-18.33 16.155 0 29.079 23.786 29.079 53.002 0 11.137-3.647 17.599-11.205 17.599-7.244 0-10.704-4.785-24.458-26.914Z"
        fill="currentColor"
      />
    </svg>
  );
}
