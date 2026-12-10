const DETAIL_MAX = 40;

/** A short, path-free label for a side chat tool chip: a file basename or a search pattern. */
export function sideChatToolDetail(tool: string, input: unknown): string {
  const value = input && typeof input === 'object' ? input as Record<string, unknown> : {};
  const pick = (key: string) => (typeof value[key] === 'string' ? value[key] as string : '');
  let detail = '';
  if (tool === 'Read') detail = basename(pick('file_path'));
  else if (tool === 'Grep' || tool === 'Glob') detail = pick('pattern');
  else if (tool === 'command') detail = pick('command');
  return clip(detail.replace(/\s+/g, ' ').trim());
}

function basename(value: string): string {
  const parts = value.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || '';
}

function clip(value: string): string {
  return value.length > DETAIL_MAX ? `${value.slice(0, DETAIL_MAX - 1)}…` : value;
}
