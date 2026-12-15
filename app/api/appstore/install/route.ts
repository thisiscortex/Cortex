import { isMessengerApp } from '@/lib/messengers/runtime';
import { withMessengerLifecycle } from '@/lib/messengers/lifecycle';
import { loadSettings, saveSettings } from '@/lib/settings';
import { NextResponse } from 'next/server';
import { ACTIVE_PRODUCT_PROFILE } from '@/lib/product/profile';
import { unsupportedOnThisMacReason } from '@/lib/platform-support';
import {
  CALL_ASSISTANT_PRODUCT_ID,
  CALLBOT_PRODUCT_ID,
  CHROME_DEVTOOLS_MCP_PRODUCT_ID,
  COMP_CRM_PRODUCT_ID,
  CRUCIX_PRODUCT_ID,
  DOPAMINE_HYPERLIQUID_PRODUCT_ID,
  OPENBOT_PRODUCT_ID,
  OPENMONTAGE_PRODUCT_ID,
  POSTIZ_PRODUCT_ID,
} from '@/lib/appstore';
import {
  getCompCrmOpStatus,
  startCompCrmDeactivate,
  startCompCrmInstall,
  startCompCrmPurge,
  waitForCompCrmOperation,
} from '@/lib/comp-crm/installer';
import { COMP_CRM_PURGE_CONFIRMATION } from '@/lib/comp-crm/config';
import { getCallbotOpStatus, startCallbotInstall, startCallbotUninstall } from '@/lib/callbot-installer';
import {
  getOpenMontageOpStatus,
  startOpenMontageInstall,
  startOpenMontageUninstall,
} from '@/lib/openmontage-installer';
import {
  getPostizOpStatus,
  startPostizInstall,
  startPostizUninstall,
} from '@/lib/postiz-installer';
import {
  getOpenbotOpStatus,
  startOpenbotInstall,
  startOpenbotUninstall,
} from '@/lib/openbot-installer';
import {
  getChromeDevToolsMcpOpStatus,
  startChromeDevToolsMcpInstall,
  startChromeDevToolsMcpUninstall,
} from '@/lib/chrome-devtools-mcp-installer';
import {
  getCallAssistantOpStatus,
  startCallAssistantInstall,
  startCallAssistantUninstall,
} from '@/lib/call-assistant-installer';
import {
  getDopamineInstallRecord,
  getDopamineOpStatus,
  startDopamineInstall,
  startDopamineUninstall,
} from '@/lib/dopamine-installer';
import {
  getCrucixOpStatus,
  startCrucixInstall,
  startCrucixUninstall,
} from '@/lib/crucix-installer';
import { requireProductEntitlement } from '@/lib/appstore-entitlement';
import {
  enginePackageFor,
  isEngineEnabled,
  localSourceEnvName,
  PackageSourceError,
  resolveInstallPackage,
  type ResolvedAppPackage,
} from '@/lib/appstore/package-source';
import { assertSafeAppId } from '@/lib/appstore/fs';
import {
  AppStoreRegistryError,
  fetchVerifiedPackageRegistry,
  readCachedPackageRegistry,
} from '@/lib/appstore/registry';
import { installApp, recoverInterruptedUninstall, uninstallApp } from '@/lib/appstore/engine';
import { compareVersions } from '@/lib/appstore/release-track';
import { readAppInstallState } from '@/lib/appstore/state';
import { getEngineBindings } from '@/lib/appstore/engine/bindings';
import { legacyOpStatus } from '@/lib/appstore/engine/legacy-status';
import { getOperation, startOperation } from '@/lib/appstore/engine/operations';
import { withAppInstallDiagnostics } from '@/lib/self-debug/app-install';
import {
  abortCompCrmLifecycle,
  completeCompCrmLifecycle,
  CompCrmElectronLifecycleError,
  prepareCompCrmLifecycle,
} from '@/lib/comp-crm/electron-lifecycle';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ScriptProductAction = 'install' | 'repair' | 'uninstall' | 'cancel' | 'purge' | 'update';

