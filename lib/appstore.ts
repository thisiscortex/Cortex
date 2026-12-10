// App Store catalog. Each product is either an `addon` that runs inside W3I
// (installing it reveals its UI) or a standalone `app` that can be opened on its
// own or launched via W3I.
//
// Most display catalog metadata is served remotely from thisiscortex.com so it
// can be edited without shipping an app update — see `fetchAppStoreCatalog`.
// Products that ship inside W3I keep bundled metadata so they remain
// installable when the remote catalog is unavailable. Known product ids also
// live here because install routing, icon mapping and settings validation branch
// on them.

import { MIN_CORTEX_API } from '@/lib/appstore/api-version';
import { productExtensions } from '@/lib/product/extensions';
import { ACTIVE_PRODUCT_ID } from '@/lib/product/profile';
import {
  REPORT_WEB_PRODUCT_ID,
  W3I_AUCTION_PRODUCT_ID,
  W3I_HEDGE_FUND_PRODUCT_ID,
  W3I_ONE_TAP_SELL_PRODUCT_ID,
} from '@/products/w3i/extensions';

export {
  REPORT_WEB_PRODUCT_ID,
  SWEET_WALLET_DASHBOARD_PRODUCT_ID,
  W3I_AUCTION_PRODUCT_ID,
  W3I_HEDGE_FUND_PRODUCT_ID,
  W3I_ONE_TAP_SELL_PRODUCT_ID,
} from '@/products/w3i/extensions';
import { BUNDLED_PRODUCT_COPY, BUNDLED_PRODUCT_PREVIEWS } from '@/lib/appstore-copy';

export type ProductKind = 'addon' | 'app';
export type ProductStatus = 'available' | 'coming_soon';
// How a product is installed:
//  - 'flag'   : just flips an installed flag in settings (in-app add-ons).
//  - 'script' : runs a server-side bootstrap installer, then flips the flag.
//  - 'native-app': installs a bundled, product-scoped Electron application.
//  - 'app-plugin': accepted only for backward-compatible remote catalog data.
export type ProductInstaller = 'flag' | 'script' | 'native-app' | 'app-plugin';

/** Copy for the details popup: a short overview, the capabilities worth
 *  knowing about, and the requirements or limits to read before installing. */
export interface StoreProductDetails {
  about: string;
  highlights: string[];
  notes?: string[];
}

export interface StoreProduct {
  id: string;
  name: string;
  kind: ProductKind;
  status: ProductStatus;
  tagline: string;
  description: string;
  /** Defaults to 'flag' when omitted. */
  installer?: ProductInstaller;
  /** Optional icon path under /public. */
  icon?: string;
  /** Optional remote logo URL (from the listing's `logo_url`). When set, the
   *  store renders this image instead of the built-in lucide glyph. */
  logoUrl?: string;
  /** Optional hint from the listing's `latestVersion`: the newest version the
   *  publisher says is out, shown immediately on the card without waiting on
   *  (or paying for) a live source check. Decoration only — installing or
   *  updating always re-resolves the real version server-side, so a stale or
   *  missing hint here never blocks or misdirects an install. */
  latestVersion?: string;
  /** Product identities this listing is reserved for, from the listing's
   *  `products`. Absent means every product may show it. The hosted catalog has
   *  already applied this as a filter by the time we parse — a reserved listing
   *  only arrives when the request opted into that identity — so this is kept
   *  for presentation (which section a card belongs in), never as a second
   *  visibility gate. */
  products?: readonly string[];
  /** Optional floor from the listing's `minCortexApi`: the lowest Cortex App
   *  API this product's package can install onto, as `MAJOR.MINOR`.
   *
   *  It exists so a card can say "requires a newer Cortex" BEFORE an install
   *  downloads an archive it is going to refuse — `resolveRegistryPackage`
   *  checks the package's own `cortexApiRange` only after signature verify,
   *  token mint, download and extraction, which is a long way to travel to
   *  learn the answer was no. The package remains the authority; this is the
   *  card's advance copy of it, and it is unsigned listing data, so it may only
   *  ever make the store MORE cautious, never less. */
  minCortexApi?: string;
  /** One-line pitch for the store card (~48 characters). The card falls back to
   *  `tagline` when a listing has none. */
  shortDescription?: string;
  /** Overview, highlights and notes for the details popup. When absent the
   *  popup shows `description` on its own. */
  details?: StoreProductDetails;
  /** Filter label, e.g. "Trading". Products without one stay out of the
   *  category filter but still appear under "All categories". */
  category?: string;
  /** Screenshots (https or root-relative). The first is the card image; all of
   *  them form the popup gallery. */
  previews?: string[];
}

