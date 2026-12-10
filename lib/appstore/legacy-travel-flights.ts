import path from 'path';
import { requireActiveAppStoreSubscription } from '../appstore-subscription';
import { appendInstallLog } from '../install-log';
import { CORTEX_DATA_DIR } from '../paths';
import { loadSettings, saveSettings } from '../settings';
import { installApp } from './engine';
import { getEngineBindings } from './engine/bindings';
import { startOperation } from './engine/operations';
import { atomicWriteJson, readJsonFile } from './fs';
import { PackageSourceError, resolveInstallPackage } from './package-source';
import { readAppInstallState } from './state';

/**
 * One-shot move of a legacy Travel Flights install onto its App Store package.
 *
 * Travel Flights used to ship inside Cortex (`addons/travel-flights`) and its
 * installer ran `npm install` into that bundled folder — inside `Cortex.app` in
 * a packaged build. Every Cortex update replaced the bundle, deleting the
 * dependencies, while `installedProducts['travel-flights']` stayed true: the
 * Store card said Installed and no turn ever got the MCP. It is now the
 * manifest app `thisiscortex/cortex-app-travel-flights`, installed by the
 * generic engine under `~/.cortex-ai-sessions/appstore/travel-flights/`.
 *
 * The person installed it, so it should keep working without a click: a legacy
 * flag with no engine install starts the same engine install the Store's
 * Install button runs. The flag is left alone while that runs (the engine sets
 * it again on success). If the install cannot complete, the flag is cleared so
 * every surface shows the truth — not installed — and the marker keeps the
 * migration pending, so a transient failure (offline, registry hiccup) is
 * retried on a later launch, up to MAX_ATTEMPTS. A missing subscription is not
 * transient: that one is left to the Store's own Install flow.
 */

export const LEGACY_TRAVEL_FLIGHTS_ID = 'travel-flights';
const MAX_ATTEMPTS = 5;
const MARKER_FILE = path.join(CORTEX_DATA_DIR, 'appstore-migrations', `${LEGACY_TRAVEL_FLIGHTS_ID}.json`);

export type LegacyMigrationStatus = 'pending' | 'done' | 'needs_user';

export interface LegacyMigrationMarker {
  schemaVersion: 1;
  status: LegacyMigrationStatus;
  attempts: number;
  lastError: { code: string; message: string } | null;
  updatedAt: string;
}

const RUNNING_KEY = Symbol.for('cortex.appstore.legacy-travel-flights.running');
type RunningHost = typeof globalThis & { [RUNNING_KEY]?: Promise<LegacyMigrationMarker> };
const runningHost = globalThis as RunningHost;

export function readLegacyTravelFlightsMarker(): LegacyMigrationMarker | null {
  const stored = readJsonFile<Partial<LegacyMigrationMarker>>(MARKER_FILE);
  if (!stored || stored.schemaVersion !== 1) return null;
  if (stored.status !== 'pending' && stored.status !== 'done' && stored.status !== 'needs_user') return null;
  return {
    schemaVersion: 1,
    status: stored.status,
    attempts: typeof stored.attempts === 'number' && stored.attempts >= 0 ? stored.attempts : 0,
    lastError: stored.lastError && typeof stored.lastError.code === 'string' && typeof stored.lastError.message === 'string'
      ? { code: stored.lastError.code, message: stored.lastError.message }
      : null,
    updatedAt: typeof stored.updatedAt === 'string' ? stored.updatedAt : new Date(0).toISOString(),
  };
}

function writeMarker(status: LegacyMigrationStatus, attempts: number, lastError: LegacyMigrationMarker['lastError']): LegacyMigrationMarker {
  const marker: LegacyMigrationMarker = { schemaVersion: 1, status, attempts, lastError, updatedAt: new Date().toISOString() };
  atomicWriteJson(MARKER_FILE, marker);
  return marker;
}

function legacyFlagSet(): boolean {
  return loadSettings().installedProducts[LEGACY_TRAVEL_FLIGHTS_ID] === true;
}

function clearLegacyFlag(): void {
  const current = loadSettings();
  if (current.installedProducts[LEGACY_TRAVEL_FLIGHTS_ID] !== true) return;
  const installedProducts = { ...current.installedProducts };
  delete installedProducts[LEGACY_TRAVEL_FLIGHTS_ID];
  saveSettings({ ...current, installedProducts });
}

function log(message: string): void {
  appendInstallLog(LEGACY_TRAVEL_FLIGHTS_ID, 'install', `[migration] ${message}`);
}

/**
 * What a launch should do, decided from disk alone (no network). Exported for
 * the verifier; callers use `startLegacyTravelFlightsMigration`.
 */
export function legacyTravelFlightsMigrationPlan(): 'none' | 'mark-done' | 'give-up' | 'migrate' {
  const state = readAppInstallState(LEGACY_TRAVEL_FLIGHTS_ID);
  const marker = readLegacyTravelFlightsMarker();
  if (state.status === 'installed') return marker && marker.status !== 'done' ? 'mark-done' : 'none';
  if (marker?.status === 'done' || marker?.status === 'needs_user') return 'none';

  const pending = marker?.status === 'pending';
  if (!pending && !legacyFlagSet()) return 'none';
  // Only an absent install, or the failed one this migration itself left, is
  // ours to (re)install. Anything else is an engine operation in progress or a
  // state the Store's Repair already owns.
  const ours = state.status === 'absent' || (pending && state.status === 'error');
  if (!ours) return 'none';
  if ((marker?.attempts ?? 0) >= MAX_ATTEMPTS) return 'give-up';
  return 'migrate';
}

