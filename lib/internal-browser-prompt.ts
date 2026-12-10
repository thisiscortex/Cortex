/**
 * The capability instructions themselves now live in cortex-skills/*.md,
 * served on demand via lib/cortex-skills/registry.ts. This file keeps only
 * the per-turn *live state* summary (recording status, saved macro names)
 * that markdown can't carry.
 */
export function actionMacroContextMemory(data: unknown): string {
  const value = data && typeof data === 'object' ? data as Record<string, unknown> : {};
  const lines: string[] = [];
  if (value.recording === true) lines.push(`Desktop action macro recording is active${value.name ? `: ${String(value.name)}` : ''}.`);
  const lastSaved = value.lastSaved && typeof value.lastSaved === 'object' ? value.lastSaved as Record<string, unknown> : null;
  if (typeof lastSaved?.name === 'string') lines.push(`Last desktop action macro: ${lastSaved.name} (${Number(lastSaved.stepCount || 0)} steps).`);
  if (typeof value.warning === 'string' && value.warning) lines.push(`Desktop action macro warning: ${value.warning}`);
  if (Array.isArray(value.recordings) && value.recordings.length) {
    const saved = value.recordings.slice(0, 5).map((item) => {
      const entry = item && typeof item === 'object' ? item as Record<string, unknown> : {};
      return `${typeof entry.name === 'string' ? entry.name : 'unnamed'} (${Number(entry.stepCount || 0)} steps)`;
    });
    lines.push(`Saved desktop action macros: ${saved.join(', ')}.`);
  }
  if (!lines.length) return '';
  return [
    'Cortex desktop action macro context:',
    ...lines,
    'Replay these with the computer-control MCP replay_recording tool when Computer control is enabled.',
  ].join('\n');
}