/** The screenshots for a card or popup: the listing's own, else a bundled
 *  placeholder, else none (the store then draws its generic window preview). */
export function productPreviews(product: StoreProduct): readonly string[] {
  return product.previews?.length ? product.previews : BUNDLED_PRODUCT_PREVIEWS[product.id] ?? [];
}

/** Same shape the registry's release track uses for a real version string. */
const LATEST_VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export const WHATSAPP_AUTOREPLY_PRODUCT_ID = 'whatsapp-autoreply';
export const TELEGRAM_AUTOREPLY_PRODUCT_ID = 'telegram-autoreply';
/** Products whose Start needs an installed package receipt, not the legacy settings flag. */
export const MESSENGER_PRODUCT_IDS: ReadonlySet<string> = new Set([
  WHATSAPP_AUTOREPLY_PRODUCT_ID,
  TELEGRAM_AUTOREPLY_PRODUCT_ID,
]);
export const CALLBOT_PRODUCT_ID = 'callbot';
export const OPENMONTAGE_PRODUCT_ID = 'openmontage';
export const OPENCUT_PRODUCT_ID = 'opencut';
export const DOPAMINE_HYPERLIQUID_PRODUCT_ID = 'dopamine-hyperliquid';
export const AI_TRADER_PRODUCT_ID = 'ai-trader';
export const POSTIZ_PRODUCT_ID = 'postiz';
export const CRUCIX_PRODUCT_ID = 'crucix';
export const CORTEX_BUILDER_PRODUCT_ID = 'cortex-builder';
export const CAPFORGE_PRODUCT_ID = 'capforge';
export const COMP_CRM_PRODUCT_ID = 'comp-crm';
export const CALL_ASSISTANT_PRODUCT_ID = 'call-assistant';
export const CHROME_DEVTOOLS_MCP_PRODUCT_ID = 'chrome-devtools-mcp';
export const SKOOL_PRODUCT_ID = 'skool-social';
export const OPENBOT_PRODUCT_ID = 'openbot';

/** Release studio that runs inside W3I. Installing reveals the Builder
 *  overlay; there is no separate application to download or update. */
export const CORTEX_BUILDER_PRODUCT: StoreProduct = {
  id: CORTEX_BUILDER_PRODUCT_ID,
  name: 'Cortex Builder',
  kind: 'addon',
  status: 'available',
  tagline: 'Build and publish Cortex releases without leaving W3I',
  description:
    'Connect GitHub with Device Flow or a fine-grained PAT, push your Cortex source checkout to your own repository, build Apple Silicon and Intel releases, and copy a pinned install command — all inside W3I. Any conversation can drive the same steps through the built-in Builder MCP, but only your click can publish a release. Requires macOS; 16 GB RAM recommended. On Intel, the Apple Silicon bundle receives static verification only.',
  installer: 'flag',
  icon: '/cortex-builder-icon.png',
};

/** Local OSINT intelligence engine whose sweep deltas become conversation turns.
 *  An `app`, not an addon: it has its own dashboard UI (a local Node server on
 *  127.0.0.1) that opens in its own window, in addition to feeding sessions. */
export const CRUCIX_PRODUCT: StoreProduct = {
  id: CRUCIX_PRODUCT_ID,
  name: 'Crucix',
  kind: 'app',
  status: 'available',
  tagline: 'Real-world events that trigger your own skills',
  icon: '/appstore-icons/crucix.png',
  description:
    'Runs Crucix — an open-source intelligence engine sweeping 27 public OSINT, economic, and market sources — locally on your machine. Subscribe a conversation to the signals you care about and W3I delivers each one as a turn that runs a skill you wrote, with full permissions to act on it. Feed content is passed to the skill as untrusted data. Requires git and Node 22+.',
  installer: 'script',
};

/** Self-hosted Postiz social scheduler (Docker Compose) with an auto-registered MCP. */
export const POSTIZ_PRODUCT: StoreProduct = {
  id: POSTIZ_PRODUCT_ID,
  name: 'Postiz',
  kind: 'addon',
  status: 'available',
  tagline: 'Self-hosted social scheduling with an agent MCP',
  icon: '/appstore-icons/postiz.png',
  description:
    'Deploys Postiz — an open-source social-media scheduler — as a local Docker stack on your own machine (no Postiz cloud, no fee). Once you save its Public API key, every W3I session can list connected accounts and schedule posts through the built-in Postiz MCP. Requires Docker.',
  installer: 'script',
};