const SCRIPT_PRODUCT_IDS = new Set([
  CALLBOT_PRODUCT_ID,
  OPENMONTAGE_PRODUCT_ID,
  POSTIZ_PRODUCT_ID,
  OPENBOT_PRODUCT_ID,
  DOPAMINE_HYPERLIQUID_PRODUCT_ID,
  CRUCIX_PRODUCT_ID,
  COMP_CRM_PRODUCT_ID,
  CALL_ASSISTANT_PRODUCT_ID,
  CHROME_DEVTOOLS_MCP_PRODUCT_ID,
]);

function parseScriptProductAction(value: unknown): ScriptProductAction | null {
  return value === 'install' || value === 'repair' || value === 'uninstall'
    || value === 'cancel' || value === 'purge' || value === 'update'
    ? value
    : null;
}

function compCrmLifecycleErrorResponse(error: unknown): NextResponse {
  if (!(error instanceof CompCrmElectronLifecycleError)) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'The Comp AI CRM operation failed safely.', code: 'comp_crm_operation_failed' },
      { status: 500 },
    );
  }
  return NextResponse.json(
    { error: error.message, code: error.code },
    { status: error.status },
  );
}

/**
 * The development path: install from a checkout on this machine.
 *
 * A gated CORTEX_APP_SOURCE_<ID> checkout takes precedence for app development.
 * A configured-but-broken override answers with its own error
 * rather than falling through: a developer who mistyped a path would otherwise
 * get a real install of the shipped product and no idea why.
 */
function devOverrideResponse(productId: unknown): NextResponse | null {
  if (typeof productId !== 'string') return null;
  // An update must validate the incoming package, not the installed runtime.
  // In particular, an older current/ manifest can predate a newly-required
  // manifest field; reading it here would prevent the update that repairs it.
  try {
    if (!isEngineEnabled() || !process.env[localSourceEnvName(productId)]) return null;
  } catch {
    return null;
  }
  const override = enginePackageFor(productId);
  if (!override.handled) return null;
  if ('error' in override) {
    return NextResponse.json(
      { error: override.error.message, code: override.error.code },
      { status: 500 },
    );
  }
  return null;
}

function manifestStatusHandled(productId: string): boolean {
  if (enginePackageFor(productId).handled) return true;
  if (getOperation(productId).state !== 'idle') return true;
  return readCachedPackageRegistry()?.packages.some((entry) => entry.id === productId) === true;
}

async function discoverRegistryProduct(productId: string): Promise<boolean> {
  if (SCRIPT_PRODUCT_IDS.has(productId)) return false;
  const registry = await fetchVerifiedPackageRegistry();
  return registry.packages.some((entry) => entry.id === productId);
}

