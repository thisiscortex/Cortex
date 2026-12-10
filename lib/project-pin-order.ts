// Client-safe: the sidebar and the pin store share one ordering rule.
export type PinDropSide = 'before' | 'after';

/** `before` is the pin to land in front of; null is the end. An unknown `before` changes nothing. */
export function movePinnedSlug(order: readonly string[], slug: string, before: string | null): string[] {
  const rest = order.filter((candidate) => candidate !== slug);
  const index = before === null ? rest.length : rest.indexOf(before);
  if (index < 0 || rest.length === order.length) return [...order];
  return [...rest.slice(0, index), slug, ...rest.slice(index)];
}

/** Resolves a drop on `target` to a `before` slug, or undefined when the pin would not move. */
export function pinnedProjectMoveBefore(order: readonly string[], slug: string, target: string, side: PinDropSide): string | null | undefined {
  if (slug === target || !order.includes(slug) || !order.includes(target)) return undefined;
  const rest = order.filter((candidate) => candidate !== slug);
  const index = rest.indexOf(target) + (side === 'after' ? 1 : 0);
  return order.indexOf(slug) === index ? undefined : rest[index] ?? null;
}