/** Security-sensitive metadata for the W3I-owned Dopamine runtime. */
/** Container-per-bot browser automation, borrowed from CopilotKit/openbot.
 *  An `app`, not an addon: it has its own dashboard window (live screen, bots,
 *  workspace, activity, policy) served by W3I itself, in addition to giving
 *  every session a set of bot tools over MCP. */
export const OPENBOT_PRODUCT: StoreProduct = {
  id: OPENBOT_PRODUCT_ID,
  name: 'OpenBot',
  kind: 'app',
  status: 'available',
  tagline: 'Give each bot its own browser, files, and logins — in its own container',
  icon: '/appstore-icons/openbot.png',
  description:
    'Runs the container supervisor and browser computer from the open-source OpenBot project on your own machine. Every bot gets an isolated Docker container with its own Chromium, browser profile, and /workspace, so two bots never share a login or a file. A dashboard window shows the live screen of any bot, lets you take the wheel mid-task, and records every action your policy allowed or refused. Any W3I session can drive the same bots through the built-in OpenBot MCP. Requires Docker.',
  installer: 'script',
};

export const DOPAMINE_HYPERLIQUID_PRODUCT: StoreProduct = {
  id: DOPAMINE_HYPERLIQUID_PRODUCT_ID,
  name: 'Dopamine Trading',
  kind: 'addon',
  status: 'available',
  tagline: 'TradingView MCP, strategies, backtests, and monitor',
  icon: '/appstore-icons/dopamine-hyperliquid.png',
  description: 'Installs the complete W3I-bundled trading project and configures only its pinned TradingView MCP plugin. The trading service, monitor, and live execution remain stopped until explicitly requested.',
  installer: 'script',
};

/** W3I-owned Accountant controls backed by the existing WhatsApp sidecar. */
export const WHATSAPP_AUTOREPLY_PRODUCT: StoreProduct = {
  id: WHATSAPP_AUTOREPLY_PRODUCT_ID,
  name: 'WhatsApp Accountant',
  kind: 'addon',
  status: 'available',
  installer: 'script',
  minCortexApi: '1.15',
  tagline: 'Group accounting in a dedicated W3I window',
  icon: '/appstore-icons/whatsapp-autoreply.png',
  description:
    'Link WhatsApp locally, map approved groups to isolated company workspaces, record receipts, send reminders, and optionally sync Google Sheets and Drive. Opens the W3I Accountant window and never initiates payments or moves money.',
};

/** Telegram auto-reply, backed by its own installed App Store runtime. Direct
 *  messages only: there is deliberately no Telegram equivalent of the WhatsApp
 *  Accountant, so this product never touches groups, receipts, or money. */
export const TELEGRAM_AUTOREPLY_PRODUCT: StoreProduct = {
  id: TELEGRAM_AUTOREPLY_PRODUCT_ID,
  name: 'Telegram Auto-reply',
  kind: 'addon',
  status: 'available',
  installer: 'script',
  minCortexApi: '1.15',
  tagline: 'Auto-reply on Telegram with Claude or Codex',
  icon: '/appstore-icons/telegram-autoreply.png',
  description:
    'Links your own Telegram account locally by QR code — the same flow as linking a desktop client — and lets Claude, Codex, or a local model answer your incoming direct messages. Group and channel messages are ignored. Requires an api_id and api_hash from my.telegram.org, which stay on this machine; Telegram restricts accounts it considers automated, so use it on an account you can afford to lose access to.',
};

/** Agent-first CRM installed from a pinned upstream release and managed by W3I. */
export const COMP_CRM_PRODUCT: StoreProduct = {
  id: COMP_CRM_PRODUCT_ID,
  name: 'Comp AI CRM',
  kind: 'app',
  status: 'available',
  installer: 'script',
  tagline: 'An agent-first local CRM powered by W3I models',
  icon: '/appstore-icons/comp-crm.png',
  description:
    'Installs a pinned Comp AI CRM release locally with a W3I-managed native Postgres runtime, exposes its core records to every W3I provider through MCP, and runs its durable CRM agent through an authenticated W3I Claude, Codex, or Grok model. Requires macOS, Git, Bun, and Google or Microsoft OAuth credentials; Docker is not required.',
};

