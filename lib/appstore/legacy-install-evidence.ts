/**
 * These products predate the manifest engine and keep product-owned install
 * evidence outside appstore/install-state.json. Their settings flag is only a
 * UI/feature opt-in; it is never sufficient evidence that the install exists.
 */
export const LEGACY_EVIDENCE_PRODUCT_IDS = Object.freeze([
  'cortex-builder',
  'dopamine-hyperliquid',
  'crucix',
  'call-assistant',
] as const);

export type LegacyEvidenceProductId = (typeof LEGACY_EVIDENCE_PRODUCT_IDS)[number];

export interface LegacyInstallEvidenceReaders {
  builder: () => boolean;
  dopamine: () => boolean;
  crucix: () => boolean;
  callAssistant: () => boolean;
}

const PRODUCT_IDS = new Set<string>(LEGACY_EVIDENCE_PRODUCT_IDS);

const DEFAULT_READERS: LegacyInstallEvidenceReaders = {
  // The desktop root imports this projection before first paint. Keep the
  // installer modules lazy: on Windows their large dependency closures can be
  // cold-scanned by antivirus even when none of these legacy products is
  // enabled, turning the first renderer request into a long black screen.
  builder: () => {
    const source = require('../cortex-develop-source') as typeof import('../cortex-develop-source');
    return source.cortexDevelopWorkspaceIfReady() !== null;
  },
  dopamine: () => {
    const config = require('../dopamine-config') as typeof import('../dopamine-config');
    const installer = require('../dopamine-installer') as typeof import('../dopamine-installer');
    return installer.getDopamineInstallRecord().installed === true && config.dopamineRuntimeInstalled();
  },
  crucix: () => {
    const installer = require('../crucix-installer') as typeof import('../crucix-installer');
    return installer.crucixInstalled();
  },
  callAssistant: () => {
    const grant = require('../call-assistant/grant') as typeof import('../call-assistant/grant');
    return grant.callAssistantInstallEvidence();
  },
};

export function isLegacyEvidenceProduct(id: string): id is LegacyEvidenceProductId {
  return PRODUCT_IDS.has(id);
}

/** Read only product-owned evidence; never repairs, starts, or downloads. */
export function legacyInstallEvidence(
  id: LegacyEvidenceProductId,
  readers: LegacyInstallEvidenceReaders = DEFAULT_READERS,
): boolean {
  try {
    if (id === 'cortex-builder') return readers.builder();
    if (id === 'dopamine-hyperliquid') return readers.dopamine();
    if (id === 'crucix') return readers.crucix();
    return readers.callAssistant();
  } catch {
    return false;
  }
}

/** A legacy flag may enable a product only while its owned install still exists. */
export function legacyInstalledProductIsBacked(
  id: string,
  flaggedInstalled: boolean,
  readers: LegacyInstallEvidenceReaders = DEFAULT_READERS,
): boolean {
  if (!flaggedInstalled) return false;
  return isLegacyEvidenceProduct(id) ? legacyInstallEvidence(id, readers) : true;
}

/**
 * Public/read-model projection of installedProducts. The settings file is not
 * rewritten here: a later successful install/uninstall remains the sole owner
 * of that mutation, while every consumer immediately fails closed on stale
 * legacy flags.
 */
export function reconcileInstalledProductsWithEvidence(
  installedProducts: Record<string, boolean>,
  readers: LegacyInstallEvidenceReaders = DEFAULT_READERS,
): Record<string, boolean> {
  const reconciled: Record<string, boolean> = {};
  for (const [id, installed] of Object.entries(installedProducts)) {
    if (installed === true && legacyInstalledProductIsBacked(id, true, readers)) {
      reconciled[id] = true;
    }
  }
  return reconciled;
}