async function migrate(): Promise<LegacyMigrationMarker> {
  const previous = readLegacyTravelFlightsMarker();
  const attempts = (previous?.attempts ?? 0) + 1;
  // Recorded before any network: a legacy install that existed is remembered
  // even if this attempt clears the flag.
  writeMarker('pending', attempts, previous?.lastError ?? null);
  log(`attempt ${attempts}/${MAX_ATTEMPTS}: installing the App Store package`);

  const fail = (code: string, message: string, status: LegacyMigrationStatus = 'pending'): LegacyMigrationMarker => {
    clearLegacyFlag();
    log(`attempt ${attempts} ${status === 'pending' ? 'failed, will retry on a later launch' : 'stopped'}: ${code}: ${message}`);
    return writeMarker(status, attempts, { code, message });
  };

  try {
    await requireActiveAppStoreSubscription();
  } catch (error) {
    const code = (error as { code?: string }).code ?? 'subscription_unavailable';
    const message = error instanceof Error ? error.message : 'The App Store subscription could not be checked.';
    return fail(code, message, code === 'subscription_required' ? 'needs_user' : 'pending');
  }

  let resolved;
  try {
    resolved = await resolveInstallPackage(LEGACY_TRAVEL_FLIGHTS_ID);
  } catch (error) {
    const code = error instanceof PackageSourceError ? error.code : 'package_source_failed';
    const message = error instanceof Error ? error.message : 'The App Store package could not be resolved.';
    return fail(code, message, code === 'registry_package_incompatible' ? 'needs_user' : 'pending');
  }

  const { manifest, packageDir, trust, archiveSha256, repository } = resolved;
  const outcome = await new Promise<{ ok: true } | { ok: false; code: string; message: string }>((resolve) => {
    // The Store's own operation slot, so an open card shows this install's
    // progress and a click on Install meanwhile is refused rather than raced.
    const started = startOperation(LEGACY_TRAVEL_FLIGHTS_ID, 'install', async (report) => {
      try {
        const state = await installApp({
          manifest,
          packageDir,
          bindings: getEngineBindings(),
          provenance: { trust, archiveSha256, repository },
          onProgress: report,
        });
        if (state.status === 'installed') resolve({ ok: true });
        else resolve({ ok: false, code: state.lastError?.code ?? 'install_failed', message: state.lastError?.message ?? `Install ended as "${state.status}".` });
        return state;
      } catch (error) {
        resolve({
          ok: false,
          code: (error as { code?: string }).code ?? 'install_failed',
          message: error instanceof Error ? error.message : 'The install failed.',
        });
        throw error;
      }
    });
    if (!started.started) resolve({ ok: false, code: 'operation_in_progress', message: 'Another Travel Flights operation is already running.' });
  });

  if (!outcome.ok) {
    // An operation the person started themselves owns the outcome; do not
    // clear the flag under it.
    if (outcome.code === 'operation_in_progress') {
      log(`attempt ${attempts} deferred: ${outcome.message}`);
      return writeMarker('pending', attempts - 1, previous?.lastError ?? null);
    }
    return fail(outcome.code, outcome.message);
  }
  log(`attempt ${attempts} succeeded: installed ${manifest.version}`);
  return writeMarker('done', attempts, null);
}

/**
 * Start the migration if this launch needs one. Synchronous and cheap when it
 * does not (disk reads only), never throws, and runs at most one migration per
 * process at a time. Returns the in-flight promise for callers that await it.
 */
export function startLegacyTravelFlightsMigration(): Promise<LegacyMigrationMarker> | null {
  if (runningHost[RUNNING_KEY]) return runningHost[RUNNING_KEY]!;
  let plan: ReturnType<typeof legacyTravelFlightsMigrationPlan>;
  try {
    plan = legacyTravelFlightsMigrationPlan();
  } catch {
    return null;
  }
  if (plan === 'none') return null;
  if (plan === 'mark-done') {
    const marker = readLegacyTravelFlightsMarker();
    writeMarker('done', marker?.attempts ?? 0, null);
    return null;
  }
  if (plan === 'give-up') {
    const marker = readLegacyTravelFlightsMarker();
    clearLegacyFlag();
    log(`giving up after ${marker?.attempts ?? MAX_ATTEMPTS} attempts; install it from the App Store`);
    writeMarker('needs_user', marker?.attempts ?? MAX_ATTEMPTS, marker?.lastError ?? null);
    return null;
  }

  const running = migrate()
    .catch((error: unknown) => {
      clearLegacyFlag();
      const message = error instanceof Error ? error.message : String(error);
      log(`unexpected failure: ${message}`);
      const marker = readLegacyTravelFlightsMarker();
      return writeMarker('pending', marker?.attempts ?? 1, { code: 'migration_failed', message });
    })
    .finally(() => { delete runningHost[RUNNING_KEY]; });
  runningHost[RUNNING_KEY] = running;
  return running;
}