/**
 * Phone-call assistant. The call route ships inside W3I, so installing this
 * product repairs the host resources it needs and grants the platform-specific
 * Local Concierge gates. macOS uses Homebrew plus administrator approval;
 * Windows downloads pinned, verified VoiceMeeter Banana and VB-CABLE packages
 * before elevation.
 * Windows physical calling remains development-only until its production audio
 * artifact is certified. Unattended campaigns and Places discovery are never
 * granted.
 */
export const CALL_ASSISTANT_PRODUCT: StoreProduct = {
  id: CALL_ASSISTANT_PRODUCT_ID,
  name: 'Call Assistant',
  kind: 'addon',
  status: 'available',
  installer: 'script',
  tagline: 'Real phone calls, with the audio drivers set up for you',
  icon: '/appstore-icons/call-assistant.png',
  description:
    'Sets up the W3I call route on macOS or Windows. macOS installs missing pieces through Homebrew with administrator approval. Windows downloads only pinned official VB-Audio VoiceMeeter Banana and VB-CABLE archives, verifies SHA-256 and Authenticode, extracts them temporarily, and runs vendor-supported elevated installers for the Phone Link/VoiceMeeter development path. There is no installer file picker or arbitrary URL. Windows UAC or driver-security prompts and a restart may still be required. Every call still needs user authority, and unattended campaigns are never enabled.',
};

/** Google Chrome's official debugging and performance MCP, isolated from the
 * user's Chrome profile and Cortex's own persistent Internal Browser. */
export const CHROME_DEVTOOLS_MCP_PRODUCT: StoreProduct = {
  id: CHROME_DEVTOOLS_MCP_PRODUCT_ID,
  name: 'Chrome DevTools MCP',
  kind: 'addon',
  status: 'available',
  installer: 'script',
  tagline: 'Chrome performance, Lighthouse, console, and network debugging for agents',
  icon: '/appstore-icons/chrome-devtools-mcp.png',
  description:
    'Installs Google\'s locked Chrome DevTools MCP 1.8.0 and makes it available to every new local-provider session. It launches a separate headless Chrome with a fresh temporary profile; it never receives Cortex Browser or personal Chrome cookies. Cortex disables upstream telemetry, CrUX lookups, and update checks, redacts sensitive network headers, bounds screenshots, and keeps filesystem roots restricted. The tools can still navigate sites, execute page JavaScript, inspect response bodies, upload root-allowed files, and modify page state, so use trusted sites and keep provider approvals enabled. Requires a supported Node LTS/npm and Google Chrome Stable.',
};

/** Skool member research plus separately enabled, capped outreach. */
export const SKOOL_PRODUCT: StoreProduct = {
  id: SKOOL_PRODUCT_ID,
  name: 'Skool Social',
  kind: 'addon',
  status: 'available',
  installer: 'flag',
  tagline: 'Research communities, learn their rules, and run capped outreach',
  icon: '/appstore-icons/skool-social.png',
  description:
    'Lets W3I export small, resumable member-roster snapshots from groups you joined, research published LinkedIn/Facebook links, understand community rules and chat-level gates, and discover free groups. Outreach starts off: you must separately enable it, and W3I still enforces recipient quiet hours, platform blocks, caps, a no-repeat ledger, and a pause control before it can send a first chat request.',
};

/** Products shipped with Cortex remain usable when the remote display catalog is down. */
const CORE_APP_STORE_PRODUCTS: StoreProduct[] = [
  CORTEX_BUILDER_PRODUCT,
  WHATSAPP_AUTOREPLY_PRODUCT,
  TELEGRAM_AUTOREPLY_PRODUCT,
  DOPAMINE_HYPERLIQUID_PRODUCT,
  POSTIZ_PRODUCT,
  CRUCIX_PRODUCT,
  OPENBOT_PRODUCT,
  COMP_CRM_PRODUCT,
  CALL_ASSISTANT_PRODUCT,
  CHROME_DEVTOOLS_MCP_PRODUCT,
  SKOOL_PRODUCT,
  {
    id: AI_TRADER_PRODUCT_ID,
    name: 'AI Trader',
    kind: 'app',
    status: 'available',
    installer: 'native-app',
    minCortexApi: '1.16',
    tagline: 'AI-assisted crypto trading in a native W3I app',
    icon: '/appstore-icons/ai-trader.png',
    description:
      'Connect a supported exchange in a dedicated desktop UI, then ask any W3I session to select coins, inspect TradingView charts, and place confirmation-gated trades using that session’s model—no separate AI-provider API key. This app can place real orders; local credentials, settings, and trading history are erased when you uninstall it.',
  },
];

