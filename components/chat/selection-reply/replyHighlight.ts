export function paintReplyHighlight(name: string, range: Range | null): () => void {
  const registry = (globalThis.CSS as unknown as { highlights?: Map<string, unknown> } | undefined)
    ?.highlights;
  const Highlight = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown })
    .Highlight;
  if (registry && Highlight && range) registry.set(name, new Highlight(range));
  else registry?.delete(name);
  return () => {
    registry?.delete(name);
  };
}