export async function GET(req: Request) {
  return withAppInstallDiagnostics(req, async () => {
  const searchParams = new URL(req.url).searchParams;
  const productId = searchParams.get('productId');
  const verification = searchParams.get('verification');
  if (verification !== null) {
    return NextResponse.json(
      { error: 'Unsupported App Store verification mode', code: 'unsupported_verification' },
      { status: 400 },
    );
  }
  const devFailure = devOverrideResponse(productId);
  if (devFailure) return devFailure;
  if (productId === DOPAMINE_HYPERLIQUID_PRODUCT_ID) {
    return NextResponse.json(getDopamineOpStatus());
  }
  if (typeof productId === 'string' && manifestStatusHandled(productId)) {
    return NextResponse.json(legacyOpStatus(productId));
  }
  if (typeof productId === 'string' && !SCRIPT_PRODUCT_IDS.has(productId)) {
    try {
      assertSafeAppId(productId, 'product id');
      if (await discoverRegistryProduct(productId)) {
        return NextResponse.json(legacyOpStatus(productId));
      }
    } catch (error) {
      if (error instanceof AppStoreRegistryError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: 502 });
      }
    }
  }

  // Absent productId defaults to Callbot for back-compat with earlier clients.
  if (productId === OPENMONTAGE_PRODUCT_ID) {
    return NextResponse.json(getOpenMontageOpStatus());
  }
  if (productId === POSTIZ_PRODUCT_ID) {
    return NextResponse.json(getPostizOpStatus());
  }
  if (productId === OPENBOT_PRODUCT_ID) {
    return NextResponse.json(getOpenbotOpStatus());
  }
  if (productId === CRUCIX_PRODUCT_ID) {
    return NextResponse.json(getCrucixOpStatus());
  }
  if (productId === COMP_CRM_PRODUCT_ID) {
    return NextResponse.json(getCompCrmOpStatus());
  }
  if (productId === CALL_ASSISTANT_PRODUCT_ID) {
    return NextResponse.json(getCallAssistantOpStatus({ recheckReboot: searchParams.get('recheckReboot') === '1' }), {
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  if (productId === CHROME_DEVTOOLS_MCP_PRODUCT_ID) {
    return NextResponse.json(getChromeDevToolsMcpOpStatus());
  }
  if (productId === CALLBOT_PRODUCT_ID || productId === null) {
    return NextResponse.json(getCallbotOpStatus());
  }
  return NextResponse.json({ error: 'Unknown or non-script product' }, { status: 400 });
  });
}

export async function POST(req: Request) {
  return withAppInstallDiagnostics(req, async () => {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }
  const requestBody = body as Record<string, unknown>;
  const action = parseScriptProductAction(requestBody.action);
  if (!action) {
    return NextResponse.json(
      { error: 'Unsupported App Store action', code: 'unsupported_action' },
      { status: 400 },
    );
  }
  const productId = requestBody.productId;
  if (typeof productId !== 'string') {
    return NextResponse.json({ error: 'Unknown or non-script product' }, { status: 400 });
  }
  try { assertSafeAppId(productId, 'product id'); } catch {
    return NextResponse.json({ error: 'Unknown or non-script product' }, { status: 400 });
  }
  if (productId === 'ai-trader') return NextResponse.json({ error: 'Use the native AI Trader lifecycle.', code: 'native_lifecycle_required' }, { status: 403 });
  const legacyProduct = SCRIPT_PRODUCT_IDS.has(productId);
  if (action === 'repair' && productId === CALLBOT_PRODUCT_ID) {
    return NextResponse.json(
      { error: 'This product does not support repair.', code: 'unsupported_action' },
      { status: 400 },
    );
  }
  if (
    productId === CHROME_DEVTOOLS_MCP_PRODUCT_ID
    && (
      (action !== 'install' && action !== 'uninstall')
      || Object.keys(requestBody).length !== 2
      || !Object.prototype.hasOwnProperty.call(requestBody, 'productId')
      || !Object.prototype.hasOwnProperty.call(requestBody, 'action')
    )
  ) {
    return NextResponse.json(
      { error: 'Invalid Chrome DevTools MCP lifecycle request', code: 'invalid_chrome_devtools_mcp_request' },
      { status: 400 },
    );
  }
  if (action === 'cancel') {
    return NextResponse.json(
      { error: 'Product does not support repair', code: 'unsupported_action' },
      { status: 400 },
    );
  }
  if (action === 'purge' && productId !== COMP_CRM_PRODUCT_ID) {
    return NextResponse.json(
      { error: 'Product does not support purge', code: 'unsupported_action' },
      { status: 400 },
    );
  }

  const unsupported = unsupportedOnThisMacReason(productId);
  if (unsupported && ['install', 'repair', 'update'].includes(action)) {
    return NextResponse.json({ error: unsupported, code: 'unsupported_platform' }, { status: 422 });
  }

  if (action === 'install' || action === 'repair' || action === 'update') {
    try {
      await requireProductEntitlement(productId);
    } catch (error) {
      const coded = error as Error & { code?: string };
      return NextResponse.json(
        { error: coded.message, code: coded.code || 'subscription_required' },
        { status: coded.code === 'subscription_unavailable' ? 503 : 402 },
      );
    }
  }

  const devStartFailure = devOverrideResponse(productId);
  if (devStartFailure) return devStartFailure;

  if (productId === CALLBOT_PRODUCT_ID && !enginePackageFor(productId).handled) {
    const result = action === 'uninstall' ? startCallbotUninstall() : await startCallbotInstall(action === 'update' ? 'update' : 'install');
    if (!result.ok) {
      return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    }
    return NextResponse.json(getCallbotOpStatus());
  }

  // Migration: a legacy installed flag has no package to remove. Drain it and
  // clear the flag/providers without deleting the user's login or workspaces.
  if (isMessengerApp(productId) && action === 'uninstall' && readAppInstallState(productId).status === 'absent') {
    const started = startOperation(productId, 'uninstall', () => withMessengerLifecycle(productId, true, async () => {
      const settings = loadSettings();
      const installedProducts = { ...settings.installedProducts };
      delete installedProducts[productId];
      saveSettings({ ...settings, installedProducts });
    }));
    if (!started.started) return NextResponse.json({ error: 'An operation is already running.', code: 'operation_in_progress' }, { status: 409 });
    return NextResponse.json(legacyOpStatus(productId));
  }

  let manifestPackage: ResolvedAppPackage | null = null;
  try {
    if (action === 'uninstall') {
      const runtime = productId === DOPAMINE_HYPERLIQUID_PRODUCT_ID ? { handled: false as const } : enginePackageFor(productId);
      if (runtime.handled) {
        if ('error' in runtime) throw runtime.error;
        manifestPackage = runtime.app;
      }
    } else if (action === 'install' || action === 'repair' || action === 'update') {
      // Forced only for an update: a first install is happy with a cached
      // release lookup, but an update resolved from cache would reinstall the
      // version the person is trying to leave and call it a success.
      manifestPackage = await resolveInstallPackage(productId, { force: action === 'update' });
    }
  } catch (error) {
    const code = error instanceof PackageSourceError ? error.code : 'package_source_failed';
    // Existing legacy products stay on their reviewed installer until their
    // own registry migration lands. A signed registry omission or an offline
    // registry is not allowed to break those paths; an integrity/signature
    // failure is still surfaced because silently ignoring it would hide a
    // supply-chain incident.
    // An update never falls back. The fallback exists so an offline registry
    // cannot break a product that still has its own installer; applying it here
    // would answer "update" by re-running a legacy install, which is not the
    // thing that was asked for.
    // Dopamine Trading has no legacy installer path: its registry migration
    // landed, so a resolve failure is the answer, not a fallback trigger.
    const legacyFallback = action !== 'update' && legacyProduct
      && productId !== DOPAMINE_HYPERLIQUID_PRODUCT_ID && [
      'registry_package_not_found',
      'registry_unavailable',
      'registry_http_error',
      'package_source_unconfigured',
    ].includes(code);
    // A product with no manifest package has no version to move between, and
    // "the signed registry does not list postiz" is a true statement that
    // answers a question nobody asked. Name the actual limitation instead.
    if (action === 'update' && ['registry_package_not_found', 'package_source_unconfigured'].includes(code)) {
      return NextResponse.json(
        { error: 'This product does not support updates.', code: 'unsupported_action' },
        { status: 400 },
      );
    }
    // The one resolve failure the person can actually fix, and the one the
    // engine states in the contract's vocabulary rather than theirs. The card
    // usually catches this first from the listing's `minCortexApi`, but only
    // builds new enough to read that field do — so this stays the backstop, and
    // it is a 409, not a 502: nothing is broken, this build is just too old.
    if (code === 'registry_package_incompatible') {
      return NextResponse.json(
        {
          error: `${productId} needs a newer version of ${ACTIVE_PRODUCT_PROFILE.marketingName} than this build. `
            + `Update ${ACTIVE_PRODUCT_PROFILE.marketingName}, then install it again.`,
          code,
        },
        { status: 409 },
      );
    }
    if (!legacyFallback) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : 'The App Store package could not be resolved.', code },
        { status: code === 'registry_package_not_found' ? 404 : 502 },
      );
    }
  }

  // Whether a product supports updates is a fact about the product, not an
  // entry in a list: it has a version to move between exactly when it resolves
  // to a manifest package. `SCRIPT_PRODUCT_IDS` still names products whose
  // script installer has since been deleted, so asking it here would refuse
  // updates for products that are now fully manifest-driven.
  if (action === 'update' && !manifestPackage) {
    return NextResponse.json(
      { error: 'This product does not support updates.', code: 'unsupported_action' },
      { status: 400 },
    );
  }

  if (manifestPackage && productId === DOPAMINE_HYPERLIQUID_PRODUCT_ID) {
    const installedVersion = getDopamineInstallRecord().version;
    if (installedVersion && manifestPackage.trust === 'registry'
      && compareVersions(manifestPackage.manifest.version, installedVersion) < 0) {
      return NextResponse.json({ error: 'The Dopamine package is older than the installed version.', code: 'package_downgrade' }, { status: 409 });
    }
    if (action === 'update' && installedVersion === manifestPackage.manifest.version) {
      return NextResponse.json({ error: 'Dopamine is already current.', code: 'already_current' }, { status: 409 });
    }
    const result = startDopamineInstall(manifestPackage);
    if (!result.ok) return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    return NextResponse.json(getDopamineOpStatus());
  }

  if (manifestPackage) {
    if (action === 'update' && readAppInstallState(productId).version === manifestPackage.manifest.version) {
      return NextResponse.json(
        {
          error: `${productId} is already at ${manifestPackage.manifest.version}.`,
          code: 'already_current',
          version: manifestPackage.manifest.version,
        },
        { status: 409 },
      );
    }
    if (action === 'purge') {
      return NextResponse.json(
        { error: `The manifest-driven install path does not support "${action}".`, code: 'unsupported_action' },
        { status: 400 },
      );
    }
    // A repair IS an install: the engine replaces `current/` wholesale and
    // preserves everything outside it, which is what repairing means here.
    const engineAction = action === 'uninstall' ? 'uninstall' : 'install';
    const { manifest, packageDir, trust, archiveSha256, repository } = manifestPackage;
    const bindings = getEngineBindings();
    const started = startOperation(productId, engineAction, (report) => (
      engineAction === 'install'
        ? installApp({
          manifest,
          packageDir,
          bindings,
          provenance: { trust, archiveSha256, repository },
          onProgress: report,
        })
        : uninstallApp(manifest, bindings, report)
    ));
    if (!started.started) {
      return NextResponse.json(
        { ...getOperation(productId), error: 'Another operation for this app is already running.', code: 'operation_in_progress' },
        { status: 409 },
      );
    }
    return NextResponse.json(legacyOpStatus(productId));
  }

  // A prior generic-engine uninstall can remove current/, data, and receipts
  // before the final root rmdir loses a race to Finder metadata. With no
  // installed manifest left, enginePackageFor() intentionally refuses to
  // invent one. Let the engine finish only its own evidence-backed,
  // receipt-free interrupted uninstall instead of misrouting the id to the
  // legacy-product switch below.
  if (action === 'uninstall' && !legacyProduct) {
    const state = readAppInstallState(productId);
    if (state.status === 'error' && state.lastError?.code === 'uninstall_failed') {
      const started = startOperation(productId, 'uninstall', (report) => (
        recoverInterruptedUninstall(productId, report)
      ));
      if (!started.started) {
        return NextResponse.json(
          { ...getOperation(productId), error: 'Another operation for this app is already running.', code: 'operation_in_progress' },
          { status: 409 },
        );
      }
      return NextResponse.json(legacyOpStatus(productId));
    }
    // An installed flag with no engine install behind it: the app root was
    // removed outside Cortex, or another apps root (CORTEX_APPS_ROOT) installed
    // it. Nothing is left to remove, so Uninstall clears the flag the card reads
    // instead of refusing the only action that could fix it.
    if (!manifestPackage && state.status === 'absent' && loadSettings().installedProducts?.[productId] === true) {
      const started = startOperation(productId, 'uninstall', async () => {
        const settings = loadSettings();
        const installedProducts = { ...settings.installedProducts };
        delete installedProducts[productId];
        saveSettings({ ...settings, installedProducts });
      });
      if (!started.started) {
        return NextResponse.json(
          { ...getOperation(productId), error: 'Another operation for this app is already running.', code: 'operation_in_progress' },
          { status: 409 },
        );
      }
      return NextResponse.json(legacyOpStatus(productId));
    }
  }

  if (!legacyProduct) {
    return NextResponse.json({ error: 'Unknown or non-script product' }, { status: 400 });
  }

  if (productId === COMP_CRM_PRODUCT_ID) {
    if (action === 'purge' && requestBody.confirmation !== COMP_CRM_PURGE_CONFIRMATION) {
      return NextResponse.json({ error: 'Purge confirmation did not match exactly.' }, { status: 400 });
    }
    const installUrl = new URL(req.url);
    if (!['localhost', '127.0.0.1', '::1'].includes(installUrl.hostname)) {
      return NextResponse.json({ error: 'Comp AI CRM installs only from the loopback Cortex origin.' }, { status: 403 });
    }
    const origin = installUrl.origin;
    const lifecycleAction = action === 'uninstall' ? 'uninstall' : action === 'purge' ? 'purge' : 'install';
    let transaction: Awaited<ReturnType<typeof prepareCompCrmLifecycle>> | null = null;
    try {
      transaction = await prepareCompCrmLifecycle(lifecycleAction);
      const result = action === 'uninstall'
        ? startCompCrmDeactivate()
        : action === 'purge'
          ? startCompCrmPurge(typeof requestBody.confirmation === 'string' ? requestBody.confirmation : '')
          : startCompCrmInstall(origin);
      if (!result.ok) throw new CompCrmElectronLifecycleError(
        result.error || `${action} failed to start`,
        'comp_crm_operation_not_started',
        409,
      );
      const heldTransaction = transaction;
      void waitForCompCrmOperation().then(async (status) => {
        if (status.state === 'success') await completeCompCrmLifecycle(heldTransaction);
        else await abortCompCrmLifecycle(heldTransaction);
      }).catch(async () => {
        await abortCompCrmLifecycle(heldTransaction).catch(() => undefined);
      });
      return NextResponse.json(getCompCrmOpStatus());
    } catch (error) {
      if (transaction) await abortCompCrmLifecycle(transaction).catch(() => undefined);
      return compCrmLifecycleErrorResponse(error);
    }
  }

  if (productId === OPENMONTAGE_PRODUCT_ID) {
    const result = action === 'uninstall' ? startOpenMontageUninstall() : startOpenMontageInstall();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    }
    return NextResponse.json(getOpenMontageOpStatus());
  }
  if (productId === POSTIZ_PRODUCT_ID) {
    const result = action === 'uninstall' ? startPostizUninstall() : startPostizInstall();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    }
    return NextResponse.json(getPostizOpStatus());
  }
  if (productId === OPENBOT_PRODUCT_ID) {
    const result = action === 'uninstall' ? startOpenbotUninstall() : startOpenbotInstall();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    }
    return NextResponse.json(getOpenbotOpStatus());
  }
  if (productId === DOPAMINE_HYPERLIQUID_PRODUCT_ID) {
    // Install, repair and update only run from a resolved registry package
    // (handled above). Only uninstall works without one.
    if (action !== 'uninstall') {
      return NextResponse.json(
        { error: 'Dopamine Trading installs from the signed App Store registry. Check the connection and try again.', code: 'registry_package_required' },
        { status: 502 },
      );
    }
    const result = startDopamineUninstall();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    }
    return NextResponse.json(getDopamineOpStatus());
  }
  if (productId === CALL_ASSISTANT_PRODUCT_ID) {
    const result = action === 'uninstall'
      ? startCallAssistantUninstall()
      : startCallAssistantInstall();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    }
    return NextResponse.json(getCallAssistantOpStatus());
  }
  if (productId === CRUCIX_PRODUCT_ID) {
    const result = action === 'uninstall' ? startCrucixUninstall() : startCrucixInstall();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    }
    return NextResponse.json(getCrucixOpStatus());
  }
  if (productId === CHROME_DEVTOOLS_MCP_PRODUCT_ID) {
    const result = action === 'uninstall'
      ? startChromeDevToolsMcpUninstall()
      : startChromeDevToolsMcpInstall();
    if (!result.ok) {
      return NextResponse.json({ error: result.error || `${action} failed to start` }, { status: 500 });
    }
    return NextResponse.json(getChromeDevToolsMcpOpStatus());
  }

  return NextResponse.json({ error: 'Unknown or non-script product' }, { status: 400 });
  });
}