const PRODUCT_EXTENSION_PRODUCTS = productExtensions().flatMap((extension) => [
  ...(extension.appStoreProducts ?? []),
]);
const bundledProductIds = new Set<string>();
export const BUNDLED_APP_STORE_PRODUCTS: StoreProduct[] = [
  ...CORE_APP_STORE_PRODUCTS,
  ...PRODUCT_EXTENSION_PRODUCTS,
].map((product) => {
  if (bundledProductIds.has(product.id)) throw new Error(`Duplicate bundled App Store product id: ${product.id}`);
  bundledProductIds.add(product.id);
  return { ...BUNDLED_PRODUCT_COPY[product.id], ...product };
});

/** Remote catalog endpoint, served from the marketing site (thisiscortex/api/listings).
 *  Overridable via env for local testing against a mock catalog. `fetchAppStoreCatalog`
 *  runs client-side, so this must be NEXT_PUBLIC_ to be inlined into the browser bundle. */
export const APP_STORE_LISTINGS_URL =
  process.env.NEXT_PUBLIC_APP_STORE_LISTINGS_URL_OVERRIDE || 'https://www.thisiscortex.com/api/listings';

const APP_STORE_CATALOG_TIMEOUT_MS = 5_000;
const APP_STORE_CATALOG_MAX_RETRIES = 2;

/** The set of product ids the app has code support for, for settings validation. */
export const KNOWN_PRODUCT_IDS = new Set([
  WHATSAPP_AUTOREPLY_PRODUCT_ID,
  TELEGRAM_AUTOREPLY_PRODUCT_ID,
  CALLBOT_PRODUCT_ID,
  OPENMONTAGE_PRODUCT_ID,
  DOPAMINE_HYPERLIQUID_PRODUCT_ID,
  AI_TRADER_PRODUCT_ID,
  W3I_HEDGE_FUND_PRODUCT_ID,
  W3I_AUCTION_PRODUCT_ID,
  W3I_ONE_TAP_SELL_PRODUCT_ID,
  REPORT_WEB_PRODUCT_ID,
  POSTIZ_PRODUCT_ID,
  CRUCIX_PRODUCT_ID,
  OPENBOT_PRODUCT_ID,
  CORTEX_BUILDER_PRODUCT_ID,
  CAPFORGE_PRODUCT_ID,
  COMP_CRM_PRODUCT_ID,
  CALL_ASSISTANT_PRODUCT_ID,
  CHROME_DEVTOOLS_MCP_PRODUCT_ID,
  SKOOL_PRODUCT_ID,
  ...PRODUCT_EXTENSION_PRODUCTS.map((product) => product.id),
]);

const PRODUCT_KINDS: ReadonlySet<ProductKind> = new Set(['addon', 'app']);
const PRODUCT_STATUSES: ReadonlySet<ProductStatus> = new Set(['available', 'coming_soon']);
const PRODUCT_INSTALLERS: ReadonlySet<ProductInstaller> = new Set(['flag', 'script', 'native-app', 'app-plugin']);

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
    : [];
}

/** Details are decoration: a malformed block is dropped, never fatal. */
function parseProductDetails(raw: unknown): StoreProductDetails | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.about !== 'string' || !r.about.trim()) return null;
  const notes = stringList(r.notes);
  return {
    about: r.about,
    highlights: stringList(r.highlights),
    ...(notes.length > 0 ? { notes } : {}),
  };
}

