'use client';

import { performNativeAiTraderLifecycle } from './nativeAiTraderLifecycle';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  ArrowUpCircle,
  Check,
  CircleAlert,
  Clapperboard,
  Clock,
  Download,
  ExternalLink,
  Landmark,
  Network,
  PhoneCall,
  RefreshCw,
  Scissors,
  Settings,
  Store,
  type LucideIcon,
} from 'lucide-react';
import { ACTIVE_PRODUCT_ID, ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { useAppStore } from '@/lib/stores/app-store';
import { formatCortexAppApiVersion, meetsMinCortexApi } from '@/lib/appstore/api-version';
import { reportInstallErrorToLog } from '@/lib/appstore/report-install-error';
import {
  AI_TRADER_PRODUCT_ID,
  BUNDLED_APP_STORE_PRODUCTS,
  CALL_ASSISTANT_PRODUCT_ID,
  CALLBOT_PRODUCT_ID,
  COMP_CRM_PRODUCT_ID,
  CORTEX_BUILDER_PRODUCT_ID,
  CRUCIX_PRODUCT_ID,
  DOPAMINE_HYPERLIQUID_PRODUCT_ID,
  fetchAppStoreCatalog,
  MESSENGER_PRODUCT_IDS,
  OPENBOT_PRODUCT_ID,
  OPENMONTAGE_PRODUCT_ID,
  OPENCUT_PRODUCT_ID,
  POSTIZ_PRODUCT_ID,
  REPORT_WEB_PRODUCT_ID,
  SKOOL_PRODUCT_ID,
  W3I_HEDGE_FUND_PRODUCT_ID,
  W3I_AUCTION_PRODUCT_ID,
  W3I_ONE_TAP_SELL_PRODUCT_ID,
  WHATSAPP_AUTOREPLY_PRODUCT_ID,
  type StoreProduct,
} from '@/lib/appstore';
import {
  hasAppStoreOperationPollingTimedOut,
  normalizeAppStoreScriptStatus,
  type AppStoreScriptAction,
} from '@/lib/appstore/operation-status';
import AppStoreErrorBlock from './AppStoreErrorBlock';
import { ipcErrorMessage } from '@/lib/ipc-error-message';
import { featureFetch, clearFeatureReference } from '@/lib/self-debug/feature-client';
import CallbotConfigModal from './modals/CallbotConfigModal';
import CompCrmConfigModal from './modals/CompCrmConfigModal';
import CrucixConfigModal from './modals/CrucixConfigModal';
import DopamineConfigModal from './modals/DopamineConfigModal';
import AppStorePaywallModal from './modals/AppStorePaywallModal';
import PostizConfigModal from './modals/PostizConfigModal';
import AppStoreSubscriptionBanner from './AppStoreSubscriptionBanner';
import AppStoreCard from './AppStoreCard';
import CallAssistantSetupNotice from './CallAssistantSetupNotice';
import AppStoreDetailDialog from './AppStoreDetailDialog';
import AppStoreHeader, { type ProPillState } from './AppStoreHeader';
import AppStorePassFilter from './AppStorePassFilter';
import AppStoreToolbar from './AppStoreToolbar';
import { matchesPassFilter, passTierFor, tierCovered, type PassFilter } from '@/lib/appstore-pass-tier';
import { useCortexAccess } from './useCortexAccess';
import { formatAppSize } from './formatAppSize';
import {
  ALL_CATEGORIES,
  categoryOptions,
  matchesSearch,
  matchesTab,
  productTone,
  sortProducts,
  type AppStoreSort,
  type AppStoreTab,
  type PrimaryAction,
} from './appStoreView';
import styles from './appstore.module.css';
import { useAppStoreRestore } from './useAppStoreRestore';
import { usePlatformSupport } from '../platform-support/usePlatformSupport';
import { runDeclaredLaunch } from './runDeclaredLaunch';
import { trackAnalyticsEvent } from '@/lib/analytics/client';
import {
  hasActiveAppStoreSubscription,
} from './subscriptionUi';
import {
  BUILDER_PASS_CHANGED_EVENT,
  BUILDER_PASS_CHECKOUT_EVENT,
  BUILDER_PASS_RESTORE_EVENT,
} from '../cortex-builder/mini-app/useBuilderPass';
import type {
  AiTraderStatus,
  AppStoreSubscription,
  CrmOauthCaptureCompletion,
  PostizCaptureCompletion,
  W3iHedgeFundStatus,
} from '../session-workspace/types';
import {
  W3I_NATIVE_APP_ADAPTERS,
  w3iNativeAppAdapter,
  w3iNativeAppBridge,
} from './w3iNativeAppAdapters';

function InstallLog({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);
  return (
    <pre className="appstore-install-log" ref={ref} aria-label="Install log">
      {lines.join('\n')}
    </pre>
  );
}

// Glyph for a product with no image of its own, keyed by catalog id. Bundled
// products ship a rendered icon instead (`icon`, from scripts/store-icons.mjs).
// Falls back to the generic Store glyph.
const PRODUCT_ICONS: Record<string, LucideIcon> = {
  [CALLBOT_PRODUCT_ID]: PhoneCall,
  [OPENMONTAGE_PRODUCT_ID]: Clapperboard,
  [OPENCUT_PRODUCT_ID]: Scissors,
  [W3I_HEDGE_FUND_PRODUCT_ID]: Landmark,
  [REPORT_WEB_PRODUCT_ID]: Network,
};

// Reviewed local product artwork, keyed by catalog id. These assets take
// precedence over mutable display-catalog logos.
const PRODUCT_ICON_IMAGES: Readonly<Record<string, string>> = {
  [W3I_AUCTION_PRODUCT_ID]: '/web3-app-icons/auction.jpeg',
  [W3I_ONE_TAP_SELL_PRODUCT_ID]: '/web3-app-icons/one-tap-sell.png',
};

// Per-product icon background, keyed by catalog id. Products without a tone keep
// the default background for their kind (see .appstore-card-icon.app/.addon).
const PRODUCT_ICON_TONES: Record<string, string> = {
  [OPENCUT_PRODUCT_ID]: 'tone-violet',
  [OPENMONTAGE_PRODUCT_ID]: 'tone-red',
  [CALLBOT_PRODUCT_ID]: 'tone-indigo',
};

// Long-running card operations. 'Updating' reuses the install pipeline — the
// server-side installer rebuilds from the pinned ref and replaces the bundle.
type AppStoreOpVerb = 'Installing' | 'Uninstalling' | 'Deactivating' | 'Repairing' | 'Updating' | 'Opening';

// One card's in-flight operation. Several may run at once, one per product.
type AppStoreOperation = {
  verb: AppStoreOpVerb;
  progress: number;
  phase: string;
  log: string[];
  /** False while the card should read busy without showing the progress bar. */
  showProgress: boolean;
};

// Card button text while an operation runs, keyed into the `appstore.store` messages.
const OPERATION_LABEL_KEY: Record<AppStoreOpVerb, 'installing' | 'updating' | 'removing' | 'repairing' | 'opening'> = {
  Installing: 'installing',
  Updating: 'updating',
  Uninstalling: 'removing',
  Deactivating: 'removing',
  Repairing: 'repairing',
  Opening: 'opening',
};

const APP_STORE_OP_NOUNS: Record<AppStoreOpVerb, string> = {
  Repairing: 'repair',
  Installing: 'install',
  Uninstalling: 'uninstall',
  Deactivating: 'deactivate',
  Updating: 'update',
  Opening: 'open',
};

const APP_SIZE_POLL_INTERVAL_MS = 250;
const APP_SIZE_POLL_ATTEMPTS = 120;
/** Products whose install state the app owns; every other card is a signed registry package. */
const BUNDLED_PRODUCT_IDS: ReadonlySet<string> = new Set(BUNDLED_APP_STORE_PRODUCTS.map((product) => product.id));

type AppStoreSection = 'apps' | 'web3';

const APP_STORE_SECTIONS: { id: AppStoreSection; label: string }[] = [
  { id: 'web3', label: 'Web3' },
  { id: 'apps', label: 'Apps' },
];

const WEB3_APP_STORE_PRODUCT_IDS: ReadonlySet<string> = new Set([
  REPORT_WEB_PRODUCT_ID,
  W3I_HEDGE_FUND_PRODUCT_ID,
  W3I_AUCTION_PRODUCT_ID,
  W3I_ONE_TAP_SELL_PRODUCT_ID,
]);

/**
 * A card belongs in the Web3 section when its listing is reserved for this
 * product identity (`products: ["w3i"]`), which is the rule new apps get for
 * free — the set above is the legacy tail: products that predate the field, or
 * are not reserved to one identity, and would otherwise fall through to Apps.
 *
 * Reservation is applied by the hosted catalog, not here: a reserved listing
 * only reaches this code when the request opted into that identity. So this is
 * purely which tab a card sits in, never whether it is shown.
 */
function matchesAppStoreSection(product: StoreProduct, section: AppStoreSection): boolean {
  const isWeb3Product = WEB3_APP_STORE_PRODUCT_IDS.has(product.id)
    || (product.products?.includes(ACTIVE_PRODUCT_ID) ?? false);
  return section === 'web3' ? isWeb3Product : !isWeb3Product;
}

/**
 * Moves coming-soon listings behind everything installable. The sort is stable,
 * so each group keeps the catalog's own order — only the tail changes.
 */
function sinkComingSoon(products: StoreProduct[]): StoreProduct[] {
  const rank = (product: StoreProduct) => (product.status === 'coming_soon' ? 1 : 0);
  return [...products].sort((a, b) => rank(a) - rank(b));
}

type BuilderInstallChannel = {
  targetId: string;
  owner: string;
  repo: string;
  tag: string;
};

// Mirrors CallbotSystemRequirement from lib/callbot-installer, declared locally
// so the client bundle does not reach into a module that imports child_process.
type CallbotSystemRequirement = {
  ok: boolean;
  minimum: string;
  current: string | null;
  reason: string | null;
  remedy: 'install-xcode' | null;
};

const APP_STORE_SUBSCRIPTION_CACHE_KEY = 'cortex.appstore-subscription.v1';
// How long an install/open click may trust an already-verified entitlement
// before re-checking. Mirrors ENTITLEMENT_CACHE_TTL_MS in lib/appstore-subscription.
const APP_STORE_ENTITLEMENT_REUSE_MS = 10 * 60_000;

function loadCachedAppStoreSubscription(): AppStoreSubscription | null {
  if (typeof window === 'undefined') return null;
  try {
    const cached = JSON.parse(window.localStorage.getItem(APP_STORE_SUBSCRIPTION_CACHE_KEY) || 'null') as Partial<AppStoreSubscription> | null;
    if (!cached
      || typeof cached.configured !== 'boolean'
      || typeof cached.checkoutConfigured !== 'boolean'
      || typeof cached.subscribed !== 'boolean'
      || typeof cached.checkedAt !== 'string') return null;

    const expiresAt = typeof cached.expiresAt === 'string' ? cached.expiresAt : null;
    const expiry = expiresAt ? Date.parse(expiresAt) : null;
    return {
      configured: cached.configured,
      checkoutConfigured: cached.checkoutConfigured,
      subscribed: cached.subscribed && (expiry === null || (Number.isFinite(expiry) && expiry > Date.now())),
      status: typeof cached.status === 'string' ? cached.status : null,
      expiresAt,
      cancelAtPeriodEnd: cached.cancelAtPeriodEnd === true,
      manageUrl: typeof cached.manageUrl === 'string' ? cached.manageUrl : null,
      checkedAt: cached.checkedAt,
      // Only authoritative results are ever written to the cache.
      authoritative: true,
    };
  } catch {
    return null;
  }
}

function cacheAppStoreSubscription(subscription: AppStoreSubscription): void {
  if (typeof window === 'undefined') return;
  try {
    const { error: _error, ...cacheable } = subscription;
    window.localStorage.setItem(APP_STORE_SUBSCRIPTION_CACHE_KEY, JSON.stringify(cacheable));
  } catch {
    // Cache is a presentation optimization; validation remains server-owned.
  }
}

/**
 * What `/api/appstore/apps/<id>/update` reports for one product.
 *
 * `availableVersion` is null for anything the signed registry does not carry —
 * a legacy script product, or a manifest app whose release has never been
 * resolved on this machine. The card treats that as "nothing to say about
 * versions" rather than as an error.
 */
type AppStoreUpdateInfo = {
  /** A settled on-disk package receipt, independent of legacy UI settings. */
  installed: boolean;
  /** Sum of regular file sizes under appstore/<id>; null when unavailable. */
  sizeBytes: number | null;
  /** A background scan is replacing the indefinite revision-bound cache. */
  sizeRefreshing: boolean;
  installedVersion: string | null;
  availableVersion: string | null;
  updateAvailable: boolean;
  fromCache: boolean;
  /** `launch`: Open starts a native app and reports on the card (API 1.7). */
  surfaces: { window: boolean; launch: boolean; settings: boolean };
  /** Dev: the package comes from a local checkout, so it installs even when
   *  the public listing is still coming soon. */
  localSource: boolean;
};

/** Lightweight enough for the client bundle: `lib/appstore/release-track.ts`
 *  pulls in node:crypto and friends, so its `compareVersions` can't be
 *  imported here just to compare two version strings for display. */
function compareVersionsLite(left: string, right: string): number {
  const split = (value: string) => {
    const [core, pre] = value.split('-', 2);
    return { core: core!.split('.').map(Number), pre: pre ?? null };
  };
  const a = split(left);
  const b = split(right);
  for (let index = 0; index < 3; index += 1) {
    const difference = (a.core[index] ?? 0) - (b.core[index] ?? 0);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  if (a.pre === b.pre) return 0;
  if (a.pre === null) return 1;
  if (b.pre === null) return -1;
  return a.pre < b.pre ? -1 : 1;
}

/**
 * Merge a live version check with what's already known: the installed
 * version from `/api/status` (loaded at app boot) and the listing's
 * `latestVersion` hint.
 *
 * The per-card check (disk cache or a forced GitHub call) always wins once it
 * answers — it is the source install actually acts on. Until it does, this
 * fills in from what was already sitting in state, so the card shows
 * "Installed x.y.z" — and, when a listing hint is newer, "update available"
 * — the instant it renders, instead of after its own fetch round-trip.
 */
function mergeUpdateInfo(
  info: AppStoreUpdateInfo | null,
  knownInstalledVersion: string | undefined,
  latestVersion: string | undefined,
): AppStoreUpdateInfo | null {
  const installedVersion = info?.installedVersion ?? knownInstalledVersion ?? null;
  if (!info) {
    return installedVersion
      ? { installed: true, installedVersion, availableVersion: null, updateAvailable: false, fromCache: true, sizeBytes: null, sizeRefreshing: false, surfaces: { window: false, launch: false, settings: false }, localSource: false }
      : null;
  }
  const merged = installedVersion !== info.installedVersion ? { ...info, installedVersion } : info;
  if (merged.availableVersion || !installedVersion || !latestVersion) return merged;
  if (compareVersionsLite(latestVersion, installedVersion) <= 0) return merged;
  return { ...merged, availableVersion: latestVersion, updateAvailable: true };
}

/** `update` is a card action in addition to the installer operation actions. */
type AppStoreCardAction = AppStoreScriptAction | 'update';

export default function AppStorePanel({
  installedVersions,
  skoolOutreachEnabled,
  onChange,
  onSkoolOutreachChange,
  onOpenInternalBrowser,
  checkoutCompletion,
  onCheckoutRefreshComplete,
  postizCaptureCompletion,
  onPostizCaptureConsumed,
  crmOauthCaptureCompletion,
  onCrmOauthCaptureConsumed,
  crmDesktopError,
  onCrmDesktopErrorConsumed,
  onOpenBuilder,
  onAppOpened,
  onClose,
}: {
  installedVersions: Record<string, string>;
  skoolOutreachEnabled: boolean;
  onChange: () => Promise<unknown> | void;
  onSkoolOutreachChange: (enabled: boolean) => Promise<void>;
  checkoutCompletion: number;
  onCheckoutRefreshComplete: () => void;
  /** Kept for callers; the store buys the Builder Pass in the shared checkout dialog instead. */
  onOpenCheckout?: (url: string) => Promise<void> | void;
  onOpenInternalBrowser: (url: string) => Promise<void>;
  postizCaptureCompletion: PostizCaptureCompletion | null;
  onPostizCaptureConsumed: () => void;
  crmOauthCaptureCompletion: CrmOauthCaptureCompletion | null;
  onCrmOauthCaptureConsumed: () => void;
  crmDesktopError: string | null;
  onCrmDesktopErrorConsumed: () => void;
  /** Reveals the Cortex Builder overlay; the add-on has no window of its own. */
  onOpenBuilder: () => void;
  /**
   * An app's own window opened successfully, so the store can get out of the
   * way. Only called on success: a failed Open keeps its error on the card.
   */
  onAppOpened: () => void;
  /** Closes the store. Rendered as the header's close button when present. */
  onClose?: () => void;
}) {
  const t = useTranslations('appstore.store');
  const installedProducts = useAppStore((s) => s.installedProducts);
  // Card operations are keyed by product id: a second install started while a
  // first one is still running must not take over (or, on finishing, clear) the
  // first card's progress bar, phase label and log.
  const [operations, setOperations] = useState<Record<string, AppStoreOperation>>({});
  // `retry` names what a Docker fix should rerun when it is not the install
  // itself: an installed compose app that could not open, or could not be
  // uninstalled, because Docker was down.
  const [error, setError] = useState<{ productId: string; message: string; retry?: 'open' | 'uninstall' } | null>(null);
  useEffect(() => {
    if (error) reportInstallErrorToLog(error.productId, error.message);
  }, [error]);
  const [skoolOutreachBusy, setSkoolOutreachBusy] = useState(false);

  // Claims the card for `productId`. `showProgress` is false for operations that
  // only need the button to read busy (e.g. clearing a 'flag' product).
  const beginOperation = (productId: string, verb: AppStoreOpVerb, showProgress = true) => {
    clearFeatureReference('app-install', productId);
    setOperations((current) => ({
      ...current,
      [productId]: { verb, progress: 0, phase: '', log: [], showProgress },
    }));
  };

  const toggleSkoolOutreach = async () => {
    setSkoolOutreachBusy(true);
    setError(null);
    try {
      await onSkoolOutreachChange(!skoolOutreachEnabled);
    } catch (toggleError) {
      setError({ productId: SKOOL_PRODUCT_ID, message: toggleError instanceof Error ? toggleError.message : 'Could not update Skool outreach.' });
    } finally {
      setSkoolOutreachBusy(false);
    }
  };

  // No-ops once the operation has ended, so a late poll response cannot revive a
  // finished card's progress.
  const updateOperation = (
    productId: string,
    patch: Partial<AppStoreOperation> | ((operation: AppStoreOperation) => Partial<AppStoreOperation>),
  ) => {
    setOperations((current) => {
      const operation = current[productId];
      if (!operation) return current;
      return {
        ...current,
        [productId]: { ...operation, ...(typeof patch === 'function' ? patch(operation) : patch) },
      };
    });
  };

  const endOperation = (productId: string) => {
    setOperations((current) => {
      if (!current[productId]) return current;
      const next = { ...current };
      delete next[productId];
      return next;
    });
  };
  // Display catalog, fetched from thisiscortex.com. `null` until the first load
  // resolves; `catalogError` holds the message when the fetch fails.
  const [catalog, setCatalog] = useState<StoreProduct[] | null>(null);
  const platformReason = usePlatformSupport();
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<AppStoreSection>('web3');
  const [tab, setTab] = useState<AppStoreTab>('discover');
  const [category, setCategory] = useState<string>(ALL_CATEGORIES);
  const [sort, setSort] = useState<AppStoreSort>('default');
  // The product whose details popup is open, and whether the Pro panel is expanded.
  const [detailId, setDetailId] = useState<string | null>(null);
  const [proOpen, setProOpen] = useState(false);
  const [configureOpen, setConfigureOpen] = useState(false);
  const [dopamineConfigureOpen, setDopamineConfigureOpen] = useState(false);
  const [dopamineConfigNotice, setDopamineConfigNotice] = useState<string | null>(null);
  const [postizConfigureOpen, setPostizConfigureOpen] = useState(false);
  const [crmConfigureOpen, setCrmConfigureOpen] = useState(false);
  const [crucixConfigureOpen, setCrucixConfigureOpen] = useState(false);
  const [postizCapturedValues, setPostizCapturedValues] = useState<Record<string, string> | null>(null);
  const [crmOauthCapturedValues, setCrmOauthCapturedValues] = useState<Record<string, string> | null>(null);
  const [openingPostiz, setOpeningPostiz] = useState(false);
  const [openingCrm, setOpeningCrm] = useState(false);
  const [openingCrucix, setOpeningCrucix] = useState(false);
  const [openingOpenbot, setOpeningOpenbot] = useState(false);
  const [openingAppSurface, setOpeningAppSurface] = useState<string | null>(null);
  const [openingCallbot, setOpeningCallbot] = useState(false);
  const [openingDopamine, setOpeningDopamine] = useState(false);
  const [openingAiTrader, setOpeningAiTrader] = useState(false);
  const [openingAiTraderMonitor, setOpeningAiTraderMonitor] = useState(false);
  const [openingW3iNativeApp, setOpeningW3iNativeApp] = useState<string | null>(null);
  const [openingAccountant, setOpeningAccountant] = useState(false);
  const [callbotBuilderChannel, setCallbotBuilderChannel] = useState<BuilderInstallChannel | null>(null);
  const [callbotRequirement, setCallbotRequirement] = useState<CallbotSystemRequirement | null>(null);
  const [aiTraderStatus, setAiTraderStatus] = useState<AiTraderStatus | null>(null);
  const [w3iNativeAppStatuses, setW3iNativeAppStatuses] = useState<Record<string, W3iHedgeFundStatus | null>>({});
  const [cachedSubscription] = useState<AppStoreSubscription | null>(loadCachedAppStoreSubscription);
  const [subscription, setSubscription] = useState<AppStoreSubscription | null>(null);
  const subscriptionRef = useRef<AppStoreSubscription | null>(cachedSubscription);
  const [subscriptionLoading, setSubscriptionLoading] = useState(true);
  const [passFilter, setPassFilter] = useState<PassFilter>('all');
  const { access: cortexAccess, refresh: refreshCortexAccess } = useCortexAccess();
  const [paywallOpen, setPaywallOpen] = useState(false);
  const [offerCheckoutBusy, setOfferCheckoutBusy] = useState(false);
  const [offerCheckoutError, setOfferCheckoutError] = useState<string | null>(null);
  const [updates, setUpdates] = useState<Record<string, AppStoreUpdateInfo>>({});
  const [checkingUpdate, setCheckingUpdate] = useState<string | null>(null);

  useEffect(() => {
    if (!postizCaptureCompletion) return;
    setPostizCapturedValues(postizCaptureCompletion.values);
    setPostizConfigureOpen(true);
    onPostizCaptureConsumed();
  }, [postizCaptureCompletion, onPostizCaptureConsumed]);
  useEffect(() => {
    if (!crmOauthCaptureCompletion) return;
    setCrmOauthCapturedValues(crmOauthCaptureCompletion.values);
    setCrmConfigureOpen(true);
    onCrmOauthCaptureConsumed();
  }, [crmOauthCaptureCompletion, onCrmOauthCaptureConsumed]);
  useEffect(() => {
    if (!crmDesktopError) return;
    setError({ productId: COMP_CRM_PRODUCT_ID, message: crmDesktopError });
    onCrmDesktopErrorConsumed();
  }, [crmDesktopError, onCrmDesktopErrorConsumed]);

  // Guard against state updates after the drawer closes mid-operation.
  const aliveRef = useRef(true);
  const sizePollsRef = useRef(new Map<string, Promise<void>>());
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  const refreshCallbotStatus = useCallback(() => {
    void fetch(`/api/appstore/install?productId=${encodeURIComponent(CALLBOT_PRODUCT_ID)}`, { cache: 'no-store' })
      .then(async (response) => response.ok ? response.json() : null)
      .then((payload) => {
        if (!aliveRef.current) return;
        setCallbotBuilderChannel(payload?.builderChannel || null);
        setCallbotRequirement(payload?.systemRequirement || null);
        if (typeof payload?.installed === 'boolean'
          && payload.installed !== (installedProducts[CALLBOT_PRODUCT_ID] === true)) {
          void onChange();
        }
      })
      .catch(() => undefined);
  }, [installedProducts, onChange]);

  useEffect(() => {
    refreshCallbotStatus();
  }, []);

  // Installing Xcode happens outside Cortex, so re-check when the window comes
  // back: the blocker clears itself and the card should notice without the user
  // having to reopen the store.
  useEffect(() => {
    const onFocus = () => refreshCallbotStatus();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshCallbotStatus]);

  const refreshSubscription = useCallback(async (force = false) => {
    setSubscriptionLoading(true);
    try {
      const res = await fetch(`/api/appstore/subscription${force ? '?refresh=1' : ''}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not check the Whop subscription.');
      const next = data as AppStoreSubscription;
      // A status the server could not verify arrives as a normal 200. Treat it
      // like the network-failure path below: surface the error, but keep the
      // last known-good entitlement instead of persisting a false negative.
      if (next.authoritative === false) {
        const cached = subscriptionRef.current;
        const degraded = cached
          ? {
              ...cached,
              subscribed: false,
              authoritative: false,
              error: next.error || 'Could not check the Whop subscription.',
            }
          : next;
        subscriptionRef.current = degraded;
        if (aliveRef.current) setSubscription(degraded);
        return degraded;
      }
      cacheAppStoreSubscription(next);
      subscriptionRef.current = next;
      if (aliveRef.current) setSubscription(next);
      return next;
    } catch (error) {
      const fallback: AppStoreSubscription = {
        configured: false,
        checkoutConfigured: false,
        subscribed: false,
        status: null,
        expiresAt: null,
        cancelAtPeriodEnd: false,
        manageUrl: null,
        checkedAt: new Date().toISOString(),
        authoritative: false,
        error: error instanceof Error ? error.message : 'Could not check the Whop subscription.',
      };
      if (aliveRef.current) {
        const cached = subscriptionRef.current;
        const degraded = cached
          ? { ...cached, subscribed: false, authoritative: false, error: fallback.error }
          : fallback;
        subscriptionRef.current = degraded;
        setSubscription(degraded);
      }
      return fallback;
    } finally {
      if (aliveRef.current) setSubscriptionLoading(false);
    }
  }, []);

  const restore = useAppStoreRestore({ onOpenBrowser: onOpenInternalBrowser });

  // A Builder Pass bought, restored or checked anywhere unlocks the store at once.
  useEffect(() => {
    const onChanged = () => { void refreshSubscription(true); };
    window.addEventListener(BUILDER_PASS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(BUILDER_PASS_CHANGED_EVENT, onChanged);
  }, [refreshSubscription]);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let finishDelay: (() => void) | null = null;

    const refreshAfterOpen = async () => {
      const refreshAfterCheckout = checkoutCompletion > 0;
      const attempts = refreshAfterCheckout ? 8 : 1;
      try {
        for (let attempt = 0; attempt < attempts && !cancelled; attempt += 1) {
          const next = await refreshSubscription(true);
          if (cancelled || hasActiveAppStoreSubscription(next)) return;
          if (attempt < attempts - 1) {
            await new Promise<void>((resolve) => {
              finishDelay = resolve;
              timer = setTimeout(() => {
                timer = null;
                finishDelay = null;
                resolve();
              }, 1_500);
            });
          }
        }
      } finally {
        if (refreshAfterCheckout && !cancelled) onCheckoutRefreshComplete();
      }
    };

    void refreshAfterOpen();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      finishDelay?.();
    };
  }, [checkoutCompletion, onCheckoutRefreshComplete, refreshSubscription]);

  useEffect(() => {
    const controller = new AbortController();
    setCatalog(null);
    setCatalogError(null);
    fetchAppStoreCatalog(controller.signal)
      .then((products) => {
        if (aliveRef.current) setCatalog(products);
      })
      .catch((e) => {
        if (controller.signal.aborted || !aliveRef.current) return;
        setCatalog(BUNDLED_APP_STORE_PRODUCTS);
        setCatalogError(e instanceof Error ? e.message : 'Could not load the App Store.');
      });
    return () => controller.abort();
  }, [reloadTick]);

  const refreshAiTraderStatus = useCallback(async () => {
    const readStatus = window.claudeSessions?.aiTrader?.status;
    if (!readStatus) {
      const unavailable: AiTraderStatus = {
        id: AI_TRADER_PRODUCT_ID,
        available: false,
        installed: false,
        loaded: false,
        open: false,
        version: '',
      };
      if (aliveRef.current) setAiTraderStatus(unavailable);
      return unavailable;
    }
    const status = await readStatus();
    if (aliveRef.current) setAiTraderStatus(status);
    return status;
  }, []);

  useEffect(() => {
    void refreshAiTraderStatus().catch(() => {
      if (aliveRef.current) setAiTraderStatus({
        id: AI_TRADER_PRODUCT_ID,
        available: false,
        installed: false,
        loaded: false,
        open: false,
        version: '',
      });
    });
  }, [refreshAiTraderStatus]);

  useEffect(() => {
    for (const adapter of Object.values(W3I_NATIVE_APP_ADAPTERS)) {
      const readStatus = w3iNativeAppBridge(adapter)?.status;
      void (readStatus ? readStatus() : Promise.resolve(adapter.unavailableStatus))
        .catch(() => adapter.unavailableStatus)
        .then((status) => {
          if (!aliveRef.current) return;
          setW3iNativeAppStatuses((current) => ({ ...current, [adapter.productId]: status }));
        });
    }
  }, []);

  const patchInstalled = (product: StoreProduct, installed: boolean) =>
    fetch('/api/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ installedProducts: { [product.id]: installed } }),
    }).then(async (res) => {
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Request failed');
      }
    });

  // 'script' products (e.g. Callbot) run a real server-side install/uninstall.
  // We poll it for genuine progress, the current phase label, and a live log tail,
  // resolving when it reports 'success' and rejecting on error.
  const runServerOp = async (product: StoreProduct, action: AppStoreCardAction) => {
    const body: Record<string, unknown> = { productId: product.id, action };
    const startRes = await featureFetch('app-install', product.id, '/api/appstore/install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const startPayload = await startRes.json().catch(() => null);
    if (!startRes.ok) {
      const d = startPayload && typeof startPayload === 'object' ? startPayload : {};
      throw new Error(d.error || `${action} failed to start`);
    }
    normalizeAppStoreScriptStatus(product.id, startPayload);
    // The server keeps installing after the client stops looking, so a slow
    // download used to surface "timed out" while the install went on to succeed.
    // Keep waiting while the server still reports `running`, up to a hard cap.
    const startedAt = Date.now();
    const HARD_CAP_MS = 2 * 60 * 60 * 1000;
    let deadline = startedAt + 15 * 60 * 1000;
    for (; ;) {
      await new Promise((r) => setTimeout(r, 800));
      if (!aliveRef.current) return; // drawer closed; op continues server-side
      const response = await featureFetch('app-install', product.id, `/api/appstore/install?productId=${encodeURIComponent(product.id)}`);
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload) continue;
      const status = normalizeAppStoreScriptStatus(product.id, payload);
      if (product.id === CALLBOT_PRODUCT_ID) setCallbotBuilderChannel(payload.builderChannel || null);
      if (product.id === CALLBOT_PRODUCT_ID) setCallbotRequirement(payload.systemRequirement || null);
      updateOperation(product.id, {
        progress: status.progress,
        phase: status.message || status.phase,
        log: status.log,
      });
      if (status.state === 'success') {
        updateOperation(product.id, { progress: 100 });
        // Manifest packages do not write the legacy installedProducts flag.
        // Re-read their signed/local install receipt before this operation
        // returns so the card cannot fall back to showing Install again.
        await refreshUpdate(product.id);
        return;
      }
      if (status.state === 'error') throw new Error(status.message || `${action} failed`);
      if (hasAppStoreOperationPollingTimedOut(product.id, deadline)) {
        if (status.state === 'running' && Date.now() - startedAt < HARD_CAP_MS) {
          deadline = Date.now() + 15 * 60 * 1000;
          continue;
        }
        throw new Error(`${action} timed out`);
      }
    }
  };

  // 'flag' products write instantly, so we run a fake bar with a minimum duration
  // so the step still feels deliberate.
  const runFlagInstall = async (product: StoreProduct) => {
    const MIN_INSTALL_MS = 2400;
    const start = Date.now();
    const timer = setInterval(() => {
      if (!aliveRef.current) return;
      const eased = Math.min(95, ((Date.now() - start) / MIN_INSTALL_MS) * 95);
      updateOperation(product.id, (operation) => ({ progress: Math.max(operation.progress, eased) }));
    }, 60);
    try {
      await Promise.all([
        patchInstalled(product, true),
        new Promise((r) => setTimeout(r, MIN_INSTALL_MS)),
      ]);
      if (aliveRef.current) updateOperation(product.id, { progress: 100 });
    } finally {
      clearInterval(timer);
    }
  };

  const runBuilderAddonInstall = async (product: StoreProduct) => {
    updateOperation(product.id, { phase: 'Enabling Cortex Builder', progress: 10 });
    await patchInstalled(product, true);
    try {
      updateOperation(product.id, {
        phase: 'Downloading Cortex source and installing packages',
        progress: 25,
      });
      const response = await fetch('/api/builder/workspace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'repair' }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || 'Could not prepare the Cortex source workspace');
      if (Array.isArray(payload.log)) updateOperation(product.id, { log: payload.log.slice(-40) });
      updateOperation(product.id, { phase: 'Cortex source and packages are ready', progress: 100 });
    } catch (error) {
      await patchInstalled(product, false).catch(() => undefined);
      throw error;
    }
  };

  const runAppPluginInstall = async (product: StoreProduct, action: 'install' | 'update' | 'repair' = 'install') => {
    if (product.id === AI_TRADER_PRODUCT_ID) {
      await performNativeAiTraderLifecycle(product, {
        updateOperation: (id, patch) => updateOperation(id, patch),
        setStatus: setAiTraderStatus, alive: () => aliveRef.current, patchInstalled,
      }, action);
      return;
    }
    const w3iAdapter = w3iNativeAppAdapter(product.id);
    const installNativeApp = w3iAdapter ? w3iNativeAppBridge(w3iAdapter)?.install : undefined;
    if (!installNativeApp) throw new Error(`${product.name} requires the W3I desktop app.`);
    updateOperation(product.id, {
      phase: `Review ${product.name} access and risks in the native dialog`,
      progress: 20,
    });
    const status = await installNativeApp();
    if (status.cancelled) return;
    if (!status.installed) throw new Error(`${product.name} did not finish installing.`);
    if (aliveRef.current) {
      setW3iNativeAppStatuses((current) => ({ ...current, [product.id]: status }));
      updateOperation(product.id, { phase: 'Saving App Store status', progress: 80 });
    }
    await patchInstalled(product, true);
    if (aliveRef.current) updateOperation(product.id, { progress: 100 });
  };

  // Runs `work` while showing the progress bar + log on the product's card.
  const withProgress = async (
    product: StoreProduct,
    verb: AppStoreOpVerb,
    work: () => Promise<void>,
  ): Promise<boolean> => {
    beginOperation(product.id, verb);
    setError((current) => (current?.productId === product.id ? null : current));
    try {
      await work();
      if (!aliveRef.current) return false;
      await new Promise((r) => setTimeout(r, 320));
      await onChange();
      if (!aliveRef.current) return false;
      // `installedProducts` is only one input to the card. Manifest-backed
      // products also keep an on-disk status snapshot in `updates`; without
      // refreshing it, a successful uninstall can continue rendering as
      // Installed until the user presses the card's manual refresh button.
      // This read is disk-only (no registry/network check).
      await refreshUpdate(product.id);
      return true;
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: product.id,
          message: e instanceof Error ? e.message : `Could not ${APP_STORE_OP_NOUNS[verb]} ${product.name}`,
          ...(verb === 'Uninstalling' ? { retry: 'uninstall' as const } : {}),
        });
      }
      return false;
    } finally {
      if (aliveRef.current) endOperation(product.id);
    }
  };

  // Shared by any Postiz action that needs Docker's engine up first — Install
  // (checkPostizDocker's preflight in postiz-installer.ts fails outright
  // otherwise) and Open (ensurePostizRunning in postiz-runtime.ts does the
  // same). Most people who just installed Docker Desktop, or whose Mac
  // rebooted, hit "installed but stopped" on their very first click either
  // way — start Docker and wait for the engine ourselves when we can tell in
  // advance, so one click carries them through instead of making them notice
  // the resulting error and separately click "Start Docker" in the fixup
  // panel that appears afterward. No-ops immediately if the engine is
  // already up or Docker isn't installed at all (that failure mode needs the
  // user's own "Install Docker" click, not this).
  const ensureDockerEngineForPostiz = async (onPhase?: (phase: string) => void) => {
    const probeRes = await fetch('/api/appstore/postiz-docker?probe=1');
    const probe = await probeRes.json().catch(() => null);
    if (
      probe?.dockerReady === false
      && typeof probe.dockerError === 'string'
      && probe.dockerError.startsWith('Docker is installed, but the Docker engine is not running')
    ) {
      onPhase?.('Starting Docker Desktop…');
      const launchRes = await fetch('/api/appstore/postiz-docker', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'launch' }),
      });
      const launchData = await launchRes.json().catch(() => ({}));
      if (!launchRes.ok) throw new Error(launchData.error || 'Could not start Docker Desktop');

      onPhase?.('Waiting for Docker Desktop to finish starting…');
      const deadline = Date.now() + 120_000;
      let ready = false;
      while (Date.now() < deadline) {
        if (!aliveRef.current) return;
        await new Promise((r) => setTimeout(r, 2000));
        if (!aliveRef.current) return;
        const pollRes = await fetch('/api/appstore/postiz-docker?probe=1');
        const pollData = await pollRes.json().catch(() => null);
        if (pollData?.dockerReady) { ready = true; break; }
      }
      if (!ready) {
        throw new Error('Docker Desktop is taking longer than expected to start. Try again once it finishes starting.');
      }
    }
  };

  const runPostizInstallWithDockerAutostart = async (product: StoreProduct) => {
    await ensureDockerEngineForPostiz((phase) => updateOperation(product.id, { phase }));
    if (!aliveRef.current) return;
    await runServerOp(product, 'install');
  };

  // `verb` only changes the labels: an update runs the same install pipeline,
  // which rebuilds from the pinned ref and replaces the installed bundle.
  const install = async (product: StoreProduct, verb: AppStoreOpVerb = 'Installing') => {
    const succeeded = await withProgress(product, verb, () =>
      product.id === CORTEX_BUILDER_PRODUCT_ID
        ? runBuilderAddonInstall(product)
        : product.id === POSTIZ_PRODUCT_ID
        ? runPostizInstallWithDockerAutostart(product)
        : product.installer === 'script'
        ? runServerOp(product, 'install')
        : product.installer === 'native-app' || product.installer === 'app-plugin'
          ? runAppPluginInstall(product)
          : runFlagInstall(product),
    );
    if (succeeded && product.id === DOPAMINE_HYPERLIQUID_PRODUCT_ID && aliveRef.current) {
      setDopamineConfigureOpen(true);
    }
  };

  // Gate helper for install/open/repair. A recently verified active
  // entitlement is reused as-is: clicking Open is not evidence that the
  // subscription changed, and re-verifying on every click cost a hosted round
  // trip each time. Anything else — stale, negative, or never checked — still
  // re-verifies, so a fresh purchase unlocks immediately. The server gate
  // re-checks independently and remains the authority.
  const hasFreshActiveSubscription = (): boolean => {
    if (subscriptionLoading) return false;
    const current = subscriptionRef.current;
    if (!hasActiveAppStoreSubscription(current)) return false;
    const checkedAt = Date.parse(current!.checkedAt);
    return Number.isFinite(checkedAt) && Date.now() - checkedAt < APP_STORE_ENTITLEMENT_REUSE_MS;
  };

  const ensureActiveSubscription = async (product?: StoreProduct): Promise<boolean> => {
    if (hasFreshActiveSubscription()) return true;
    const current = await refreshSubscription(true);
    if (hasActiveAppStoreSubscription(current)) return true;
    // An app bundled with the Cortex Pass also opens with Cortex access alone.
    if (product && passTierFor(product) === 'cortex' && (await refreshCortexAccess()) === true) return true;
    setPaywallOpen(true);
    return false;
  };

  // Every install/open is gated by the App Store pass: record the click on a
  // premium app, and whether the pass let it through or raised the paywall.
  const ensurePremiumAccess = async (productId: string, action: 'install' | 'open', product?: StoreProduct): Promise<boolean> => {
    const allowed = await ensureActiveSubscription(product);
    trackAnalyticsEvent('premium_app_click', { product_id: productId, action, has_pass: allowed });
    return allowed;
  };

  const requestInstall = async (product: StoreProduct, verb: AppStoreOpVerb = 'Installing') => {
    if (!(await ensurePremiumAccess(product.id, 'install', product))) return;
    void install(product, verb);
  };

  const requireOpenAccess = async (productId: string): Promise<boolean> => {
    const allowed = await ensurePremiumAccess(productId, 'open');
    if (allowed) trackAnalyticsEvent('app_opened', { product_id: productId });
    return allowed;
  };

  const openOfferCheckout = async () => {
    trackAnalyticsEvent('pass_checkout_click', { source: 'offer_banner' });
    setOfferCheckoutBusy(true);
    setOfferCheckoutError(null);
    try {
      // The App Store is unlocked by the Builder Pass, bought in the shared checkout dialog.
      window.dispatchEvent(new Event(BUILDER_PASS_CHECKOUT_EVENT));
      if (aliveRef.current) setOfferCheckoutBusy(false);
    } catch (checkoutError) {
      if (aliveRef.current) {
        setOfferCheckoutError(checkoutError instanceof Error ? checkoutError.message : 'Could not start Whop checkout.');
        setOfferCheckoutBusy(false);
      }
    }
  };

  /**
   * Ask the source whether a newer version exists, right now.
   *
   * Separate from the automatic read that populates the card: this one costs a
   * request to GitHub, so it only ever runs from a click.
   */
  const checkForUpdate = async (product: StoreProduct) => {
    setCheckingUpdate(product.id);
    setError((current) => (current?.productId === product.id ? null : current));
    try {
      await refreshUpdate(product.id, true);
    } finally {
      if (aliveRef.current) setCheckingUpdate(null);
    }
  };

  /**
   * Move an installed app to the version the source now offers.
   *
   * The engine replaces `current/` and leaves the app's data alone, so this is
   * an install in every respect except the label. The version state is re-read
   * afterwards so the card stops offering an update it just applied.
   */
  const runUpdate = async (product: StoreProduct) => {
    trackAnalyticsEvent('app_update_click', { product_id: product.id });
    await withProgress(product, 'Updating', () => product.id === AI_TRADER_PRODUCT_ID
      ? runAppPluginInstall(product, 'update') : runServerOp(product, 'update'));
  };

  const uninstall = async (product: StoreProduct) => {
    // Removing Postiz destroys its Docker volumes — account, connected
    // channels, scheduled posts and uploads all go with it — so this one asks
    // first. See startPostizUninstall in lib/postiz-installer.ts.
    if (product.id === POSTIZ_PRODUCT_ID && !window.confirm(
      'Uninstall Postiz and erase its data?\n\nIts database is deleted: the admin account, connected social channels, scheduled posts and uploaded media cannot be recovered. Your saved provider credentials (postiz.local.env) are kept.',
    )) return;
    trackAnalyticsEvent('app_uninstall_click', { product_id: product.id });
    if (product.installer === 'script') {
      await withProgress(
        product,
        'Uninstalling',
        () => runServerOp(product, 'uninstall'),
      );
      return;
    }
    if (product.installer === 'native-app' || product.installer === 'app-plugin') {
      const w3iAdapter = w3iNativeAppAdapter(product.id);
      const removeNativeApp = product.id === AI_TRADER_PRODUCT_ID
        ? window.claudeSessions?.aiTrader?.uninstall
        : w3iAdapter ? w3iNativeAppBridge(w3iAdapter)?.uninstall : undefined;
      if (!removeNativeApp) {
        setError({
          productId: product.id,
          message: `${product.name} can only be removed from the W3I desktop app.`,
        });
        return;
      }
      beginOperation(product.id, 'Uninstalling');
      updateOperation(product.id, { phase: 'Waiting for confirmation', progress: 20 });
      setError((current) => (current?.productId === product.id ? null : current));
      try {
        const status = await removeNativeApp();
        if (status.cancelled) return;
        updateOperation(product.id, { phase: `Erasing ${product.name} local data`, progress: 75 });
        if (aliveRef.current) {
          if (product.id === AI_TRADER_PRODUCT_ID) setAiTraderStatus(status as AiTraderStatus);
          if (w3iAdapter) setW3iNativeAppStatuses((current) => ({ ...current, [product.id]: status }));
        }
        await patchInstalled(product, false);
        if (aliveRef.current) {
          updateOperation(product.id, { progress: 100 });
          await onChange();
        }
      } catch (e) {
        if (aliveRef.current) {
          setError({
            productId: product.id,
            message: e instanceof Error ? e.message : `Could not uninstall ${product.name}`,
          });
        }
      } finally {
        if (aliveRef.current) endOperation(product.id);
      }
      return;
    }
    // 'flag' products just clear the flag — instant, no progress bar.
    beginOperation(product.id, 'Uninstalling', false);
    setError((current) => (current?.productId === product.id ? null : current));
    try {
      await patchInstalled(product, false);
      await onChange();
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: product.id,
          message: e instanceof Error ? e.message : 'Could not uninstall',
        });
      }
    } finally {
      if (aliveRef.current) endOperation(product.id);
    }
  };

  const openCallbot = async () => {
    if (!(await requireOpenAccess(CALLBOT_PRODUCT_ID))) return;
    setOpeningCallbot(true);
    setError(null);
    try {
      const res = await fetch('/api/appstore/callbot-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'open' }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not open CallBot');
      }
      onAppOpened();
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: CALLBOT_PRODUCT_ID,
          message: e instanceof Error ? e.message : 'Could not open CallBot',
        });
      }
    } finally {
      if (aliveRef.current) setOpeningCallbot(false);
    }
  };

  const openDopamineMonitor = async (sourceProductId: string) => {
    if (installedProducts[DOPAMINE_HYPERLIQUID_PRODUCT_ID] !== true) {
      setError({
        productId: sourceProductId,
        message: 'Install Dopamine Trading to use the shared web monitor.',
      });
      return;
    }
    if (!(await requireOpenAccess(DOPAMINE_HYPERLIQUID_PRODUCT_ID))) return;
    setOpeningDopamine(true);
    setError(null);
    try {
      const res = await fetch('/api/appstore/dopamine-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      // Matches DOPAMINE_PUBLIC_ADDRESS_REQUIRED in lib/dopamine-config.ts (a
      // server module). No address yet is unfinished setup, not a failure, so
      // the form opens with a hint instead of a red error and "Ask Cortex".
      if (data?.code === 'dopamine_public_address_required') {
        if (aliveRef.current) {
          setDopamineConfigNotice('Add your public Hyperliquid address to open the monitor.');
          setDopamineConfigureOpen(true);
        }
        return;
      }
      if (!res.ok || typeof data.openUrl !== 'string') {
        throw new Error(data.error || 'Could not start the Hyperliquid monitor');
      }
      await onOpenInternalBrowser(data.openUrl);
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: sourceProductId,
          message: e instanceof Error ? e.message : 'Could not open the Hyperliquid monitor',
        });
        setDopamineConfigureOpen(true);
      }
    } finally {
      if (aliveRef.current) setOpeningDopamine(false);
    }
  };

  const openPostiz = async () => {
    if (!(await requireOpenAccess(POSTIZ_PRODUCT_ID))) return;
    setOpeningPostiz(true);
    setError(null);
    try {
      await ensureDockerEngineForPostiz();
      if (!aliveRef.current) return;
      const res = await fetch('/api/appstore/postiz-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.openUrl !== 'string') {
        throw new Error(data.error || 'Could not start Postiz');
      }
      await onOpenInternalBrowser(data.openUrl);
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: POSTIZ_PRODUCT_ID,
          message: e instanceof Error ? e.message : 'Could not open Postiz',
        });
      }
    } finally {
      if (aliveRef.current) setOpeningPostiz(false);
    }
  };

  const openCompCrm = async () => {
    if (!(await requireOpenAccess(COMP_CRM_PRODUCT_ID))) return;
    setOpeningCrm(true);
    setError(null);
    try {
      const openNativeWindow = window.claudeSessions?.crm?.open;
      if (!openNativeWindow) throw new Error('Comp AI CRM requires the Cortex desktop app.');
      const status = await openNativeWindow();
      if (!status.open) throw new Error('Could not open the Comp AI CRM desktop window.');
      onAppOpened();
    } catch (e) {
      if (aliveRef.current) {
        setError({ productId: COMP_CRM_PRODUCT_ID, message: e instanceof Error ? e.message : 'Could not open Comp AI CRM' });
        setCrmConfigureOpen(true);
      }
    } finally {
      if (aliveRef.current) setOpeningCrm(false);
    }
  };

  // Crucix serves its own dashboard from the local Node process. On the desktop
  // it gets a dedicated Cortex window (like AI Trader and the Accountant); the
  // Electron side starts the supervised server before loading it. On the web
  // build there is no window to open, so fall back to the internal browser.
  const openCrucix = async () => {
    if (!(await requireOpenAccess(CRUCIX_PRODUCT_ID))) return;
    setOpeningCrucix(true);
    setError(null);
    try {
      const openNativeWindow = window.claudeSessions?.crucix?.open;
      if (openNativeWindow) {
        await openNativeWindow();
        onAppOpened();
        return;
      }
      const res = await fetch('/api/appstore/crucix-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.openUrl !== 'string') {
        throw new Error(data.error || 'Could not start Crucix');
      }
      await onOpenInternalBrowser(data.openUrl);
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: CRUCIX_PRODUCT_ID,
          message: e instanceof Error ? e.message : 'Could not open Crucix',
        });
      }
    } finally {
      if (aliveRef.current) setOpeningCrucix(false);
    }
  };

  // OpenBot's dashboard is a Cortex page (/openbot) rather than a server of its
  // own, so unlike Crucix there is nothing to start first — the window just
  // loads it. The web build has no window to open and no equivalent surface, so
  // it says so rather than opening a page that cannot reach a bot.
  /**
   * `surface: 'dashboard'` forces Cortex's own OpenBot page.
   *
   * Once the full OpenBot app is running the window prefers it, which takes
   * the only way into Cortex's own settings, boundaries, activity and
   * workspace with it. This card is where the way back belongs, next to the
   * same gear every other product has.
   */
  const openOpenbot = async (surface?: 'dashboard') => {
    if (!(await requireOpenAccess(OPENBOT_PRODUCT_ID))) return;
    setOpeningOpenbot(true);
    setError(null);
    try {
      const openNativeWindow = window.claudeSessions?.openbot?.open;
      if (!openNativeWindow) throw new Error('The OpenBot dashboard requires the Cortex desktop app.');
      const status = await openNativeWindow(surface ? { surface } : undefined);
      if (!status.open) throw new Error('Could not open the OpenBot window.');
      // The settings gear routes here too; only the Open button leaves the store.
      if (!surface) onAppOpened();
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: OPENBOT_PRODUCT_ID,
          message: e instanceof Error ? e.message : 'Could not open OpenBot',
        });
      }
    } finally {
      if (aliveRef.current) setOpeningOpenbot(false);
    }
  };

  const openDeclaredSurface = async (product: StoreProduct, surface: 'window' | 'settings') => {
    if (!(await requireOpenAccess(product.id))) return;
    setOpeningAppSurface(`${product.id}:${surface}`);
    setError(null);
    try {
      const open = window.claudeSessions?.appstore?.openSurface;
      if (!open) throw new Error('App surfaces require the Cortex desktop app.');
      await open({ appId: product.id, surface });
      if (surface === 'window') onAppOpened();
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: product.id,
          // Unwrapped, so the card can still recognise a Docker failure by its opening words.
          message: ipcErrorMessage(e, `Could not open ${product.name}`),
          ...(surface === 'window' ? { retry: 'open' as const } : {}),
        });
      }
    } finally {
      if (aliveRef.current) setOpeningAppSurface(null);
    }
  };

  // A launch window surface has no Cortex window: Open starts the app's own
  // and the card shows its progress and log until the app says it is ready.
  const launchDeclaredApp = async (product: StoreProduct) => {
    if (!(await requireOpenAccess(product.id))) return;
    const launched = await withProgress(product, 'Opening', () => runDeclaredLaunch(
      product.id,
      (patch) => updateOperation(product.id, patch),
      () => aliveRef.current,
    ));
    // Closes once the app reports ready, so the card's progress stays visible
    // through a cold start.
    if (launched) onAppOpened();
  };

  const openAiTrader = async () => {
    if (!(await requireOpenAccess(AI_TRADER_PRODUCT_ID))) return;
    const openNativeApp = window.claudeSessions?.aiTrader?.open;
    if (!openNativeApp) {
      setError({
        productId: AI_TRADER_PRODUCT_ID,
        message: 'AI Trader requires the Cortex desktop app.',
      });
      return;
    }
    setOpeningAiTrader(true);
    setError(null);
    try {
      const status = await openNativeApp();
      if (aliveRef.current) setAiTraderStatus(status);
      onAppOpened();
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: AI_TRADER_PRODUCT_ID,
          message: e instanceof Error ? e.message : 'Could not open AI Trader',
        });
      }
    } finally {
      if (aliveRef.current) setOpeningAiTrader(false);
    }
  };

  const openNativeW3iApp = async (productId: string) => {
    const adapter = w3iNativeAppAdapter(productId);
    if (!adapter) return;
    if (!(await requireOpenAccess(productId))) return;
    const open = w3iNativeAppBridge(adapter)?.open;
    if (!open) {
      setError({ productId, message: `${adapter.label} requires the W3I desktop app.` });
      return;
    }
    setOpeningW3iNativeApp(productId);
    setError(null);
    try {
      const status = await open();
      if (aliveRef.current) setW3iNativeAppStatuses((current) => ({ ...current, [productId]: status }));
    } catch (error) {
      if (aliveRef.current) setError({
        productId,
        message: error instanceof Error ? error.message : `Could not open ${adapter.label}.`,
      });
    } finally {
      if (aliveRef.current) setOpeningW3iNativeApp(null);
    }
  };

  const openAccountant = async () => {
    if (!(await requireOpenAccess(WHATSAPP_AUTOREPLY_PRODUCT_ID))) return;
    const openNativeWindow = window.claudeSessions?.accountant?.open;
    if (!openNativeWindow) {
      setError({
        productId: WHATSAPP_AUTOREPLY_PRODUCT_ID,
        message: 'The Accountant window requires the Cortex desktop app.',
      });
      return;
    }
    setOpeningAccountant(true);
    setError(null);
    try {
      await openNativeWindow();
      onAppOpened();
    } catch (openError) {
      if (aliveRef.current) {
        setError({
          productId: WHATSAPP_AUTOREPLY_PRODUCT_ID,
          message: openError instanceof Error ? openError.message : 'Could not open Cortex Accountant.',
        });
      }
    } finally {
      if (aliveRef.current) setOpeningAccountant(false);
    }
  };

  const openAiTraderMonitor = async () => {
    if (!(await requireOpenAccess(AI_TRADER_PRODUCT_ID))) return;
    const openMonitor = window.claudeSessions?.aiTrader?.openMonitor;
    if (!openMonitor) {
      setError({
        productId: AI_TRADER_PRODUCT_ID,
        message: 'AI Trader monitoring requires the Cortex desktop app.',
      });
      return;
    }
    setOpeningAiTraderMonitor(true);
    setError(null);
    try {
      const status = await openMonitor();
      if (typeof status.monitorUrl !== 'string') throw new Error('Could not open the AI Trader account monitor');
      if (aliveRef.current) setAiTraderStatus(status);
      await onOpenInternalBrowser(status.monitorUrl);
    } catch (e) {
      if (aliveRef.current) {
        setError({
          productId: AI_TRADER_PRODUCT_ID,
          message: e instanceof Error ? e.message : 'Could not open the AI Trader account monitor',
        });
      }
    } finally {
      if (aliveRef.current) setOpeningAiTraderMonitor(false);
    }
  };

  // Native apps track their own on-disk receipts, so those win over the
  // renderer settings flag once their status has loaded. Registry-backed apps
  // use their signed package receipt too: the legacy setting can be stale
  // after a restart or update.
  const isInstalled = useCallback((product: StoreProduct) => (
    product.id === AI_TRADER_PRODUCT_ID && aiTraderStatus !== null
      ? aiTraderStatus.installed
      : w3iNativeAppStatuses[product.id] !== undefined
        ? w3iNativeAppStatuses[product.id]?.installed === true
        : MESSENGER_PRODUCT_IDS.has(product.id) || !BUNDLED_PRODUCT_IDS.has(product.id)
          // A pre-package settings flag has no runtime behind it, so the signed
          // receipt decides once loaded; otherwise the card offers Open and
          // leaves no way to install the runtime that Start requires. Registry
          // packages follow the same rule: a stale flag from a legacy installer
          // or a failed update showed "Installed" with no Open and no size.
          ? updates[product.id]?.installed ?? installedProducts[product.id] === true
          : updates[product.id]?.installed === true || installedProducts[product.id] === true
  ), [aiTraderStatus, installedProducts, updates, w3iNativeAppStatuses]);

  /**
   * Read the version state for one product.
   *
   * `force` is the only path that reaches the network, so it is only ever run
   * from a click. The unforced read is disk-only, which is what makes it safe
   * to run for every installed card whenever the drawer opens.
   */
  const readUpdateInfo = useCallback(async (productId: string, query = '') => {
    try {
      const response = await fetch(
        `/api/appstore/apps/${encodeURIComponent(productId)}/update${query}`,
        { cache: 'no-store' },
      );
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload || typeof payload !== 'object') return null;
      const info: AppStoreUpdateInfo = {
        installed: payload.installed === true,
        sizeBytes: typeof payload.sizeBytes === 'number' && Number.isSafeInteger(payload.sizeBytes) && payload.sizeBytes >= 0
          ? payload.sizeBytes : null,
        sizeRefreshing: payload.sizeRefreshing === true,
        installedVersion: typeof payload.installedVersion === 'string' ? payload.installedVersion : null,
        availableVersion: typeof payload.availableVersion === 'string' ? payload.availableVersion : null,
        updateAvailable: payload.updateAvailable === true,
        fromCache: payload.fromCache === true,
        surfaces: {
          window: payload.surfaces?.window === true,
          launch: payload.surfaces?.launch === true,
          settings: payload.surfaces?.settings === true,
        },
        localSource: payload.localSource === true,
      };
      if (aliveRef.current) setUpdates((current) => ({ ...current, [productId]: info }));
      return info;
    } catch {
      // A version label is decoration. Failing to read one must never take the
      // card with it, so this stays silent and the card renders without it.
      return null;
    }
  }, []);

  const pollSizeRefresh = useCallback((productId: string) => {
    if (sizePollsRef.current.has(productId)) return;
    const pending = (async () => {
      for (let attempt = 0; attempt < APP_SIZE_POLL_ATTEMPTS; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, APP_SIZE_POLL_INTERVAL_MS));
        if (!aliveRef.current) return;
        const info = await readUpdateInfo(productId, '?sizePoll=1');
        if (info && !info.sizeRefreshing) return;
      }
      if (aliveRef.current) {
        setUpdates((current) => {
          const info = current[productId];
          return info?.sizeRefreshing
            ? { ...current, [productId]: { ...info, sizeRefreshing: false } }
            : current;
        });
      }
    })();
    sizePollsRef.current.set(productId, pending);
    void pending.finally(() => {
      if (sizePollsRef.current.get(productId) === pending) sizePollsRef.current.delete(productId);
    });
  }, [readUpdateInfo]);

  const refreshUpdate = useCallback(async (productId: string, force = false) => {
    const info = await readUpdateInfo(productId, force ? '?check=1' : '');
    if (info?.sizeRefreshing) pollSizeRefresh(productId);
    return info;
  }, [pollSizeRefresh, readUpdateInfo]);

  useEffect(() => {
    if (!catalog) return;
    for (const product of catalog) {
      const knownInstalled = product.id === AI_TRADER_PRODUCT_ID && aiTraderStatus !== null
        ? aiTraderStatus.installed
        : installedProducts[product.id] === true;
      if (knownInstalled) void refreshUpdate(product.id);
    }
  }, [aiTraderStatus, catalog, installedProducts, refreshUpdate]);

  // Remote manifest products — apps AND add-ons — are absent from the legacy
  // `installedProducts` setting. Read their update status once on catalog load
  // so a local receipt survives restart. Without ?check=1 this endpoint is
  // disk-only.
  useEffect(() => {
    if (!catalog) return;
    const bundledIds = new Set(BUNDLED_APP_STORE_PRODUCTS.map((product) => product.id));
    for (const product of catalog) {
      if (!bundledIds.has(product.id)) {
        void refreshUpdate(product.id);
      }
    }
  }, [catalog, refreshUpdate]);

  const visibleCatalog = useMemo(() => {
    if (!catalog) return null;
    const needle = query.trim().toLowerCase();
    const filtered = sinkComingSoon(catalog.filter((product) => {
      const info = mergeUpdateInfo(updates[product.id] ?? null, installedVersions[product.id], product.latestVersion);
      return matchesAppStoreSection(product, section)
        && matchesTab(tab, isInstalled(product), info?.updateAvailable === true)
        && (category === ALL_CATEGORIES || product.category === category)
        && matchesPassFilter(passFilter, product)
        && matchesSearch(product, needle);
    }));
    return sortProducts(filtered, sort, (product) => (isInstalled(product) ? updates[product.id]?.sizeBytes : null));
  }, [catalog, category, installedVersions, isInstalled, passFilter, query, section, sort, tab, updates]);

  // A failure for a product opens its popup, where the error block lives. The
  // popup also yields to the configure and paywall dialogs, which would
  // otherwise open underneath its top layer.
  useEffect(() => {
    if (error) setDetailId(error.productId);
  }, [error]);
  const dialogOpen = configureOpen || dopamineConfigureOpen || postizConfigureOpen
    || crmConfigureOpen || crucixConfigureOpen || paywallOpen;
  useEffect(() => {
    if (dialogOpen) setDetailId(null);
  }, [dialogOpen]);

  // Everything the card and the details popup both need to know about one
  // product. Moved out of the card loop unchanged so both surfaces read the
  // same installed / busy / progress state.
  const describeProduct = (product: StoreProduct) => {
    const installed = isInstalled(product);
    // Coming soon only ever hides a NEW install from the public listing:
    // an installed app keeps its card actions (Uninstall included), and
    // a development local-checkout source installs regardless.
    const comingSoon = product.status === 'coming_soon'
      && !installed
      && updates[product.id]?.localSource !== true;
    // Only ever suppresses a NEW install. An app already on disk keeps
    // its Uninstall — a host that moved under an installed app is a
    // reason to let someone remove it, not a reason to trap it.
    const requiresNewerCortex = Boolean(product.minCortexApi)
      && !meetsMinCortexApi(product.minCortexApi!);
    const unsupportedReason = platformReason(product.id);
    const opening = product.id === CALLBOT_PRODUCT_ID && openingCallbot;
    const openingMonitor = product.id === DOPAMINE_HYPERLIQUID_PRODUCT_ID && openingDopamine;
    const isOpeningAiTrader = product.id === AI_TRADER_PRODUCT_ID && openingAiTrader;
    const isOpeningAiTraderMonitor = product.id === AI_TRADER_PRODUCT_ID && openingAiTraderMonitor;
    const isOpeningW3iNativeApp = openingW3iNativeApp === product.id;
    const isOpeningAccountant = product.id === WHATSAPP_AUTOREPLY_PRODUCT_ID && openingAccountant;
    const isOpeningPostiz = product.id === POSTIZ_PRODUCT_ID && openingPostiz;
    const isOpeningCrm = product.id === COMP_CRM_PRODUCT_ID && openingCrm;
    const isOpeningCrucix = product.id === CRUCIX_PRODUCT_ID && openingCrucix;
    const isOpeningOpenbot = product.id === OPENBOT_PRODUCT_ID && openingOpenbot;
    const isOpeningDeclaredSurface = openingAppSurface?.startsWith(`${product.id}:`) === true;
    const operation = operations[product.id] ?? null;
    const busy = operation !== null || opening || openingMonitor || isOpeningAiTrader || isOpeningAiTraderMonitor || isOpeningW3iNativeApp || isOpeningAccountant || isOpeningPostiz || isOpeningCrm || isOpeningCrucix || isOpeningOpenbot || isOpeningDeclaredSurface;
    const showingProgress = operation?.showProgress === true;
    const shownProgress = operation?.progress ?? 0;
    const shownPhase = operation?.phase || `${operation?.verb ?? 'Installing'}…`;
    const shownLog = operation?.log ?? [];
    const updateInfo = mergeUpdateInfo(updates[product.id] ?? null, installedVersions[product.id], product.latestVersion);
    // Only a product the registry actually carries has a version to show.
    // Everything else renders exactly as it did before.
    const shownVersion = updateInfo?.installedVersion ?? null;
    const updateReady = updateInfo?.updateAvailable === true;
    const isCheckingUpdate = checkingUpdate === product.id;
    const Icon = PRODUCT_ICONS[product.id] ?? Store;
    const iconTone = PRODUCT_ICON_TONES[product.id] ?? '';
    // A product image fills the tile whether it was bundled or fetched.
    // The full-bleed treatment used to key off `product.icon` alone —
    // a path under /public — so a listing that supplied only `logo_url`
    // got the small-glyph treatment instead: its image sat at 24px in
    // the middle of the accent gradient, like a sticker on a tile rather
    // than the tile itself. `productLogo` is already the union of both,
    // and every product that matched before still matches.
    const productLogo = PRODUCT_ICON_IMAGES[product.id] || product.logoUrl || product.icon;
    return {
      installed,
      comingSoon,
      requiresNewerCortex,
      unsupportedReason,
      opening,
      openingMonitor,
      isOpeningAiTrader,
      isOpeningAiTraderMonitor,
      isOpeningW3iNativeApp,
      isOpeningAccountant,
      isOpeningPostiz,
      isOpeningCrm,
      isOpeningCrucix,
      isOpeningOpenbot,
      isOpeningDeclaredSurface,
      operation,
      busy,
      showingProgress,
      shownProgress,
      shownPhase,
      shownLog,
      updateInfo,
      shownVersion,
      updateReady,
      isCheckingUpdate,
      Icon,
      iconTone,
      productLogo,
    };
  };
  type ProductView = ReturnType<typeof describeProduct>;

  // Per-product "Open" entry points. A product with no entry here and no
  // declared window has nothing to open, so its card offers Manage instead.
  const openHandlers: Record<string, () => void> = {
    [CALLBOT_PRODUCT_ID]: () => void openCallbot(),
    [DOPAMINE_HYPERLIQUID_PRODUCT_ID]: () => void openDopamineMonitor(DOPAMINE_HYPERLIQUID_PRODUCT_ID),
    [AI_TRADER_PRODUCT_ID]: () => void openAiTrader(),
    [WHATSAPP_AUTOREPLY_PRODUCT_ID]: () => void openAccountant(),
    [POSTIZ_PRODUCT_ID]: () => void openPostiz(),
    [COMP_CRM_PRODUCT_ID]: () => void openCompCrm(),
    [CRUCIX_PRODUCT_ID]: () => void openCrucix(),
    [OPENBOT_PRODUCT_ID]: () => void openOpenbot(),
    [CORTEX_BUILDER_PRODUCT_ID]: () => void requireOpenAccess(CORTEX_BUILDER_PRODUCT_ID).then((allowed) => {
      if (allowed) onOpenBuilder();
    }),
  };

  const openActionFor = (product: StoreProduct, view: ProductView): (() => void) | null => {
    const handler = openHandlers[product.id];
    if (handler) return handler;
    if (w3iNativeAppAdapter(product.id)) return () => void openNativeW3iApp(product.id);
    if (view.updateInfo?.surfaces.window) {
      return () => void (view.updateInfo?.surfaces.launch
        ? launchDeclaredApp(product)
        : openDeclaredSurface(product, 'window'));
    }
    return null;
  };

  // The one button on a card and in the popup. Whatever else a product can do
  // (configure, repair, uninstall, progress, errors) lives in its controls.
  const primaryActionFor = (product: StoreProduct, view: ProductView): PrimaryAction => {
    const { installed, comingSoon, requiresNewerCortex,
      unsupportedReason, operation, busy, showingProgress, shownProgress, updateInfo, updateReady } = view;
    const showDetails = () => setDetailId(product.id);
    if (operation) {
      const verb = operation?.verb ?? 'Installing';
      const percent = showingProgress && shownProgress > 0 ? ` ${Math.round(shownProgress)}%` : '';
      return { label: `${t(OPERATION_LABEL_KEY[verb])}${percent}`, tone: 'quiet', disabled: false, onClick: showDetails };
    }
    if (comingSoon) return { label: t('soon'), tone: 'quiet', disabled: true };
    if (installed) {
      if (updateReady && updateInfo?.availableVersion) {
        return {
          label: t('update'),
          tone: 'update',
          disabled: busy,
          title: t('updateTo', { version: updateInfo.availableVersion }),
          onClick: () => void runUpdate(product),
        };
      }
      const open = openActionFor(product, view);
      if (open) return { label: busy ? t('opening') : t('open'), tone: 'open', disabled: busy, onClick: open };
      return { label: t('manage'), tone: 'manage', disabled: false, onClick: showDetails };
    }
    if (requiresNewerCortex) {
      return {
        label: t('needsNewerCortex', { product: ACTIVE_PRODUCT_PROFILE.marketingName }),
        tone: 'quiet',
        disabled: true,
        title: `This app needs Cortex App API ${product.minCortexApi}; this build provides ${formatCortexAppApiVersion()}. Update ${ACTIVE_PRODUCT_PROFILE.marketingName}, then install it.`,
      };
    }
    const callbotBlocked = product.id === CALLBOT_PRODUCT_ID && callbotRequirement?.ok === false;
    return {
      label: callbotBlocked && callbotRequirement
        ? (callbotRequirement.remedy === 'install-xcode' ? 'Needs Xcode'
          : callbotRequirement.minimum ? `Needs macOS ${callbotRequirement.minimum}` : 'Not supported')
        : t('get'),
      tone: 'get',
      disabled: busy || !!unsupportedReason || callbotBlocked,
      title: unsupportedReason || (callbotBlocked ? callbotRequirement?.reason || undefined : undefined),
      onClick: () => void requestInstall(product),
    };
  };

  // The management surface: status, version, configure / repair / uninstall,
  // install progress and failures. Shown on each card and in the details popup.
  const renderProductControls = (product: StoreProduct, view: ProductView) => {
    const { installed, comingSoon, requiresNewerCortex, unsupportedReason,
      opening, openingMonitor, isOpeningAiTrader, isOpeningAiTraderMonitor, isOpeningW3iNativeApp, isOpeningAccountant,
      isOpeningPostiz, isOpeningCrm, isOpeningCrucix, isOpeningOpenbot,
      operation, busy, showingProgress, shownProgress, shownPhase, shownLog, updateInfo,
      shownVersion, updateReady, isCheckingUpdate } = view;
    return (
      <>
        {installed && (
          <div className="appstore-card-desc">
            {t('size')}: {updateInfo?.sizeBytes !== null && updateInfo?.sizeBytes !== undefined
              ? formatAppSize(updateInfo.sizeBytes)
              : updateInfo?.sizeRefreshing || !updateInfo ? t('calculatingSize') : '—'}
          </div>
        )}
        {product.id === SKOOL_PRODUCT_ID && installed ? (
          <div className="appstore-card-desc" id="skool-outreach-disclosure">
            {skoolOutreachEnabled
              ? 'Outreach is enabled: Cortex may send capped first chat requests and messages to real Skool members after the level gate, target preview, quiet-hour, block-list, and ledger checks pass.'
              : 'Outreach is off. Roster export, enrichment, group briefs, and drafts remain available, but Cortex cannot queue or send first messages.'}
          </div>
        ) : null}
        {product.id === CALLBOT_PRODUCT_ID && callbotRequirement && !callbotRequirement.ok ? (
          <div className="appstore-card-requirement" role="note">
            <CircleAlert size={13} strokeWidth={2.3} aria-hidden="true" />
            <div className="appstore-card-requirement-body">
              <span>{callbotRequirement.reason}</span>
              {callbotRequirement.remedy === 'install-xcode' && (
                <button
                  type="button"
                  className="appstore-btn ghost appstore-card-requirement-action"
                  onClick={() => {
                    void window.claudeSessions?.openXcodeInAppStore?.();
                  }}
                >
                  <ExternalLink size={13} strokeWidth={2.2} aria-hidden="true" />
                  Get Xcode
                </button>
              )}
            </div>
          </div>
        ) : null}
        {product.id === CALLBOT_PRODUCT_ID && callbotBuilderChannel ? (
          <div className="appstore-card-desc">
            Install source: {callbotBuilderChannel.owner}/{callbotBuilderChannel.repo}@{callbotBuilderChannel.tag}
          </div>
        ) : null}
        {product.id === CALL_ASSISTANT_PRODUCT_ID ? <CallAssistantSetupNotice installed={installed} busy={busy} /> : null}
        {showingProgress ? (
          <div className="appstore-install-progress">
            <div className="appstore-progress-head">
              <span>{shownProgress >= 100 ? 'Finishing up…' : shownPhase}</span>
              <span className="appstore-progress-pct">{Math.round(shownProgress)}%</span>
            </div>
            <div className="appstore-progress-track" role="progressbar" aria-valuenow={Math.round(shownProgress)} aria-valuemin={0} aria-valuemax={100}>
              <div className="appstore-progress-fill" style={{ width: `${shownProgress}%` }} />
            </div>
            {shownLog.length > 0 && <InstallLog lines={shownLog} />}
          </div>
        ) : comingSoon || installed || requiresNewerCortex ? (
          <div className="appstore-card-footer">
            {comingSoon ? (
              <span className="appstore-status soon">
                <Clock size={13} strokeWidth={2.2} />
                Coming soon
              </span>
            ) : installed ? (
              <>
                <span className="appstore-status-group">
                  <span className="appstore-status ok">
                    <Check size={13} strokeWidth={2.6} />
                    Installed
                  </span>
                  {/* One chip tells the whole version story, including
                      where an update would take it. The button then only
                      has to say what it does, which keeps it from growing
                      wide enough to wrap the action row. */}
                  {shownVersion && (
                    <span
                      className={`appstore-version${updateReady ? ' upgradable' : ''}`}
                      title={updateReady && updateInfo?.availableVersion
                        ? `Running ${shownVersion}, ${updateInfo.availableVersion} available`
                        : `Running version ${shownVersion}`}
                    >
                      {shownVersion}
                      {updateReady && updateInfo?.availableVersion && (
                        <>
                          <span className="appstore-version-arrow" aria-hidden="true">→</span>
                          <span className="appstore-version-next">{updateInfo.availableVersion}</span>
                        </>
                      )}
                    </span>
                  )}
                  {/* Always available, including while an update is on
                      offer: that is exactly when a stale answer needs a
                      way to be corrected, and hiding the control leaves
                      the card asserting an update that may be gone. */}
                  {shownVersion && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy || isCheckingUpdate}
                      onClick={() => void checkForUpdate(product)}
                      aria-label={`Check ${product.name} for updates`}
                      title={isCheckingUpdate ? 'Checking…' : 'Check for updates'}
                    >
                      <RefreshCw size={14} strokeWidth={2.2} className={isCheckingUpdate ? 'spinning' : undefined} />
                    </button>
                  )}
                  {product.id === CALLBOT_PRODUCT_ID && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={() => setConfigureOpen(true)}
                      aria-label="Configure Callbot"
                      title="Configure"
                    >
                      <Settings size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {product.id === DOPAMINE_HYPERLIQUID_PRODUCT_ID && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={() => setDopamineConfigureOpen(true)}
                      aria-label="Configure Dopamine Trading"
                      title="Configure monitor"
                    >
                      <Settings size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {product.id === AI_TRADER_PRODUCT_ID && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={openAiTrader}
                      aria-label="Configure AI Trader"
                      title="Configure"
                    >
                      <Settings size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {product.id === WHATSAPP_AUTOREPLY_PRODUCT_ID && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={openAccountant}
                      aria-label="Open Cortex Accountant"
                      title="Open Accountant"
                    >
                      <Landmark size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {product.id === POSTIZ_PRODUCT_ID && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={() => setPostizConfigureOpen(true)}
                      aria-label="Configure Postiz"
                      title="Configure API key"
                    >
                      <Settings size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {product.id === COMP_CRM_PRODUCT_ID && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={() => setCrmConfigureOpen(true)}
                      aria-label="Configure Comp AI CRM"
                      title="Configure OAuth, model, and ports"
                    >
                      <Settings size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {product.id === CRUCIX_PRODUCT_ID && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={() => setCrucixConfigureOpen(true)}
                      aria-label="Configure Crucix"
                      title="Source keys and event skills"
                    >
                      <Settings size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {product.id === OPENBOT_PRODUCT_ID && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={() => void openOpenbot('dashboard')}
                      aria-label="OpenBot settings"
                      title="Ports, bot limit, keys and the CLI coworker endpoint"
                    >
                      <Settings size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {updateInfo?.surfaces.settings && (
                    <button
                      type="button"
                      className="appstore-btn icon"
                      disabled={busy}
                      onClick={() => void openDeclaredSurface(product, 'settings')}
                      aria-label={`Open ${product.name} settings`}
                      title="Configure"
                    >
                      <Settings size={14} strokeWidth={2.2} />
                    </button>
                  )}
                  {product.id === SKOOL_PRODUCT_ID && (
                    <button
                      type="button"
                      className={`appstore-btn ${skoolOutreachEnabled ? 'ghost' : 'install'}`}
                      disabled={busy || skoolOutreachBusy}
                      onClick={() => void toggleSkoolOutreach()}
                      aria-describedby="skool-outreach-disclosure"
                    >
                      {skoolOutreachBusy ? 'Saving…' : skoolOutreachEnabled ? 'Pause outreach' : 'Enable outreach'}
                    </button>
                  )}
                </span>
                <span className="appstore-card-actions">
                  {product.id === DOPAMINE_HYPERLIQUID_PRODUCT_ID && (
                    <>
                      <button
                        type="button"
                        className="appstore-btn ghost"
                        disabled={busy}
                        onClick={() => void openDopamineMonitor(DOPAMINE_HYPERLIQUID_PRODUCT_ID)}
                      >
                        <ExternalLink size={14} strokeWidth={2.2} />
                        {openingMonitor ? 'Starting…' : 'Open monitor'}
                      </button>
                      <button
                        type="button"
                        className="appstore-btn ghost"
                        disabled={busy}
                        onClick={() => install(product)}
                      >
                        Repair
                      </button>
                    </>
                  )}
                  {product.id === AI_TRADER_PRODUCT_ID && (
                    <>
                      <button type="button" className="appstore-btn ghost" disabled={busy} onClick={() => void withProgress(product, 'Repairing', () => runAppPluginInstall(product, 'repair'))}>Repair</button>
                      <button
                        type="button"
                        className="appstore-btn ghost"
                        disabled={busy}
                        onClick={() => void openAiTraderMonitor()}
                      >
                        <ExternalLink size={14} strokeWidth={2.2} />
                        {isOpeningAiTraderMonitor ? 'Starting…' : 'Open monitor'}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="appstore-btn ghost danger"
                    disabled={busy}
                    onClick={() => uninstall(product)}
                  >
                    {operation !== null && operation.verb !== 'Opening' ? 'Removing…'
                      : product.id === COMP_CRM_PRODUCT_ID ? 'Deactivate' : 'Uninstall'}
                  </button>
                </span>
              </>
            ) : requiresNewerCortex ? (
              // Named for what the person can do about it. "API 1.6" is
              // the contract's vocabulary, not theirs; the tooltip keeps
              // the exact numbers for anyone reporting the problem.
              <span
                className="appstore-status soon"
                title={`This app needs Cortex App API ${product.minCortexApi}; this build provides ${formatCortexAppApiVersion()}. Update ${ACTIVE_PRODUCT_PROFILE.marketingName}, then install it.`}
              >
                <ArrowUpCircle size={13} strokeWidth={2.2} />
                Requires a newer {ACTIVE_PRODUCT_PROFILE.marketingName}
              </span>
            ) : null}
          </div>
        ) : null}
        {unsupportedReason && <div className="appstore-card-desc">{unsupportedReason}</div>}
        {error?.productId === product.id && (
            <AppStoreErrorBlock
              appId={product.id}
              productName={product.name}
              message={error.message}
              onOpenLog={() => { void window.claudeSessions?.openLogFile?.(product.id); }}
              /*
               * Retry what Docker stopped, not the whole install.
               *
               * Already on disk: reach for the thing that only needed
               * Docker back. Postiz starts its existing stack (`compose
               * up -d`); OpenBot opens its dashboard, which carries the
               * power toggle and can now reach its supervisor. Rerunning
               * the installer instead would re-clone and rebuild — for
               * OpenBot a multi-minute image build — because Docker
               * happened to be stopped.
               *
               * A manifest docker-compose app meets Docker's preflight
               * during install or update, so an installed one normally got
               * here from Update and retries that — unless Open failed
               * because Docker was down, which only needs Open again, or
               * Uninstall was refused before anything was stopped.
               */
              onDockerReady={() => void (error.retry === 'open'
                ? openDeclaredSurface(product, 'window')
                : error.retry === 'uninstall'
                ? uninstall(product)
                : !installed
                ? requestInstall(product)
                : product.id === POSTIZ_PRODUCT_ID ? openPostiz()
                  : product.id === OPENBOT_PRODUCT_ID ? openOpenbot()
                    : runUpdate(product))}
            />
        )}
      </>
    );
  };

  const statusLabelFor = (view: ProductView): string => {
    if (view.comingSoon) return t('statusSoon');
    if (view.installed) return view.updateReady ? t('statusUpdate') : t('statusInstalled');
    return view.requiresNewerCortex ? t('needsNewerCortex', { product: ACTIVE_PRODUCT_PROFILE.marketingName }) : t('statusAvailable');
  };

  const selectedProduct = detailId ? catalog?.find((product) => product.id === detailId) ?? null : null;
  const selectedView = selectedProduct ? describeProduct(selectedProduct) : null;
  const categories = useMemo(() => categoryOptions((catalog ?? []).filter((product) => matchesAppStoreSection(product, section))), [catalog, section]);
  const proState: ProPillState = subscription?.subscribed ? 'active'
    : cortexAccess ? 'cortex' : subscriptionLoading ? 'checking' : 'inactive';
  const passHoldings = { cortex: cortexAccess === true, builder: subscription?.subscribed === true };
  const passesVerified = cortexAccess !== null && !subscriptionLoading;
  const passCovered = (product: StoreProduct): boolean | null => {
    const tier = passTierFor(product);
    return tier && passesVerified ? tierCovered(tier, passHoldings) : null;
  };
  const emptyKey = passFilter === 'creator' ? 'emptyCreator'
    : tab === 'updates' ? 'emptyUpdates' : tab === 'installed' ? 'emptyInstalled' : 'emptyDiscover';

  return (
    <>
      <div className={styles.root}>
        <div className={styles.page}>
          <div className={styles.stickyHead}>
            <AppStoreHeader
              query={query}
              onQueryChange={setQuery}
              pro={proState}
              proExpanded={proOpen}
              onProClick={() => setProOpen((open) => !open)}
              onClose={onClose}
            />
            <AppStoreToolbar
              tab={tab}
              onTabChange={setTab}
              category={category}
              categories={categories}
              onCategoryChange={setCategory}
              sections={APP_STORE_SECTIONS}
              section={section}
              onSectionChange={(next) => { setSection(next); setCategory(ALL_CATEGORIES); }}
              sort={sort}
              onSortChange={setSort}
            />
            {ACTIVE_PRODUCT_ID !== 'w3i' && <AppStorePassFilter value={passFilter} onChange={setPassFilter} />}
          </div>
          {(proOpen || !subscription?.subscribed) && (
            <div className={styles.subscription}>
              <AppStoreSubscriptionBanner
                subscription={subscription}
                loading={subscriptionLoading}
                checkoutBusy={offerCheckoutBusy}
                checkoutError={offerCheckoutError}
                onRefresh={() => refreshSubscription(true)}
                onCheckout={openOfferCheckout}
                onRestore={async () => { window.dispatchEvent(new Event(BUILDER_PASS_RESTORE_EVENT)); }}
                restoreBusy={restore.busy}
                onOpenManagement={onOpenInternalBrowser}
              />
            </div>
          )}
          {catalogError ? (
            <div className={styles.loadError} role="alert">
              <p>{catalogError} {t('bundledStillAvailable')}</p>
              <button type="button" className="appstore-btn install" onClick={() => setReloadTick((n) => n + 1)}>
                {t('retry')}
              </button>
            </div>
          ) : visibleCatalog === null ? (
            <div className={styles.loading}>{t('loading')}</div>
          ) : visibleCatalog.length === 0 ? (
            <div className={styles.empty}>
              <h2>{t(`${emptyKey}Title`)}</h2>
              <p>{t(`${emptyKey}Body`)}</p>
            </div>
          ) : (
            <section className={styles.grid} aria-label={t('gridLabel')} role="tabpanel">
              {visibleCatalog.map((product) => {
                const view = describeProduct(product);
                return (
                  <AppStoreCard
                    key={product.id}
                    product={product}
                    tone={productTone(product.id)}
                    logo={view.productLogo}
                    Glyph={view.Icon}
                    primary={primaryActionFor(product, view)}
                    controls={renderProductControls(product, view)}
                    tier={passTierFor(product)}
                    covered={passCovered(product)}
                    onOpenDetails={() => setDetailId(product.id)}
                  />
                );
              })}
            </section>
          )}
        </div>
        {selectedProduct && selectedView && (
          <AppStoreDetailDialog
            key={selectedProduct.id}
            product={selectedProduct}
            tone={productTone(selectedProduct.id)}
            logo={selectedView.productLogo}
            Glyph={selectedView.Icon}
            primary={primaryActionFor(selectedProduct, selectedView)}
            status={statusLabelFor(selectedView)}
            version={selectedView.shownVersion}
            controls={renderProductControls(selectedProduct, selectedView)}
            onClose={() => setDetailId(null)}
          />
        )}
      </div>

      {configureOpen && <CallbotConfigModal onClose={() => setConfigureOpen(false)} />}
      {paywallOpen && (
        <AppStorePaywallModal
          subscription={subscription}
          onClose={() => setPaywallOpen(false)}
          onRefresh={() => refreshSubscription(true)}
          restoreBusy={restore.busy}
        />
      )}
      {dopamineConfigureOpen && (
        <DopamineConfigModal
          onClose={() => {
            setDopamineConfigureOpen(false);
            setDopamineConfigNotice(null);
          }}
          onOpenInternalBrowser={onOpenInternalBrowser}
          notice={dopamineConfigNotice}
        />
      )}
      {postizConfigureOpen && (
        <PostizConfigModal
          onClose={() => {
            setPostizConfigureOpen(false);
            setPostizCapturedValues(null);
          }}
          onOpenInternalBrowser={onOpenInternalBrowser}
          capturedValues={postizCapturedValues || undefined}
        />
      )}
      {crmConfigureOpen && (
        <CompCrmConfigModal
          onClose={() => {
            setCrmConfigureOpen(false);
            setCrmOauthCapturedValues(null);
          }}
          onChanged={onChange}
          capturedValues={crmOauthCapturedValues || undefined}
        />
      )}
      {crucixConfigureOpen && (
        <CrucixConfigModal
          onClose={() => setCrucixConfigureOpen(false)}
          onOpen={openCrucix}
        />
      )}
    </>
  );
}
