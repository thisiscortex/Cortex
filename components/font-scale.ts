// App-wide font scale: 1× plus two larger steps; Large is the default. Kept in
// sync with the server-side FONT_SCALE_OPTIONS in lib/settings.ts (which is
// node-only and so can't be imported into client components).
export const FONT_SCALE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 1, label: 'Small' },
  { value: 1.08, label: 'Large' },
  { value: 1.3, label: 'Larger' },
];

export const DEFAULT_FONT_SCALE = 1.08;

export function normalizeFontScale(value: unknown): number {
  return FONT_SCALE_OPTIONS.some((o) => o.value === value) ? (value as number) : DEFAULT_FONT_SCALE;
}
