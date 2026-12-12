import { withMessengerLifecycle } from '../../messengers/lifecycle';
import { appendInstallLog, appendInstallLogOutput, withInstallLog } from '../../install-log';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { atomicWriteJson, readJsonFile, resolveInside, sha256 } from '../fs';
import { readCortexAppManifest, type CortexAppManifest } from '../manifest';
import { appPaths } from '../paths';
import { loadSettings, saveSettings } from '../../settings';
import {
  readAppInstallState,
  writeAppInstallState,
  type AppInstallState,
} from '../state';
import { requireDockerRunning, runPreflight } from './preflight';
import { gitFetchSource } from './sources';
import { ensureAppSecrets } from './secrets';
import {
  commitMaterialization,
  materializeFiles,
  readMaterializationBackup,
  restoreMaterialization,
  type MaterializationBackup,
} from './materialize';
import {
  beginAppPackageReplacement,
  commitAppPackageReplacement,
  restoreAppPackageReplacement,
  stageAppPackageAt,
} from './stage';
import { artifactInstall } from './strategy-artifact';
import { artifactFetchForInstall } from './artifact-source-auth';
import { activeProfiles, composeDown, composeUp } from './strategy-docker';
import { verifyGitPinCheckout } from './strategy-git';
import { verifyBundledInstall } from './strategy-bundled';
import { npmInstall } from './strategy-npm';
import { runAdapter } from './adapter';
import { removeAppRootAsync, removeInstallTree, removeInstallTreeAsync, runBeforeRemove } from './removal';
import { startService, stopService } from './process-supervisor';
import { selectPorts, waitForHealth } from './supervisor';
import { appPortBlock } from '../port-leases';
import { stackEnvironment } from './environment';
import { closeAppHostBridge, managedServiceEnvironment } from '../runtime-manager';
import { ensureModel } from '../../models/ensure';
import { releaseConsumerEverywhere, setModelConsumerClaims } from '../../models/ledger';
import { releaseOllamaLeasesFor } from '../../models/ollama-service';
import { conflictingInstalledMcpName } from '../mcp-conflicts';
import { invalidateCortexSkillsCache } from '../../cortex-skills/registry';
import { invalidateNativeSkillsCache } from '../../skills';
import { assertInstalledResponseStyleBodies } from '../../response-style/discovery';
import { clearResponseStyleForApp, queueResponseStyleActivation, reconcileResponseStyleActivation } from '../../response-style/settings';
import {
  EngineError,
  type EngineBindings,
  type EngineProgress,
  type InstallRequest,
  type RunCommand,
} from './types';

export * from './types';
export { gitFetchSource } from './sources';
export { parseMajor } from './preflight';
export { ensureAppSecrets } from './secrets';
export { stageAppPackage, stageAppPackageAt } from './stage';
export * from './supervisor';
export * from './process-supervisor';
export { runAdapter } from './adapter';
export { artifactInstall } from './strategy-artifact';
export { verifyGitPinCheckout } from './strategy-git';
export { verifyBundledInstall } from './strategy-bundled';
export { getEngineBindings } from './bindings';
export { stackEnvironment } from './environment';

/**
 * The install orchestrator.
 *
 * One ordering, for every product. Today each installer invents its own; the
 * five newest repeat the same preflight → pin → fetch → run → record shape in
 * 2,749 lines of separately-maintained code. This is that shape, once.
 *
 * The order is not arbitrary. Preflight comes first because a missing Docker
 * should cost the user a second, not a half-finished install. Secrets are
 * resolved before the strategy runs because the stack needs them at start-up.
 * State is written at every transition, so a crash leaves a status the Store
 * can render and recover from rather than an empty directory of unknown age.
 */

/** Progress markers. The strategy owns most of the bar because a first install
 *  is mostly an image build — the same weighting the OpenBot installer uses. */
const PHASES = {
  preflight: { progress: 4, phase: 'Checking prerequisites' },
  stage: { progress: 8, phase: 'Unpacking the app' },
  fetch: { progress: 14, phase: 'Fetching source' },
  materialize: { progress: 20, phase: 'Writing configuration' },
  models: { progress: 24, phase: 'Ensuring required models' },
  strategy: { progress: 25, phase: 'Building and starting' },
  health: { progress: 88, phase: 'Waiting for it to answer' },
  finishing: { progress: 95, phase: 'Finishing up' },
  done: { progress: 100, phase: 'Installed' },
} as const;

/** Uninstall reports too. A phase nobody sets is a phase the card cannot render. */
const UNINSTALL_PHASES = {
  stopping: { progress: 10, phase: 'Stopping services' },
  stack: { progress: 40, phase: 'Taking the stack down' },
  removing: { progress: 75, phase: 'Removing files' },
  done: { progress: 100, phase: 'Removed' },
} as const;

export const DEFAULT_BINDINGS: Pick<EngineBindings, 'fetchSource'> = {
  fetchSource: gitFetchSource,
};

function reporter(onProgress?: (event: EngineProgress) => void) {
  let peak = 0;
  return (event: EngineProgress): void => {
    // Monotonic: a later phase never moves the bar backwards, which is the bug
    // the OpenBot installer's high-water mark exists to prevent.
    if (event.progress < peak) return;
    peak = event.progress;
    onProgress?.(event);
  };
}

/**
 * Every command the engine runs, and its output, in the app's install log.
 *
 * Wrapped once around the binding rather than at each strategy, so a strategy
 * added later is logged without having to remember to be.
 */
