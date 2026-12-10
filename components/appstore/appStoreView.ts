import type { StoreProduct } from '@/lib/appstore';

// Pure view helpers for the App Store listing: which tab a product belongs to,
// which categories exist, and the stable accent each card uses.

export type AppStoreTab = 'discover' | 'installed' | 'updates';

export const APP_STORE_TABS: readonly AppStoreTab[] = ['discover', 'installed', 'updates'];

/** `all` is the unfiltered option; any other value is a product's `category`. */
export const ALL_CATEGORIES = 'all';

export type AppStoreSort = 'default' | 'size-desc' | 'size-asc';

export const APP_STORE_SORTS: readonly AppStoreSort[] = ['default', 'size-desc', 'size-asc'];

/**
 * Order the listing. `default` keeps the catalog order. The size orders rank
 * apps whose on-disk size is known; apps without one (not installed, or still
 * being measured) keep their catalog order after them, in both directions.
 */
export function sortProducts<T>(
  products: readonly T[],
  sort: AppStoreSort,
  sizeOf: (product: T) => number | null | undefined,
): T[] {
  if (sort === 'default') return [...products];
  const direction = sort === 'size-desc' ? -1 : 1;
  return products
    .map((product, index) => ({ product, index, size: sizeOf(product) ?? null }))
    .sort((a, b) => {
      if (a.size === null || b.size === null) {
        if (a.size !== b.size) return a.size === null ? 1 : -1;
        return a.index - b.index;
      }
      return a.size === b.size ? a.index - b.index : (a.size - b.size) * direction;
    })
    .map((entry) => entry.product);
}

export type PrimaryTone = 'get' | 'open' | 'update' | 'manage' | 'quiet';

/** The single button on a card and in the popup. */
export interface PrimaryAction {
  label: string;
  tone: PrimaryTone;
  disabled: boolean;
  title?: string;
  onClick?: () => void;
}

export function matchesTab(tab: AppStoreTab, installed: boolean, updateReady: boolean): boolean {
  if (tab === 'installed') return installed;
  if (tab === 'updates') return installed && updateReady;
  return true;
}

export function matchesSearch(product: StoreProduct, needle: string): boolean {
  if (!needle) return true;
  return `${product.name} ${product.shortDescription ?? ''} ${product.tagline} ${product.category ?? ''}`
    .toLowerCase()
    .includes(needle);
}

/** Sorted, de-duplicated category labels present in the catalog. */
export function categoryOptions(catalog: readonly StoreProduct[]): string[] {
  const seen = new Set<string>();
  for (const product of catalog) if (product.category) seen.add(product.category);
  return [...seen].sort((a, b) => a.localeCompare(b));
}

/** What the card shows under the name: the short pitch, else the tagline. */
export function productShortDescription(product: StoreProduct): string {
  return product.shortDescription ?? product.tagline;
}

// The six accents the mockup gives its apps. Known ids keep their own; every
// other product takes one by hashing its id, so a card never changes color
// between launches.
const TONES = ['#1df4ad', '#c46eff', '#08b7ff', '#34dea5', '#ffac38', '#ff7334'] as const;

const TONE_BY_PRODUCT: Readonly<Record<string, string>> = {
  'whatsapp-autoreply': TONES[0],
  'w3i-one-tap-sell': TONES[1],
  'vibe-trading': TONES[2],
  'w3i-autohedge': TONES[3],
  'w3i-auction': TONES[4],
  'fincept-terminal': TONES[5],
};

export function productTone(productId: string): string {
  const known = TONE_BY_PRODUCT[productId];
  if (known) return known;
  let hash = 0;
  for (let index = 0; index < productId.length; index += 1) {
    hash = (hash * 31 + productId.charCodeAt(index)) >>> 0;
  }
  return TONES[hash % TONES.length];
}
