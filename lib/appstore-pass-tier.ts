// Which pass an App Store product belongs to. Shared by the storefront (filter,
// badge, entitlement line) and the server install gate (lib/appstore-entitlement).

/** `cortex` = Cortex Pass toolkit, `builder` = Builder Collection, `creator` = user-submitted and published. */
export type PassTier = 'cortex' | 'builder' | 'creator';

export type PassFilter = 'all' | PassTier;

export const PASS_FILTERS: readonly PassFilter[] = ['all', 'cortex', 'builder', 'creator'];

// Names as the storefront lists them. Matching is on the normalized name, so
// punctuation and case differences ("Auto-reply" / "Autoreply") do not matter.
// A few entries carry aliases for the shorter name a listing may use.
const CORTEX_PASS_APPS: readonly (readonly string[])[] = [
  ['Academic Research Skills'],
  ['Anthropic Skills'],
  ['Caveman'],
  ['Chrome DevTools MCP'],
  ['Diagram Design'],
  ['GitNexus'],
  ['Google Analytics'],
  ['Humanizer'],
  ['I Have ADHD'],
  ['Impeccable'],
  ['Marketing Skills'],
  ['MarkItDown'],
  ['Matt Pocock Skills'],
  ['Meetily for Cortex', 'Meetily'],
  ['No AI Slop'],
  ['Office Preview', 'OfficeCLI'],
  ['Superpowers'],
  ['Travel Flights'],
  ['Video Use'],
  ['Voicebox'],
];

const BUILDER_COLLECTION_APPS: readonly (readonly string[])[] = [
  ['37Studio'],
  ['AI Trader'],
  ['Book to Skill'],
  ['Call Assistant'],
  ['Callbot'],
  ['CapForge'],
  ['Comp AI CRM'],
  ['Cortex Builder'],
  ['Cortex Design'],
  ['Cortex Market Maker'],
  ['Crucix'],
  ['Dopamine Trading'],
  ['Gmail Auto-Reply'],
  ['God’s Eye View'],
  ['GPT x Codex'],
  ['Minecraft Market — MineBerry', 'Minecraft Market', 'MineBerry'],
  ['Mobile Publisher'],
  ['OpenBot'],
  ['OpenCreator'],
  ['OpenCut'],
  ['OpenMontage'],
  ['OpenShorts'],
  ['Postiz'],
  ['REA — Reverse Engineer Anything', 'REA'],
  ['Skool Social'],
  ['Switzerland Real Estate'],
  ['Telegram Auto-reply'],
  ['Video Trans', 'pyVideoTrans'],
  ['WhatsApp Accountant'],
];

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function indexNames(entries: readonly (readonly string[])[], tier: PassTier): [string, PassTier][] {
  return entries.flatMap((names) => names.map((name): [string, PassTier] => [normalizeName(name), tier]));
}

const TIER_BY_NAME: ReadonlyMap<string, PassTier> = new Map([
  ...indexNames(CORTEX_PASS_APPS, 'cortex'),
  ...indexNames(BUILDER_COLLECTION_APPS, 'builder'),
]);

/**
 * The pass a product is bundled with, or `null` when the listing is not one of
 * the known first-party entries. `creator` is never inferred from a name: it is
 * reserved for user-submitted apps, which the listing does not carry yet.
 */
export function passTierFor(product: { name: string }): PassTier | null {
  return TIER_BY_NAME.get(normalizeName(product.name)) ?? null;
}

export function matchesPassFilter(filter: PassFilter, product: { name: string }): boolean {
  return filter === 'all' || passTierFor(product) === filter;
}

/** What the signed-in user holds, as far as the store has verified. */
export interface PassHoldings {
  /** Cortex access: a Cortex Pass, or a Builder Pass (which includes it). */
  cortex: boolean;
  builder: boolean;
}

/** Whether the user's passes already cover a product's tier. `null` for tiers a pass does not cover. */
export function tierCovered(tier: PassTier, holdings: PassHoldings): boolean | null {
  if (tier === 'cortex') return holdings.cortex || holdings.builder;
  if (tier === 'builder') return holdings.builder;
  return null;
}
