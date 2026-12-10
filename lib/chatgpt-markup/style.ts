/**
 * ChatGPT's layout attributes (`gap`, `padding`, `radius`, `color`…) as CSS.
 * Spacing is 4px per unit and radius/size tokens follow ChatGPT's renderer.
 * Every value is validated here, so reply text can never write free-form CSS.
 */
import type { MarkupAttrs } from './parse';

const LENGTH = /^-?\d{1,4}(?:\.\d{1,15})?(?:px|rem|em|%|ch|vh|vw)$/;
const RADIUS: Record<string, string> = { none: '0', '2xs': '2px', xs: '4px', sm: '6px', md: '8px', lg: '12px', xl: '16px', '2xl': '20px', '3xl': '24px', '4xl': '24px', full: '9999px', '100%': '100%' };
export const TEXT_SIZE: Record<string, string> = { '3xs': '.625em', '2xs': '.6875em', xs: '.75em', sm: '.875em', md: '1em', lg: '1.125em', xl: '1.25em', '2xl': '1.5em' };
export const TITLE_SIZE: Record<string, string> = { xs: '1em', sm: '1em', md: '1.125em', lg: '1.25em', xl: '1.5em', '2xl': '1.75em', '3xl': '2.25em', '4xl': '2.75em', '5xl': '3.25em' };
const WEIGHT: Record<string, string> = { normal: '400', medium: '500', semibold: '600', bold: '700' };
const HUES: Record<string, string> = { blue: '#339cff', gray: '#8f8f8f', green: '#40c977', red: '#fa423e', pink: '#ff66ad', orange: '#fb6a22', yellow: '#ffc300', purple: '#924ff7' };
const TONES: Record<string, string> = { info: 'blue', success: 'green', warning: 'orange', caution: 'yellow', danger: 'red', discovery: 'purple', primary: 'gray' };
const ALIGN: Record<string, string> = { start: 'flex-start', end: 'flex-end', center: 'center', stretch: 'stretch', baseline: 'baseline' };
const JUSTIFY: Record<string, string> = { start: 'flex-start', end: 'flex-end', center: 'center', between: 'space-between', around: 'space-around', evenly: 'space-evenly', stretch: 'stretch' };

