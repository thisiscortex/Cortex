import {
  fetchSweetAdsSettings,
  normalizeSweetAdCollection,
  SweetDashboardError,
  type SweetAdKind,
  type SweetExplorerAd,
  type SweetWalletAd,
  updateSweetAdsSettings,
} from './client';

export const SWEET_ADS_MCP_ACKNOWLEDGEMENT = 'UPDATE_SWEET_ADS';

type SweetAdsSnapshot = Awaited<ReturnType<typeof fetchSweetAdsSettings>>;
type SweetAdsUpdate = Awaited<ReturnType<typeof updateSweetAdsSettings>>;
type SweetAd = SweetWalletAd | SweetExplorerAd;

export interface SweetAdsMcpDependencies {
  fetchAds: () => Promise<SweetAdsSnapshot>;
  updateAds: (kind: SweetAdKind, ads: unknown) => Promise<SweetAdsUpdate>;
}

const DEFAULT_DEPENDENCIES: SweetAdsMcpDependencies = {
  fetchAds: fetchSweetAdsSettings,
  updateAds: updateSweetAdsSettings,
};

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new SweetDashboardError('SWEET_ADS_MCP_INVALID', `${label} must be an object.`, 400);
  }
  return value as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const accepted = new Set(allowed);
  const unknown = Object.keys(value).find((key) => !accepted.has(key));
  if (unknown) {
    throw new SweetDashboardError('SWEET_ADS_MCP_FIELD_UNSUPPORTED', `${label} field is not supported: ${unknown}`, 400);
  }
}

function adKind(value: unknown): SweetAdKind {
  if (value !== 'wallet' && value !== 'explorer') {
    throw new SweetDashboardError('SWEET_ADS_MCP_KIND_INVALID', 'Ad kind must be wallet or explorer.', 400);
  }
  return value;
}

function acknowledgement(value: unknown): void {
  if (value !== SWEET_ADS_MCP_ACKNOWLEDGEMENT) {
    throw new SweetDashboardError(
      'SWEET_ADS_MCP_ACKNOWLEDGEMENT_REQUIRED',
      `Ad mutations require acknowledgement ${SWEET_ADS_MCP_ACKNOWLEDGEMENT}.`,
      400,
    );
  }
}

function category(snapshot: SweetAdsSnapshot, kind: SweetAdKind): SweetAd[] {
  return kind === 'wallet' ? snapshot.walletAds : snapshot.explorerAds;
}

function withoutId(ad: SweetAd, kind: SweetAdKind): Record<string, string> {
  const common = {
    description: ad.description,
    logoUri: ad.logoUri,
    redirectUrl: ad.redirectUrl,
  };
  if (kind === 'explorer') {
    const explorer = ad as SweetExplorerAd;
    return { ...common, name: explorer.name, type: explorer.type };
  }
  return common;
}

function adId(value: unknown): string {
  if (typeof value !== 'string') {
    throw new SweetDashboardError('SWEET_ADS_MCP_ID_INVALID', 'adId is required.', 400);
  }
  const normalized = value.trim();
  if (!normalized || normalized.length > 128 || /[\r\n\0]/.test(normalized)) {
    throw new SweetDashboardError('SWEET_ADS_MCP_ID_INVALID', 'adId is invalid.', 400);
  }
  return normalized;
}

function changesFor(kind: SweetAdKind, current: SweetAd, input: unknown): Record<string, string> {
  const changes = object(input, 'changes');
  const allowed = kind === 'explorer'
    ? ['name', 'type', 'description', 'logoUri', 'redirectUrl']
    : ['description', 'logoUri', 'redirectUrl'];
  exactKeys(changes, allowed, 'changes');
  if (Object.keys(changes).length === 0) {
    throw new SweetDashboardError('SWEET_ADS_MCP_CHANGES_EMPTY', 'At least one ad field must change.', 400);
  }
  return {
    ...withoutId(current, kind),
    ...Object.fromEntries(Object.entries(changes)),
  } as Record<string, string>;
}

export function createSweetAdsMcpController(dependencies: SweetAdsMcpDependencies = DEFAULT_DEPENDENCIES) {
  return {
    async list(input: unknown) {
      const args = object(input, 'arguments');
      exactKeys(args, ['kind'], 'arguments');
      const kind = args.kind === undefined ? null : adKind(args.kind);
      const snapshot = await dependencies.fetchAds();
      return {
        app: snapshot.app,
        ...(kind === null || kind === 'wallet' ? { walletAds: snapshot.walletAds } : {}),
        ...(kind === null || kind === 'explorer' ? { explorerAds: snapshot.explorerAds } : {}),
        counts: { wallet: snapshot.walletAds.length, explorer: snapshot.explorerAds.length },
        mutationAuthority: `add/edit require explicit ${SWEET_ADS_MCP_ACKNOWLEDGEMENT} acknowledgement`,
      };
    },

    async add(input: unknown) {
      const args = object(input, 'arguments');
      exactKeys(args, ['kind', 'ad', 'acknowledgement'], 'arguments');
      acknowledgement(args.acknowledgement);
      const kind = adKind(args.kind);
      const normalizedAd = normalizeSweetAdCollection(kind, [args.ad])[0]!;
      const snapshot = await dependencies.fetchAds();
      const current = category(snapshot, kind);
      if (current.length >= 50) {
        throw new SweetDashboardError('SWEET_ADS_MCP_LIMIT', 'This ad category already has 50 entries.', 409);
      }
      const previousIds = new Set(current.map((ad) => ad.id));
      const result = await dependencies.updateAds(kind, [
        ...current.map((ad) => withoutId(ad, kind)),
        normalizedAd,
      ]);
      const created = result.ads.find((ad) => !previousIds.has(ad.id)) || result.ads.at(-1) || null;
      return { app: result.app, kind, ad: created, count: result.ads.length, updated: true };
    },

    async edit(input: unknown) {
      const args = object(input, 'arguments');
      exactKeys(args, ['kind', 'adId', 'changes', 'acknowledgement'], 'arguments');
      acknowledgement(args.acknowledgement);
      const kind = adKind(args.kind);
      const id = adId(args.adId);
      const snapshot = await dependencies.fetchAds();
      const current = category(snapshot, kind);
      const index = current.findIndex((ad) => ad.id === id);
      if (index < 0) throw new SweetDashboardError('SWEET_ADS_MCP_NOT_FOUND', 'No active-app ad matches adId.', 404);
      const replacement = changesFor(kind, current[index]!, args.changes);
      const next = current.map((ad, adIndex) => adIndex === index ? replacement : withoutId(ad, kind));
      // Validate the complete category again so a partial edit cannot weaken a
      // required field or URL policy inherited from the renderer route.
      const normalized = normalizeSweetAdCollection(kind, next);
      const result = await dependencies.updateAds(kind, normalized);
      return { app: result.app, kind, previousAdId: id, ad: result.ads[index] || null, count: result.ads.length, updated: true };
    },
  };
}

export const sweetAdsMcpController = createSweetAdsMcpController();
