import { loadSettings, saveSettings } from '@/lib/settings';
import { CortexToolError, type CortexToolArguments } from './contract';
import { requestSidebarCommand } from './sidebar';

/** Mirrors the Settings popup's three steps (`FONT_SCALE_OPTIONS`); Large is the default. */
export const FONT_SIZE_SCALES = { small: 1, large: 1.08, larger: 1.3 } as const;
type FontSize = keyof typeof FONT_SIZE_SCALES;

function describe(scale: number): { size: FontSize; fontScale: number } {
  const size = (Object.keys(FONT_SIZE_SCALES) as FontSize[]).find((key) => FONT_SIZE_SCALES[key] === scale) ?? 'large';
  return { size, fontScale: FONT_SIZE_SCALES[size] };
}

export async function controlFontSize(tool: string, args: CortexToolArguments): Promise<Record<string, unknown>> {
  if (tool === 'font_size_get') return { ...describe(loadSettings().fontScale), options: Object.keys(FONT_SIZE_SCALES) };
  if (tool !== 'font_size_set') throw new CortexToolError('unknown_tool', 'Unknown font size tool.', 404);
  const size = String(args.size) as FontSize;
  if (!Object.hasOwn(FONT_SIZE_SCALES, size)) throw new CortexToolError('invalid_arguments', 'size must be small, large or larger.');
  saveSettings({ ...loadSettings(), fontScale: FONT_SIZE_SCALES[size] });
  const saved = describe(loadSettings().fontScale);
  if (saved.size !== size) throw new CortexToolError('font_size_readback_failed', 'The saved font size did not match.', 502);
  // The settings file is authoritative; the open window is told to apply it best effort.
  let applied = false;
  try { await requestSidebarCommand({ action: 'apply_font_scale', fontScale: saved.fontScale }); applied = true; } catch { /* No desktop window. */ }
  return { ...saved, applied };
}