/** Narrow an untyped remote entry to a StoreProduct, or null if it's malformed. */
function parseProduct(raw: unknown): StoreProduct | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || typeof r.name !== 'string') return null;
  if (typeof r.tagline !== 'string' || typeof r.description !== 'string') return null;
  if (!PRODUCT_KINDS.has(r.kind as ProductKind)) return null;
  if (!PRODUCT_STATUSES.has(r.status as ProductStatus)) return null;

  const product: StoreProduct = {
    id: r.id,
    name: r.name,
    kind: r.kind as ProductKind,
    status: r.status as ProductStatus,
    tagline: r.tagline,
    description: r.description,
  };
  if (PRODUCT_INSTALLERS.has(r.installer as ProductInstaller)) {
    product.installer = r.installer as ProductInstaller;
  }
  if (typeof r.icon === 'string') product.icon = r.icon;
  // Only accept http(s) or root-relative logo URLs — guards against odd schemes.
  if (typeof r.logo_url === 'string' && /^(https?:\/\/|\/)/.test(r.logo_url)) {
    product.logoUrl = r.logo_url;
  }
  if (typeof r.shortDescription === 'string' && r.shortDescription.trim()) {
    product.shortDescription = r.shortDescription.trim();
  }
  if (typeof r.category === 'string' && r.category.trim()) product.category = r.category.trim();
  const previews = stringList(r.previews).filter((url) => /^(https?:\/\/|\/)/.test(url));
  if (previews.length > 0) product.previews = previews;
  const details = parseProductDetails(r.details);
  if (details) product.details = details;
  if (typeof r.latestVersion === 'string' && LATEST_VERSION_PATTERN.test(r.latestVersion)) {
    product.latestVersion = r.latestVersion;
  }
  if (Array.isArray(r.products)) {
    const identities = r.products.filter((entry): entry is string => typeof entry === 'string');
    if (identities.length > 0) product.products = identities;
  }
  // A malformed floor is dropped rather than carried through: `meetsMinCortexApi`
  // treats what it cannot parse as compatible, and keeping the field only when
  // it is well-formed means the card's reasoning is over data it understood.
  if (typeof r.minCortexApi === 'string' && MIN_CORTEX_API.test(r.minCortexApi)) {
    product.minCortexApi = r.minCortexApi;
  }
  return product;
}

/**
 * The catalog request for this product identity. Listings reserved for a product
 * are left out of the hosted catalog unless the request opts in by naming that
 * identity in `include`, which is how W3I-only apps stay out of the Cortex App
 * Store: Cortex sends no `include` and never sees them. Appended to whatever URL
 * is configured so a local mock catalog keeps working.
 */
export function appStoreListingsRequestUrl(productId: string = ACTIVE_PRODUCT_ID): string {
  const separator = APP_STORE_LISTINGS_URL.includes('?') ? '&' : '?';
  return `${APP_STORE_LISTINGS_URL}${separator}include=${encodeURIComponent(productId)}`;
}

/**
 * Fetch the display catalog from {@link APP_STORE_LISTINGS_URL}. Throws on network
 * error, bad status, or a malformed payload. The caller may still show
 * {@link BUNDLED_APP_STORE_PRODUCTS} while surfacing that remote-catalog error.
 */
export async function fetchAppStoreCatalog(
  signal?: AbortSignal,
): Promise<StoreProduct[]> {
  for (let attempt = 0; attempt <= APP_STORE_CATALOG_MAX_RETRIES; attempt += 1) {
    const requestSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(APP_STORE_CATALOG_TIMEOUT_MS)])
      : AbortSignal.timeout(APP_STORE_CATALOG_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(appStoreListingsRequestUrl(), {
        signal: requestSignal,
        headers: { Accept: 'application/json' },
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      if (attempt < APP_STORE_CATALOG_MAX_RETRIES) continue;
      const reason = requestSignal.reason as { name?: unknown } | undefined;
      if (requestSignal.aborted && reason?.name === 'TimeoutError') {
        throw new Error('App Store request timed out after 5 seconds.', { cause: error });
      }
      throw error;
    }

    if (!res.ok) {
      const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
      if (retryable && attempt < APP_STORE_CATALOG_MAX_RETRIES) continue;
      throw new Error(`App Store is unavailable (HTTP ${res.status}).`);
    }

    let body: { listings?: unknown };
    try {
      body = (await res.json()) as { listings?: unknown };
    } catch (error) {
      if (signal?.aborted) throw error;
      const reason = requestSignal.reason as { name?: unknown } | undefined;
      const timedOut = requestSignal.aborted && reason?.name === 'TimeoutError';
      if (timedOut && attempt < APP_STORE_CATALOG_MAX_RETRIES) continue;
      if (timedOut) throw new Error('App Store request timed out after 5 seconds.', { cause: error });
      throw error;
    }

    if (!Array.isArray(body?.listings)) {
      throw new Error('App Store returned an unexpected response.');
    }
    const remoteProducts = body.listings.map(parseProduct).filter((p): p is StoreProduct => p !== null);
    const bundledIds = new Set(BUNDLED_APP_STORE_PRODUCTS.map((product) => product.id));
    return [
      ...BUNDLED_APP_STORE_PRODUCTS,
      ...remoteProducts.filter((product) => !bundledIds.has(product.id)),
    ];
  }
  throw new Error('App Store is unavailable.');
}
