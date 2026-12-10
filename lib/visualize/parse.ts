export interface VisualizeDirective { path: string; mode: 'regular' | 'wide'; title?: string }
export type VisualizeParseResult = { value: VisualizeDirective; error?: never } | { error: string; value?: never } | null;
/**
 * Only standalone paragraph text is eligible; Markdown syntax is handled by remark.
 * Codex emits the reference as an OpenAI content entity, wrapped in private-use
 * markers: U+E200 `visualize` U+E202 `{json}` U+E201. The skill documents the
 * bare `visualize{json}` form; both are accepted.
 */
export function parseVisualizeDirective(line: string): VisualizeParseResult {
  const match = /^?visualize?(\{.*\})?$/.exec(line.trim());
  if (!match) return null;
  try {
    const input = JSON.parse(match[1]);
    if (!input || typeof input.path !== 'string' || !/^(?:\/|[A-Za-z]:[\\/])/.test(input.path) || input.path.length > 4096 || /[\0\r\n]/.test(input.path)) return { error: 'An absolute HTML file path is required.' };
    if (input.title !== undefined && (typeof input.title !== 'string' || input.title.length > 250)) return { error: 'Invalid visualization title.' };
    return { value: { path: input.path, mode: input.mode === 'wide' ? 'wide' : 'regular', ...(input.title ? {title: input.title} : {}) } };
  } catch { return { error: 'Invalid visualization JSON.' }; }
}