function loggedBindings(appId: string, action: 'install' | 'uninstall', bindings: EngineBindings): EngineBindings {
  const run: RunCommand = async (command, args, options) => {
    appendInstallLog(appId, action, `$ ${[command, ...args].join(' ')}`);
    try {
      const result = await bindings.run(command, args, {
        ...options,
        onOutput: (stream, chunk) => {
          appendInstallLogOutput(appId, action, stream, chunk);
          options.onOutput?.(stream, chunk);
        },
      });
      appendInstallLog(appId, action, `exit ${result.code}: ${command}`);
      return result;
    } catch (error) {
      appendInstallLog(appId, action, `could not run ${command}: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
  };
  return { ...bindings, run };
}

function loggedProgress(
  appId: string,
  action: 'install' | 'uninstall',
  onProgress?: (event: EngineProgress) => void,
): (event: EngineProgress) => void {
  let lastPhase = '';
  return (event) => {
    if (event.phase && event.phase !== lastPhase) {
      lastPhase = event.phase;
      appendInstallLog(appId, action, `${event.progress}% ${event.phase}`);
    }
    onProgress?.(event);
  };
}

/** Which version this attempt moved to; the transaction reports the rest through onDiagnostic. */
function logInstallVersion({ manifest }: InstallRequest): void {
  const installed = readAppInstallState(manifest.id).version;
  appendInstallLog(manifest.id, 'install', `version: ${manifest.version}${installed ? ` (installed: ${installed})` : ''}`);
}

function manifestDigest(manifest: CortexAppManifest): string {
  return sha256(Buffer.from(JSON.stringify(manifest), 'utf8'));
}

async function requirePrerequisites(
  manifest: CortexAppManifest,
  run: RunCommand,
  cwd: string,
): Promise<void> {
  await runPreflight(manifest.install.preflight, run, cwd);
  // "Installed but not running" is the failure users actually hit, and it has a
  // different remedy from "not installed", so it is checked separately.
  if (manifest.install.preflight.some((requirement) => requirement.tool === 'docker')) {
    await requireDockerRunning(run, cwd);
  }
}

/**
 * Whether uninstall can take the compose stack down.
 *
 * No docker CLI at all means Docker Desktop was removed, and its VM disk — the
 * containers and volumes — went with it: nothing is left to take down, and
 * asking the user to install Docker just to uninstall would be absurd. Docker
 * installed but stopped is different: the stack still exists, so uninstall
 * refuses with the message the card turns into Start Docker.
 */
async function dockerForRemoval(run: RunCommand, cwd: string): Promise<boolean> {
  try {
    if ((await run('docker', ['--version'], { cwd })).code !== 0) return false;
  } catch {
    return false;
  }
  await requireDockerRunning(run, cwd);
  return true;
}

/**
 * Tell the rest of Cortex a product is installed.
 *
 * `installedProducts` is what the Store card renders from, and what several
 * surfaces gate on. The engine
 * has its own richer `install-state.json`, but that flag is the vocabulary the
 * application already speaks — and a product the engine believes it installed
 * while Cortex believes it did not is a product whose window refuses to open
 * with "Could not start", which is exactly what happened.
 *
 * This lived in each product's installer. It belongs here now, once.
 */
function setInstalledFlag(appId: string, installed: boolean): void {
  const current = loadSettings();
  const next = { ...current.installedProducts };
  if (installed) next[appId] = true;
  else delete next[appId];
  saveSettings({ ...current, installedProducts: next });
}

function serviceRecordPath(appId: string, serviceId: string): string {
  return path.join(appPaths(appId).runtime, `${serviceId}.json`);
}

/**
 * The installed contract is the owner of a process record. The incoming
 * manifest cannot decide what to stop: an update is allowed to rename or
 * remove a service entirely. Receipts cover state written by older versions
 * that did not retain the installed manifest's service list.
 */
function ownedServiceIds(
  appId: string,
  installedManifest: CortexAppManifest | null,
  installedState: AppInstallState,
): string[] {
  const ids = new Set(
    (installedManifest?.run.managed?.services ?? [])
      .filter((service) => service.start)
      .map((service) => service.id),
  );
  const runtime = appPaths(appId).runtime;
  for (const receipt of installedState.receiptPaths) {
    if (path.dirname(receipt) !== runtime || !receipt.endsWith('.json')) continue;
    const serviceId = path.basename(receipt, '.json');
    if (serviceId) ids.add(serviceId);
  }
  return [...ids];
}

function activeServices(manifest: CortexAppManifest, settings: Record<string, unknown>) {
  const profiles = manifest.install.compose
    ? activeProfiles(manifest.install.compose, settings)
    : [];
  return (manifest.run.managed?.services ?? [])
    .filter((service) => service.profile === null || profiles.includes(service.profile));
}

function stackEnvFor(
  manifest: CortexAppManifest,
  ports: Record<string, number>,
): Record<string, string> {
  return {
    ...stackEnvironment(manifest, ports),
  };
}

function appModelConsumer(appId: string) {
  return { kind: 'app' as const, id: appId };
}

/** Required declarations are fetched before an app process can observe its environment. */
async function ensureRequiredAppModels(
  manifest: CortexAppManifest,
  report: (event: EngineProgress) => void,
): Promise<void> {
  for (const model of manifest.models) {
    if (!model.required) continue;
    report({ ...PHASES.models, detail: `Ensuring ${model.id}` });
    await ensureModel(model.spec, appModelConsumer(manifest.id));
  }
}

/** Declarations are usage claims even when an optional model is downloaded later. */
async function syncDeclaredAppModels(manifest: CortexAppManifest): Promise<void> {
  await setModelConsumerClaims(
    appModelConsumer(manifest.id),
    manifest.models.map((model) => model.key),
  );
}

async function stopOwnedService(
  appId: string,
  manifest: CortexAppManifest | null,
  serviceId: string,
  ports: Record<string, number>,
  bindings: EngineBindings,
): Promise<void> {
  const service = manifest?.run.managed?.services.find((candidate) => candidate.id === serviceId);
  const port = ports[serviceId];
  const probe = service && port !== undefined
    ? { port, healthPath: service.healthPath, fetchImpl: bindings.fetchServiceHealth }
    : undefined;
  await stopService(appId, serviceId, 10_000, probe);
}

type InstallTransactionPhase =
  | 'started'
  | 'old-stopped'
  | 'old-compose-stopping'
  | 'old-compose-stopped'
  | 'staged'
  | 'materialized'
  | 'strategy-started'
  | 'runtime-started'
  | 'committed';

interface InstallTransactionJournal {
  schemaVersion: 1;
  appId: string;
  phase: InstallTransactionPhase;
  targetManifest: CortexAppManifest;
  previousManifest: CortexAppManifest | null;
  previousState: AppInstallState;
  previousTree: string | null;
  materializationBackup: string | null;
  composeStopped: boolean;
  targetComposeStarted: boolean;
  targetPorts?: Record<string, number>;
}

function readInstallTransaction(appId: string): InstallTransactionJournal | null {
  const journal = readJsonFile<InstallTransactionJournal>(appPaths(appId).transactionFile);
  if (!journal || journal.schemaVersion !== 1 || journal.appId !== appId) return null;
  return journal;
}

function writeInstallTransaction(journal: InstallTransactionJournal): void {
  atomicWriteJson(appPaths(journal.appId).transactionFile, journal);
}

function clearInstallTransaction(appId: string): void {
  try { fs.unlinkSync(appPaths(appId).transactionFile); } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/**
 * Finish or roll back a transaction left by a crashed installer. The journal is
 * deliberately written before each irreversible step; startup can therefore
 * distinguish an old tree that was never moved from a target that needs to be
 * stopped and removed. A committed journal only needs orphan cleanup.
 */
async function recoverInstallTransaction(
  appId: string,
  bindings: EngineBindings,
): Promise<void> {
  const journal = readInstallTransaction(appId);
  if (!journal) return;
  const paths = appPaths(appId);

  if (journal.phase === 'committed') {
    if (journal.materializationBackup) removeInstallTree(journal.materializationBackup);
    if (journal.previousTree) await removeInstallTreeAsync(journal.previousTree);
    clearInstallTransaction(appId);
    return;
  }

  try {
    const targetServices = journal.targetManifest.run.managed?.services ?? [];
    for (const service of targetServices) {
      if (service.start) await stopService(appId, service.id);
    }
    if (journal.targetComposeStarted && journal.targetManifest.install.strategy === 'docker-compose'
      && journal.targetManifest.install.compose && fs.existsSync(paths.current)) {
      await composeDown(
        appId,
        journal.targetManifest.install.compose,
        stackEnvFor(journal.targetManifest, {}),
        bindings.run,
      );
    }
    await closeAppHostBridge(appId);

    if (journal.materializationBackup) {
      const backup = readMaterializationBackup(journal.materializationBackup);
      if (backup) restoreMaterialization(backup);
      else removeInstallTree(journal.materializationBackup);
    }
    // Before the old tree is renamed, `current/` is still the old install. A
    // crash at that point must leave it in place; only a staged target is safe
    // to remove when there is no previous tree to restore.
    if (journal.previousTree && fs.existsSync(journal.previousTree)) {
      await restoreAppPackageReplacement(appId, journal.previousTree);
    } else if (['staged', 'materialized', 'strategy-started', 'runtime-started'].includes(journal.phase)) {
      const currentManifest = fs.existsSync(path.join(paths.current, 'cortex-app.json'))
        ? readCortexAppManifest(path.join(paths.current, 'cortex-app.json')) : null;
      const currentIsTarget = currentManifest
        && manifestDigest(currentManifest) === manifestDigest(journal.targetManifest);
      if (!journal.previousTree || currentIsTarget) await removeInstallTreeAsync(paths.current);
    }

    if (journal.previousManifest) {
      await restorePreviousRuntime(
        journal.previousManifest,
        journal.previousState,
        bindings,
        journal.composeStopped,
      );
      writeAppInstallState(appId, {
        ...journal.previousState,
        status: 'installed',
        lastError: { code: 'install_interrupted', message: 'The previous install was restored after an interrupted replacement.' },
      });
      setInstalledFlag(appId, true);
    } else {
      writeAppInstallState(appId, {
        status: 'error',
        lastError: { code: 'install_interrupted', message: 'The incomplete install was removed; retry installation.' },
      });
      setInstalledFlag(appId, false);
    }
    clearInstallTransaction(appId);
  } catch (error) {
    writeAppInstallState(appId, {
      status: 'error',
      lastError: {
        code: 'install_recovery_failed',
        message: error instanceof Error ? error.message : 'Interrupted install recovery failed.',
      },
    });
    throw new EngineError('An interrupted app install needs recovery before it can continue.', 'install_recovery_failed');
  }
}

async function restorePreviousRuntime(
  manifest: CortexAppManifest,
  state: AppInstallState,
  bindings: EngineBindings,
  composeStopped: boolean,
): Promise<void> {
  const paths = appPaths(manifest.id);
  const settings = readJsonFile<Record<string, unknown>>(paths.settingsFile) ?? {};
  const services = activeServices(manifest, settings);
  const startupServices = services.filter((service) => service.activation !== 'on-demand');
  const ports = Object.fromEntries(
    services
      .filter((service) => state.ports[service.id] !== undefined)
      .map((service) => [service.id, state.ports[service.id]!]),
  );

  if (composeStopped && manifest.install.strategy === 'docker-compose' && manifest.install.compose) {
    await composeUp(
      manifest.id,
      manifest.install.compose,
      stackEnvFor(manifest, ports),
      bindings.run,
      manifest.install.compose ? activeProfiles(manifest.install.compose, settings) : [],
    );
  }

  const processServices = startupServices.filter((service) => service.start);
  if (processServices.length === 0) return;
  const env = await managedServiceEnvironment(manifest, ports);
  for (const service of processServices) {
    const port = ports[service.id];
    if (port !== undefined) startService(manifest.id, service, port, env);
  }
  await waitForHealth(startupServices, ports, bindings.httpProbe, bindings.health);
}

/**
 * The environment a product's processes and containers are started with.
 *
 * Shared by the install and by anything that later restarts a service. Two
 * places building this separately is how a service restarted from a button ends
 * up with a different environment than the one the install gave it — and how
 * that difference goes unnoticed until something reads a variable that is
 * suddenly empty.
 */
async function installAppTransaction(request: InstallRequest): Promise<AppInstallState> {
  const { manifest, bindings } = request;
  const appId = manifest.id;
  const paths = appPaths(appId);
  const report = reporter(request.onProgress);
  const diagnostic = request.onDiagnostic ?? (() => {});
  const mcpConflict = conflictingInstalledMcpName(manifest);
  if (mcpConflict) {
    throw new EngineError(`Another installed app already provides the MCP server "${mcpConflict}".`, 'mcp_name_conflict');
  }

  await recoverInstallTransaction(appId, bindings);
  const current = readAppInstallState(appId);
  const previousManifest = fs.existsSync(paths.current)
    ? readCortexAppManifest(resolveInside(paths.current, 'cortex-app.json')) : null;
  if (previousManifest && previousManifest.id !== appId) {
    throw new EngineError('Installed manifest identity mismatch.', 'cleanup_identity_mismatch');
  }
  if (current.status === 'installing' || current.status === 'uninstalling') {
    throw new EngineError('Another operation for this app is already running.', 'operation_in_progress');
  }

  writeAppInstallState(appId, {
    status: 'installing',
    strategy: manifest.install.strategy,
    lastError: null,
  });

  const previousState = current;
  const hadPreviousInstall = previousManifest !== null;
  let previousTree: string | null = null;
  let replacementBegun = false;
  let composeStopped = false;
  let targetComposeStarted = false;
  let targetPorts: Record<string, number> = {};
  let materialized: string[] = [];
  let materializationBackup: MaterializationBackup | null = null;
  const transaction: InstallTransactionJournal = {
    schemaVersion: 1,
    appId,
    phase: 'started',
    targetManifest: manifest,
    previousManifest,
    previousState,
    previousTree: null,
    materializationBackup: null,
    composeStopped: false,
    targetComposeStarted: false,
    targetPorts: {},
  };

  try {
    writeInstallTransaction(transaction);
    for (const directory of [paths.data, paths.runtime, paths.logs]) {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    }

    const trust = request.provenance?.trust ?? 'local-checkout';
    diagnostic(`package source: ${trust}`);
    if (trust === 'registry') {
      diagnostic('package resolution: verified registry archive (no git clone)');
      if (request.provenance?.repository) diagnostic(`package repository: ${request.provenance.repository}`);
      if (request.provenance?.archiveSha256) diagnostic(`package archive sha256: ${request.provenance.archiveSha256}`);
      diagnostic(`package cache directory: ${request.packageDir}`);
    } else {
      diagnostic(`local checkout directory: ${request.packageDir}`);
      diagnostic('package resolution: copy existing local checkout (installer does not clone it)');
    }
    diagnostic(`install strategy: ${manifest.install.strategy}`);
    diagnostic(`install target: ${paths.current}`);
    if (manifest.install.sources.length === 0) {
      diagnostic('external source checkouts: none');
    } else {
      for (const source of manifest.install.sources) {
        diagnostic(
          `external source checkout: ${source.id} ${source.repo} @ ${source.commit} -> ${resolveInside(paths.current, source.into)}`,
        );
      }
    }

    report(PHASES.preflight);
    await requirePrerequisites(manifest, bindings.run, paths.root);

    // Stop according to the installed contract. The target is allowed to
    // rename/remove services, so using its list here leaves an old process
    // running and lets it be mistaken for the replacement.
    for (const serviceId of ownedServiceIds(appId, previousManifest, previousState)) {
      await stopOwnedService(appId, previousManifest, serviceId, previousState.ports, bindings);
    }
    await closeAppHostBridge(appId);
    transaction.phase = 'old-stopped';
    writeInstallTransaction(transaction);

    if (previousManifest) await runBeforeRemove(previousManifest, 'replace');
    // Compose owns its children, but the generic engine owns the compose
    // project. Take the old project down while its old file is still present;
    // it can then be brought back if target qualification fails.
    if (previousManifest?.install.strategy === 'docker-compose' && previousManifest.install.compose) {
      // Record intent before the external command: a crash during composeDown
      // must still cause startup recovery to bring the old stack back.
      transaction.composeStopped = true;
      transaction.phase = 'old-compose-stopping';
      writeInstallTransaction(transaction);
      composeStopped = true;
      await composeDown(
        appId,
        previousManifest.install.compose,
        stackEnvFor(previousManifest, previousState.ports),
        bindings.run,
      );
      transaction.phase = 'old-compose-stopped';
      writeInstallTransaction(transaction);
    }
    // Allocate the rollback path before rename and persist it first. Otherwise
    // a crash between rename and the journal update can leave the old tree at an
    // unknown location with no way for startup recovery to find it.
    const plannedPreviousTree = fs.existsSync(paths.current)
      ? path.join(paths.root, `.previous-${process.pid}-${crypto.randomUUID()}`)
      : null;
    transaction.previousTree = plannedPreviousTree;
    writeInstallTransaction(transaction);
    previousTree = beginAppPackageReplacement(appId, plannedPreviousTree);
    replacementBegun = true;
    transaction.previousTree = previousTree;
    report(PHASES.stage);
    stageAppPackageAt(
      appId,
      request.packageDir,
      paths.current,
      manifest.install.bundled?.expectedInstalledPaths ?? [],
    );
    transaction.phase = 'staged';
    writeInstallTransaction(transaction);

    report(manifest.install.sources.length > 0
      ? PHASES.fetch
      : { ...PHASES.fetch, phase: 'Using packaged source (no git checkout)' });
    for (const source of manifest.install.sources) {
      const destination = resolveInside(paths.current, source.into);
      await bindings.fetchSource({ source, destination, run: bindings.run });
    }

    report(PHASES.materialize);
    const backupDirectory = path.join(paths.root, `.materialize-${process.pid}-${crypto.randomUUID()}`);
    transaction.materializationBackup = backupDirectory;
    writeInstallTransaction(transaction);
    const materializedResult = materializeFiles(appId, manifest.install.materialize, backupDirectory);
    materialized = materializedResult.written;
    materializationBackup = materializedResult.backup;
    transaction.phase = 'materialized';
    writeInstallTransaction(transaction);

    const stored = readJsonFile<Record<string, unknown>>(paths.settingsFile) ?? {};

    // Ports are chosen BEFORE the stack starts, because the stack binds them at
    // start-up — discovering them afterwards would be reading, not deciding.
    // A service behind an inactive profile is never started, so it must not be
    // given a port and must not be waited for. Waiting for one is how an
    // install reports a health timeout for a container that was correctly
    // absent.
    const profiles = manifest.install.compose
      ? activeProfiles(manifest.install.compose, stored)
      : [];
    const declared = manifest.run.managed?.services ?? [];
    const services = declared.filter((service) => service.profile === null || profiles.includes(service.profile));
    const hostPortMode = request.provenance?.trust === 'registry' ? 'production' : 'development';
    const hostRange = services.some((service) => service.portAllocation === 'host')
      ? appPortBlock(appId, hostPortMode)
      : undefined;
    const ports = await selectPorts(services, bindings.isPortFree, hostRange);
    targetPorts = ports;
    transaction.targetPorts = ports;
    writeInstallTransaction(transaction);
    const stackEnv = stackEnvFor(manifest, ports);
    await ensureRequiredAppModels(manifest, report);

    report(PHASES.strategy);
    // The phase stays put so the progress bar does not jitter; the command's
    // own line rides alongside it.
    const onStrategyOutput = (stream: 'stdout' | 'stderr', chunk: string): void => {
      request.onProgress?.({ ...PHASES.strategy, detail: describeBuild(stream, chunk) });
    };

    if (manifest.install.strategy === 'docker-compose') {
      if (!manifest.install.compose) {
        throw new EngineError('The manifest declares no compose block.', 'strategy_incomplete');
      }
      targetComposeStarted = true;
      transaction.targetComposeStarted = true;
      transaction.phase = 'strategy-started';
      writeInstallTransaction(transaction);
      await composeUp(appId, manifest.install.compose, stackEnv, bindings.run, profiles, onStrategyOutput);
    } else if (manifest.install.strategy === 'npm-pin') {
      if (!manifest.install.npm) {
        throw new EngineError('The manifest declares no npm block.', 'strategy_incomplete');
      }
      transaction.phase = 'strategy-started';
      writeInstallTransaction(transaction);
      await npmInstall(appId, manifest.install.npm, stackEnv, bindings.run, onStrategyOutput);
    } else if (manifest.install.strategy === 'git-pin') {
      // The checkout itself was fetched in the `fetch` phase, because
      // `install.sources` is orthogonal to the strategy. All that is left is
      // proving the pin produced a tree — see `strategy-git.ts`.
      verifyGitPinCheckout(appId, manifest.install.sources);
    } else if (manifest.install.strategy === 'artifact') {
      if (!manifest.install.artifact) {
        throw new EngineError('The manifest declares no artifact block.', 'strategy_incomplete');
      }
      await artifactInstall(appId, manifest.install.artifact, {
        // A signed private-release app gets its source credential on its own release assets only.
        fetchImpl: artifactFetchForInstall(appId, request.provenance, bindings.fetchArtifact ?? fetch),
        onProgress: ({ fraction, label }) => {
          // Downloads are the long pole and report bytes, not lines, so the
          // strategy band is filled from the real fraction rather than from
          // guessing at output the way `describeBuild` has to for docker.
          request.onProgress?.({
            progress: Math.round(PHASES.strategy.progress + fraction * (PHASES.health.progress - PHASES.strategy.progress)),
            phase: label,
          });
        },
      });
    } else if (manifest.install.strategy === 'bundled') {
      if (!manifest.install.bundled) {
        throw new EngineError('The manifest declares no bundled block.', 'strategy_incomplete');
      }
      verifyBundledInstall(appId, manifest.install.bundled);
    } else if (manifest.install.strategy === 'package-only') {
      // `stageAppPackage` already copied the registry-verified/local package
      // into current/. There is no second package manager, checkout, archive,
      // or network action. A declared adapter may still validate or prepare
      // those staged files below before any runtime surface is exposed.
    } else {
      throw new EngineError(
        `The "${manifest.install.strategy}" strategy is not implemented yet.`,
        'strategy_unimplemented',
      );
    }

    // After the strategy, because an adapter exists to fix up what the strategy
    // put on disk; before the services, because what it fixes up is what they
    // are about to run.
    if (manifest.install.adapter) {
      await runAdapter(appId, manifest.install.adapter, stackEnv, bindings.run, onStrategyOutput);
    }

    // Compose starts its own containers. Anything else has to be started by
    // Cortex, which is what `service.start` declares — and it happens after the
    // strategy because there is nothing to run until the strategy has put it
    // on disk.
    const startupServices = services.filter((service) => service.activation !== 'on-demand');
    const runtimeEnv = startupServices.some((service) => service.start)
      ? await managedServiceEnvironment(manifest, ports)
      : stackEnv;
    for (const service of startupServices) {
      if (!service.start) continue;
      startService(appId, service, ports[service.id]!, runtimeEnv);
    }
    transaction.phase = 'runtime-started';
    writeInstallTransaction(transaction);

    report(PHASES.health);
    await waitForHealth(startupServices, ports, bindings.httpProbe, bindings.health);

    // Register the whole declaration set only after the target runtime has
    // qualified. Optional models are usage claims too; they are not downloaded
    // here, but inventory must stop calling their installed copies unclaimed.
    await syncDeclaredAppModels(manifest);

    report(PHASES.finishing);
    // Response-style text is installed third-party input. Verify its bounded,
    // regular-file body before the state transition makes it eligible for a turn.
    assertInstalledResponseStyleBodies(manifest, paths.current);
    const installedStyle = manifest.surfaces.responseStyles[0];
    if (installedStyle) {
      // The durable marker makes a crash between package activation and the
      // settings update recover on the next style read without overwriting a
      // user choice made during a repair/update.
      queueResponseStyleActivation(
        { appId, styleId: installedStyle.id },
        current.installedAt !== null,
      );
    }
    const state = writeAppInstallState(appId, {
      status: 'installed',
      version: manifest.version,
      manifestSha256: manifestDigest(manifest),
      packageTrust: request.provenance?.trust ?? null,
      packageArchiveSha256: request.provenance?.archiveSha256 ?? null,
      packageRepository: request.provenance?.repository ?? null,
      strategy: manifest.install.strategy,
      installedAt: new Date().toISOString(),
      lastError: null,
      receiptPaths: [
        paths.current,
        ...materialized,
        ...services.filter((service) => service.start).map((service) => serviceRecordPath(appId, service.id)),
      ],
      ports,
    });
    setInstalledFlag(appId, true);
    reconcileResponseStyleActivation();
    transaction.phase = 'committed';
    writeInstallTransaction(transaction);
    // Keep the rollback candidate until every state transition that can fail
    // has completed. The rename is the final activation step.
    await commitAppPackageReplacement(previousTree);
    if (materializationBackup) commitMaterialization(materializationBackup);
    clearInstallTransaction(appId);
    previousTree = null;
    composeStopped = false;
    // The capability index caches guides for a few seconds; without this a
    // freshly installed app's guides stay invisible to the next turn.
    invalidateCortexSkillsCache();
    report(PHASES.done);
    return state;
  } catch (error) {
    const engineError = error instanceof EngineError
      ? error
      : new EngineError(
        error instanceof Error ? error.message : 'The install failed.',
        'install_failed',
      );
    // A replacement is a transaction: stop any target processes, remove the
    // target tree, and put the old tree back before exposing the failure.
    if (replacementBegun || hadPreviousInstall) {
      try {
        if (replacementBegun) {
          for (const service of manifest.run.managed?.services ?? []) {
            // The target is already disqualified and belongs to this failed
            // transaction, so its cleanup must not be blocked by the target's
            // own health endpoint being unavailable. Before replacement,
            // however, a target service id can still name the live old service;
            // a service_busy refusal must never signal that process.
            if (service.start) await stopService(appId, service.id);
          }
          await closeAppHostBridge(appId);
        }
        if (replacementBegun && targetComposeStarted
          && manifest.install.strategy === 'docker-compose' && manifest.install.compose) {
          // compose up may have created only part of the target project before
          // returning an error. Reconcile it before restoring the old tree.
          await composeDown(
            appId,
            manifest.install.compose,
            stackEnvFor(manifest, {}),
            bindings.run,
          );
        }
        if (materializationBackup) {
          restoreMaterialization(materializationBackup);
          materializationBackup = null;
        } else if (transaction.materializationBackup) {
          const backup = readMaterializationBackup(transaction.materializationBackup);
          if (backup) restoreMaterialization(backup);
          else removeInstallTree(transaction.materializationBackup);
        }
        if (replacementBegun) {
          await restoreAppPackageReplacement(appId, previousTree);
          previousTree = null;
        }
        if (hadPreviousInstall && previousManifest) {
          await restorePreviousRuntime(previousManifest, previousState, bindings, composeStopped);
          composeStopped = false;
          writeAppInstallState(appId, {
            ...previousState,
            status: 'installed',
            lastError: { code: engineError.code, message: engineError.message },
          });
          setInstalledFlag(appId, true);
        } else {
          writeAppInstallState(appId, {
            status: 'error',
            lastError: { code: engineError.code, message: engineError.message },
          });
          setInstalledFlag(appId, false);
        }
        // A required model can register its claim during ensure, before a later
        // install step fails. Restore the exact previous declaration set (or
        // none for a first install) as part of the same rollback.
        await setModelConsumerClaims(
          appModelConsumer(appId),
          previousManifest?.models.map((model) => model.key) ?? [],
        );
        clearInstallTransaction(appId);
      } catch (rollbackError) {
        writeAppInstallState(appId, {
          status: 'error',
          lastError: {
            code: 'replacement_rollback_failed',
            message: `${engineError.message} Rollback failed: ${rollbackError instanceof Error ? rollbackError.message : 'unknown error'}`,
          },
        });
      }
    } else {
      writeAppInstallState(appId, {
        status: 'error',
        lastError: { code: engineError.code, message: engineError.message },
      });
      clearInstallTransaction(appId);
    }
    throw engineError;
  } finally {
    invalidateNativeSkillsCache();
  }
}

/** Keep the phase label useful during a long build without parsing docker's
 *  output into something it does not promise to be. */
/**
 * The last usable line of a chunk of command output.
 *
 * This used to map output onto one of three fixed strings — "Downloading
 * images", "Building images", or the phase name. That vocabulary is Docker's,
 * written when compose was the only strategy that produced output, and every
 * other strategy fell through to the phase name: a git-pin app running pip
 * reported "Building and starting" for four minutes and nothing else, which
 * reads exactly like a hang.
 *
 * A command's own words are better than a guess about them, so the line is
 * passed through. Bounded and stripped of control characters, because it goes
 * into a UI: progress bars and spinners arrive as carriage-returned partial
 * lines, and a chunk can be a whole screenful.
 */
const ANSI = /\u001B\[[0-9;?]*[A-Za-z]/g;
const MAX_DETAIL = 140;

function describeBuild(stream: 'stdout' | 'stderr', chunk: string): string | undefined {
  const lines = chunk
    .replace(ANSI, '')
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last) return undefined;
  return last.length > MAX_DETAIL ? `${last.slice(0, MAX_DETAIL - 1)}\u2026` : last;
}

/**
 * Remove the app and everything it was given.
 *
 * The whole app root goes, secrets included. That is the difference between an
 * uninstall and a repair: a repair re-runs `installApp`, which finds the
 * settings file still in place and preserves every generated secret.
 */
async function uninstallAppTransaction(
  manifest: CortexAppManifest,
  bindings: EngineBindings,
  onProgress?: (event: EngineProgress) => void,
): Promise<AppInstallState> {
  const appId = manifest.id;
  const paths = appPaths(appId);
  const report = reporter(onProgress);

  if (!fs.existsSync(paths.root)) return readAppInstallState(appId);
  writeAppInstallState(appId, { status: 'uninstalling', lastError: null });
  invalidateCortexSkillsCache();

  try {
    report(UNINSTALL_PHASES.stopping);
    const installedManifest = fs.existsSync(paths.current)
      ? readCortexAppManifest(resolveInside(paths.current, 'cortex-app.json')) : null;
    if (installedManifest && installedManifest.id !== appId) {
      throw new EngineError('Installed manifest identity mismatch.', 'cleanup_identity_mismatch');
    }
    const removalManifest = installedManifest ?? manifest;
    const removesStack = removalManifest.install.strategy === 'docker-compose'
      && Boolean(removalManifest.install.compose)
      && fs.existsSync(paths.current);
    // Ask Docker before stopping anything, so a stopped Docker Desktop is a
    // refusal the card turns into Start Docker, not a half-done removal.
    const stackReachable = removesStack && await dockerForRemoval(bindings.run, paths.root);
    // Stop what the installed package started. A newer caller/registry
    // manifest may remove or rename a service and therefore cannot be the
    // inventory for teardown.
    const installedState = readAppInstallState(appId);
    for (const serviceId of ownedServiceIds(appId, installedManifest, installedState)) {
      await stopOwnedService(appId, installedManifest, serviceId, installedState.ports, bindings);
    }
    await closeAppHostBridge(appId, { clearEvents: true });
    // Use the installed contract, never a newer registry manifest supplied by
    // a caller. Failed installs without a staged tree have nothing to clean.
    if (installedManifest) await runBeforeRemove(installedManifest, 'uninstall');

    report(UNINSTALL_PHASES.stack);
    if (stackReachable && removalManifest.install.compose) {
      const secrets = ensureAppSecrets(appId, removalManifest.install.secrets);
      await composeDown(appId, removalManifest.install.compose, secrets, bindings.run);
    }

    report(UNINSTALL_PHASES.removing);
    await removeAppRootAsync(paths.root);
    // The model weights stay in their machine-wide stores. An app's removal
    // only drops its ledger rows and any in-memory shared-Ollama lease.
    await releaseConsumerEverywhere(appModelConsumer(appId));
    releaseOllamaLeasesFor(appModelConsumer(appId));
    // While removal is in progress the resolver already fails closed because
    // install-state is `uninstalling`. Clear the durable reference only after
    // files are gone, so a failed removal preserves the user's recoverable choice.
    clearResponseStyleForApp(appId);
    setInstalledFlag(appId, false);
    // The cache holds guide BODIES, so without this a turn starting in the next
    // few seconds could still be handed the text of a guide just deleted.
    invalidateCortexSkillsCache();
    report(UNINSTALL_PHASES.done);
    return readAppInstallState(appId);
  } catch (error) {
    const engineError = error instanceof EngineError
      ? error
      : new EngineError(
        error instanceof Error ? error.message : 'The uninstall failed.',
        'uninstall_failed',
      );
    // `service_busy` is a safe refusal, not a failed installation. Keep the
    // installed contract visible while the owned service remains alive so the
    // Store can reopen Settings and the user can stop the active work before
    // retrying uninstall. The operation still rejects below, so this never
    // reports removal success or drops the actionable error.
    const installedManifest = fs.existsSync(path.join(paths.current, 'cortex-app.json'))
      ? readCortexAppManifest(path.join(paths.current, 'cortex-app.json'))
      : null;
    // `docker_not_running` is raised before anything is stopped, so it is the
    // same kind of refusal: the app is still whole and Uninstall can be retried.
    if ((engineError.code === 'service_busy' || engineError.code === 'docker_not_running')
      && installedManifest?.id === appId) {
      writeAppInstallState(appId, {
        status: 'installed',
        lastError: { code: engineError.code, message: engineError.message },
      });
      setInstalledFlag(appId, true);
    } else {
      writeAppInstallState(appId, {
        status: 'error',
        lastError: { code: engineError.code, message: engineError.message },
      });
    }
    throw engineError;
  } finally {
    invalidateNativeSkillsCache();
  }
}

/**
 * Finish an uninstall whose payload was already removed before the final root
 * deletion failed. This is deliberately narrower than `uninstallApp`: without
 * an installed manifest Cortex cannot safely infer services or receipts, so
 * recovery is allowed only for the engine's own `uninstall_failed` state after
 * those inventories are empty.
 */
async function recoverInterruptedUninstallTransaction(
  appId: string,
  onProgress?: (event: EngineProgress) => void,
): Promise<AppInstallState> {
  const paths = appPaths(appId);
  const state = readAppInstallState(appId);
  const installedManifest = path.join(paths.current, 'cortex-app.json');
  if (state.status !== 'error' || state.lastError?.code !== 'uninstall_failed') {
    throw new EngineError('No interrupted uninstall is available to recover.', 'uninstall_recovery_unavailable');
  }
  if (
    fs.existsSync(installedManifest)
    || state.receiptPaths.length > 0
    || Object.keys(state.ports).length > 0
  ) {
    throw new EngineError(
      'The interrupted uninstall still has managed runtime evidence and cannot be finalized without its installed manifest.',
      'uninstall_recovery_unsafe',
    );
  }

  const report = reporter(onProgress);
  report(UNINSTALL_PHASES.removing);
  await closeAppHostBridge(appId, { clearEvents: true });
  await removeAppRootAsync(paths.root);
  await releaseConsumerEverywhere(appModelConsumer(appId));
  releaseOllamaLeasesFor(appModelConsumer(appId));
  clearResponseStyleForApp(appId);
  setInstalledFlag(appId, false);
  invalidateCortexSkillsCache();
  invalidateNativeSkillsCache();
  report(UNINSTALL_PHASES.done);
  return readAppInstallState(appId);
}

/**
 * These three are the only way into the engine, and each writes `install-<id>.log`
 * itself. No route or app opts in, so a new manifest app cannot miss it;
 * `verify:appstore-install-log` fails if a transaction is ever exported directly.
 */
export async function recoverInterruptedUninstall(
  appId: string,
  onProgress?: (event: EngineProgress) => void,
): Promise<AppInstallState> {
  return withInstallLog(appId, 'uninstall', () => (
    recoverInterruptedUninstallTransaction(appId, loggedProgress(appId, 'uninstall', onProgress))
  ));
}

/** Messenger packages use the existing engine after their explicit-start sidecar drains. */
export async function installApp(request: InstallRequest): Promise<Awaited<ReturnType<typeof installAppTransaction>>> {
  const appId = request.manifest.id;
  return withInstallLog(appId, 'install', async () => {
    logInstallVersion(request);
    return withMessengerLifecycle(appId, false, () => installAppTransaction({
      ...request,
      bindings: loggedBindings(appId, 'install', request.bindings),
      onProgress: loggedProgress(appId, 'install', request.onProgress),
      onDiagnostic: (message) => {
        appendInstallLog(appId, 'install', message);
        request.onDiagnostic?.(message);
      },
    }));
  });
}
export async function uninstallApp(...args: Parameters<typeof uninstallAppTransaction>): Promise<Awaited<ReturnType<typeof uninstallAppTransaction>>> {
  const [manifest, bindings, onProgress] = args;
  return withInstallLog(manifest.id, 'uninstall', () => withMessengerLifecycle(manifest.id, true, () => uninstallAppTransaction(
    manifest,
    loggedBindings(manifest.id, 'uninstall', bindings),
    loggedProgress(manifest.id, 'uninstall', onProgress),
  )));
}