const own = (table: Record<string, string>, key: unknown) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
const finite = (value: unknown, limit: number) => {
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
  return Number.isFinite(number) && Math.abs(number) <= limit ? number : undefined;
};
/** Objects arrive parsed, or as a JS literal such as `{x: 3, y: 1}`. */
function record(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'string' && value.startsWith('{') && value.length < 400) {
    try { return record(JSON.parse(value.replace(/'/g, '"').replace(/([{,]\s*)([A-Za-z]+)\s*:/g, '$1"$2":'))); }
    catch { return null; }
  }
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** A bare number counts 4px steps (`px` for sizes); strings must be a single plain length. */
export function length(value: unknown, unit = 4): string | undefined {
  const steps = finite(value, 400);
  if (steps !== undefined) return `${steps * unit}px`;
  if (value === 'full') return '100%';
  if (value === 'auto' || value === 'fit-content' || value === 'max-content' || value === 'min-content') return value;
  return typeof value === 'string' && LENGTH.test(value) ? value : undefined;
}

export function color(value: unknown, surface: 'text' | 'fill' = 'text'): string | undefined {
  if (typeof value !== 'string') return undefined;
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value) || /^(?:rgb|hsl)a?\([\d\s.,%/-]{1,60}\)$/i.test(value)) return value;
  if (value === 'white' || value === 'black' || value === 'transparent' || value === 'currentColor') return value;
  if (value === 'prose' || value === 'emphasis' || value === 'default') return 'var(--cortex-text)';
  // As a fill, the neutral names are faint washes, never the text colour itself.
  if (surface === 'fill' && (value === 'secondary' || value === 'tertiary')) return 'rgba(var(--cortex-line), .1)';
  if (value === 'secondary') return 'var(--cortex-text-muted)';
  if (value === 'tertiary') return 'var(--cortex-text-faint)';
  if (value === 'surface' || value === 'surface-elevated' || value === 'surface-soft') return 'var(--cortex-surface)';
  if (value === 'surface-secondary' || value === 'surface-elevated-secondary') return 'rgba(var(--cortex-line), .05)';
  if (value === 'surface-tertiary') return 'rgba(var(--cortex-line), .08)';
  if (value === 'surface-inverted') return 'var(--cortex-text)';
  const [, name, step] = /^([a-z]+)(?:-(solid|soft|subtle|surface|a?\d{1,4}))?$/.exec(value) || [];
  const hue = own(HUES, own(TONES, name) ?? name);
  if (!hue) return undefined;
  if (step === 'solid') return hue;
  const alpha = step?.startsWith('a') ? Math.min(Number(step.slice(1)), 100) : step === 'soft' || step === 'surface' ? 16 : step === 'subtle' ? 8 : undefined;
  if (alpha !== undefined) return `color-mix(in srgb, ${hue} ${alpha}%, transparent)`;
  const shade = Number(step);
  if (Number.isFinite(shade)) {
    // 500 is the hue itself; lower steps are paler, higher steps deeper.
    return shade < 500 ? `color-mix(in srgb, ${hue} ${Math.max(8, shade / 5)}%, white)` : `color-mix(in srgb, ${hue} ${Math.max(15, 100 - (shade - 500) / 6)}%, black)`;
  }
  return surface === 'fill' ? `color-mix(in srgb, ${hue} 16%, transparent)` : hue;
}

function sides(property: 'padding' | 'margin', value: unknown, out: string[]) {
  const all = length(value);
  if (all) { out.push(`${property}:${all}`); return; }
  const edges = record(value);
  if (!edges) return;
  for (const [key, suffix] of [['x', 'inline'], ['y', 'block'], ['top', 'top'], ['right', 'right'], ['bottom', 'bottom'], ['left', 'left']] as const) {
    const size = length(edges[key]);
    if (size) out.push(`${property}-${suffix}:${size}`);
  }
}

function line(value: unknown): string | undefined {
  const size = finite(value, 16);
  if (size !== undefined) return size ? `${size}px solid rgba(var(--cortex-line), .16)` : '0';
  const edge = record(value);
  if (!edge) return undefined;
  const style = edge.style === 'dashed' || edge.style === 'dotted' ? edge.style : 'solid';
  return `${finite(edge.size, 16) ?? 1}px ${style} ${color(edge.color) ?? 'rgba(var(--cortex-line), .16)'}`;
}

function border(value: unknown, out: string[]) {
  if (value === true || value === 'true') { out.push('border:1px solid rgba(var(--cortex-line), .16)'); return; }
  const edges = record(value);
  if (edges && !('size' in edges)) {
    for (const [key, suffix] of [['x', 'inline'], ['y', 'block'], ['top', 'top'], ['right', 'right'], ['bottom', 'bottom'], ['left', 'left']] as const) {
      const edge = line(edges[key]);
      if (edge) out.push(`border-${suffix}:${edge}`);
    }
    return;
  }
  const whole = line(value);
  if (whole) out.push(`border:${whole}`);
}

/** Box, text and image attributes as an inline style string, or '' when none apply. */
export function styleFor(attrs: MarkupAttrs, kind: 'box' | 'text' | 'title' = 'box'): string {
  const out: string[] = [];
  const add = (property: string, value: string | number | undefined) => { if (value !== undefined && value !== '') out.push(`${property}:${value}`); };

  add('gap', length(attrs.gap));
  sides('padding', attrs.padding, out);
  sides('margin', attrs.margin, out);
  add('align-items', own(ALIGN, attrs.align));
  add('justify-content', own(JUSTIFY, attrs.justify));
  if (attrs.wrap === true || attrs.wrap === 'wrap') add('flex-wrap', 'wrap');
  else if (attrs.wrap === false || attrs.wrap === 'nowrap') add('flex-wrap', 'nowrap');
  if (attrs.direction === 'row') add('flex-direction', 'row');
  else if (attrs.direction === 'col') add('flex-direction', 'column');
  for (const [key, property] of [['width', 'width'], ['height', 'height'], ['minWidth', 'min-width'], ['maxWidth', 'max-width'], ['minHeight', 'min-height'], ['maxHeight', 'max-height']] as const) add(property, length(attrs[key], 1));
  const size = length(attrs.size, 1);
  if (kind === 'box' && size && attrs.width === undefined && attrs.height === undefined) { add('width', size); add('height', size); }
  add('flex', finite(attrs.flex, 100) ?? (attrs.flex === 'auto' || attrs.flex === 'none' ? attrs.flex : undefined));
  add('border-radius', own(RADIUS, attrs.radius) ?? (finite(attrs.radius, 999) !== undefined ? `${finite(attrs.radius, 999)}px` : undefined));
  border(attrs.border, out);
  add('background', color(attrs.background, 'fill'));
  if (attrs.clip === true) add('overflow', 'hidden');
  const ratio = /^(\d{1,4}(?:\.\d+)?)(?:\s*[:/]\s*(\d{1,4}(?:\.\d+)?))?$/.exec(String(attrs.aspectRatio ?? ''));
  if (ratio) add('aspect-ratio', `${ratio[1]} / ${ratio[2] || 1}`);

  add('color', color(attrs.color));
  add('font-weight', own(WEIGHT, attrs.weight));
  if (kind !== 'box') add('font-size', own(kind === 'title' ? TITLE_SIZE : TEXT_SIZE, attrs.size));
  if (attrs.italic === true) add('font-style', 'italic');
  if (attrs.strong === true && attrs.weight === undefined) add('font-weight', '600');
  const decoration = [attrs.underline === true ? 'underline' : '', attrs.lineThrough === true ? 'line-through' : ''].filter(Boolean).join(' ');
  if (decoration) add('text-decoration', decoration);
  if (attrs.tabularNums === true) add('font-variant-numeric', 'tabular-nums');
  if (attrs.preserveWhitespace === true) add('white-space', 'pre-wrap');
  if (attrs.textAlign === 'center' || attrs.textAlign === 'end' || attrs.textAlign === 'start') add('text-align', attrs.textAlign);
  const lines = finite(attrs.maxLines, 50) ?? (attrs.truncate === true ? 1 : undefined);
  if (lines && lines > 0) out.push('display:-webkit-box', '-webkit-box-orient:vertical', `-webkit-line-clamp:${Math.floor(lines)}`, 'overflow:hidden');
  return out.join(';');
}

/** `<grid columns={3}>` or a template like `"1fr 2fr"`. */
export function gridColumns(columns: unknown): string {
  const count = finite(columns, 12);
  if (count && count > 0) return `grid-template-columns:repeat(${Math.floor(count)}, minmax(0, 1fr))`;
  return typeof columns === 'string' && /^(?:(?:\d{1,3}(?:\.\d+)?(?:fr|px|%|rem)|auto)\s*){1,12}$/.test(columns)
    ? `grid-template-columns:${columns.trim()}` : '';
}
